const {actor,api}=require('./community.cjs')
const {run,assert,start,data,waitDone}=require('./agent.cjs')
run(async b=>{
 for(const [i,src,width] of [[0,null,390],[1,'18-game.json',1440],[2,'18-scene.json',320],[3,'18-interaction.json',390]]){
  if(process.argv[2]&&!process.argv[2].split(',').includes(String(i)))continue
  const t=await actor(b,'creator',width),{p,btn}=t
  const calls=[]
  p.on("request",r=>{if(r.url()===api+'posts'&&r.method()==='POST')calls.push(r.postDataJSON())})
  p.setDefaultTimeout(16000)
  try{
   await start(t,i===0?"创作画布工作流，准备发布草稿。私有提示码 sk-1234567890":"打开工程，准备发布草稿",src?[src]:['product.png'])
   await btn("确认执行").click()
   const task=await waitDone(t,17500)
   if(await btn('作品').isVisible())await btn('作品').click()
   if(i===0)await p.locator(".pa-file button").filter({hasText:"工作流草稿.json"}).click()
   await btn("预览广场草稿").click()
   const confirm=btn("确认发布")
   await confirm.waitFor()
   assert.equal(await confirm.isEnabled(),false)
   assert.equal(calls.length,0)
   await t.snap("18-share-"+i)
   await p.keyboard.press("Escape")
   await confirm.waitFor({state:"hidden"})
   assert.equal(calls.length,0)
   if(i===0){
     await btn("预览广场草稿").click()
     await p.getByLabel(/已核对预览/).check()
     const wait=p.waitForResponse(api+'posts')
     await confirm.click()
     const response=await wait
     const post=await response.json()
     assert.ok(response.ok(),JSON.stringify(post).slice(0,150))
     assert.equal(calls.length,1)
     const removed=await p.request.delete(api+'posts/'+post.post.id)
     assert(removed.ok())
     assert.doesNotMatch(JSON.stringify(calls[0]),/私有|sk-123|product.png|assetId|voice|agent-input/)
     assert(calls[0].content.nodes.length>10)
   }
   assert.equal(task.id,(await data(p)).id)
   assert.deepEqual(t.errors,[])
   console.log("ok",i,task.id,calls.length)
  }catch(e){
    const task=await data(p).catch(()=>null)
    console.log("bad",i,e.message.slice(0,230),task?.error,task?.steps.map(s=>s.tool).join('/'),(await p.locator(".pa-error,[role=alert]").allTextContents()).join(" ").slice(-230))
    await t.snap("18-share-error-"+i).catch(()=>{})
    process.exitCode=1
  }finally{await p.close()}
 }
})
