const {create,run,assert,root}=require('./base.cjs')
run(async b=>{
 await require('./bundle.cjs')('timeout',['./test-hook.js'])
 for(const landed of [true,false]){
 const {p}=await create(b);const calls=[];let id
 await p.route('**/api/canvas-ai/**',async r=>{
   const req=r.request()
   if(req.url().endsWith('config'))return r.fulfill({json:{configured:true}})
   const m=req.method()
   calls.push(m)
   if(m==='POST'){
     const body=req.postDataJSON()
     assert.doesNotMatch(JSON.stringify(body),/private|unshared|scopedEdit|nodeId/)
     if(!id){id=body.request_id;return r.abort('timedout')}
     assert.equal(body.request_id,id)
   }else{
     assert.ok(req.url().endsWith('/'+id))
     if(!landed||calls.length===2)return r.fulfill({status:404,json:{code:'CANVAS_AI_NOT_FOUND'}})
   }
   return r.fulfill({json:{request_id:id,status:'succeeded',prompt:'特写',model:'mock',billing:{status:'settled',charged_credits:.15}}})
 })
 await p.goto(root+'/samples/six.png')
 const result=await p.evaluate(async()=>{const m=await import('/samples/timeout.js');return m.mount()})
 assert.equal(result.camera,'特写');assert.equal(result.rows.filter(r=>r.id===id).length,1)
 assert.equal(result.billing.charged_credits,.15)
 assert.deepEqual(calls,landed?['POST','GET','GET']:['POST','GET','GET','POST'])
 console.log('16 simulated timeout with original ID',calls,result.rows[0].status)
 await p.close()
 }
})
