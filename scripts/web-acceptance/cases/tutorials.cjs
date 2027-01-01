// Playwright must intercept the failed media request before the offline library worker.
process.env.MOCK_WORKER="1"
const {create,run,assert}=require("./base.cjs")

const cases = {
  agent:["全能创作",10], attachments:["两种附件",8], task:["执行与下载",8],
  graph:["节点画布",9], storyboard:["分镜工作台",11], film:["成片工作台",10], library:["项目素材库",8],
  motion:["按主题新建",12], custom:["逐镜自定义",8], source:["保留原画面",8]
}

async function check(b,width) {
 const t=await create(b,width),{p,go,btn,snap,errors,posts}=t
 const modal=p.locator("dialog.pf-lesson:modal")
 const player=modal.locator("video")
 const row=modal.locator('ol button')
 const media=new Set()
 const loads=[]
 p.on('request',r=>{
   const url=new URL(r.url())
   if(/TutorialDialog|\/assets\/(?:agent|attachments|motion|graph|film|task|source|custom|library|storyboard)-[\w-]+\.mp4/.test(url.pathname))loads.push(url.pathname)
 })
 const button=name=>btn(name,modal)
 const open=key=>p.locator('[data-tutorial="'+key+'"]')
 const chapter=async i=>{
   await p.waitForFunction(i=>{
     const m=document.querySelector("dialog.pf-lesson")
     const video=m?.querySelector("video")
     return video?.readyState>=2&&!video.seeking&&m.querySelectorAll("ol button")[i]?.getAttribute("aria-current")==="step"
   },i)
 }
 const lesson=async(key,select=false)=>{
   const [name,n]=cases[key]
   if(select)await button(name).click()
   else await open(key).click()
   await modal.waitFor()
   assert.equal(await button(name).getAttribute("aria-pressed"),"true")
   await chapter(0)
   const info=await player.evaluate(v=>[new URL(v.currentSrc).pathname,v.videoWidth,v.videoHeight,v.duration])
   assert(info[0].startsWith('/assets/'+key+'-'),info[0])
   assert.equal(info[1],1440);assert.equal(info[2],1056)
   assert(info[3]>20&&info[3]<90)
   if(key==="agent")assert(Math.abs(info[3]-76)<.05)
   assert.equal(await row.count(),n)
   assert(await modal.evaluate(box=>[box,...box.querySelectorAll(".pf-lesson-panel,.pf-lesson-body,.pf-lesson-topics,.pf-lesson-controls,.pf-lesson-steps ol")].every(e=>e.scrollWidth<=e.clientWidth+1)))
   media.add(key)
   if(!select||key==="custom"||key==="attachments")await snap('lesson-'+key)
   for(let i=1;i<n;i++){
     if(width!==1440&&i!==n-1)continue
     await row.nth(i).click()
     await chapter(i)
     const rect=await row.nth(i).evaluate(e=>[e.getBoundingClientRect().top,e.closest('ol').getBoundingClientRect().bottom])
     assert(rect[0]<rect[1])
   }
 }
 const close=async(key,esc=false)=>{
    if(esc)await p.keyboard.press('Escape')
    else await button('返回操作').click()
    await modal.waitFor({state:'detached'})
    assert.equal(await p.locator('.pf-lesson video').count(),0)
    if(width===1440)assert(await open(key).evaluate(e=>document.activeElement===e))
 }
 try{
   if(width===320)await p.setViewportSize({width,height:568})
   await go("agent")
   const input=p.locator('#pa-goal')
   const draft='先写一个提纲，保留此草稿'
   await input.fill(draft)
   await open('agent').waitFor()
   assert.deepEqual(loads,[])
   const startURL=p.url()
   await lesson('agent')
   assert.equal(new Set(loads.filter(x=>x.endsWith('.mp4'))).size,1)
   await lesson('attachments',true)
   await lesson('task',true)
   if(width===1440){
     await modal.getByLabel("播放速度").selectOption("2")
     await modal.getByRole('checkbox',{name:/分步看/}).check()
     await row.first().click()
     await chapter(0)
     await button('继续下一步').waitFor({timeout:7200})
     assert(await player.evaluate(v=>v.paused&&v.currentTime>1&&v.playbackRate===2))
     await button('继续下一步').click()
     await chapter(1)
     await button('暂停演示').click()
     assert(await player.evaluate(v=>v.paused))
     await button("上一步").click()
     await chapter(0)
     await button("下一步").click()
     await chapter(1)
     await button("全屏观看").click()
     await button("退出全屏").click()
     await p.waitForFunction(()=>!document.fullscreenElement)
   }
   await close("agent",true)
   assert.equal(await input.inputValue(),draft)
   assert.equal(p.url(),startURL)
   await open('agent').click()
   await chapter(0)
   await close('agent')
   await btn('查看方案').click()
   await btn('确认执行').waitFor()
   await open('task').click()
   await chapter(0)
   assert.equal(await button('执行与下载').getAttribute("aria-pressed"),"true")
   await close("task")
   await go("canvas")
   for(const k of ['graph','storyboard','library','film']){
     if(k!=='graph')await btn(cases[k][0],p.locator(".cc-workspace-modes")).click()
     await lesson(k)
     await close(k)
   }
   await go("video&videoMode=code")
   await p.locator('#cv-prompt').fill('两镜头的咖啡短片')
   // Force the first request to fail before this clip can enter the media cache.
   if(width===1440){
     await p.route('**/assets/motion-*.mp4',route=>route.fulfill({status:503,body:'Offline'}))
     await open('motion').click()
     await modal.getByText(/暂时无法播放/).waitFor()
     await row.nth(2).click()
     assert.equal(await row.nth(2).getAttribute("aria-current"),"step")
     await p.unroute('**/assets/motion-*.mp4')
     await button('重新加载视频').click()
     await chapter(0)
     await button('关闭演示').click()
     await modal.waitFor({state:'detached'})
   }
   await lesson('motion')
   await lesson('custom',true)
   await lesson('source',true)
   await close('motion')
   assert.equal(await p.locator('#cv-prompt').inputValue(),'两镜头的咖啡短片')
   await btn("分镜剪辑").click()
   await p.locator(".mv-start").waitFor()
   await open('motion').click()
   await chapter(0)
   await close('motion')
   await btn('逐镜自定义').click()
   await p.getByLabel('片名',{exact:true}).fill('保留标题')
   await open('custom').click()
   await chapter(0)
   assert.equal(await button("逐镜自定义").getAttribute("aria-pressed"),"true")
   await close('custom')
   assert.equal(await p.getByLabel('片名',{exact:true}).inputValue(),'保留标题')
   await p.getByRole('spinbutton',{name:'镜头数量',exact:true}).fill("2")
   await btn('创建 2 个镜头').click()
   await p.locator('.mv-head').waitFor()
   await open('motion').click()
   await chapter(0)
   await close('motion')
   assert.match(await p.locator('.mv-head').innerText(),/保留标题/)
   assert.equal(media.size,Object.keys(cases).length)
   assert.deepEqual(posts,[]);assert.deepEqual(errors,[])
   console.log('Lesson playback, chapters, navigation and draft safety PASS',width,media.size)
 }catch(e){await t.snap('lesson-fail');throw e}
 finally{await p.close()}
}

run(async b=>{
 for(const w of [1440,390,320])await check(b,w)
})
