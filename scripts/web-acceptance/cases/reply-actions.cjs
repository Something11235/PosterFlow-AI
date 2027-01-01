const {run,setup,assert}=require('./paid.cjs')
const {download}=require('./agent.cjs')
const {root}=require('./base.cjs')
async function messages(b,width,mode){
 const t=await setup(b,width),{go,p,btn,snap,calls,errors}=t
 p.setDefaultTimeout(7600)
 try{
   const subject='帮我把这段故事讲得简短一些'
   await p.addInitScript(({subject})=>{
     if(window.top!==window.self)return
     const threads=[{id:crypto.randomUUID(),turns:[
       {rid:crypto.randomUUID(),model:"fixture",text:subject,reply:"夜空落下一颗星，星鲸把它送回了天上。",format:"chat",charge:0.01},
       {rid:crypto.randomUUID(),model:"fixture",text:"标题也来一个吧",reply:"星鲸的夜航",format:"chat"}
     ]},{id:crypto.randomUUID(),turns:[{rid:crypto.randomUUID(),model:"fixture",text:"另一段对话",reply:"别把我导出"}]}]
     for(const key of ["posterflow.chat.v1:","posterflow.agent-chat.v1:"])localStorage.setItem(key+window.__tester,JSON.stringify(threads))
   },{subject})
   await go(mode)
   const history=()=>btn("历史记录")
   const panel=p.locator('aside[aria-label="对话历史记录"]')
   if(mode==="agent"){
     await history().click()
     await panel.getByText(subject,{exact:true}).first().click()
   }
   const row=p.locator('.chat-log article').first()
   await row.getByText(/夜空落下一颗星/).waitFor()
   await btn('复制全文',row).waitFor()
   assert.equal(await p.locator('.chat-log [aria-label="下载格式"]').count(),0)
   assert.equal(await p.getByRole('button',{name:'下载文件',exact:true}).count(),0)
   assert.equal(await btn('复制全文',p.locator('.chat-log')).count(),2)
   await snap("reply-actions-"+mode)
   await history().click()
   await btn("导出",panel).click()
   await panel.getByRole('checkbox').first().check()
   await download(p,btn("导出所选 (1)",panel),"history-"+mode+"-"+width+".zip")
   assert.deepEqual(calls.filter(c=>c.method==='POST'&&c.path!=='/api/auth/session').map(c=>c.path),[])
   assert.deepEqual(errors,[])
   console.log('PASS plain replies and history',width,mode)
 }catch(e){await snap('reply-error-'+mode);throw e}finally{await p.close()}
}

async function lateAnnouncement(b,w,fail=false){
 const p=await b.newPage({viewport:{width:w,height:820},isMobile:w<500,hasTouch:w<500})
 p.setDefaultTimeout(8500)
 let allowNews,allowPlayer,notified
 const news=new Promise(ok=>allowNews=ok),player=new Promise(ok=>allowPlayer=ok),read=new Promise(ok=>notified=ok)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{
   if(window.top!==window.self)return
   localStorage.setItem('posterflow.usage-notice.accepted','2026-11-29.1')
   localStorage.setItem('posterflow_agent_guide_seen:guest','seen')
   delete Navigator.prototype.serviceWorker
 })
 await p.route("**/*",async route=>{
    const req=route.request(),u=new URL(req.url())
    if(u.origin!==root||req.method()!=="GET")return route.abort()
    if(u.pathname.startsWith('/_vercel'))return route.fulfill({contentType:'application/javascript',body:''})
    if(u.pathname==="/api/announcements/popups"){
      await news
      await route.fulfill({json:{announcements:[{id:"test-announcement",title:"迟到公告",content:"本机验收",is_popup:true}]}})
      notified()
      return
    }
    if(/TutorialDialog-.*\.js$/.test(u.pathname)){
      await player
      if(fail)return route.abort()
    }
    return route.continue()
 })
 try{
   await p.goto(root+'/?area=agent',{waitUntil:'domcontentloaded'})
   const open=p.locator('[data-tutorial=agent]'),ad=p.locator('#popup-announcement-title')
   await open.click()
   await open.and(p.locator('[aria-busy=true]')).waitFor()
   allowNews();await read
   await p.waitForTimeout(300)
   assert.equal(await ad.count(),0,"announcement preempted requested lesson")
   allowPlayer()
   if(fail){
     await p.locator('[data-tutorial=agent]').filter({hasText:'重试'}).waitFor()
   }else{
     const lesson=p.locator("dialog.pf-lesson[open]")
     await lesson.waitFor()
     assert.equal(await ad.count(),0)
     await lesson.getByRole('button',{name:"返回操作",exact:true}).click()
   }
   await ad.waitFor()
   await p.getByRole("button",{name:"暂时关闭公告",exact:true}).click()
   assert.deepEqual(errors,[])
   console.log("PASS queued notice",w,fail?"import error":"closed")
 }finally{allowNews();allowPlayer();await p.close()}
}
run(async b=>{
  const cases=process.argv.slice(2)
  if(cases.includes("notices")){await lateAnnouncement(b,1440);await lateAnnouncement(b,390);await lateAnnouncement(b,390,true)}
  if(cases.includes("responses"))for(const w of [1440,390])for(const mode of ["chat","agent"])await messages(b,w,mode)
})
