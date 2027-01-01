const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
run(async browser=>{
  for(const width of [390,1440]){
    const t=await setup(browser,width),{p,btn,calls}=t
    p.setDefaultTimeout(6800)
    const compose=p.locator("#pa-goal:enabled")
    const send=async text=>{await compose.fill(text);await compose.press("Enter")}
    const sent=()=>calls.filter(c=>c.headers["x-posterflow-agent"]&&c.method==="POST")
    const chats=()=>calls.filter(c=>c.path==="/api/chat/messages")
    const review=p.locator(".pa-art-offer")
    const final=btn("确认生成")
    try{
      await t.go("agent")
      await product(p)
      await compose.waitFor()
      await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
      await send("帮我画一只奶白色小猫，使用第一个生图模型，5:7")
      await btn("3:4",p.locator(".pa-response-choices")).click()
      await btn("调整",review).click()
      const control=name=>review.getByRole("combobox",{name,exact:true})
      await control("生图模型").selectOption("gemini-nano-banana-3")
      await control("画幅").selectOption("2:3")
      await control("清晰度").selectOption("2K")
      await control("张数").selectOption("2 张")
      assert.match(await review.innerText(),/Nano Banana 3.*2:3.*2K.*2 张.*3 积分/)
      assert.equal(sent().length+chats().length,0)
      await t.snap("image-tune")
      await send("确认生成")
      await p.locator(".pa-art-files img").nth(1).waitFor()
      assert.equal(sent().length,1)
      const data=sent()[0].body
      assert.equal(data.platform_model,"gemini-nano-banana-3")
      assert.equal(data.size,"portrait_2_3")
      assert.equal(data.resolution,"2K")
      assert.equal(data.count,2)
      assert.doesNotMatch(data.prompt,/5:7|3:4|模型/)
      await send("画一只小狗，使用image")
      await p.locator(".pa-response-choices").waitFor()
      await p.reload({waitUntil:"domcontentloaded"})
      await compose.waitFor()
      if(await btn("恢复生图要求").isVisible()){
        await btn("恢复生图要求").click()
        assert.match(await compose.inputValue(),/画一只小狗/)
      }
      assert.equal(sent().length,1)
      await send("画两张春天的庭院，4:3")
      await final.waitFor()
      await p.reload()
      await btn("恢复要求").click()
      assert.match(await compose.inputValue(),/春天的庭院/)
      assert.equal(sent().length,1)
      console.log("OK",width,"edit choices, text approval, no stale submission")
    }catch(e){
      console.log("FAILED",width,"sent",sent().length,"chat",chats().length,(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-550))
      await t.snap("image-tune-error")
      throw e
    }finally{await p.close()}
  }
})
