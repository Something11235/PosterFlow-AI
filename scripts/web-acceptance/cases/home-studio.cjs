const {run,create,assert,start,waitDone}=require('./agent.cjs')
const {six}=require('./board.cjs')
run(async b=>{
 for(const width of [1440,820,390,320]){
 const t=await create(b,width,null),{go,p,btn,chooseTheme,checkTheme,snap,errors,posts}=t
 const bg=()=>p.locator(".studio-app").evaluate(el=>getComputedStyle(el,"::before").backgroundImage)
 const check=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
 try{
   await go("home")
   await checkTheme('极光主题')
   assert.match(await bg(),/aurora/)
   if(width===820){
     await btn("创作").click()
     await p.locator(".studio-phone-links button[data-area=agent]").click()
     await p.waitForURL(/area=agent/)
     assert.ok((await p.locator(".studio-nav").boundingBox()).height<100)
     await go("home")
   }
   await p.locator(".studio-agent-feature").click({position:{x:12,y:12}})
   await p.locator("#pa-goal:enabled").waitFor()
   await checkTheme('极光主题')
   if(width>=1024){
     const clear=await p.locator(".studio-nav-divider .pf-task-top").evaluate(task=>{
       const sample=task.cloneNode(true)
       sample.setAttribute("aria-hidden","true")
       task.after(sample)
       task.hidden=true
       task.style.display="none"
       const badge=sample.querySelector("b")||sample.appendChild(document.createElement("b"))
       try{
         return [["new","NEW"],["running","99+"],["pending","!"]].every(([mark,text])=>{
           sample.dataset.mark=mark
           badge.textContent=text
           const r=sample.getBoundingClientRect(),box=badge.getBoundingClientRect()
           return box.right<=r.right&&box.bottom<sample.querySelector("strong").getBoundingClientRect().top&&
             r.right<=sample.nextElementSibling.getBoundingClientRect().left&&sample.scrollWidth<=sample.clientWidth+1
         })
       }finally{sample.remove();task.hidden=false;task.style.removeProperty("display")}
     })
     assert(clear,"Task badges should not touch adjacent controls or the title")
   }
   await check()
   await snap('aurora')
   assert.match(await bg(),/aurora/)
   await chooseTheme('深色主题')
   assert.equal(await bg(),"none")
   await snap("classic")
   await go("agent")
   await checkTheme('深色主题')
   assert.equal(await bg(),"none")
   await chooseTheme('浅色主题')
   await p.reload()
   await checkTheme('浅色主题')
   assert.doesNotMatch(await bg(),/aurora/)
   await chooseTheme('深色主题')
   await chooseTheme('极光主题')
   await go("materials")
   await checkTheme('极光主题')
   assert.match(await bg(),/aurora/)
   await six(t)
   await go("image");await go("image")
   await start(t,"给「澄音 H1」写一份产品提案，只写提纲")
   await btn("确认执行").click()
   await waitDone(t,20000)
   await go("home")
   const recent=p.locator(".pf-recent")
   await recent.locator('[data-kind=agent]').waitFor()
   await recent.locator('[data-kind=canvas]').first().waitFor()
   await check();await snap("new-overview")
   await recent.evaluate(e=>e.scrollIntoView({block:"center"}))
   await snap("new-recent")
   await btn("隐藏最近创作").click()
   await p.locator(".studio-agent-open").click()
   await p.waitForURL(/area=agent/)
   await go("home")
   await btn("显示最近创作").click()
   await recent.locator('[data-kind=agent]').click()
   await p.locator(".pa-heading").waitFor()
   assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
   console.log("overview PASS",width)
 }catch(e){await snap("overview-fail");throw e}finally{await p.close()}
 }
})
