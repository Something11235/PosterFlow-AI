const {create,run,assert}=require('./base.cjs')
const {six,board}=require('./board.cjs')
run(async b=>{
 for(const width of [1440,390,320]){
 const t=await create(b,width),{p,go,snap,btn,posts,requests,errors}=t
 try{
 await go('home');await p.waitForTimeout(800);assert.equal(await p.locator('.pf-recent').count(),0);
 await six(t)
 const id=(await board(p)).id
 requests.length=0;await go('home')
 const recent=p.locator('.pf-recent')
 await recent.waitFor();await recent.evaluate(e=>e.scrollIntoView({block:"center"}));await snap('12-recent')
 console.log(width,requests)
 await recent.getByRole('button',{name:/30 秒剧情短片/}).click()
 await p.locator('.cs-workbench').waitFor()
 assert.equal((await board(p)).id,id)
 await go('home');await btn('隐藏最近创作').click()
 await go('home');await btn('显示最近创作').waitFor()
 assert.equal(await recent.count(),0)
 await btn('显示最近创作').click();await recent.waitFor()
 await p.evaluate(async id=>{
 const db=await new Promise(res=>{const req=indexedDB.open('posterflow-creation-canvas');req.onsuccess=()=>res(req.result)})
 await new Promise(res=>{const tx=db.transaction('projects','readwrite');tx.objectStore('projects').delete(['guest',id]);tx.oncomplete=res})
 db.close()
 },id)
 await go('home');await p.waitForTimeout(350)
 assert.equal(await recent.getByRole("button",{name:/30 秒剧情短片/}).count(),0)
 assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);console.log("12 OK",width)
 }catch(e){await snap("12-fail");throw e}finally{await p.close()}
 }
})
