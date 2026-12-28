process.env.TEST_URL=process.env.PF_FIXTURE
process.env.TOURS='1'
process.env.MOCK_WORKER='1'
const {run,create,root,assert}=require('./base.cjs')
const A='17e41026-9cc0-40d6-96d1-98686d9e780a',B='27e41026-9cc0-40d6-96d1-98686d9e780b'
const pref='posterflow_agent_guide_seen'
run(async b=>{
 const {p,go,btn,errors}=await create(b,390)
 const seen=new Set(),writes=[]
 let active=A
 const user=()=>({id:active,role:'authenticated',email:'visitor@fixture.invalid',app_metadata:{},
     user_metadata:seen.has(active)?{[pref]:true}:{}})
 await p.route(root+'/api/**',async route=>{
   const r=route.request(),url=new URL(r.url())
   if(url.pathname==='/api/auth/proxy/user'){
     if(r.method()==='PUT'){
       const data=r.postDataJSON().data
       assert.deepEqual(data,{[pref]:true})
       seen.add(active);writes.push(active)
     }
     return route.fulfill({json:user()})
   }
   if(url.pathname.startsWith('/api/account/usage-notice/'))
     return route.fulfill({json:{user_id:active,version:url.pathname.split('/').at(-1),accepted_at:new Date().toISOString()}})
   return route.continue()
 })
 await p.addInitScript(id=>{
   if(window.top!==window.self)return
   const current=sessionStorage.getItem("fixture-id")||id
   localStorage.setItem("sb-testagent-auth-token",JSON.stringify({access_token:"fixture-only",refresh_token:"fixture-only",
      token_type:"bearer",expires_at:Math.floor(Date.now()/1000+3600),
      user:{id:current,role:"authenticated",app_metadata:{},user_metadata:{}}}))
 },A)
 let release,hit=false
 const pause=new Promise(resolve=>{release=resolve})
 await p.route(/\/assets\/FeatureWalkthrough-.*\.js/,async route=>{hit=true;await pause;return route.continue()})
 await go("agent")
 const modal=p.locator("dialog.cc-tour[open]")
 await p.locator('[data-feature-guide="agent"]').waitFor()
 for(let i=0;i<40&&!hit;i++)await p.waitForTimeout(125)
 assert(hit)
 assert.equal(await p.evaluate(key=>localStorage.getItem(key),pref+":"+A),null)
 release()
 await btn("跳过",modal).click()
 await modal.waitFor({state:"detached"})
 await p.waitForFunction(key=>localStorage.getItem(key)==="synced",pref+":"+A)
 await p.reload({waitUntil:'domcontentloaded'})
 await p.locator('[data-feature-guide="agent"]').waitFor()
 await p.waitForTimeout(300)
 assert.equal(await modal.count(),0)
 await p.locator('[data-feature-guide="agent"]').click()
 await modal.waitFor()
 await p.keyboard.press("Escape")
 await modal.waitFor({state:"detached"})
 assert.deepEqual(writes,[A])
 active=B
 await p.evaluate(id=>sessionStorage.setItem('fixture-id',id),B)
 await go("agent")
 await btn("跳过",modal).click()
 await p.waitForFunction(key=>localStorage.getItem(key)==="synced",pref+":"+B)
 assert.deepEqual(writes,[A,B])
 active=A
 await p.evaluate(([key,id])=>{sessionStorage.setItem('fixture-id',id);localStorage.removeItem(key)},[pref+":"+A,A])
 await go("agent")
 await p.waitForFunction(key=>localStorage.getItem(key)==="synced",pref+":"+A)
 assert.equal(await modal.count(),0)
 assert.deepEqual(writes,[A,B])
 assert.deepEqual(errors,[])
 console.log("ok two accounts, delayed first paint, replay, remote preference")
})
