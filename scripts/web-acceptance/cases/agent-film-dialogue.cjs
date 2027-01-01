const {run,setup,assert}=require("./paid.cjs")
const {product}=require("./agent.cjs")
const {openPanel}=require("./agent-toolbar.cjs")
run(async b=>{
 const auto=process.argv.includes("auto")
 const t=await setup(b,process.argv.includes("mobile")?390:1440),{go,p,btn,calls}=t
 const sent=()=>calls.filter(r=>r.headers["x-posterflow-agent"]&&r.method==="POST")
 const input=p.locator("#pa-goal")
 p.setDefaultTimeout(10500)
 try{
  await go("agent")
  await product(p)
  await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
  if(auto){
    const panel=await openPanel(p,"执行权限")
    await btn("完全访问",panel).click()
    await panel.waitFor({state:"hidden"})
  }
  await input.fill("帮我制作一条10秒的海边短片，2镜，16:9，帆船和落日")
  await input.press("Enter")
  if(!auto){
    await btn("确认生成").waitFor()
    assert.equal(sent().length,0)
    await btn("确认生成").click()
    const proceed=btn("确认继续制作")
    await proceed.waitFor({timeout:19400})
    assert.match((await p.locator(".pa-preview").innerText()),/红日|启航/)
    assert.equal(sent().length,1)
    await t.snap("film-check")
    await p.reload()
    await proceed.waitFor()
    assert.equal(sent().length,1)
    await proceed.evaluate(x=>{x.click();x.click()})
  }
  const card=p.locator(".pa-work-result")
  await card.locator("[data-complete]").waitFor({timeout:85000})
  await card.locator("video").first().waitFor()
  assert.equal(sent().length,5)
  assert.equal(new Set(sent().map(c=>c.body.request_id)).size,5)
  assert.equal(sent().filter(c=>c.path==="/api/chat/messages").length,1)
  assert.equal(await input.count(),1)
  assert(!await p.locator(".pa-heading").count())
  await t.snap("film-finished")
  await p.reload()
  await card.locator("video").first().waitFor()
  assert.equal(sent().length,5)
  assert.deepEqual(t.errors,[])
  console.log("OK in-chat film, one script, two images, two videos, timeline. Auto",auto)
 }catch(e){
  console.log("ERROR",sent().map(c=>c.path),(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-780))
  await t.snap("film-failure")
  throw e
 }finally{await p.close()}
})
