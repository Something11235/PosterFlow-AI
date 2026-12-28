const {run,create,assert}=require('./base.cjs')
run(async b=>{
  for(const theme of ["dark","light"]){
    const t=await create(b,1650,theme),{p,go,errors,posts}=t
    const card=p.locator('.studio-agent-feature'),art=card.locator('.studio-agent-emblem')
    const capture=async width=>{
      await p.setViewportSize({width,height:935})
      await p.evaluate(()=>document.fonts.ready)
      await p.waitForTimeout(120)
      const result=await card.evaluate(e=>{
        const box=e.querySelector('svg').getBoundingClientRect()
        const r=document.createRange()
        for(const el of [e.querySelector("h2"),e.querySelector("p"),e.querySelector("button")]){
          const text=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
          while(text.nextNode()){
            r.selectNodeContents(text.currentNode)
            for(const line of r.getClientRects())if(line.bottom>box.top&&line.right>box.left&&line.top<box.bottom&&line.width>1)return el.tagName
          }
          if(el.tagName==="BUTTON"&&el.getBoundingClientRect().right>box.left)return "button"
        }
        return e.scrollWidth>e.clientWidth||document.documentElement.scrollWidth>innerWidth?"overflow":null
      })
      if([1650,1440,1100,820,390,320].includes(width)){
        await p.locator('.studio-start-pair').screenshot({animations:"disabled",path:__dirname+"/entry-"+theme+"-"+width+".png"})
      }
      assert.equal(result,null,theme+' '+width+' '+result)
    }
    try{
      await go("home")
      await p.getByRole("heading",{name:"Agent",exact:true}).waitFor()
      assert.equal(await art.locator('.studio-agent-tool').count(),4)
      assert.equal(await card.getByRole("button").count(),1)
      assert.doesNotMatch(await card.innerText(),/进入\s*Agent/)
      const background=locator=>locator.evaluate(el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).backgroundImage])
      assert.deepEqual(await background(card),await background(p.locator(".studio-start-pair .studio-canvas-feature")))
      assert.equal(await art.locator(".studio-agent-eyes rect").count(),2)
      assert.equal(await art.locator(".studio-agent-wing").count(),2)
      const logo=p.locator(".studio-brand-mark img")
      assert.ok(await logo.evaluate(img=>img.complete && img.naturalWidth>0))
      const animated=()=>art.evaluate(el=>el.getAnimations({subtree:true}).length)
      assert.ok(await animated()>0)
      await p.emulateMedia({reducedMotion:"reduce"})
      assert.equal(await animated(),0)
      for(const w of [1650,1440,1100,1091,1090,1024,1023,820,768,561,560,440,431,430,390,360,340,320])await capture(w)
      await p.setViewportSize({width:1440,height:915})
      await p.waitForTimeout(100)
      await p.screenshot({path:__dirname+'/brand-'+theme+'.png',clip:{x:0,y:0,width:1440,height:556}})
      await p.emulateMedia({reducedMotion:"no-preference"})
      await card.getByRole("button",{name:"Agent",exact:true}).focus()
      await p.waitForTimeout(700)
      assert.match(await art.locator(".studio-agent-mark").evaluate(e=>getComputedStyle(e).transform),/matrix/)
      await p.keyboard.press('Enter')
      await p.locator('#pa-goal:enabled').waitFor()
      assert.deepEqual(errors,[])
      assert.deepEqual(posts,[])
    }finally{await p.close()}
  }
})
