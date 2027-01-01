const {run,create,assert}=require('./base.cjs')

run(async b=>{
 for(const width of [1440,390,320]){
  const {go,p,btn,chooseTheme,checkTheme,snap,errors,posts}=await create(b,width,null)
  const root='.studio-nav,.studio-phone-dock,.studio-scroll,.studio-image-workspace'
  const check=async(area,bar,active)=>{
   const blocks=await p.locator(root+','+bar).evaluateAll((els,bar)=>els.filter(el=>el.clientWidth&&el.clientHeight).map(el=>{
     const c=getComputedStyle(el)
     const top=el.matches(bar)||el.matches(".studio-nav")&&innerWidth<1024
     return {name:el.className,top,left:el.matches(".studio-nav")&&!top,img:c.backgroundImage,
       shadow:c.boxShadow,color:c.backgroundColor}
   }),bar)
   assert(blocks.length>=(width<1024?4:3),area+' expected a visible header, navigation and body')
   assert(blocks.some(b=>b.top),area+' no toolbar')
   const paint=await p.locator(".studio-app").evaluate(el=>{
     const sheet=getComputedStyle(el,"::before")
     return {art:sheet.backgroundImage,pos:sheet.position,hit:sheet.pointerEvents,w:sheet.width,h:sheet.height,vw:innerWidth,vh:innerHeight}
   })
   assert.equal(paint.art.includes("aurora"),active,area)
   if(active){
     assert.equal(paint.pos,"fixed")
     assert.equal(paint.hit,"none")
     assert(Math.abs(parseFloat(paint.w)-paint.vw)<20&&Math.abs(parseFloat(paint.h)-paint.vh)<20)
   }
   assert(!paint.art.includes("aurora-rim"),area+' the toolbar must not be drawn twice')
   for(const panel of blocks){
     const label=area+' '+panel.name
     assert.equal(panel.img.includes("aurora-rim"),active&&panel.top,label)
     assert(!/aurora-(?!rim)/.test(panel.img),label+' restarted the viewport artwork')
     if(active&&(panel.top||panel.left)){
       assert.notEqual(panel.shadow,'none',label+' missing edge shadow')
       if(panel.left){
         const alpha=Number(panel.color.match(/, ([.\d]+)\)$/)?.[1])
         assert(alpha>.4&&alpha<.8,label+' must be dark but translucent')
       }
     }
   }
  }
  try{
   await go('home')
   await p.locator('.studio-scroll').waitFor()
   await checkTheme('极光主题')
   await check("home",".workspace-topbar",true)
   const picker=btn('切换主题')
   assert.equal(await picker.count(),1)
   await picker.click()
   const menu=p.getByRole('menu',{name:'切换主题'})
   assert.deepEqual(await menu.getByRole('menuitemradio').allTextContents(),['深色主题','浅色主题','极光主题'])
   assert.equal(await menu.locator('[aria-checked=true]').textContent(),'极光主题')
   await p.keyboard.press('ArrowUp')
   assert.equal(await menu.locator(':focus').textContent(),'浅色主题')
   await p.keyboard.press('Escape')
   await menu.waitFor({state:'hidden'})
   assert(await picker.evaluate(e=>document.activeElement===e))
   await checkTheme('极光主题')
   await check("home",".workspace-topbar",true)
   await snap("rim-home")
   await chooseTheme('深色主题')
   await check("home",".workspace-topbar",false)
   await snap("classic-home")
   await chooseTheme('极光主题')
   if(width>=1024){
     const page=p.locator(".studio-app")
     const coordinates=()=>page.evaluate(el=>{
       const c=getComputedStyle(el,"::before")
       return [c.backgroundImage,c.backgroundSize,c.backgroundPosition,c.width,c.height]
     })
     const start=await coordinates()
     const scroller=p.locator('.studio-scroll:visible').first()
     const scroll=await scroller.evaluate(e=>{e.scrollTop=360;return e.scrollTop})
     assert(scroll>0)
     assert.deepEqual(await coordinates(),start)
     await scroller.evaluate(e=>{e.scrollTop=0})
     await btn("折叠侧栏").click()
     await btn("展开侧栏").waitFor()
     assert.deepEqual(await coordinates(),start)
     await snap("rim-home-compact")
     await btn("展开侧栏").click()
   }
   let agentPaint
   for(const [area,bar] of [['agent','.pa-top'],['canvas','.cc-project-bar'],['chat','.ai-chat>header'],['image','.workspace-topbar']]){
    await go(area)
    await p.locator(bar+':visible').first().waitFor()
    await p.evaluate(()=>document.fonts.ready)
    await checkTheme('极光主题')
    await check(area,bar,true)
    const token={agent:[".pa-workspace .pf-tools, .pa-workspace.pf-tools","--pf-blue"],
      canvas:[".cc-workspace","--studio-blue"],image:[".studio-image-workspace","--iw-link"]}[area]
    const accent=()=>p.locator(token[0]).first().evaluate((el,name)=>getComputedStyle(el).getPropertyValue(name).trim(),token[1])
    const auroraBlue=token&&await accent()
    await snap('rim-'+area)
    await chooseTheme('深色主题')
    await check(area,bar,false)
    if(token){
      assert.equal(auroraBlue.toLowerCase(),"#4f8cff",area+" Aurora links must use the brand blue")
      const original={agent:"#9bc4ff",canvas:"#95c7ff",image:"#a9d1ff"}
      assert.equal((await accent()).toLowerCase(),original[area],area+" dark theme must retain its own text color")
    }
    const paint=selector=>p.locator(selector).evaluate(el=>{
      const style=getComputedStyle(el)
      return [style.backgroundImage,style.backgroundColor]
    })
    if(area==='agent'){
      agentPaint=await paint('[data-studio-area=agent] > .studio-scroll')
      assert.match(agentPaint[0],/radial-gradient/)
    }
    if(area==='chat') assert.deepEqual(await paint('[data-studio-area=chat] .ai-chat:visible'),agentPaint)
    await snap('classic-'+area)
    await chooseTheme('极光主题')
   }
   assert.deepEqual(posts,[])
   assert.deepEqual(errors,[])
   console.log('Aurora / original and overview PASS',width)
  }finally{await p.close()}
 }
})
