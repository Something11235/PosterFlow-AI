const {setup,run,assert,config,start,verifyTask,approve,data,fs,fail}=require('./paid.cjs')
const {download}=require('./agent.cjs')
const crypto=require("crypto")
run(async b=>{
 const a=await setup(b,1440)
 const task='为「北海」整理一份 AI 文稿'
 await start(a,task,['brief.txt'])
 await config(a,'write')
 await approve(a,'1')
 const first=await verifyTask(a)
 await a.p.getByLabel('补充要求').fill('同品牌再出一张海报')
 await a.btn('调整方案').click()
 await a.btn('确认执行').click()
 const second=await verifyTask(a)
 const target=a.p.url(),record=first.steps.find(s=>s.tool==='write')
 console.log('id',target)
 assert.equal(second.version,2)
 await a.p.close()
 for(const w of [390,1440,320]){
  const t=await setup(b,w),{p,btn,calls}=t
  try{
    p.setDefaultTimeout(16000)
    await p.goto(target,{waitUntil:'domcontentloaded'})
    await p.evaluate(()=>window.showSaveFilePicker=undefined)
    await btn('查看服务端历史版本').click()
    const list=p.getByLabel("查看版本")
    for(const v of ['1','2']){
      await list.selectOption(v)
      await p.locator('.pa-library h2').filter({hasText:'v'+v}).waitFor()
      await p.locator('.pa-step').filter({hasText:record.rid}).locator('summary').click()
      await btn('取回原单文件').click()
      const file=record.outputs[0]
      const path='18-remote-v'+v+'-'+w+'.txt'
      await download(p,btn('下载 '+file.name),path)
      const blob=fs.readFileSync(__dirname+'/'+path)
      assert.equal(crypto.createHash('sha256').update(blob).digest('hex'),file.hash)
      assert.equal(await data(p),undefined)
    }
    assert.equal(calls.filter(s=>s.path==='/api/chat/requests/'+record.rid).length,2)
    assert.equal(calls.filter(s=>s.headers['x-posterflow-agent']||s.path==='/api/chat/messages').length,0)
    assert(calls.every(s=>!s.path.startsWith('/api/agent/')||s.method==='GET'))
    assert(!JSON.stringify(calls).includes('北海'))
    assert.deepEqual(t.errors,[])
    await t.snap('18-remote')
    console.log('ok',w,first.id)
  }catch(e){await fail(t,e,'18-remote-error')}
  await p.close()
 }
})
