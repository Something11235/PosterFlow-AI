const {run,create,assert,fail}=require('./agent.cjs')
run(async b=>{
 const t=await create(b,390),{p,go,btn}=t
 try{
  await go("agent")
  const input=p.locator("#pa-goal")
  await input.fill("第一份文案")
  await btn("查看方案").click()
  await btn("新建任务").waitFor()
  // Deliver a real drop in the first DOM mutation, before the IndexedDB read resolves.
  await p.evaluate(()=>{
   const observer=new MutationObserver(()=>{
    const field=document.querySelector("#pa-goal")
    if(!field)return
    observer.disconnect()
    const dt=new DataTransfer()
    dt.items.add(new File(["第一份"],"资料.txt",{type:"text/plain"}))
    dt.items.add(new File(["第二份"],"资料.txt",{type:"text/plain"}))
    window.droppedBeforeReady=field.disabled
    field.closest(".pa-compose").dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}))
   })
   observer.observe(document.body,{subtree:true,childList:true})
  })
  await btn("新建任务").click()
  await input.waitFor()
  assert.equal(await p.evaluate(()=>window.droppedBeforeReady),true)
  await btn("移除 资料.txt").waitFor({timeout:4500})
  await btn("移除 资料 (2).txt").waitFor({timeout:4500})
  assert.equal(await input.inputValue(),"")
  await input.fill("还有一句需要保留")
  await btn("我的任务").click()
  await btn("返回").click()
  await btn("移除 资料 (2).txt").waitFor({timeout:4500})
  assert.equal(await input.inputValue(),"还有一句需要保留")
  await btn("查看方案").click()
  await btn("新建任务").click()
  await p.locator("#pa-goal:enabled").waitFor()
  assert.equal(await input.inputValue(),"")
  assert.equal(await p.locator(".pa-chips").count(),0)
  assert.deepEqual(t.posts,[]);assert.deepEqual(t.errors,[])
  console.log("ok new task, early drop, duplicates, draft, clean next task")
 }catch(e){await fail(t,e,"18-draft-fail")}
})
