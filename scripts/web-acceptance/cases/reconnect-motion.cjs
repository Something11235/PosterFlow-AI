const {run,create,assert,waitDone,fail,output,data}=require('./agent.cjs')
run(async b=>{
 const t=await create(b,390),{p,go,btn}=t
 p.setDefaultTimeout(16000)
 try{
   await go('agent')
   await p.getByLabel("添加任务附件").setInputFiles(__dirname+'/18-manual.pfagent.zip')
   await p.getByText(/工程已恢复/).first().waitFor()
   const original=await data(p)
   const latest=await output(p,original,'spatial','motion')
   const originalProject=original.steps.find(s=>s.tool==='spatial').outputs[0].project
   assert.notEqual(originalProject.id,latest.id)
   const old=original.steps.find(s=>s.tool==='render')
   await p.getByLabel("补充要求",{exact:true}).fill("第三镜换成特写，配乐别动")
   await btn("调整方案").click()
   await btn("确认执行").click()
   const row=await waitDone(t,140000)
   const next=await output(p,row,'spatial','motion')
   assert.notEqual(old.rid,row.steps.find(s=>s.tool==='render').rid)
   assert.equal(next.id,originalProject.id)
   assert.equal(next.version,latest.version+1)
   for(const [n,id] of latest.order.entries()){
    if(n===2)assert.notDeepEqual(next.shots[id],latest.shots[id])
    else assert.deepEqual(next.shots[id],latest.shots[id])
   }
   assert.deepEqual(next.tracks,latest.tracks)
   assert.equal(row.steps.find(s=>s.tool==='story').rid,original.steps.find(s=>s.tool==='story').rid)
   assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[])
   await t.snap("18-reconnected")
   console.log('ok',row.id,originalProject,latest.order[2],next.shots[latest.order[2]].camera)
 }catch(e){await fail(t,e,'18-reconnect-fail')}
})
