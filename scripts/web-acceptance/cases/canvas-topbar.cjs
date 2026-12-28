const {run,create,assert}=require('./base.cjs')
run(async b=>{
 const t=await create(b,1440,'dark'),{p,go,btn,errors,posts}=t
 const widths=[320,344,360,370,371,375,390,412,428,440,442,465,520,600,603,660,725,768,820,920,940,942,960,980,1000,1023,1024,1100,1160,1170,1176,1180,1184,1190,1200,1230,1280,1330,1366,1408,1414,1416,1420,1440,1456,1460,1472,1480,1500,1512,1536,1600,1800,1920]
 try{
  await go('canvas')
  await p.locator('.cc-project-bar').waitFor()
  await p.evaluate(()=>document.fonts.ready)
  const failures=[]
  async function check(width){
   await p.setViewportSize({width,height:width>1023?956:844})
   const stats=await p.locator('.cc-project-bar').evaluate(async el=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    const r=el.getBoundingClientRect()
    const visible=[...el.querySelectorAll('button,.cc-heading h1,.cc-saved')].filter(e=>e.clientHeight&&e.clientWidth)
    const rects=visible.map(e=>e.getBoundingClientRect())
    const id=i=>visible[i].getAttribute('aria-label')||visible[i].innerText.slice(0,16)
    const bad=[]
    for(const [i,a] of rects.entries()){
     if(a.right>r.right+1||a.left<r.left-1||a.bottom>r.bottom+1||a.top<r.top-1) bad.push(id(i)+' clipped')
     for(let j=i+1;j<rects.length;j++){
       const o=rects[j]
       if(Math.min(a.bottom,o.bottom)-Math.max(a.top,o.top)>1&&Math.min(a.right,o.right)-Math.max(a.left,o.left)>1)bad.push(id(i)+' / '+id(j))
     }
    }
    return {space:el.clientWidth,over:el.scrollWidth-el.clientWidth,right:Math.floor(r.right-Math.max(...rects.map(a=>a.right))),bad}
   })
   if(stats.bad.length||stats.over>1||stats.right<2)failures.push({width,...stats})
  }
  for(const width of widths)await check(width)
  await btn('折叠侧栏').click()
  await p.locator('.studio-nav.is-collapsed').waitFor()
  await p.waitForTimeout(320)
  for(const width of widths.filter(w=>w>=1024))await check(width)
  console.log('canvas toolbar',widths.length,widths.filter(w=>w>=1024).length,JSON.stringify(failures))
  assert.equal(failures.length,0)
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
 }finally{await p.close()}
})
