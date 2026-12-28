const {run,setup,assert,fail}=require('./paid.cjs')
const {root}=require('./base.cjs')
const first='我想做一款通勤产品，可能做 PPT 和海报。该从哪入手？'
const task='为「澄音 H1」通勤耳机写一份产品提案，只写提纲。'
async function guestQuestion(b){
  const t=await setup(b,390),{p,btn,calls,go}=t
  await p.addInitScript(()=>{
    if(sessionStorage.getItem('fixture-ready'))return
    localStorage.removeItem('sb-testagent-auth-token');delete window.__tester
  })
  try{
    await go("agent")
    const input=p.locator('#pa-goal')
    await input.fill(first)
    await p.getByLabel("添加任务附件").setInputFiles(__dirname+"/samples/brief.txt")
    await btn("移除 brief.txt").waitFor()
    await btn("发送消息").click()
    await p.waitForFunction(()=>sessionStorage.getItem('posterflow.agent.login-question'))
    const saved=await p.evaluate(()=>{
      sessionStorage.setItem('fixture-ready','1')
      return JSON.parse(sessionStorage.getItem('posterflow.agent.login-question'))
    })
    assert.deepEqual(Object.keys(saved).sort(),['text','until'])
    assert.equal(saved.text,first)
    await go('agent')
    await btn("带入问题").waitFor()
    assert.equal(await input.inputValue(),"")
    assert.equal(await btn("移除 brief.txt").count(),0)
    await input.fill("原草稿")
    await btn("追加问题").click()
    assert.equal(await input.inputValue(),"原草稿\n"+first)
    assert.equal(await p.evaluate(()=>sessionStorage.getItem('posterflow.agent.login-question')),null)
    assert(!calls.some(c=>c.method==="POST"&&c.path.startsWith('/api/chat/')))
  }catch(e){await fail(t,e,'18-guest-question-error')}
  finally{await p.close()}
}

async function customChat(b){
  const t=await setup(b,1440),{p,btn,calls,go}=t
  try{
    await p.addInitScript(()=>{
      sessionStorage.setItem('posterflow.service.v1.17e41026-9cc0-40d6-96d1-98686d9e780a.chat',
        JSON.stringify({mode:'own_key',model:'fixture',apiKey:'local-service-fake-only',endpoint:'https://tester.invalid/v1'}))
    })
    await go("agent")
    await p.locator(".chat-own-model").filter({hasText:"fixture"}).waitFor()
    await p.locator('#pa-goal').fill("怎么确定产品方向？")
    await btn("发送消息").click()
    await p.locator(".chat-prose").waitFor()
    const [req]=calls.filter(c=>c.path==='/api/chat/custom')
    assert.equal(req.body.billing_mode,'own_key')
    assert.equal(req.body.model,"fixture")
    assert(!JSON.stringify(req.body).includes("local-service-fake-only"))
    assert.equal(req.headers['x-chat-api-key'],'local-service-fake-only')
    assert(!calls.some(c=>c.path==="/api/chat/messages"))
    assert(!(await p.evaluate(()=>JSON.stringify(localStorage))).includes("local-service-fake-only"))
    const service=btn("对话服务配置",p.locator(".pa-top"))
    assert.equal(await service.innerText(),"自带 API Key")
    await service.click()
    await p.locator("dialog:modal").getByRole('button',{name:'平台积分',exact:true}).click()
    await btn('使用平台积分').click()
    await p.getByRole("combobox",{name:"对话模型"}).waitFor()
    assert.equal(await service.innerText(),"平台对话服务")
    assert.equal(await p.locator('.chat-prose').count(),1)
  }catch(e){await fail(t,e,'18-custom-talk-error')}
  finally{await p.close()}
}

