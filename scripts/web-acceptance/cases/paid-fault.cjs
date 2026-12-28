const {run,setup,data,waitDone,fail,start,approve,config,assert,verifyTask}=require('./paid.cjs')
async function until(p,name){
  await p.waitForFunction(name=>document.querySelector('.pa-heading small')?.innerText.includes(name),name,{timeout:12000})
}
async function closeStep(t,tool){
 const {p}=t
 await p.locator('[data-tool="'+tool+'"] summary').first().click()
}
async function refused(t,key,expected){
 const {p,btn,calls}=t
 await start(t,'先撰写文稿，再整理 AI 文稿 TEST_'+key)
 await config(t,'write')
 await approve(t,'1')
 await until(p,'有步骤未完成')
 const first=await data(p)
 assert.equal(first.spent,0)
 const text=first.steps.at(-1)
 assert(text.error.includes(expected),text.error)
 assert.equal(text.receipt.status,"failed")
 assert(first.steps[0].outputs[0].size>0)
 assert.equal(calls.filter(r=>r.path==='/api/chat/messages').length,1)
 await p.reload()
 await btn('继续执行').click()
 await p.waitForFunction(()=>document.body.innerText.includes('原请求已明确失败'))
 assert.equal(calls.filter(r=>r.path==='/api/chat/messages').length,1)
 await btn('调整步骤与授权').click()
 await btn('确认执行').waitFor()
 const next=await data(p)
 assert.equal(next.steps[0].outputs[0].hash,first.steps[0].outputs[0].hash)
 assert.notEqual(next.steps.at(-1).rid,text.rid)
}
const jobs={
 async pauseModel(t){await refused(t,'PAUSED','暂停')},
 async empty(t){await refused(t,'NO_FUNDS','余额')},
 async expired(t){await refused(t,'EXPIRED','失效')},
 async over(t){
  const {btn,p}=t
  await start(t,'文字配音 TEST_APPROVAL')
  await config(t,'voice','0.5',null,step=>step.getByLabel('朗读原文').fill("TEST_APPROVAL"))
  await approve(t,'0.5')
  await until(p,'正在核对原单')
  const first=await data(p)
  assert.equal(first.spent,0)
  assert.equal(first.steps.at(-1).approval,6000)
  await p.reload()
  const yes=btn('同意原单增加 0.1 积分授权')
  await yes.waitFor()
  await yes.scrollIntoViewIfNeeded()
  await t.snap('18-over')
  await yes.click()
  await btn('核对原单并继续').click()
  await until(p,'交付完成')
  const task=await verifyTask(t)
  assert.equal(task.spent,6000)
  assert.equal(task.policy.budget,6000)
  assert.equal(first.steps.at(-1).rid,task.steps.at(-1).rid)
 },
 async budget(t){
  const {p,btn}=t
  await start(t,'AI 文稿与 AI 方案')
  await config(t,'write')
  await config(t,'plan')
  await approve(t,'1')
  await until(p,'有步骤未完成')
  const first=await data(p)
  assert.equal(first.spent,123)
  assert.equal(t.calls.filter(c=>c.path==='/api/chat/messages').length,1)
  assert(first.steps.find(s=>s.tool==='write').outputs.length)
  await btn('调整步骤与授权').click()
  await approve(t,'2')
  const next=await verifyTask(t)
  assert.equal(next.spent,246)
  assert.equal(next.version,2)
  assert.equal(next.steps[1].rid,first.steps[1].rid)
  assert.equal(next.steps[1].outputs[0].hash,first.steps[1].outputs[0].hash)
 },
 async interrupted(t){
  const {p,btn}=t
  let send=0
  await p.route('**/api/chat/messages',async route=>{
    ++send
    const r=await route.fetch()
    assert.equal(r.status(),200)
    await route.abort()
  })
  await start(t,"AI 文稿")
  await config(t,'write')
  await approve(t,'1')
  await until(p,'有步骤未完成')
  const interrupted=await data(p)
  const rid=interrupted.steps.at(-1).rid
  assert.equal(interrupted.spent,123)
  await p.reload()
  await btn('继续执行').click()
  await until(p,'交付完成')
  const next=await waitDone(t,13000)
  assert.equal(send,1)
  assert.equal(t.calls.filter(c=>c.path==='/api/chat/requests/'+rid).length,1)
  assert.equal(next.spent,123)
  assert.equal(next.steps.at(-1).rid,rid)
 },
 async stopBeforeSend(t){
  const {p,btn}=t
  await start(t,'AI 文稿')
  await config(t,'write')
  const task=await data(p),step=task.steps.find(s=>s.tool==='write')
  let unblock,notify
  const barrier=new Promise(resolve=>{unblock=resolve})
  const held=new Promise(resolve=>{notify=resolve})
  const endpoint=new URL('/api/agent/tasks/'+task.id,p.url()).href
  let once=true
  await p.route(endpoint,async r=>{
    const req=r.request(),event=req.method()==='POST'&&req.postDataJSON()
    if(!once||event.action!=='begin'||event.id!==step.id)return r.fallback()
    once=false
    const response=await r.fetch()
    notify(await response.json())
    await barrier
    await r.fulfill({response})
  })
  await approve(t,'1')
  try{
    const before=await Promise.race([held,p.waitForTimeout(11000).then(()=>null)])
    assert.equal(before?.task.steps.find(s=>s.id===step.id).reserved,10000)
    await btn('停止').click()
  }finally{unblock()}
  await until(p,'已停止')
  const stopped=await data(p)
  assert.equal(stopped.spent,0)
  assert.equal(t.calls.filter(c=>c.path==='/api/chat/messages').length,0)
  const host=await (await p.request.get(endpoint,{headers:{authorization:'Bearer fixture-only'}})).json()
  const stored=host.task.steps.find(s=>s.id===step.id)
  console.log("before dispatch",stored.state,stored.sent,stored.reserved)
  assert.equal(stored.reserved,0)
  assert.equal(stored.sent,false)
  assert.equal(stopped.steps.find(s=>s.id===step.id).dispatched,false)
  await btn('继续执行').click()
  await until(p,'交付完成')
  const next=await verifyTask(t)
  assert.equal(next.steps.at(-1).rid,step.rid)
  assert.equal(next.spent,123)
 },
 async stop(t){
  const {p,btn}=t
  await start(t,'AI 文稿 TEST_WAIT')
  await config(t,'write')
  const done=p.waitForResponse(r=>r.url().endsWith('/api/chat/messages'))
  await approve(t,'1')
  await done
  await btn('停止').click()
  await until(p,'已停止')
  const first=await data(p),rid=first.steps.at(-1).rid
  assert.equal(t.calls.filter(c=>c.path==='/api/chat/requests/'+rid+'/stop').length,1)
  await btn('继续执行').click()
  await until(p,'交付完成')
  const result=await verifyTask(t)
  assert.equal(result.steps.at(-1).rid,rid)
 },
 async web(t){
  const {p}=t
  await start(t,'https://closed.invalid/page')
  await approve(t)
  await until(p,'有步骤未完成')
  const row=await data(p)
  assert(row.error.includes('限制读取'))
  assert.equal(row.steps.flatMap(s=>s.outputs).length,0)
  assert.equal(row.spent,0)
 },
 async phase(t){
  const {p,btn}=t
  await start(t,'用 AI 方案，最多用 1 积分')
  await config(t,'plan')
  await approve(t,'1')
  const first=await verifyTask(t)
  await p.locator('.pa-suggestions input').first().check()
  await btn("加入新方案").click()
  await p.locator('[data-tool="poster"]').waitFor()
  await btn("确认执行").click()
  const second=await verifyTask(t)
  assert.equal(second.version,2)
  assert.equal(second.spent,first.spent)
  assert(second.steps.at(-1).outputs.some(f=>f.kind==='image'))
 },
 async own(t){
  const {p,btn}=t
  await p.addInitScript(()=>{
    sessionStorage.setItem('posterflow.service.v1.17e41026-9cc0-40d6-96d1-98686d9e780a.chat',JSON.stringify({mode:'own_key',key:'',model:'fixture',apiKey:'local-service-fake-only',endpoint:'https://tester.invalid/v1'}))
  })
  await start(t,'AI 文稿')
  await closeStep(t,"write")
  const step=p.locator('[data-tool="write"]')
  await step.getByLabel("计费来源").selectOption("own_key")
  await step.locator('[aria-label$="模型"]').click()
  await p.locator('dialog:modal .mp-option').first().click()
  await step.getByLabel(/允许将/).check()
  await p.getByLabel(/允许列出的自带/).check()
  await btn('确认执行').click()
  const task=await verifyTask(t)
  assert.equal(task.spent,0)
  const request=t.calls.find(c=>c.path==='/api/chat/custom')
  assert(request.headers['x-chat-api-key']==='local-service-fake-only'&&request.headers.accept==='application/json')
  assert(!JSON.stringify(task).includes('local-service-fake-only'))
  assert(!JSON.stringify(t.calls.filter(c=>c.path.startsWith("/api/agent/"))).includes("local-service-fake-only"))
 }
}
run(async b=>{
 let count=0
 for(const [name,job] of Object.entries(jobs)){
  if(process.argv[2]&&!process.argv[2].split(',').includes(name))continue
  const t=await setup(b,name==='over'?390:1440)
  try{
   t.p.setDefaultTimeout(16000)
   await job(t)
   assert.deepEqual(t.errors,[])
   console.log('ok',name)
  }catch(e){
    ++count
    const row=await data(t.p).catch(()=>null)
    console.log('bad',name,e.message.slice(0,215),(await t.p.locator(".pa-error").allTextContents()).join(' '),row?.status,row?.error,row?.steps.at(-1)?.error)
    await t.snap('18-fault-'+name)
  }
  await t.p.close()
 }
 if(count)throw new Error(count+' tests failed')
})
