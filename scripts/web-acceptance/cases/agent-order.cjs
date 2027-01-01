const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
const {openPanel}=require("./agent-toolbar.cjs")
const jobs={
 proposal:["为虚构品牌「澄音 H1」做一份五页 PPT、两张海报和一张报价表。产品是深蓝色耳机，面向通勤人群。样品报价 269 元，数量 20 副。","pptCompose+generate+table","pptx",3],
 dual:["为虚构品牌「澄音 H1」制作可旋转的 3D 展品和一个接住音符的小游戏，配色用深蓝和湖蓝。","sceneAI+gameAI","html",2],
 posters:["请做一个5秒咖啡视频和一张海报","movie+generate","video",2],
 video:["用 Seedance 2.6 做一个 5 秒 720p 竖屏视频，纸船沿着小河漂向落日","movie","video"],
 song:["帮我创作一首轻松的夏日海边纯音乐，用 Suno","song","audio"],
 speech:["请朗读「你好，春天来了。」","speech","audio"],
 voice:["帮我用文字配音「小狗在花园里追蝴蝶。」","voice","audio"],
 ppt:["做一份 5 页的春季读书分享 PPT","pptCompose","pptx"],
 scene:["做一个 3D 星球仪模型，可以转动","sceneAI","html"],
 game:["帮我做一款接住雨滴的小游戏，用方向键接雨滴","gameAI","html"],
 page:["创建一个展示本地花卉的交互网页","pageAI","html"],
 table:["帮我做一个 Excel 报价表，橙子单价8元，数量20个","table","xlsx"],
 document:["制作一份春季活动的 Word 文档","document","docx"],
 localDoc:["只用本机把「春天读书会定于周三举行」原样导出 Word 文档","document","docx"],
 sheet:["帮我规划一个读书月的 Excel 排班表格","table","xlsx"],
 pdf:["做一份春日旅行计划 PDF","pdf","pdf"],
 effect:["本机做一个 3 秒风铃声的音效","foley","audio"],
 code:["生成一段5秒的代码视频，云朵慢慢漂向天边","render","video"],
}
run(async b=>{
 const args=process.argv.slice(2),mobile=args.includes("mobile")
 const list=args.filter(x=>jobs[x])
 const t=await setup(b,mobile?390:1440),{p,btn,calls}=t
 p.setDefaultTimeout(8600)
 const field=p.locator("#pa-goal:enabled"),log=p.locator(".pa-thread .chat-log")
 const sent=()=>calls.filter(c=>c.headers["x-posterflow-agent"]&&c.method==="POST")
 try{
  await t.go("agent")
  await product(p)
  await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
  if(args.includes("auto")){
   const panel=await openPanel(p,"执行权限")
   await btn("完全访问",panel).click()
   await panel.waitFor({state:"hidden"})
  }
  for(const key of list.length?list:Object.keys(jobs)){
   const [goal,tool,format]=jobs[key]
   console.log("TEST",key)
   const start=sent().length,count=await log.locator("article").count()
   await field.fill(goal);await field.press("Enter")
   const reply=log.locator("article").nth(count)
   const offer=reply.locator(".pa-work-offer")
   if(!args.includes("auto")){
    await offer.waitFor()
    assert.equal(start,sent().length)
    if(await btn("调整",offer).count()){
      await btn("调整",offer).click()
      await offer.locator("fieldset").waitFor()
      assert.ok(await log.evaluate(e=>e.scrollHeight-e.scrollTop-e.clientHeight<=2))
      await t.snap("work-adjust-"+key)
    }
    await btn("确认生成",offer).evaluate(e=>{e.click();e.click()})
   }
   const result=reply.locator(".pa-work-result")
   await result.waitFor()
   await result.locator("[data-complete]").waitFor({timeout:key==="code"?100000:15500})
   const file=result.locator('[data-output="'+format+'"]').first()
   await file.waitFor()
   const receipt=sent().slice(start)
   assert.equal(receipt.length,jobs[key][3]??(["table","effect","code","localDoc"].includes(key)?0:1))
   if(key==="ppt"||key==="proposal"){
     const slide=result.locator(".pa-office-view .ppt-slide")
     await slide.waitFor()
     const size=await slide.boundingBox()
     assert(size.width>165&&Math.abs(size.width/size.height-16/9)<.02)
     const flip=btn("下一页",result)
     await flip.click()
     await result.locator(".pa-office-nav span").filter({hasText:"2 / 5"}).waitFor()
     await btn("上一页",result).click()
   }
   if(key==="proposal"){
     assert.equal(await result.locator('[data-output="image"]').count(),2)
     await result.locator('[data-output="xlsx"] button').first().click()
     await result.locator(".pa-sheet-view").filter({hasText:/269/}).waitFor()
     await result.locator(".pa-sheet-view td").filter({hasText:/5380\.00/}).waitFor()
   }
   if(key==="dual")assert.equal(await result.locator('[data-output="html"]').count(),2)
   if(key==="posters")assert.equal(await result.locator('[data-output="image"]').count(),1)
   if(key==="video"){
    const body=JSON.stringify(receipt[0].body)
    assert.match(body,/seedance-2-6/i)
    assert.match(body,/720p/)
    assert.match(body,/9:16/)
    assert.match(body,/5/)
    await result.locator("video").first().waitFor()
   }
   if(key==="speech")assert.match(JSON.stringify(receipt[0].body),/你好，春天来了。/)
   if(key==="table"){
     await result.locator(".pa-sheet-view").filter({hasText:/橙子/}).waitFor()
     await result.locator(".pa-sheet-view td").filter({hasText:/160\.00/}).waitFor()
     await p.evaluate(()=>{window.showSaveFilePicker=undefined})
     const [save]=await Promise.all([p.waitForEvent("download"),file.locator("button").nth(1).click()])
     assert.match(save.suggestedFilename(),/\.xlsx$/)
     assert(!await save.failure())
   }
   if(key==="sheet")await result.locator(".pa-sheet-view").filter({hasText:/春日/}).waitFor()
   if(key==="localDoc")await result.locator(".pa-preview pre").filter({hasText:/春天读书会定于周三举行/}).waitFor()
   if(key==="document"){
    await result.locator(".pa-preview pre").filter({hasText:/春日计划/}).waitFor()
    assert.doesNotMatch(await result.innerText(),/看清产品细节/)
   }
   if(format==="audio")await result.locator("audio").first().waitFor()
   if(format==="html")await result.locator("iframe").first().waitFor()
   if(key==="song")assert.match(JSON.stringify(receipt[0].body),/instrumental.*true/)
   await t.snap("work-done-"+key)
   await field.waitFor()
   console.log("OK",key,tool,format,receipt.length)
  }
  const num=sent().length
  await p.reload()
  await p.locator(".pa-work-result [data-complete]").first().waitFor()
  assert.equal(sent().length,num)
  console.log("OK","reload",num)
 }catch(e){
  console.log("Failure",(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-570))
  await t.snap("bad-order")
  throw e
 }finally{await p.close()}
})