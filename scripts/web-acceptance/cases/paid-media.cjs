const {run,setup,start,output,data,waitDone,fail,approve,config,assert,verifyTask,fs}=require('./paid.cjs')
const img="gpt-image-2.6-flare",img2="gpt-image-2.6-sunburst",vid="seedance-2-6",photo="product.png",audio="sound.wav",clip="clip1.mp4"
const jobs=[
 ['文生图，试下模型对比，选用第二张。',[],[['compare','2',img],['compare','2',img2,null,1]]],
 ['先反推耳机，再图生图。',[photo],[['describe','1','gpt-6.3-astra'],['reference','2',img]]],
 ['为图片重绘左边一处',[photo],[['inpaint','2',img,async step=>{for(const label of ["选区左 %","选区上 %","选区宽 %","选区高 %"])await step.getByLabel(label).fill("25")}]]],
 ['AI 拆镜并转入创作画布',[photo],[['split','1']]],
 ['文生视频，展示小车。',[],[['movie','99',vid]]],
 ['图生视频，耳机展示。',[photo],[['animate','99',vid]]],
 ['首尾帧，镜头推进。',[photo,"frame.png"],[['ends','99',vid]]],
 ['朗读产品文稿',[],[['speech','2',null,async step=>{await step.getByLabel('系统音色').selectOption({index:1});await step.getByLabel('朗读原文').fill('打开清晨，享受安静。')}]]],
 ['文字配音 清晨好',[],[['voice','2']]],
 ['视频配声',[clip],[['sound','2']]],
 ['视频翻配',[clip],[['dub','2']]],
 ['音轨分离',[audio],[['separate','2']]],
 ['生成音乐，爵士纯音乐。',[],[['song','2','flowmusic']]],
 ['参考现有录音生成音乐。',[audio],[['inspo','2','suno']]],
 ['改编我的录音，生成音乐。',[audio],[['adapt','2','suno']]],
 ['改编我的录音，生成音乐。',[audio],[['adapt','2','flowmusic']]],
 ['用个人音色配音，早上好',[],[['personalVoice','2',null,async s=>{
   await s.getByText('读取我的可用音色').click()
   const field=s.getByLabel("本次个人音色")
   await field.selectOption({index:1})
   assert.equal(await field.locator('option').count(),2)
   await s.getByLabel("朗读原文").fill("清晨好。")
 }]]],
 ['为照片配声',[photo],[['photoSound','2']]],
 ['参考录音生成声音',[audio],[['soundReference','2']]],
 ['视频翻配，使用译文',[clip,'translated.srt'],[['dub','2']]],
 ['文生图，制作雾蓝色耳机产品图。',[],[['generate','2',img]]],
]
run(async b=>{
 let bad=0
 for(const [i,[goal,files,choices]] of jobs.entries()){
  if(process.argv[2]&&!process.argv[2].split(',').includes(String(i)))continue
  const t=await setup(b,i%4===0?390:1440),{p}=t
  p.setDefaultTimeout(16000)
  try{
   await start(t,goal,files)
   for(const c of choices)await config(t,...c)
   await approve(t,'200')
   const task=await verifyTask(t,15500)
   const requests=t.calls.filter(r=>r.headers["x-posterflow-agent"])
   assert.equal(requests.length,choices.length)
   if(i===0){
    const picks=task.steps.filter(s=>s.tool==="compare");assert.equal(picks.length,2)
    const selected=await output(p,task,"pickImage","report")
    assert.equal(selected.source,picks[1].outputs[0].id)
   }
   if(i===1)assert.equal(requests.find(r=>r.path==='/api/chat/messages').body.images.length,1)
   if(i===2)assert(requests[0].body.mask_storage_path&&requests[0].body.reference_storage_paths.length===1)
   if(i===6)assert.deepEqual(requests[0].body.references.map(r=>r.role),['first_frame','last_frame'])
   if(i===16){
    assert.deepEqual(requests[0].body.parameters.audio_urls,["file://voice-active0001"])
    assert(!JSON.stringify(task).includes('active0001'))
    assert(!JSON.stringify(t.calls.filter(r=>r.path.includes('/api/agent/'))).includes('active0001'))
   }
   if(i===17)assert.equal(requests[0].body.parameters.image_urls.length,1)
   if(i===18)assert.equal(requests[0].body.parameters.audio_urls.length,1)
   if(i===19)assert(requests[0].body.parameters.dubbing_config.custom_subtitle.includes("subtitle"))
   if(i===7)assert.equal(requests[0].body.parameters.prompt,'打开清晨，享受安静。')
   assert.deepEqual(t.errors,[])
   if([0,3,5,7,10,11].includes(i))await t.snap("18-paid-media-"+i)
   console.log("ok",i)
  }catch(e){
   bad+=1
   const task=await data(p).catch(()=>null)
   console.log("bad",i,e.message.slice(0,140),task?.status,task?.error,(await p.locator('.pa-error').allTextContents()).join(" "),t.calls.filter(r=>r.method==='POST').map(r=>r.path).slice(-5))
   await t.snap('18-media-bad-'+i)
  }
  await p.close()
 }
 if(bad)throw new Error('failed '+bad)
})
