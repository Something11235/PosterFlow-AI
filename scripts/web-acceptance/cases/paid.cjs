process.env.TEST_URL=process.env.PF_FIXTURE
// Requests for fixture media and account data must all go through our routes.
process.env.MOCK_WORKER="1"
const {run,create,assert,fs,download,start,output,data,waitDone,fail}=require('./agent.cjs')
const {root}=require('./base.cjs')
const owner='17e41026-9cc0-40d6-96d1-98686d9e780a'
async function setup(b,w=1440){
 const t=await create(b,w),{p}=t
 const calls=[]
 await p.addInitScript(id=>{
  if(window.top!==window.self)return
  window.__tester=id
  localStorage.setItem('posterflow_agent_guide_seen:'+id,'seen')
  localStorage.setItem('sb-testagent-auth-token',JSON.stringify({access_token:'fixture-only',refresh_token:'fixture-only',token_type:'bearer',expires_at:Math.floor(Date.now()/1000+3600),user:{id,email:'tester@fixture.invalid',role:'authenticated',user_metadata:{},app_metadata:{}}}))
 },owner)
 await p.route('https://fixtures.media.invalid/**',async route=>{
   const r=route.request(),name=new URL(r.url()).pathname.split('/').at(-1)
   if(r.method()==='OPTIONS'||r.method()==='PUT'||r.method()==='POST')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET, POST, OPTIONS, PUT'},json:{}})
   if(name==='demo.srt')return route.fulfill({status:200,headers:{'access-control-allow-origin':'*'},contentType:'text/plain',body:'1\n00:00:00,000 --> 00:00:01,000\n样本\n'})
   assert(['sound.wav','clip1.mp4','product.png'].includes(name))
   return route.fulfill({status:200,path:__dirname+'/samples/'+name,headers:{'access-control-allow-origin':'*'}})
 })
 await p.route(root+'/api/**',async r=>{
  const req=r.request(),path=new URL(req.url()).pathname;
  const item={method:req.method(),path,headers:req.headers(),body:req.postData()&&req.headers()['content-type']?.includes('json')?req.postDataJSON():null}
  if(path==='/api/auth/proxy/user')return r.fulfill({json:{id:owner,email:'tester@fixture.invalid',role:'authenticated',user_metadata:{},app_metadata:{}}})
  if(path.startsWith('/api/account/usage-notice/'))return r.fulfill({json:{user_id:owner,version:path.split('/').at(-1),accepted_at:new Date().toISOString()}})
  if(item.headers["x-posterflow-agent"])console.log('send',path,item.body.request_id)
  calls.push(item);await r.continue()
 })
 p.on('response',async r=>{if(r.status()>=400&&r.url().includes('/api/'))console.log('HTTP',r.status(),r.url(),(await r.text().catch(()=>'?')).slice(-110))})
 return {...t,calls}
}
async function config(t,tool,budget='1',model,extra,n=0){
 const {p,btn}=t,step=p.locator('[data-tool="'+tool+'"]').nth(n)
 await step.locator('summary').first().click()
 const picker=step.locator('.pa-service [aria-label$="模型"]').first()
 await picker.click({timeout:7200})
 const option=p.locator('dialog:modal .mp-option'+(model?'[data-model="'+model+'"]':'')).first()
 await option.click()
 if(extra)await extra(step)
 const limit=step.getByLabel('本步上限（积分）')
 if(await limit.count()){await limit.fill(budget);await limit.press("Tab")}
 const rights=step.locator('.pa-check').filter({hasText:/已获/})
 if(await rights.count())await rights.locator('input').check()
 const allow=step.locator('.pa-check').filter({hasText:/允许将/})
 if(await allow.count())await allow.locator("input").check()
 await step.locator('summary').first().click()
 return step
}
async function approve(t,budget='5'){
 const {p,btn}=t
 await btn('确认执行').waitFor()
 const web=p.locator('.pa-check').filter({hasText:/允许按列出/})
 if(await web.count())await web.locator('input').check()
 const total=p.getByLabel("授权总额（积分）")
 if(await total.count()){await total.fill(budget);await total.press('Tab')}
 await btn("确认执行").click()
}
async function verifyTask(t,ms=30000){
 const task=await waitDone(t,ms)
 const actual=t.calls.filter(r=>r.headers["x-posterflow-agent"]===task.id)
 const steps=task.steps.filter(s=>s.source==="platform"||s.source==="own_key")
 assert.equal(actual.length,steps.length)
 assert.equal(task.spent,steps.reduce((n,s)=>n+s.receipt.units,0))
 assert.equal(new Set(actual.map(c=>c.body.request_id)).size,steps.length)
 assert.ok(steps.every(s=>s.status==="done"&&s.outputs.length&&s.receipt.rid===s.rid))
 assert(!JSON.stringify(task).includes('fixture-only'))
 console.log('checked',task.id,steps.map(s=>s.tool),task.spent,steps.map(s=>s.outputs.length))
 return task
}
module.exports={run,setup,start,output,data,waitDone,fail,approve,config,assert,verifyTask,fs}
if(require.main===module)run(async b=>{
 for(const w of [1440,390,320]){
 const t=await setup(b,w),{p,btn}=t
 try{
  await start(t,'检查 https://public.invalid/story 并联网查资料，用 AI 文稿撰写「澄音」介绍，再给 AI 制作方案，最多用 4 积分',['brief.txt'])
  for(const tool of ['search','write','plan'])await config(t,tool)
  await p.locator('[data-tool="write"] summary').first().click()
  await t.snap('18-config')
  await approve(t,'4')
  await p.waitForTimeout(650)
  const task=await verifyTask(t)
  const sends=t.calls.filter(r=>r.headers["x-posterflow-agent"])
  assert(!sends[0].body.images&&!sends[0].body.messages[0].content.includes('金属耳罩'))
  const brief=await output(p,task,'brief','brief')
  assert.ok(brief.sources.includes('https://public.invalid/story'))
  assert(!JSON.stringify(brief).includes('private=123'))
  assert.equal(sends.filter(r=>r.path.includes('/generations')).length,0)
  assert.deepEqual(t.errors,[])
 }catch(e){await fail(t,e,'18-paid-error')}
 await p.close()
 }
})
