const {boot}=require('./motion.cjs')
const {run,assert,fs}=require('./base.cjs')
run(async b=>{
 const p=await boot(b,['review','delivery','encode'])
 const qa=await p.evaluate(async()=>{
  const owner='qa-owner'
  const row=await m.createMotion(owner,doc),spec=await m.probeMotion(doc.ratio,doc.fps,720,true)
  const issue=m.deviceIssues({software:true,memory:4,texture:1024,cores:2},2160)
  const checks=await m.reviewMotion(owner,doc)
  const live=new AbortController()
  try{await m.exportMotion(owner,doc,spec,{signal:live.signal,progress:info=>{if(info.value>.27)live.abort()}})}
  catch(e){if(e.name!=='AbortError')throw e}
  const pause=await m.exportReceipt(owner,doc.id)
  const a=await m.exportMotion(owner,doc,spec)
  const third=m.explainMotionEdit(doc,"只将第三镜的产品颜色改为金色",doc.order[2]).doc
  const next=await m.saveMotionVersion(owner,row,third)
  let blocked=false;try{await m.saveMotionVersion(owner,row,third)}catch{blocked=true}
  const c=await m.exportMotion(owner,third,spec)
  const rolled=await m.undoMotion(owner,next)
  const original=await m.motionRecord(owner,doc.id)
  const archive=await m.motionArchive(owner,rolled.doc,checks)
  const copy=await m.importMotion(owner,archive)
  const timeline=await m.sendToFilm(owner,third,c)
  const plan=m.timeline(doc)
  const bad=structuredClone(doc)
  Object.assign(bad.shots[doc.order[3]],{engine:'script',code:'ctx.fillStyle="#000"; ctx.fillRect(0,0,w,h);'})
  Object.assign(bad.shots[doc.order[2]],{engine:'script',code:'while(true){}'})
  const key='1'.repeat(64)
  bad.assets[key]={type:'image',name:'absent.png',size:128}
  Object.assign(bad.shots[doc.order[4]],{engine:'image',asset:key})
  const report=await m.reviewMotion(owner,bad)
  const black=report.issues.find(x=>x.code==='black')
  const candidate=black&&m.localRepair(bad,black)
  const fixed=candidate&&await m.reviewMotion(owner,candidate,{only:[black.id]})
  bad.shots[doc.order[3]].allowBlack=true
  bad.shots[doc.order[2]]=doc.shots[doc.order[2]]
  const permitted=await m.reviewMotion(owner,bad,{only:[doc.order[3]]})
  return {a:a.check,frames:plan.frames,issues:checks.issues,checked:checks.frames.length,encoded:c.encoded.map(id=>doc.order.indexOf(id)),blocked,
   undo:JSON.stringify(original.doc.shots)===JSON.stringify(doc.shots),copy:copy.id!==doc.id,isolated:!await m.motionRecord('other',doc.id),
   film:timeline.film.clips.length,mix:timeline.film.music?.source.durationMs,paused:pause.completed,hits:a.hits.length,fallback:issue,
   problems:report.issues,permitted:permitted.issues,fixed:fixed?.issues}
 })
 console.log(JSON.stringify(qa,null,2))
 fs.writeFileSync(__dirname+'/17-review.json',JSON.stringify(qa,null,2))
 assert(qa.blocked&&qa.undo&&qa.copy&&qa.isolated&&qa.fallback)
 assert.equal(qa.issues.length,0);assert.equal(qa.frames,1800)
 assert.equal(qa.hits,qa.paused);assert(qa.hits>0)
 assert.deepEqual(qa.encoded,[2,3]);assert.equal(qa.mix,30000);assert.equal(qa.film,6)
 for(const [i,k] of [[2,'draw'],[3,'black'],[4,'missing']])assert(qa.problems.some(x=>x.index===i&&x.code===k))
 assert(!qa.permitted.length);assert(!qa.fixed.some(x=>x.blocking))
 await p.close()
})
