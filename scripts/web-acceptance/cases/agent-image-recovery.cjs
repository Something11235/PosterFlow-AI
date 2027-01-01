// Only the in-process ledger, no paid models. Lose a reply while the task is running.
const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
const {openPanel}=require("./agent-toolbar.cjs")
run(async browser=>{
  const t=await setup(browser,1280),{p,btn,calls}=t
  p.setDefaultTimeout(10500)
  const compose=p.locator("#pa-goal:enabled")
  const send=async text=>{await compose.fill(text);await compose.press("Enter")}
  const posts=()=>calls.filter(c=>c.headers["x-posterflow-agent"]&&c.method==="POST")
  const goAuto=async()=>{
    const panel=await openPanel(p,"执行权限")
    await btn("完全访问",panel).click()
    await panel.waitFor({state:"hidden"})
  }
  async function waitMedia(text){
    const submitted=p.waitForResponse(r=>r.url().endsWith("/generations")&&r.request().method()==="POST")
    await send("帮我画一张绿叶的照片 "+text)
    const response=await submitted
    assert.equal((await response.json()).status,"processing")
    return response.request().postDataJSON().request_id
  }
  try{
    await t.go("agent")
    await product(p)
    await compose.waitFor()
    await goAuto()
    const first=await waitMedia("TEST_WAIT")
    await p.locator(".pa-art-wait").waitFor()
    await p.reload()
    await p.locator(".pa-art-files img").first().waitFor({timeout:16000})
    assert.equal(posts().length,1)
    assert(calls.some(c=>c.method==="GET"&&c.path.endsWith(first)),"reload looks up the original ID")
    await goAuto()
    const second=await waitMedia("TEST_WAIT 再画一张")
    await btn("停止生成").click()
    await btn("查询原图").waitFor()
    assert.equal(posts().length,2)
    await btn("查询原图").click()
    await p.locator(".pa-art-files img").nth(1).waitFor({timeout:16000})
    assert.equal(posts().length,2)
    assert(calls.some(c=>c.method==="GET"&&c.path.endsWith(second)),"manual recovery looks up the original ID")
    await send("画一张水彩落叶 TEST_NO_FUNDS")
    const failed=p.locator(".pa-art-result").last()
    await failed.getByText(/不足/).waitFor()
    assert.equal(await failed.locator("img").count(),0)
    assert.equal(await failed.getByText("查询原图").count(),0)
    assert.equal(posts().length,3)
    await p.reload()
    await p.locator(".pa-art-files img").nth(1).waitFor()
    assert.equal(posts().length,3)
    console.log("OK reload, pause, lookup-only, unrecoverable failure")
  }catch(e){
    console.log("FAILED",calls.slice(-11).map(c=>c.method+" "+c.path),(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-690))
    await t.snap("recovery-error")
    throw e
  }finally{await p.close()}
})
