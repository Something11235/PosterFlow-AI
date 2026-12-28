const {run,setup,start,output,data,waitDone,approve,config,assert,verifyTask}=require('./paid.cjs')
const names=['生成变体','整组重抽','细节放大','创意放大']
const actions=['variation','reroll','upscale','upscale_creative']
run(async b=>{
 for (let i=0;i<=6;i++){
   if(process.argv[2]&&!process.argv[2].split(",").includes(String(i)))continue
   const t=await setup(b,i%2===0?390:1440),{p,btn}=t
   p.setDefaultTimeout(16000)
   try{
     if(i<4){
       const model=i===3?"midjourney-niji-8":"midjourney-v8.2"
       await start(t,"文生图，展示耳机。"+(i===1?"":"再对第 3 张")+names[i],[])
       await config(t,"generate","9",model,async s=>{
         await s.getByLabel("速度").selectOption("fast")
         await s.getByLabel("风格化").fill("15")
       })
       await config(t,["mjVariation","mjReroll","mjUpscale","mjCreative"][i],"9",model)
     }else{
       const model=["grok-imagine-2.0-ext","seedream-5-5","gpt-image-2.6-flare"][i-4]
       await start(t,"为耳机重绘左上角",["product.png"])
       await config(t,"inpaint","5",model,async s=>{
         for(const label of ["选区左 %","选区上 %","选区宽 %","选区高 %"])await s.getByLabel(label).fill("25")
       })
     }
     await t.snap("18-images-"+i)
     await approve(t,"30")
     const task=await verifyTask(t,15500)
     const calls=t.calls.filter(c=>c.headers["x-posterflow-agent"])
     const body=calls.at(-1).body
     if(i<4){
       assert.equal(calls.length,2)
       assert.equal(calls[0].body.mj_stylize,15)
       assert.equal(body.mj_speed,"fast")
       assert.equal(body.mj_parent_request_id,calls[0].body.request_id)
       assert.equal(body.mj_action,actions[i])
       assert.equal(body.mj_index,i===1?undefined:3)
       assert.equal(task.steps.at(-1).outputs.length,i<2?4:1)
     }else{
       assert.equal(calls.length,1)
       const op=await output(p,task,"inpaint","report")
       assert.equal(op.percentage.width,25)
       if(i===4){
         assert.equal(body.segment_receipt,"test-receipt")
         assert.deepEqual(body.selection_regions[0].outer.points,[.25,.25,.5,.25,.5,.5,.25,.5])
         assert.equal(t.calls.filter(c=>c.path.includes('/segments')).length,2)
       }else if(i===5)assert(body.prompt.includes("<bbox>250 250 500 500</bbox>"))
       else assert(body.mask_storage_path)
     }
     assert.deepEqual(t.errors,[])
     console.log("ok",i,task.id)
   }catch(e){
     const task=await data(p).catch(()=>null)
     console.log("bad",i,e.message.slice(0,340),task?.error,task?.steps.map(s=>s.tool).join('/'),(await p.locator(".pa-error,[role=alert]").allTextContents()).join(" ").slice(-200))
     await t.snap("18-images-error-"+i).catch(()=>{})
     process.exitCode=1
   }finally{await p.close()}
 }
})
