const {run,setup,output,data,waitDone,fail,approve,config,assert,verifyTask}=require('./paid.cjs')
run(async b=>{
 for(const w of [1440,390,320]){
  for(const source of ['history','tavern','chat']){
   const t=await setup(b,w),{p,go,btn}=t
   p.setDefaultTimeout(16000)
   const dialog=p.locator('.pa-transfer')
   try{
    await p.addInitScript(()=>{
      const owner='17e41026-9cc0-40d6-96d1-98686d9e780a'
      localStorage.setItem("posterflow_tavern_guide_seen:"+owner,"seen")
      const turns=[{text:"不应被选择的第一句",files:[]},{text:"为「澄音」耳机写一份文案",files:[{name:"选中.docx",text:"用户选中这份资料"},{name:"跳过.pdf",text:"请勿带入的文字"}],imageCount:1}]
        .map(s=>({...s,rid:crypto.randomUUID(),reply:"上次回复不带走",summary:"摘要不带走",model:"deepseek-v4.1-flash"}))
      localStorage.setItem("posterflow.chat.v1:"+owner,JSON.stringify([{id:crypto.randomUUID(),turns}]))
    })
    await go(source==='tavern'?source:'chat')
    if(source==='history'){
      await btn("带入 Agent").last().click()
      await dialog.getByLabel(/跳过.pdf/).uncheck()
      assert((await dialog.innerText()).includes('没有留存'))
    }else if(source==='chat'){
      await p.getByLabel("输入消息").fill('为「澄音」耳机写一份文案')
      await p.locator('.chat-composer input[type=file]').first().setInputFiles([__dirname+'/samples/brief.txt',__dirname+'/samples/product.png'])
      await btn("将本条要求带入 Agent").click()
      await dialog.locator('img').waitFor()
    }else{
      await p.locator('.tavern-card-intro-trigger').first().click()
      await btn("带简介到 Agent 助写").click()
      assert((await dialog.innerText()).includes('私聊'))
      for(const name of ["作者与改编者","来源与作品页"]){
        const f=dialog.getByLabel(name)
        if(!await f.inputValue())await f.fill('模拟样本')
      }
      await dialog.getByRole('checkbox').check()
      await dialog.getByLabel("本次要求").fill("根据选中的介绍写一段 AI 台词")
    }
    await t.snap("18-in-"+source)
    await btn("带入并查看方案").click()
    await btn('确认执行').waitFor()
    const original=await data(p)
    assert.equal(original.assets.length,source==='chat'?2:1)
    assert(!/不应被选择|勿带入|不带走/.test(JSON.stringify(original)))
    assert(!t.calls.some(c=>c.headers["x-posterflow-agent"]))
    if(source==='tavern')await config(t,'dialogue')
    await approve(t)
    const row=await verifyTask(t)
    if(source==='tavern'){
      const sent=t.calls.find(c=>c.headers["x-posterflow-agent"])
      assert(sent.body.messages[0].content.includes('character'))
      assert(!/firstMessage|worldBook|sessions|messages|secret/.test(sent.body.messages[0].content))
    }else{
      const brief=await output(p,row,'brief','brief')
      assert(!/不应被选择|勿带入|不带走/.test(JSON.stringify(brief)))
    }
    assert.deepEqual(t.errors,[])
    console.log('ok',source,w)
   }catch(e){console.log('bad',w,source,(await p.locator('body').innerText()).slice(-230));await fail(t,e,'18-bad-in-'+source)}
   await p.close()
  }
 }
})
