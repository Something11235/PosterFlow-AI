const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
run(async browser=>{
  for(const [width,height] of [[1440,850],[1280,720],[390,844]]){
    const t=await setup(browser,width),{p,btn,calls}=t
    try{
      await p.setViewportSize({width,height})
      p.setDefaultTimeout(7000)
      await t.go("agent")
      await product(p)
      await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
      const compose=p.locator("#pa-goal:enabled")
      await compose.fill("我想画个戴帽子的小猫，"+ "远处是海滩，还有一只兔子和一只狗在沙滩上玩耍。".repeat(40))
      await compose.press("Enter")
      const card=p.locator(".pa-art-offer")
      const toggle=btn("调整",card)
      await toggle.waitFor();await p.waitForTimeout(250)
      const position=()=>card.evaluate(c=>{
        const log=c.closest(".chat-log"), box=log.getBoundingClientRect()
        const controls=c.querySelector(".pa-art-options")||c
        return {remaining:Math.round(log.scrollHeight-log.scrollTop-log.clientHeight),
          height:log.clientHeight,offset:log.scrollTop,cut:Math.round(controls.getBoundingClientRect().bottom-box.bottom),
          windowY:window.scrollY, composer:Math.round(document.querySelector("#pa-goal").getBoundingClientRect().top)}
      })
      await card.evaluate(c=>{c.closest(".chat-log").scrollTop-=18})
      await p.waitForTimeout(120)
      const before=await position()
      await toggle.click()
      await card.locator(".pa-art-options").waitFor()
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
      const after=await position()
      console.log(width,before,after)
      await t.snap("image-scroll-"+width)
      assert.ok(after.remaining<=2&&after.cut<=2,"展开后没有滚到参数底部")
      assert.equal(after.windowY,before.windowY)
      assert.ok(Math.abs(after.composer-before.composer)<2)
      if(after.offset>=40){
        await card.evaluate(c=>{c.closest(".chat-log").scrollTop-=40})
        await p.waitForTimeout(140)
        assert.ok((await position()).remaining>=35,"用户上翻后被拉回底部")
      }
      await toggle.click()
      await toggle.click()
      assert.ok((await position()).remaining<=2)
      assert.equal(calls.filter(c=>c.headers["x-posterflow-agent"]&&c.method==="POST").length,0)
    }finally{await p.close()}
  }
})
