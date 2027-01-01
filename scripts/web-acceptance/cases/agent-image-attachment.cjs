const {run,setup,assert,fs}=require("./paid.cjs")
const {product}=require("./agent.cjs")
const {openPanel}=require("./agent-toolbar.cjs")
run(async browser=>{
 for(const width of [1440,390]){
  const t=await setup(browser,width),{p,btn,calls}=t
  p.setDefaultTimeout(7500)
  const input=p.locator("#pa-goal:enabled")
  const sent=()=>calls.filter(c=>c.method==="POST"&&c.headers["x-posterflow-agent"])
  const chats=()=>calls.filter(c=>c.path==="/api/chat/messages")
  try{
   await t.go("agent")
   await product(p)
   await input.waitFor()
   await p.locator("#pa-chat-cost").filter({hasText:/Token/}).first().waitFor()
   if(width===390){
    const panel=await openPanel(p,"执行权限")
    await btn("完全访问",panel).click()
    await panel.waitFor({state:"hidden"})
   }
   const data=fs.readFileSync(__dirname+"/samples/product.png").toString("base64")
   await input.evaluate((el,raw)=>{
    const dt=new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(raw),v=>v.charCodeAt(0))],"例图.png",{type:"image/png"}))
    el.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:dt}))
   },data)
   await btn("移除第 1 张图片").waitFor()
   const brief="把背景换成白色，保持主体不变"
   await input.fill(brief)
   await input.press("Enter")
   const sheet=p.getByRole("dialog",{name:"选用生图参考图"})
   await sheet.waitFor()
   await sheet.getByRole("checkbox").uncheck()
   assert.ok(await btn("用作参考图",sheet).isDisabled())
   await btn("取消",sheet).click()
   assert.equal(await input.inputValue(),brief)
   await btn("移除第 1 张图片").waitFor()
   await input.press("Enter")
   await btn("用作参考图",sheet).click()
   await btn("移除 对话附图-1.jpg").waitFor()
   assert.equal(await btn("移除第 1 张图片").count(),0)
   assert.equal(await input.inputValue(),brief)
   assert.equal(sent().length+chats().length,0)
   await input.press("Enter")
   if(width===1440){
    await btn("确认生成").waitFor()
    assert.equal(sent().length,0)
    await btn("确认生成").click()
   }
   await p.locator(".pa-art-files img").waitFor()
   assert.equal(sent().length,1)
   assert.equal(chats().length,0)
   assert.equal(sent()[0].body.reference_storage_paths.length,1)
   assert.ok(!JSON.stringify(sent()[0].body).includes("data:image"))
   await p.reload()
   await p.locator(".pa-art-files img").waitFor()
   assert.equal(sent().length,1)
   await t.snap("image-reference")
   console.log("OK paste, choose, reference, restore",width)
  }catch(e){
   console.log("FAILED",width,"sent",sent().length,"chat",chats().length,(await p.locator(".pa-create").innerText().catch(()=>"")).slice(-540))
   await t.snap("image-reference-error")
   throw e
  }finally{await p.close()}
 }
})
