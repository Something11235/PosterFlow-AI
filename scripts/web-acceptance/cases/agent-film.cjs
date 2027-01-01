const {run,setup,start,output,data,waitDone,fail,approve,config,assert,verifyTask}=require('./paid.cjs')
run(async b=>{
 const t=await setup(b),{p,btn,calls}=t
 p.setDefaultTimeout(15000)
 const sent=()=>calls.filter(r=>r.headers["x-posterflow-agent"])
 async function batch(tool,cap,model,extra){
   const step=await config(t,tool,cap,model,extra)
   await step.locator("summary").first().click()
   await step.locator('[data-film="sync"]').click()
   await step.locator('[data-film="inputs"][aria-pressed="false"]').click()
   await step.locator("summary").first().click()
 }
 try{
   await start(t,"制作海边帆船的10秒短片，2个镜头，先做分镜图，再图生视频，配音和字幕。用 GPT Image 2.6 Flare 生图，视频用 Seedance 2.6",["product.png"])
   await p.locator('.pa-film-overview').waitFor()
   const initial=await data(p)
   for(const step of initial.steps.filter(s=>s.params.filmShot&&s.tool!=='speech')){
     assert.equal(step.model,step.tool==='reference'?'gpt-image-2.6-flare':'seedance-2-6')
     assert.ok(!step.allowUpload&&!step.limit)
   }
   await config(t,'split','1','gpt-6.3-astra')
   await batch('reference','2','gpt-image-2.6-flare')
   await batch('animate','99','seedance-2-6')
   await batch('speech','2',null,s=>s.getByLabel('系统音色').selectOption({index:1}))
   assert.equal(sent().length,0)
   await p.locator('.pa-film-budget button').click()
   await p.locator('[data-film="delivery"]').waitFor()
   await t.snap('agent-film-plan')
   await btn("确认执行").click()
   const task=await verifyTask(t,180000)
   assert.equal(sent().length,7)
   const voice=sent().filter(r=>r.path.includes('/seed-audio/'))
   assert.deepEqual(voice.map(r=>r.body.parameters.prompt).sort(),['从这里出发。','向远方去。'].sort())
   for(const s of task.steps.filter(s=>["reference","animate"].includes(s.tool))){
     const request=sent().find(r=>r.body.request_id===s.rid)
     const text=JSON.stringify(request.body),first=s.params.filmShot===1
     assert.ok(text.includes("暖色逆光"))
     assert.equal(text.includes("小船离开沙滩"),first)
     assert.equal(text.includes("风帆越过海岬"),!first)
     if(s.tool==='animate')assert.equal(request.body.references.length,1)
   }
   const {film}=await output(p,task,'timeline','canvas')
   assert.ok(film.clips.length>=2&&film.captions)
   const end=task.steps.at(-1)
   assert.ok(end.outputs.some(f=>f.kind==='srt'&&f.size))
   assert.ok(end.outputs.some(f=>f.kind==='video'&&f.size>5000))
   await t.snap('agent-film-delivered')
   await p.getByLabel("补充要求",{exact:true}).fill("第二镜旁白改成「远方就在眼前。」")
   await btn("调整方案").click()
   const step=p.locator('[data-tool="speech"][data-shot="2"]')
   await step.locator("summary").first().click()
   await step.locator(".pa-check").filter({hasText:/允许将/}).locator('input').check()
   await approve(t,'207')
   const next=await waitDone(t,180000)
   assert.equal(sent().length,8)
   assert.equal(sent().at(-1).body.parameters.prompt,'远方就在眼前。')
   assert.equal(next.version,2)
   assert.ok(next.spent>task.spent)
   for(const s of next.steps.filter(s=>s.tool!=='timeline'&&s.id!==stepId(next))){
     assert.deepEqual(s.outputs.map(f=>f.id),task.steps.find(old=>old.id===s.id).outputs.map(f=>f.id))
   }
   assert.deepEqual(t.errors,[])
   console.log("verified film + single-voice revision",end.outputs.map(o=>[o.kind,o.size]))
 }catch(e){
   const row=await data(p).catch(()=>null)
   console.log(row?.status,row?.error,await p.locator('.pa-error').allTextContents(),row?.steps.filter(s=>s.error).map(s=>[s.label,s.error]))
   await fail(t,e,'agent-film-error')
 }finally{await p.close()}
})
function stepId(task){return task.steps.find(s=>s.tool==='speech'&&s.params.filmShot===2).id}
