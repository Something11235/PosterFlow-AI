const {run,create,assert,fs,download,start,output,waitDone,fail}=require('./agent.cjs')
run(async b=>{
 const full=process.argv[2]==='full'
 const width=full?1440:390
 const t=await create(b,width),{p,btn,snap,errors,posts}=t
 p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,150))})
 try{
  await start(t,'为这款耳机制作 '+(full?30:6)+' 秒横版和竖版宣传片，保留我上传的产品图与音乐，另给封面和字幕。品牌「澄音 H1」。',['product.png','sound.wav'])
  await snap('18-video-plan')
  await btn("确认执行").click()
  const task=await waitDone(t)
  console.log('completed',task.id,task.steps.map(s=>s.label+':'+s.elapsed),task.spent)
  const doc=await output(p,task,"story","motion")
  assert.equal(doc.tracks.music.asset,task.assets[1].hash)
  assert.ok(doc.tracks.music.locked)
  assert.ok(doc.order.every(id=>doc.shots[id].asset===task.assets[0].hash))
  await snap("18-video")
  const save=async(task,prefix)=>{
   fs.writeFileSync(__dirname+'/'+prefix+'.json',JSON.stringify(task,null,2))
   for(const file of task.steps.flatMap(s=>s.outputs).filter(f=>!f.internal)){
    if(!full&&file.kind==='project')continue
    const fileName=prefix+(file.name.includes('竖版')?'-tall':file.name.includes('横版')?'-wide':'')+'.'+file.name.split('.').slice(1).join('.')
    await download(p,btn("下载 "+file.name),fileName)
   }
  }
  if(width<600)await btn('作品').click()
  await save(task,full?'18-spot':'18-short')
  if(width<600)await btn('进度').click()
  await p.getByLabel('补充要求',{exact:true}).fill("第三镜换成特写，配乐别动")
  await btn("调整方案").click()
  await btn('确认执行').click()
  const next=await waitDone(t)
  assert.equal(next.version,2)
  const revised=await output(p,next,"story","motion")
  assert.deepEqual(revised.order,doc.order)
  assert.deepEqual(revised.tracks,doc.tracks)
  assert.equal(next.steps[1].rid,task.steps[1].rid)
  assert.deepEqual(doc.order.filter(id=>JSON.stringify(revised.shots[id])!==JSON.stringify(doc.shots[id])),[doc.order[2]])
  for(let i=0;i<2;i++){
   const record=await output(p,next,"render","report",i)
   console.log('reused',record.reused.length,'encoded',record.encoded.map(id=>doc.order.indexOf(id)+1),'checks',record.check)
   assert.equal(record.reused.length,4)
   assert.deepEqual(record.encoded,doc.order.slice(2,4))
  }
  await snap("18-video-v2")
  if(full){
   await save(next,"18-spot-v2")
   await p.locator('.pa-records>summary').click()
   await download(p,btn('下载 Agent 工程包'),'18-spot-v2.pfagent.zip')
  }
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
 }catch(e){await fail(t,e,"18-video-fail")}
})
