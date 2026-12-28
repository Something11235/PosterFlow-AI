const {run,create,assert,fs}=require('./base.cjs')
const directory=__dirname+'/samples/'
async function download(p,button,name){
 const evt=p.waitForEvent('download',{timeout:30000})
 await button.click()
 const res=await evt;await res.saveAs(__dirname+"/"+name)
 console.log(name,fs.statSync(__dirname+"/"+name).size)
}
async function product(p){
 if(fs.existsSync(directory+'product.png'))return
 const url=await p.evaluate(()=>{
  const c=document.createElement('canvas');c.width=c.height=1280;
  const x=c.getContext('2d');x.translate(650,655);x.rotate(-.2);x.scale(4.55,4.55);
  x.lineCap="round"
  x.lineWidth=24;x.strokeStyle='#112035';x.beginPath();x.arc(0,2,94,Math.PI,Math.PI*2);x.stroke();
  x.lineWidth=3;x.strokeStyle='#9ec8ea';x.beginPath();x.arc(0,2,103,3.27,6.23);x.stroke();
  for(const j of [-1,1]){x.save();x.translate(85*j,38);x.rotate(.22*j);
    const h=x.createLinearGradient(-31,0,31,0);h.addColorStop(0,'#091120');h.addColorStop(.35,'#3b5c86');h.addColorStop(.55,'#0c1426');h.addColorStop(1,'#233d67');
    x.fillStyle=h;x.beginPath();x.roundRect(-31,-61,62,122,24);x.fill();
    x.fillStyle='#7eb6d6';x.fillRect(-1,-46,2,92);x.restore()}
  return c.toDataURL()
 })
 fs.writeFileSync(directory+'product.png',Buffer.from(url.split(',')[1],"base64"))
}
async function start(t,goal,files=[]){
 const {p,go,btn}=t
 if(await btn('新建任务').isVisible())await btn('新建任务').click()
 else await go('agent')
 await p.locator('#pa-goal:enabled').waitFor()
 await p.evaluate(()=>{window.showSaveFilePicker=undefined})
 if(files.includes("product.png"))await product(p)
 if(files.length){
  await p.getByLabel('添加任务附件').setInputFiles(files.map(f=>directory+f))
  await btn('移除 '+files.at(-1).split('/').at(-1)).first().waitFor()
 }
 await p.locator('#pa-goal').fill(goal);await btn('查看方案').click()
 await btn("确认执行").waitFor()
}
async function data(p,kind="agent",id=null){
 return await p.evaluate(async({kind,id})=>{
   const read=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
   const db=await read(indexedDB.open("posterflow-creative-records"))
   const row=await read(db.transaction('records').objectStore('records').get([globalThis.__tester||"guest",kind,id||new URLSearchParams(location.search).get('task')]))
   db.close();if(row?.blob)return JSON.parse(await row.blob.text())
   return row
 },{kind,id})
}
async function output(p,task,tool,kind,n=0){
 const meta=task.steps.filter(s=>s.tool===tool)[n]?.outputs.find(o=>o.kind===kind)
 assert.ok(meta,'missing '+tool+' '+kind)
 return data(p,"agent-file",meta.id)
}
async function waitDone(t,ms=300000){
 const {p}=t
 await p.waitForFunction(()=>/交付完成|有步骤未完成|等待继续|已停止|正在核对原单/.test(document.querySelector('.pa-heading small')?.textContent)||!!document.querySelector('.pa-error'),null,{timeout:ms})
 const task=await data(p)
 if(task.status!=="completed")throw new Error(task.status+':'+task.error+' '+(await p.locator('.pa-error').allTextContents()).join(','))
 if(process.env.PF_PROOF){
   const checked=await p.evaluate(async task=>{
     const read=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
     const db=await read(indexedDB.open("posterflow-creative-records"))
     const rows=[]
     try{
       for(const s of task.steps){
         const outputs=[]
         for(const f of s.outputs){
           const r=await read(db.transaction("records").objectStore("records").get([globalThis.__tester||"guest","agent-file",f.id]))
           if(!r?.blob?.size||r.taskId!==task.id||r.blob.size!==f.size||r.kind!=="agent-file"||r.hash!==f.hash||r.stepId!==s.id)throw Error('file missing '+f.kind)
           const hash=await crypto.subtle.digest("SHA-256",await r.blob.arrayBuffer())
           const digest=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")
           if(digest!==f.hash)throw Error('file changed '+f.kind)
           outputs.push({kind:f.kind,bytes:f.size,hash:digest,id:f.id})
         }
         if(!outputs.length||s.status!=='done')throw Error('step incomplete '+s.tool)
         rows.push({tool:s.tool,taskId:task.id,version:task.version,request:s.rid,stepId:s.id,source:s.source,limit:s.limit,actual:s.receipt?.units??0,outputs})
       }
       return rows
     }finally{db.close()}
   },task)
   const file=require('node:path').basename(process.argv[1])
   fs.appendFileSync(__dirname+'/proof.jsonl',JSON.stringify({file,argv:process.argv.slice(2),width:p.viewportSize().width,rows:checked})+'\n')
 }
 return task
}
async function fail(t,e,name){
 console.error(t.p.url(),e.message)
 console.log((await t.p.locator('.pa-workspace').innerText({timeout:1600}).catch(()=>"?")).slice(-750))
 await t.snap(name||"18-error").catch(()=>{})
 throw e
}
module.exports={product,run,create,assert,fs,download,start,output,data,waitDone,fail}