run(async b=>{
  await guestQuestion(b)
  await customChat(b)
  for(const width of [1440,390,320]){
    const t=await setup(b,width),{go,p,btn,calls,errors,snap}=t
    const input=p.locator("#pa-goal"), send=btn("发送消息")
    const picker=p.getByRole("combobox",{name:"对话模型"}), log=p.getByRole("log",{name:"消息"})
    const messages=()=>calls.filter(c=>c.path==="/api/chat/messages")
    const choose=async id=>{
      await picker.click()
      await p.locator('dialog:modal .mp-option[data-model="'+id+'"]').click()
    }
    const ask=async value=>{await input.fill(value);await send.click()}
    try{
      await go("agent")
      await p.locator("#pa-goal:enabled").waitFor()
      await p.locator('.pa-agent-input .chat-model').filter({hasText:'GPT-6.3 Astra'}).waitFor({timeout:4000})
      assert.equal(await p.locator('.pa-create textarea').count(),1)
      assert.equal(await p.getByText("先聊想法").count(),0)
      await p.getByLabel("添加任务附件").setInputFiles({name:"private.txt",mimeType:"text/plain",buffer:Buffer.from("DO_NOT_SEND")})
      await btn("移除 private.txt").waitFor()
      await input.fill(first)
      await input.press("Shift+Enter")
      assert.equal(await input.inputValue(),first+"\n")
      await input.dispatchEvent('keydown',{isComposing:true,key:"Enter",code:"Enter",keyCode:229,bubbles:true})
      await p.waitForTimeout(375)
      assert.equal(messages().length,0)
      await input.press('Enter')
      await log.getByText(/通勤时你更在意/).waitFor()
      assert.equal(await input.inputValue(),"")
      assert.equal(messages().length,1)
      const start=messages()[0]
      assert.equal(start.body.model,"gpt-6.3-astra")
      assert.equal(start.body.messages.length,1)
      assert.match(start.body.messages[0].content,/PosterFlow Agent/)
      assert.doesNotMatch(JSON.stringify(start.body),/DO_NOT_SEND|private\.txt|严格 JSON|生成 PPTX/)
      assert.equal(start.body.web_search,"auto")
      assert(!start.body.studio&&!start.body.assistant&&!start.body.images&&!start.headers["x-posterflow-agent"])
      assert.doesNotMatch(await log.innerText(),/积分|GPT-6.3|DeepSeek|思考强度|gpt-6.3-astra/)
      await p.waitForFunction(()=>JSON.parse(localStorage.getItem("posterflow.agent-chat.v1:"+window.__tester))?.[0]?.turns[0].charge!=null)
      assert.equal(await btn("确认执行").count(),0)
      await btn("移除 private.txt").waitFor()
      await choose("deepseek-v4.1-flash")
      await ask("我希望更安静，做耳机。帮我总结。")
      await log.getByText(/【制作要求】/).waitFor()
      const second=messages()[1].body
      assert.equal(second.model,"deepseek-v4.1-flash")
      assert.deepEqual(second.messages.map(m=>m.role),["user","assistant","user"])
      assert.equal(second.messages[0].content,first)
      assert.match(second.messages[1].content,/通勤时你更在意/)
      assert.equal(second.messages.filter(m=>m.content.includes("PosterFlow Agent")).length,1)
      assert.doesNotMatch(await log.innerText(),/积分|GPT-6.3|DeepSeek|思考强度|gpt-6.3-astra/)
      await snap("18-direct")
      if(width<600){
        const a=await send.boundingBox(),dock=await p.locator(".studio-phone-dock").boundingBox()
        assert(a.y>=0&&a.y+a.height<=dock.y, "send must be visible above the mobile dock")
      }
      const use=btn('用作制作要求').last()
      await input.fill("我的要求")
      await use.click()
      await btn("取消").click()
      assert.equal(await input.inputValue(),"我的要求")
      await use.click()
      await btn("追加到原文").click()
      assert.equal(await input.inputValue(),"我的要求\n"+task)
      await use.click()
      await btn("替换原文").click()
      assert.equal(await input.inputValue(),task)
      await btn("新对话").click()
      assert.equal(await log.count(),0)
      assert.equal(await input.inputValue(),task)
      await btn("对话记录").click()
      await snap("18-conversations")
      await p.getByRole("dialog",{name:"Agent 对话记录"}).getByText(first).click()
      await log.getByText(/【制作要求】/).waitFor()
      await p.waitForTimeout(350)
      await go("agent")
      await log.getByText(/【制作要求】/).waitFor()
      await picker.filter({hasText:'DeepSeek'}).waitFor()
      assert.equal(await input.inputValue(),task)
      await btn("移除 private.txt").waitFor()
      assert.equal(messages().length,2)
      assert.equal(await p.evaluate(()=>localStorage.getItem("posterflow.chat.v1:"+window.__tester)),null)
      if(width===1440){
        await ask("TEST_QUERY")
        await btn("查询原消息").waitFor()
        assert(await picker.isDisabled())
        assert(await btn("查看方案").isDisabled())
        await btn("查询原消息").click()
        await log.locator("article").nth(2).locator(".chat-prose").waitFor()
        assert.equal(messages().length,3)
        assert(calls.find(c=>c.method==="GET"&&c.path.endsWith(messages()[2].body.request_id)))
        const posting=p.waitForRequest(root+"/api/chat/messages")
        await ask("TEST_STOP")
        await posting
        await btn("停止生成").click()
        await log.getByText(/已停止生成/).waitFor()
        await p.waitForTimeout(380)
        assert(calls.find(c=>c.path.endsWith(messages()[3].body.request_id+"/stop")))
        await ask("TEST_LONG")
        await log.locator("article").nth(4).locator(".chat-prose").waitFor()
        await use.click()
        assert(await btn("放入输入框").isDisabled())
        await p.getByLabel("编辑制作要求").fill(task)
        await btn("放入输入框").click()
        assert.equal(await input.inputValue(),task)
        await ask("TEST_PAUSED")
        await p.locator(".chat-queue").filter({hasText:"已暂停"}).waitFor()
        await btn("编辑待发送消息").click()
        await choose("gpt-6.3-astra")
        assert.equal(await input.inputValue(),"TEST_PAUSED")
        await p.waitForTimeout(380)
        assert.equal(messages().length,6)
      }
      await input.fill(task)
      const n=messages().length
      await btn("移除 private.txt").click()
      await btn("查看方案").click()
      await btn("确认执行").waitFor()
      assert.equal(messages().length,n)
      assert.equal(calls.filter(c=>c.headers['x-posterflow-agent']||c.path.includes("/generations")).length,0)
      assert.deepEqual(errors,[])
      console.log("Direct conversation PASS",width,n)
    }catch(e){console.log("Chat requests",messages().length);await fail(t,e,"18-chat-error")}
    finally{await p.close()}
  }
})
