const {create,run,assert}=require("./base.cjs")
run(async b=>{
 for(const width of [1440,390,320]){
  const {go,p,btn,snap,errors,posts}=await create(b,width)
  const companion=btn("AI娘专区"), style=btn("风格化提示词专区")
  async function check(a,b){
    await companion.waitFor()
    assert.equal(await companion.getAttribute("aria-expanded"),String(a))
    assert.equal(await style.getAttribute("aria-expanded"),String(b))
    assert.equal(await p.getByLabel("选择AI娘",{exact:true}).isVisible(),a)
    assert.equal(await p.getByLabel("风格提示词",{exact:true}).isVisible(),b)
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  try{
    await go("materials")
    await check(true,true)
    await companion.click();await check(false,true)
    await go("home");await go("materials");await check(false,true)
    await p.getByLabel("风格提示词",{exact:true}).fill("尚未保存的提示词")
    await style.focus();await p.keyboard.press("Space");await check(false,false)
    await style.click();await check(false,true)
    assert.equal(await p.getByLabel("风格提示词",{exact:true}).inputValue(),"尚未保存的提示词")
    await style.click();await go("materials");await check(false,false)
    await snap("materials-collapsed")
    assert.equal(await p.locator(".material-zone-body img").count(),0)
    await companion.click();await go("materials");await check(true,false)
    await style.click();await go("materials");await check(true,true)
    assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
    console.log("material fold PASS",width)
  }catch(e){await snap("fold-fail");throw e}finally{await p.close()}
 }
})
