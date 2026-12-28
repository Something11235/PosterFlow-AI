const {run,create,assert,fs,download,start,waitDone,fail,output}=require('./agent.cjs')
run(async b=>{
 const t=await create(b,390),{p,btn,snap,errors,posts}=t
 try{
  await start(t,"用上传视频剪辑一支 8 秒竖版耳机宣传片，搭配实拍与动效，使用已有音乐和字幕。",['product.png','clip1.mp4','clip2.mp4','sound.wav','dialogue.srt'])
  await btn("确认执行").click()
  const task=await waitDone(t)
  const report=await output(p,task,'edit','canvas')
  assert.equal(report.film.clips.length,4)
  assert.equal(report.film.ratio,'9:16')
  assert.ok(report.film.captions)
  assert.ok(report.film.music)
  console.log('timeline',task.id,report.projectId,report.film.clips.map(c=>[c.source.title,c.endMs,c.transition?.ms]))
  fs.writeFileSync(__dirname+'/18-hybrid.json',JSON.stringify({task,report},null,2))
  const file=task.steps.find(s=>s.tool==='edit').outputs.find(f=>f.kind==='video')
  await download(p,btn("下载 "+file.name),"18-hybrid.mp4")
  await snap('18-hybrid')
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
 }catch(e){await fail(t,e,'18-hybrid-fail')}
})
