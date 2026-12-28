const {run,create,assert,start,waitDone,fail,output,data,fs,download}=require('./agent.cjs')
const choose=process.argv[2]||'canvas',film=choose==='edit',only=process.argv[3]==='restore'
const archive='18-'+choose+'.pfagent.zip'
run(async b=>{
 if(!only){
  const t=await create(b,1440),{p,btn}=t
  try{
   if(film)await start(t,'用上传视频剪辑一支 8 秒竖版耳机宣传片，搭配实拍与动效，使用已有音乐和字幕。',['product.png','clip1.mp4','clip2.mp4','sound.wav','dialogue.srt'])
   else await start(t,'为「澄音 H1」建立创作画布和可分享的工作流，保留参考图。',['product.png'])
   await btn("确认执行").click()
   const task=await waitDone(t,160000)
   await p.locator('.pa-records>summary').click()
   await download(p,btn('下载 Agent 工程包'),archive)
   console.log('before',task.id,task.steps.map(s=>[s.tool,s.outputs.map(f=>f.kind)]))
   assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[])
   await p.close()
  }catch(e){await fail(t,e,'18-create-'+choose)}
 }
 const t=await create(b,390),{p,btn,go}=t
 p.setDefaultTimeout(16000)
 try{
  await go('agent')
  const input=p.getByLabel("添加任务附件")
  const raw=fs.readFileSync(__dirname+'/'+archive)
  const copy=Buffer.from(raw);copy[Math.floor(copy.length*.24)]^=2
  for(const buffer of [raw.subarray(0,raw.length-330),copy]){
   await input.setInputFiles({name:'damaged.pfagent.zip',mimeType:'application/zip',buffer})
   await p.getByText(/请检查工程包/).first().waitFor()
   assert.ok(!p.url().includes('task='))
   await p.waitForTimeout(350)
  }
  await input.setInputFiles(__dirname+'/'+archive)
  await p.getByText(/工程已恢复/).first().waitFor()
  const saved=await data(p)
  const link=saved.steps.find(s=>s.tool===choose).outputs.find(f=>f.kind==="canvas").project
  const doc=(await output(p,saved,choose,"canvasData")).doc
  const stored=await p.evaluate(async id=>{
    const read=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})
    const db=await read(indexedDB.open("posterflow-creation-canvas"))
    const row=await read(db.transaction("projects").objectStore("projects").get(["guest",id]))
    const assets=await read(db.transaction("assets").objectStore("assets").index("project").getAll(["guest",id]))
    db.close()
    const hashes={}
    for(const {id,blob} of assets){
     const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
     hashes[id]=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")
    }
    return {row,hashes}
  },link.id)
  const {row,hashes}=stored
  assert.ok(Object.keys(hashes).length>0)
  assert.deepEqual(row.storyboard.shots,doc.storyboard.shots)
  assert.equal(row.edges.length,doc.edges.length)
  function check(a,b){if(a&&typeof a==='object')for(const key in a){if(key==="assetId")assert.equal(hashes[b[key]],a[key]);else check(a[key],b[key])}}
  check(doc,row)
  const report=await output(p,saved,choose,'canvas')
  assert.notEqual(link.id,report.projectId)
  console.log('restored',saved.id,link,doc.nodes.length,doc.storyboard.shots.length,doc.film.clips.length,Object.keys(hashes).length)
  await btn('作品').click()
  await btn("打开专业工作区").click()
  await btn("带回精修版").waitFor()
  await p.waitForTimeout(600)
  if(film){
    await p.getByText('逐条编辑字幕',{exact:true}).click()
    await p.getByLabel('当前字幕').fill('试听雨声')
    await btn('应用字幕').click()
  }else{
    await p.locator('.cs-select-shot').first().click()
    const field=p.getByLabel('镜头名称',{exact:true}).first()
    await field.fill("重连后的片头");await field.blur()
  }
  await p.waitForTimeout(700)
  await t.snap('18-reconnected-'+choose)
  await btn("带回精修版").click();await btn("确认执行").click()
  const after=await waitDone(t,150000)
  const result=await output(p,after,choose,'canvas')
  if(film)assert.equal(result.film.captions.cues[0].text,'试听雨声')
  else assert.equal(result.shots[0].title,"重连后的片头")
  assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[])
  console.log('done',after.version,after.id)
 }catch(e){await fail(t,e,'18-restored-'+choose)}
})
