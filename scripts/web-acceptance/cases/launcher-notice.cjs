const {run,setup,assert}=require("./paid.cjs")
run(async browser=>{
  for(const width of [1440,1024,768,390]){
    const {p,go,snap}=await setup(browser,width)
    p.setDefaultTimeout(6400)
    let navigated=0,downloads=0,popups=0
    p.on("request",r=>{if(/\/download(?:\/|$)|\.exe(\?|$)|\.zip(\?|$)/i.test(r.url()))navigated++})
    p.on("download",()=>downloads++)
    p.on("popup",()=>popups++)
    try{
      await go("home")
      const button=p.locator(".studio-topbar button.studio-desktop-install")
      await button.waitFor({state:"attached"})
      const url=p.url()
      if(width>=768){
        await button.waitFor()
        assert.equal((await button.textContent()).trim(),"下载桌面启动器")
        assert.equal(await button.getAttribute("href"),null)
        const before=await button.boundingBox()
        await button.click()
        const notice=p.getByRole("status").filter({hasText:"即将上线，敬请期待"})
        await notice.waitFor()
        await button.click()
        assert.equal(await notice.count(),1)
        const dim=await button.boundingBox()
        assert.deepEqual(dim,before)
        const message=await notice.boundingBox()
        assert(message.y>=dim.y+dim.height&&message.x>=0&&message.x+message.width<=width)
        assert(dim.x>=0&&dim.x+dim.width<=width)
        await snap("launcher-notice")
        if(width===1440)await notice.waitFor({state:"hidden"})
        else await p.keyboard.press("Escape")
        await notice.waitFor({state:"hidden"})
      }else{
        assert(!await button.isVisible())
        await snap("launcher-mobile")
      }
      assert.equal(p.url(),url)
      assert.equal(navigated+downloads+popups,0)
      console.log("OK notice",width)
    }catch(e){await p.screenshot({path:__dirname+"/launcher-error.png"});throw e}
    finally{await p.close()}
  }
})
