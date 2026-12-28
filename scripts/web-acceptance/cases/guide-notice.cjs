const {run,assert,root}=require('./base.cjs')
run(async browser=>{
  for(const first of ["guide","announcement"]){
    const width=first==="guide"?390:1440
    // Disposable empty profile, isolated guest storage and a local announcement.
    const p=await browser.newPage({viewport:{width,height:844},isMobile:width<600,hasTouch:width<600})
    p.setDefaultTimeout(12000)
    let unblock,loaded
    const barrier=new Promise(resolve=>{unblock=resolve})
    const response=new Promise(resolve=>{loaded=resolve})
    const posts=[],errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url())
      if(u.origin!==root)return route.abort()
      if(req.method()!=='GET'){posts.push(u.pathname);return route.abort()}
      if(u.pathname.startsWith('/_vercel'))return route.fulfill({contentType:'application/javascript',body:''})
      if(u.pathname==="/api/announcements/popups"){
        if(first==="guide")await barrier
        await route.fulfill({json:{announcements:[{id:'test-announcement',title:'教学并发检查',is_popup:true,content:'本机示例'}]}})
        loaded();return
      }
      return route.continue()
    })
    const seen=()=>p.evaluate(()=>localStorage.getItem("posterflow_agent_guide_seen:guest"))
    const notice=p.locator(".usage-notice-dialog[open]")
    const guide=p.locator(".cc-tour[open]"),ad=p.locator("#popup-announcement-title")
    await p.goto(root+'/?area=agent',{waitUntil:"domcontentloaded"})
    await notice.waitFor()
    // Hold the entry out of layout until the earlier announcement has opened.
    // Readiness must not depend on which chunks Vite decides to preload.
    const hold=first==="announcement"?await p.addStyleTag({content:"[data-feature-guide=agent]{display:none!important}"}):null
    await p.locator("[data-feature-guide=agent]").waitFor({state:"attached"})
    await p.waitForTimeout(300)
    assert.equal(await seen(),null)
    assert.equal(await p.locator('dialog[open]').count(),1)
    await notice.locator("input[type=checkbox]").check()
    await notice.locator("button[type=submit]").click()
    await notice.waitFor({state:'detached'})
    try{
      const target=first==="guide"?guide:ad
      await target.waitFor()
      if(hold)await hold.evaluate(el=>el.remove())
      unblock()
      await Promise.race([response,p.waitForTimeout(2500).then(()=>{throw Error('no popup request')})])
      await p.waitForTimeout(700)
      console.log(first,await p.locator('dialog[open]').evaluateAll(els=>els.map(e=>e.querySelector('h2')?.innerText)))
      assert.equal(await p.locator('dialog[open]').count(),1)
      if(first==="announcement"){
        assert.equal(await seen(),null)
        await p.getByLabel("暂时关闭公告").click()
        await guide.waitFor()
      }
      assert.equal(await seen(),"seen")
      await guide.getByRole("button",{name:"跳过"}).click()
      if(first==="guide"){
        await ad.waitFor()
        await p.getByLabel("暂时关闭公告").click()
      }
      await p.reload()
      await ad.waitFor()
      await p.getByLabel("暂时关闭公告").click()
      const help=p.getByRole("button",{name:"Agent新手指引"})
      await help.waitFor()
      await p.waitForTimeout(550)
      assert.equal(await guide.count(),0)
      await help.focus();await p.keyboard.press("Enter")
      await guide.waitFor()
      await p.keyboard.press("Escape")
      await guide.waitFor({state:"detached"})
      assert(await help.evaluate(el=>el===document.activeElement))
      assert.deepEqual(posts,[])
      assert.deepEqual(errors,[])
      console.log('OK local notice, '+first+' first, replay and focus')
    }finally{unblock();await p.close()}
  }
})
