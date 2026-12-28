const {run,create,assert,root,fs}=require('./base.cjs')
run(async b=>{
 await require('./bundle.cjs')("shot",["lib/motion/shotDirector.js","lib/motion/plan.js","lib/motion/store.js"])
 const {p,errors}=await create(b)
 const requests=[]
 await p.route('**/api/chat/**',async r=>{
    const req=r.request(),id=req.method()==='POST'?req.postDataJSON().request_id:req.url().split('/').at(-1)
    requests.push([req.method(),id])
    if(req.method()==="POST"){
       const data=req.postDataJSON()
       assert.doesNotMatch(req.postData(),/人潮汹涌|不可发送|王某|热搜|六镜样例/)
       assert(!data.images?.length)
       return r.fulfill({json:{status:'processing'}})
    }
    return r.fulfill({json:requests.length<=4?{status:"processing"}:{status:'succeeded',reply:JSON.parse(fs.readFileSync(__dirname+'/17-legacy.pfvideo.json')).source,billing:{charged_credits:0.0426}}})
 })
 await p.goto(root+'/samples/six.png')
 const result=await p.evaluate(async()=>{
    const m=await import("/samples/shot.js"),owner="actor-"+crypto.randomUUID()
    let state=await m.createMotion(owner,m.planMotion({prompt:m.DEMO_BRIEF})),id=state.doc.order[2]
    const opts={owner,row:state,id,direction:"第三镜换成特写，不要检索",service:{configured:true,model:"deepseek-v4-flash",effort:"auto"},signal:new AbortController().signal,progress:()=>{},accept:r=>{state=r}}
    let error=""
    try{await m.directShot(opts)}catch(e){error=e.message}
    if(!state.pending?.turn)throw Error(error)
    const value=await m.motionRecord(owner,state.id)
    const row=await m.directShot({...opts,row:value,recover:true})
    const next=await m.previewCandidate(owner,row,{signal:opts.signal})
    const saved=await m.saveMotionVersion(owner,row,next.doc)
    return {pending:value.pending.turn.rid,error,changed:saved.doc.order.map(k=>JSON.stringify(saved.doc.shots[k])!==JSON.stringify(value.doc.shots[k])),charge:saved.latest.charge,finished:!saved.pending&&!saved.candidate}
 })
 console.log(result,requests)
 assert.equal(requests.filter(x=>x[0]==="POST").length,1)
 assert.ok(requests.every(x=>x[1]===result.pending))
 assert.equal(result.charge,.0426);assert.equal(result.finished,true);assert.deepEqual(result.changed,[false,false,true,false,false,false]);assert.deepEqual(errors,[])
})
