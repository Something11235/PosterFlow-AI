const {run,setup,start,output,data,waitDone,approve,config,assert,verifyTask}=require('./paid.cjs')
const seed="seedance-2-6",draft="seedance-2.5",omni="gemini-omni-1.1-flash",flux="flux-3-video"
const cases=[
 ['多模态参考，做一段视频',['clip1.mp4','product.png','sound.wav'],['videoReference'],seed],
 ['AI编辑视频，耳机变成蓝色',['long.mp4'],['videoEdit'],seed],
 ['续写视频，镜头推近',['clip1.mp4'],['extend'],seed],
 ['为蓝色耳机生成视频样片，再做正式片',[],['draft','finalVideo'],draft],
 ['文生视频，耳机旋转。再用 Omni 续写',[],['movie','continueVideo'],omni],
 ['为蓝色耳机生成视频样片，再做正式片',[],['draft','finalVideo'],flux],
 ['模型编辑视频，改为雪景',['clip1.mp4'],['videoEdit'],seed],
 ['生成一段视频样片转正式片，产品是耳机',[],['draft','finalVideo'],draft],
 ['多模态参考，做一段视频',['clip1.mp4'],['videoReference'],seed],
]
run(async b=>{
 for (const [i,[goal,files,steps,model]] of cases.entries()){
   if(process.argv[2]&&!process.argv[2].split(",").includes(String(i)))continue
   const t=await setup(b,i%3===0?390:1440),{p,btn}=t
   p.setDefaultTimeout(16000)
   try{
     await start(t,goal,files)
     if(i===6){
       const step=p.locator('[data-tool="videoEdit"]')
       await step.locator("summary").first().click()
       await step.locator('.pa-service [aria-label$="模型"]').click()
       await p.locator("dialog:modal .mp-option").first().waitFor()
       assert.equal(await p.locator('dialog:modal [data-model="seedance-2-6"]').count(),0)
       assert.equal(t.calls.filter(c=>c.headers["x-posterflow-agent"]).length,0)
       console.log("ok",i,"short edit source filtered before charge")
       continue
     }
     for(const step of steps){
       await config(t,step,(i===7&&step==="finalVideo"||i===8)?"0.0001":i===1?"199":"99",model)
     }
     await t.snap("18-mode-"+i)
     await approve(t,"200")
     if(i>=6){
       await p.waitForTimeout(2300)
       const task=await data(p)
       assert.notEqual(task.status,"completed")
       const n=i===7?1:0
       assert.equal(t.calls.filter(c=>c.headers['x-posterflow-agent']).length,n)
       assert.equal(task.spent,n*6257)
       assert(task.steps.filter(s=>steps.includes(s.tool)).every(s=>s.status==='done'||!s.dispatched))
       console.log('ok',i,task.id,task.status,task.error)
       continue
     }
     const task=await verifyTask(t,14000)
     const calls=t.calls.filter(c=>c.headers['x-posterflow-agent'])
     assert.equal(calls.length,steps.length)
     const {parameters:params,references}=calls[0].body
     if(i===0)assert.deepEqual([params.omni_reference_task_type,references.length],["reference",3])
     if(i===1)assert.deepEqual([params.omni_reference_task_type,params.duration,params.size],["edit",-1,"adaptive"])
     if(i===2)assert.deepEqual([params.omni_reference_task_type,params.size],["extend","adaptive"])
     if(i===3||i===5){
       assert.equal(params.draft,true)
       assert.equal(calls[1].body.parameters.draft_request_id,calls[0].body.request_id)
     }
     if(i===4)assert.equal(calls[1].body.parameters.continue_request_id,calls[0].body.request_id)
     for(const s of task.steps.filter(s=>steps.includes(s.tool))){
       assert(s.outputs.some(f=>f.kind==="video"&&f.duration_ms===2500))
       assert(s.outputs.some(f=>f.kind==="frame"&&f.size>0))
     }
     assert.deepEqual(t.errors,[])
     console.log("ok",i,task.id)
   }catch(e){
     const task=await data(p).catch(()=>null)
     console.log("bad",i,e.message.slice(0,350),task?.error,task?.steps.map(s=>s.tool).join('/'),(await p.locator(".pa-error,[role=alert]").allTextContents()).join(" ").slice(-240))
     await t.snap("18-mode-error-"+i).catch(()=>{})
     process.exitCode=1
   }finally{await p.close()}
 }
})
