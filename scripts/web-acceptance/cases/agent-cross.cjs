const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
const {openPanel}=require("./agent-toolbar.cjs")
run(async browser=>{
 const auto=process.argv.includes("auto"),mobile=process.argv.includes("mobile")
 const t=await setup(browser,mobile?390:1440),{p,btn,calls}=t
 const input=p.locator("#pa-goal:enabled"),log=p.locator(".pa-thread .chat-log")
 const sent=()=>calls.filter(c=>c.headers["x-posterflow-agent"]&&c.method==="POST")
 async function send(text){
   await input.waitFor()
   const index=await log.locator("article").count()
   console.log("TEST",text)
   await input.fill(text)
   await input.press("Enter")
   return log.locator("article").nth(index)
 }
 async function make(text,kind,posts){
   const n=sent().length
   const reply=await send(text)
   if(!auto){
     const confirm=btn("确认生成",reply)
     await confirm.waitFor()
     assert.equal(sent().length,n)
     await confirm.click()
   }
   if(kind==="picture")await reply.locator(".pa-art-files img").first().waitFor()
   else{
     await reply.locator(".pa-work-result [data-complete]").waitFor({timeout:13800})
     await reply.locator('[data-output="'+kind+'"]').first().waitFor()
   }
   assert.equal(sent().length,n+posts)
   console.log("OK",kind,posts)
   return reply
 }
 p.setDefaultTimeout(6200)
 try{
   await t.go("agent")
   await product(p)
   await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
   if(auto){
     const panel=await openPanel(p,"执行权限")
     await btn("完全访问",panel).click()
     await panel.waitFor({state:"hidden"})
   }
   await make("画一个湖面上的小纸船，背景是桃花，竖版3:4","picture",1)
   await make("让它动起来，用 Seedance 2.6，5 秒","video",1)
   assert.equal(sent()[1].body.references.length,1)
   await make("提取刚才视频的尾帧","image",0)
   await t.snap("cross-frame")
   await make("把刚才那张图加水印「草莓」","image",0)
   await make("帮我创作一首夏日海边纯音乐，用 Suno","audio",1)
   await make("把刚才的音乐转 WAV","audio",0)
   await t.snap("cross-audio")
   assert.equal(sent().length,3)
   await btn("新对话").click()
   const empty=await send("让它动起来")
   await empty.getByText(/这段对话里没有找到/).waitFor()
   assert.equal(sent().length,3)
   console.log("OK",auto,mobile,"thread isolation")
 }catch(e){
   console.log("Failure",(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-600))
   await t.snap("bad-cross")
   throw e
 }finally{await p.close()}
})
