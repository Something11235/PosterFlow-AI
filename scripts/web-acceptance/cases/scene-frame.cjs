const {run,create,start,waitDone,data,fs,assert}=require('./agent.cjs')

// Model a scene that stays empty during its first second of initialization.
// The first 750 ms sample must not permanently reject a late first frame.
const source="scene.background=new THREE.Color(0x101c30);scene.add(new THREE.Group());"
const addBox="scene.add(new THREE.Mesh(new THREE.BoxGeometry(4,4,4),new THREE.MeshBasicMaterial({color:0x5adce5})))"
run(async b=>{
 for(const late of [true,false]){
  const name=late?"scene-late.json":"scene-blank.json"
  const code=source+(late?"addEventListener('load',()=>setTimeout(()=>{"+addBox+"},1050))":"")
  fs.writeFileSync(__dirname+'/samples/'+name,JSON.stringify({format:'posterflow',kind:'3d',title:'场景首帧',project:{mode:'three',version:1,code}}))
  const t=await create(b),{p,btn,posts,errors}=t
  try{
   await start(t,"导出场景截图",[name])
   await btn("确认执行").click()
   if(late){
    const task=await waitDone(t,30000)
    const f=task.steps.find(s=>s.tool==='captureStudio').outputs[0]
    assert.equal(f.kind,'image')
    const visible=await p.evaluate(async id=>{
     const read=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
     const db=await read(indexedDB.open('posterflow-creative-records'))
     const {blob}=await read(db.transaction('records').objectStore('records').get(['guest','agent-file',id]))
     db.close()
     const bitmap=await createImageBitmap(blob)
     const ctx=new OffscreenCanvas(64,36).getContext('2d')
     ctx.drawImage(bitmap,0,0,64,36)
     bitmap.close()
     const pixels=ctx.getImageData(0,0,64,36).data
     return pixels.some((value,i)=>i%4===1&&value>160)
    },f.id)
    assert(visible,'The exported image must contain the turquoise mesh')
    assert.equal(task.steps.filter(s=>s.tool==='captureStudio').length,1)
   }else{
    await assert.rejects(waitDone(t,30000),/首屏画布颜色接近一致/)
    const task=await data(p)
    assert.equal(task.status,'failed')
    assert.doesNotMatch(task.error,/undefined/)
    assert.equal(task.steps.find(s=>s.tool==='captureStudio').outputs?.length||0,0)
   }
   assert.equal(posts.length,0)
   assert.deepEqual(errors,[])
   console.log(name,'OK')
  }finally{await p.close()}
 }
})
