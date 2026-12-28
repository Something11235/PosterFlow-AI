const {run,create,assert,fs,download,start,waitDone,fail,output,data}=require('./agent.cjs')
async function add(t,tool,action){
 const {p,btn}=t
 await btn("添加制作步骤").click()
 await p.getByLabel("搜索制作工具").fill(tool)
 await p.locator('[data-add-tool="'+tool+'"]').click()
 const step=p.locator('[data-tool="'+tool+'"]').last()
 await step.waitFor()
 if(action){
   await step.locator("summary").first().click()
   await action(step)
   await step.locator("summary").first().click()
 }
}
async function check(t,name){
 const {p,btn,snap}=t
 await btn('确认执行').click()
 const row=await waitDone(t,135000)
 const files=row.steps.flatMap(s=>s.outputs)
 assert(row.spent===0&&files.length>=row.steps.length&&files.every(f=>f.size>0))
 const real=await p.evaluate(async files=>{
   const read=req=>new Promise((yes,no)=>{req.onsuccess=()=>yes(req.result);req.onerror=()=>no(req.error)})
   const db=await read(indexedDB.open("posterflow-creative-records"))
   try{for(const file of files){
     const record=await read(db.transaction('records').objectStore('records').get(["guest","agent-file",file.id]))
     if(!record||record.hash!==file.hash||record.blob.size!==file.size)return false
   }}finally{db.close()}
   return true
 },files)
 assert(real)
 await snap('18-'+name)
 assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[])
 console.log('ok',name,row.id,row.steps.map(s=>s.tool).join(','),files.length)
 return row
}
async function manual(t){
 const {p,btn}=t
 await start(t,'为「澄音 H1」做一份文稿，6 秒。')
 await add(t,'story')
 await add(t,'shot',async s=>{await s.getByLabel("镜头编号").fill('3');await s.getByLabel("本步补充要求").fill('改成暖红色')})
 await add(t,'spatial',async s=>{await s.getByLabel("镜头编号").fill('2')})
 await add(t,'inspect')
 await add(t,'captions')
 await add(t,'cover')
 await add(t,'render',async s=>{await s.getByLabel("输出规格").selectOption('720')})
 await add(t,'package')
 await t.snap('18-manual-plan')
 const task=await check(t,"manual")
 const base=await output(p,task,'story','motion'),next=await output(p,task,'shot','motion'),end=await output(p,task,'spatial','motion')
 assert.notDeepEqual(base.shots[base.order[2]],next.shots[next.order[2]])
 assert.deepEqual(next.shots[next.order[2]],end.shots[end.order[2]])
 assert.equal(end.shots[end.order[1]].engine,'spatial')
 assert((await output(p,task,'render','report')).check.frames===180)
 await p.locator('.pa-records>summary').click()
 await download(p,btn('下载 Agent 工程包'),'18-manual.pfagent.zip')
}
async function remaining(t){
 const {p,btn,go}=t
 await start(t,'为「澄音」做 6 秒程序配乐和小游戏，准备发布草稿')
 await add(t,'repair')
 await add(t,'slides')
 const first=await check(t,'remaining')
 const report=await output(p,first,'repair','report')
 assert(!report.final.error)
 await go('materials')
 await p.getByText(/我的资产 · 跨项目/).click()
 await btn('添加资产').click();await p.getByLabel("新资产类型").selectOption("scene")
 await p.getByLabel("新资产名称").fill("车站")
 await p.getByLabel("添加个人资产图片").setInputFiles(__dirname+"/samples/product.png")
 await p.getByText(/已存入/).waitFor()
 await go('image')
 await p.locator('#prompt').fill("明亮晨光与车站蓝色顶棚")
 const recipe=p.locator('.pf-recipes:visible')
 await recipe.locator('summary').click()
 await p.getByLabel('配方名称').fill('车站光线')
 await btn('保存当前配方').click()
 await btn('预览套用').waitFor()
 await go('agent')
 await p.locator('.pa-pickers summary').filter({hasText:'我的资产'}).click()
 await btn("引用",p.locator('.pa-pickers')).click()
 await p.locator(".pa-chips button").first().waitFor()
 await p.locator('.pa-pickers summary').filter({hasText:'作品与配方'}).click()
 await btn("车站光线").click()
 await p.locator(".pa-chips button").nth(1).waitFor()
 await p.locator('#pa-goal').fill('为「澄音」做海报和发布草稿')
 await btn('查看方案').click()
 const second=await check(t,'library')
 const manifest=await output(p,second,'library','manifest')
 assert.equal(manifest[0].version,1)
 const brief=await output(p,second,'brief','brief')
 assert(JSON.stringify(brief).includes('车站蓝色顶棚'))
}
async function presets(t){
 for(const [name,kind] of [['产品提案','slides'],['互动作品','scene']]){
  const {go,btn,p}=t
  await go('agent');await btn(name,p.locator('.pa-samples')).click();await btn('查看方案').click()
  if(kind==='scene')await add(t,'repair')
  const row=await check(t,'preset-'+kind)
  assert(!row.assets.length&&row.steps.some(s=>s.tool===kind))
 }
}
run(async b=>{
 let failed=0
 for(const [fn,width] of [[remaining,1440],[manual,1440],[presets,1440],[presets,390],[presets,320]]){
  if(process.argv[2]&&!process.argv[2].includes(fn.name))continue
  const t=await create(b,width)
  try{t.p.setDefaultTimeout(16000);await fn(t)}catch(e){
   failed++
   console.log('bad',fn.name,width,e.message.slice(0,240),e.stack.split('\n').find(l=>l.includes('remaining.cjs')))
   console.log((await t.p.locator('body').innerText()).slice(-280))
   await t.snap('18-fail-'+fn.name)
  }finally{await t.p.close()}
 }
 if(failed)throw new Error(failed+" failed")
})
