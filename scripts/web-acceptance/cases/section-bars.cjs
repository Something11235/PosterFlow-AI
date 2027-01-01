const {run,setup,assert,fail}=require("./paid.cjs")
run(async browser=>{
 for(const width of [1440,390,320]){
  const t=await setup(browser,width),{p,go,btn}=t
  p.setDefaultTimeout(4900)
  try{
   for (const area of ["agent","chat","3d","game","canvas","community","tavern"]){
    console.log(width,area)
    await go(area)
    const handle=p.locator(".pf-section-handle:visible").first()
    await handle.waitFor()
    await p.addLocatorHandler(p.locator("dialog[open] .cc-tour-skip").first(),async target=>target.click(),{times:1})
    if (await p.locator('dialog[open]:not(.cc-tour)').count())await p.keyboard.press('Escape')
    const parent=handle.locator("..")
    const before=await parent.boundingBox()
    if(area==="agent")assert.ok(before.height<=60,"Agent header height "+before.height)
    const overlap=await handle.evaluate(h=>{
     const r=h.getBoundingClientRect()
     return Array.from(h.parentElement.querySelectorAll("button,input,select,a")).filter(n=>{
      if(n===h||!n.offsetWidth)return false
      const b=n.getBoundingClientRect()
      return r.right>b.left+1&&r.left+1<b.right&&r.top+1<b.bottom&&r.bottom>b.top+1
     }).map(n=>n.textContent.trim().slice(0,20)||n.title)
    })
    assert.deepEqual(overlap,[],area+" 折叠按钮与工具重叠 "+overlap.join("/"))
    if(area==="agent")await t.snap("section-"+width)
    if(area==="agent")await p.locator("#pa-goal").fill("保留草稿")
    await handle.click()
    assert.equal(await handle.getAttribute("aria-expanded"),"false")
    assert((await parent.boundingBox()).height<before.height,area+" 未缩短")
    assert.equal(await parent.locator("button:visible").count(),1)
    if(area==="agent"){
     assert.equal(await p.locator("#pa-goal").inputValue(),"保留草稿")
     await t.snap("section-small-"+width)
     await go(area)
     await btn("展开顶栏").waitFor()
    }
    await handle.click()
    assert.equal(await handle.getAttribute("aria-expanded"),"true")
    assert((await parent.boundingBox()).height>=before.height-2)
   }
   assert.deepEqual(t.errors,[])
  }catch(e){await fail(t,e,'section-failure-'+width)}
  finally{await p.close()}
 }
})
