process.env.MULTI="1"
const {run,setup,assert,fail}=require("./paid.cjs")
const {root}=require("./base.cjs")
const exported=process.env.PF_TEST_CANVAS_DRAFT
const base="https://fixtures.media.invalid/"
const goal="帮我在创作画布做一个 10 秒竖屏茶园短片，2 镜，先拍露珠，再拍茶杯。用 GPT Image 2.6 Flare 生图，视频用 Seedance 2.6，1080p"
async function read(p){
 return p.evaluate(async()=>{
  const get=q=>new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})
  const db=await get(indexedDB.open("posterflow-creation-canvas"))
  try{
   const tx=db.transaction(['projects','lastProject'])
   const owner=window.__tester
   return await get(tx.objectStore("projects").get([owner,await get(tx.objectStore("lastProject").get(owner))]))
  }finally{db.close()}
 })
}
async function walk(b,mode,width){
 const t=await setup(b,width),{p,go,btn,calls,snap}=t
 const submitted=[]
 await p.addInitScript(()=>{
   for(const key of ["canvas","canvasBatch","workflow","assistant","film"])
     for(const id of ["guest","17e41026-9cc0-40d6-96d1-98686d9e780a"])localStorage.setItem("posterflow_"+key+"_guide_seen:"+id,"seen")
 })
 let firstRequest
 const started=new Promise(resolve=>{firstRequest=resolve})
 let unblock
 const gate=new Promise(resolve=>{unblock=resolve})
 let confirmed=false
 await p.route(root+"/api/**",async route=>{
   const req=route.request(),url=new URL(req.url())
   if(mode==="edit"&&url.pathname.endsWith("/references/complete")){
     firstRequest()
     await gate
   }
   const video=url.pathname.endsWith("/video/generations")
   if(req.method()!=="POST"||(!video&&url.pathname!=="/api/generate"&&!url.pathname.endsWith("-images/generations")))return route.fallback()
   const data=req.postDataJSON(),rid=data.request_id,kind=video?"video":"image"
   submitted.push({kind,data,confirmed})
   console.log(mode,kind,submitted.length,video?data.parameters.model:data.platform_model)
   if(submitted.length===1&&mode==="pause"){firstRequest();await gate}
   const job={request_id:rid,model:video?data.parameters.model:data.platform_model,status:"completed",billing_mode:"platform",billing_status:"settled"}
   await route.fulfill({json:video?{job,videos:[{url:base+"clip1.mp4",duration_ms:2500,last_frame_url:base+"product.png"}]}:
     {job,images:[{filename:rid+".png"}]}})
 })
 try{
   await go("agent")
   const field=p.locator("#pa-goal:enabled")
   if(mode==="import"){
     await p.getByLabel("添加任务附件").setInputFiles(exported)
   }else if(mode==="attachment"){
     const {attachFile}=require("./agent-toolbar.cjs")
     await attachFile(p,"添加对话附件",__dirname+"/samples/product.png")
     await btn("移除第 1 张图片").waitFor()
     await field.fill(goal)
     await field.press("Enter")
     await p.getByRole("dialog",{name:"选用对话附件"}).waitFor()
     assert.deepEqual(submitted,[])
     assert.deepEqual(calls.filter(r=>r.method==="POST"&&r.path.startsWith("/api/chat/")),[])
     console.log("An explicit canvas request with a chat-only picture first opens the private selection dialog")
     return
   }else if(mode==="chat"){
     await field.fill("为茶山设计两个镜头，视频用可灵 4.5，预算 150 积分，帮我写分镜脚本")
     await btn("发送消息").click()
     await btn("按回复搭画布").click()
   }else{
     await field.fill(goal+(mode==="tail"?"，上一镜尾帧接下一镜":""))
     await field.press("Enter")
   }
   const review=btn("核对生成")
   await review.click()
   const dialog=p.getByRole("dialog",{name:"核对画布生成清单"})
   await btn("确认生成",dialog).waitFor()
   const draft=await read(p)
   assert(draft.agentDraft&&draft.nodes.every(n=>!n.run))
   if(mode==="import"){
     assert.equal(draft.nodes.length,12)
     assert.equal(draft.edges.length,9)
     assert.deepEqual(draft.storyboard.shots.map(s=>s.description),["潮汐","礁石","海鸟飞远"])
     assert(draft.nodes.filter(n=>n.type==="video").every(v=>v.model==="seedance-2-6"&&v.params.duration===5&&v.params.resolution==="1080p"))
     assert.equal(submitted.length,0)
     assert.deepEqual(calls.filter(r=>/\/uploads|\/generations|\/generate|\/chat\/(stream|completions)/.test(r.path)),[])
     assert.equal(draft.agentDraft.allowCustom,false)
     await snap("canvas-import-desktop")
     console.log("Imported real Windows draft in an independent authenticated browser. Zero paid calls.")
     return
   }
   assert.equal(draft.storyboard.shots.length,2)
   if(mode==="chat"){
     assert.deepEqual(draft.storyboard.shots.map(x=>x.camera),["慢慢推进","手部特写"])
     assert.deepEqual(draft.nodes.filter(n=>n.type==="video").map(v=>v.model),["kling-v4.5-preview","kling-v4.5-preview"])
     assert(!draft.storyboard.script.includes("前后呼应"))
     assert.equal(draft.agentDraft.maxUnits,1500000)
     assert.equal(submitted.length,0)
     await snap("canvas-from-reply")
     console.log("AI response to editable draft, original explicit model preserved and no media submitted")
     return
   }
   await dialog.locator("summary").first().click()
   assert.match(await dialog.innerText(),/露珠/)
   await snap("canvas-order-"+mode)
   await btn("返回画布",dialog).click()
   await review.click()
   assert.deepEqual(submitted,[])
   assert.deepEqual(calls.filter(r=>/\/uploads|\/generations|\/generate|\/chat\/(stream|completions)/.test(r.path)),[])
   confirmed=true
   await btn("确认生成",dialog).click()
   if(mode==="edit"){
     await Promise.race([started,p.waitForTimeout(5500)])
     assert.equal(submitted.length,1)
     // A second editor saves a change while a reference is uploading.
     const other=await p.context().newPage()
     try{
       await other.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<title>Second editor</title>"}))
       await other.goto(root+"/editor-fixture")
       await other.evaluate(async({id,owner})=>{
         const get=q=>new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)})
         const db=await get(indexedDB.open("posterflow-creation-canvas"))
         const tx=db.transaction("projects","readwrite"),store=tx.objectStore("projects")
         const project=await get(store.get([owner,id]))
         if(!project.nodes.some(n=>n.type==="video"&&n.run?.phase==="preparing"))throw Error("Not in upload window")
         project.nodes.findLast(n=>n.type==="prompt").text="外部编辑，禁止沿用旧授权"
         project.revision++
         await get(store.put(project))
         await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no})
         db.close()
       },{id:draft.id,owner:draft.owner})
     }finally{await other.close();unblock()}
     await review.waitFor()
     const result=await read(p)
     assert.equal(result.nodes.findLast(n=>n.type==="prompt").text,"外部编辑，禁止沿用旧授权")
     assert.equal(result.nodes.find(n=>n.type==="video").run.status,"failed")
     assert.equal(submitted.length,1)
     console.log("Concurrent edit during upload prevented the paid video submission and later jobs")
     return
   }
   if(mode==="pause"){
     await Promise.race([started,p.waitForTimeout(5000)])
     assert.equal(submitted.length,1)
     await btn("暂停后续").click()
     unblock()
     await review.waitFor()
     await review.click()
     await dialog.getByText("已完成",{exact:true}).first().waitFor()
     assert.equal(submitted.length,1)
     await btn("确认生成",dialog).click()
   }
   await btn("去分镜工作台").first().waitFor({timeout:20000})
   const done=await read(p)
   const jobs=done.nodes.filter(n=>n.type==="image"||n.type==="video")
   assert(jobs.every(n=>n.run?.status==="completed"))
   assert.deepEqual(submitted.map(s=>s.kind),mode==="tail"?["image","video","video"]:["image","video","image","video"])
   assert.equal(new Set(submitted.map(s=>s.data.request_id)).size,jobs.length)
   assert(submitted.every(s=>s.confirmed))
   for(const {kind,data} of submitted){
     if(kind==="video"){
       assert.equal(data.parameters.model,"seedance-2-6")
       assert.equal(data.parameters.resolution,"1080p")
       assert.equal(data.parameters.duration,5)
       assert.equal(data.references.length,1)
     }else{
       assert.equal(data.platform_model,"gpt-image-2.6-flare")
       assert.equal(data.size,"portrait_9_16")
     }
   }
   assert.deepEqual(t.errors,[])
   await snap("canvas-done-"+mode)
   await p.reload({waitUntil:"domcontentloaded"})
   await btn("去分镜工作台").first().waitFor()
   assert.equal(submitted.length,jobs.length)
   console.log(mode,width,"verified confirmation, payload, dependencies, reload")
 }catch(e){
   console.log("UI",(await p.locator("body").innerText()).replace(/\s+/g," ").slice(-700),t.errors)
   console.log("calls",calls.map(c=>c.path).slice(-15))
   await fail(t,e,"agent-canvas-error-"+mode)
 }finally{unblock();await p.context().close()}
}
run(async b=>{
 if(exported)await walk(b,"import",1440)
 for(const mode of ["chat","ordered","pause","edit","tail","attachment"])await walk(b,mode,mode==="pause"?390:1440)
})
