const {run,create,start,output,data,fs,download,waitDone,assert}=require('./agent.cjs')
const cases=[
 ['导出 GLB 与场景截图','18-scene.json',['glb','captureStudio']],
 ['导出 GLB 与场景截图','demo-3d.json',['glb','captureStudio']],
 ['导出源码和截图','18-game.json',['gameSource','captureStudio']],
 ['导出 Godot 工程和截图','demo-game.json',['godot','captureStudio']],
 ['重开工程并导出源码','web-bundle.zip',['gameSource']],
]
run(async b=>{
 for (const [i,[goal,src,ids]] of cases.entries()){
   if(process.argv[2]&&!process.argv[2].split(",").includes(String(i)))continue
   const t=await create(b,i%3===2?390:1440),{p,btn}=t
   p.setDefaultTimeout(16000)
   try{
     await start(t,goal,[src])
     await btn("确认执行").click()
     const task=await waitDone(t,32000)
     if(await btn("作品").isVisible())await btn("作品").click()
     for(const id of ids){
       const f=task.steps.find(s=>s.tool===id).outputs[0]
       const name="18-export-"+i+"."+f.name.split('.').at(-1)
       await p.locator('.pa-file button').filter({hasText:f.name}).first().click()
       await download(p,btn("下载 "+f.name),name)
       if(i===2&&id==="gameSource")fs.copyFileSync(__dirname+"/"+name,__dirname+"/samples/web-bundle.zip")
     }
     await t.snap("18-exports-"+i)
     assert.deepEqual(t.errors,[])
     assert.deepEqual(t.posts,[])
     console.log('ok',i,task.id)
   }catch(e){
     const task=await data(p).catch(()=>null)
     console.log('bad',i,e.message.slice(0,280),task?.error,task?.steps.map(s=>s.tool).join('/'),(await p.locator(".pa-error,[role=alert]").allTextContents()).join(" ").slice(-200))
     await t.snap("18-export-error-"+i).catch(()=>{})
     process.exitCode=1
   }finally{await p.close()}
 }
})
