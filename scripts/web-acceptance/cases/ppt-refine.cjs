const {run,setup,start,output,data,waitDone,approve,config,assert,verifyTask}=require('./paid.cjs')
run(async b=>{
 for (let i of [0,1,2]){
   const t=await setup(b,i===2?390:1440),{p,btn}=t
   p.setDefaultTimeout(16000)
   try{
     await start(t,['请 AI 制作三页 PPT','做一份三页 PPT','AI 修改这份 PPT 第2页，润色文案'][i],i===0?['brief.txt']:i===1?['product.png']:['base.pptx'])
     if(i===1){
       await btn("添加制作步骤").click()
       await p.getByLabel("搜索制作工具").fill("pptEdit")
       await p.locator('[data-add-tool="pptEdit"]').click()
     }
     const tool=['pptCompose','pptEdit','pptRevise'][i]
     await config(t,tool,'1',null,async s=>{if(i===1){
       await s.getByLabel("指定页码").fill("2")
       await s.getByLabel('发给模型的要求').fill('把标题改成「改动标题」')
     }})
     await approve(t,'2')
     const before=await verifyTask(t)
     const f=before.steps.find(s=>s.tool===tool).outputs.find(f=>f.kind==='pptx')
     if(i===1){
       const a=await output(p,before,"slides","deck"),c=await output(p,before,'pptEdit','deck')
       const req=t.calls.find(c=>c.headers['x-posterflow-agent']).body
       assert.equal(req.slide.elements.length,1)
       assert(!JSON.stringify(req).includes("base64"))
       assert.equal(c.slides[1].elements.filter(e=>e.type==='text')[0].text,"改动标题")
       const cleanup=deck=>deck.slides.map(s=>s.elements.filter(e=>e.id!==req.element_ids[0]))
       assert.deepEqual(cleanup(c),cleanup(a))
     }
     if(await btn('作品').isVisible())await btn('作品').click()
     await p.locator('.pa-file button').filter({hasText:f.name}).first().click()
     await btn('打开专业工作区').click()
     await btn('带回精修版').waitFor()
     await p.waitForTimeout(450)
     if(i!==2){
       await btn("新建页").first().click()
       await p.getByLabel('页标题',{exact:true}).fill("新增测试页")
       await btn("新建此页").click()
       await p.getByText("2 / 4 页",{exact:true}).waitFor()
     }
     await p.waitForTimeout(450)
     await btn('带回精修版').click()
     await btn("确认执行").click()
     const after=await waitDone(t,16000)
     const res=after.steps.find(s=>s.id===f.stepId||s.id===before.steps.find(d=>d.tool===tool).id)
     assert.equal(res.source,'local')
     assert.equal(res.tool,'slides')
     assert.equal(after.spent,before.spent)
     assert.equal(t.calls.filter(c=>c.headers['x-posterflow-agent']).length,1)
     assert.equal(after.version,2)
     assert(res.outputs.some(f=>f.kind==="pptx"))
     if(i!==2)assert(res.outputs.some(f=>f.kind==="deck"))
     assert.deepEqual(t.errors,[])
     console.log('ok',i,after.id,after.steps.map(s=>s.tool),after.spent)
     await t.snap('18-ppt-refine-'+i)
   }catch(e){
     const task=await data(p).catch(()=>null)
     console.log('bad',i,e.message.slice(0,330),task?.status,task?.error,(await p.locator('.pa-error').allTextContents()).join(' '),task?.steps.map(s=>s.tool).join('/'))
     await t.snap("18-ppt-refine-err-"+i)
     process.exitCode=1
   }finally{await p.close()}
 }
})
