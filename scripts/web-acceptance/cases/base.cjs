const {chromium} = require(process.env.PF_PLAYWRIGHT || 'playwright')
const assert = require('node:assert/strict'),fs=require('node:fs');
const root=process.env.TEST_URL || process.env.PF_PREVIEW
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(root)) throw Error('Use the isolated preview from run.py')
async function create(b,width=1440,theme=width===390?'light':'dark'){
  const mobile=width<600;
  const options={viewport:{width,height:mobile?844:956},isMobile:mobile,hasTouch:mobile,acceptDownloads:true}
  const p=process.env.MULTI?(await b.newContext(options)).newPage():b.newPage(options)
  return pageSetup(await p,width,theme)
}
async function pageSetup(p,width,theme){
  p.setDefaultTimeout(18000)
  // Mock only the top-level feature check. Playwright's global worker blocker
  // also probes navigator.serviceWorker inside opaque game/3D frames and throws.
  if(process.env.MOCK_WORKER)await p.addInitScript(()=>{
    if(window.top===window.self)delete Navigator.prototype.serviceWorker
  })
  const errors=[],requests=[],posts=[];
  p.on('requestfailed',r=>{
    const url=new URL(r.url())
    if(url.origin===root&&r.failure()?.errorText!=='net::ERR_ABORTED')
      console.warn('Request failed',r.method(),url.pathname,r.failure()?.errorText)
  })
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,200))})
  if(!process.env.TOURS)await p.addInitScript(names=>{if(window.top===window.self)for(const name of names)localStorage.setItem("posterflow_"+name+"_guide_seen:guest","seen");},["inspiration","compare","frames","library","assets","mentions","recipes","utilities","recent","community","share","workflow","canvasBatch","film","assistant","motionStart","motion","agent"].filter(name=>!process.env.TEST_REPLAY||name!=="workflow"));
  await p.addInitScript(t=>{
    if(window.top!==window.self)return;
    // null exercises a fresh browser. Never overwrite the user's selection on reload.
    if(t && localStorage.getItem('posterflow.theme.v1')===null)localStorage.setItem('posterflow.theme.v1',t);
    localStorage.setItem('posterflow.usage-notice.accepted','2026-11-29.1');
    localStorage.setItem('posterflow_canvas_guide_seen:guest','seen');
  },theme)
  await p.addLocatorHandler(p.locator('dialog:modal').filter({has:p.locator('#popup-announcement-title')}),()=>p.keyboard.press('Escape'))
  await p.route('**/*',async route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin!==root)return route.abort();
    if(/\.bin$/i.test(u.pathname)){
      errors.push('Unexpected standalone binary download '+u.pathname)
      return route.abort()
    }
    if(process.env.TOURS&&root===process.env.PF_PREVIEW&&u.pathname==='/api/community/session'&&r.method()==='POST')return route.continue()
    if(r.method()!=='GET'&&r.method()!=='HEAD') {posts.push(u.pathname);return route.abort()}
    // Buffer the entire small HTML response including real headers before
    // handing it to Edge. Werkzeug streams in 8 KiB chunks and concurrent
    // navigations on Windows sometimes close the connection between chunks.
    if(r.method()==='GET'&&r.resourceType()==='document'&&u.pathname==='/'){
      const response=await route.fetch({timeout:18000,maxRetries:1})
      try{return await route.fulfill({response})}finally{await response.dispose()}
    }
    // Vite chunks are immutable for the duration of this isolated build. Keeping
    // them on disk avoids opening thousands of one-use Werkzeug connections.
    if(r.method()==='GET'&&/^\/assets\/[a-zA-Z0-9_.-]+\.(?:css|js|woff2?|png|webp|svg)$/.test(u.pathname)){
      const folder=root===process.env.PF_FIXTURE?'fixture-dist':'web-dist'
      const file=__dirname+'/'+folder+u.pathname
      if(fs.existsSync(file))return route.fulfill({path:file})
    }
    if(u.pathname.startsWith('/api/'))requests.push(u.pathname);
    if(u.pathname.startsWith('/_vercel'))return route.fulfill({contentType:'application/javascript',body:''})
    return route.continue();
  })
  const snap=async name=>{
    await p.waitForTimeout(170)
    const dim=await p.evaluate(()=>[document.documentElement.clientWidth, document.documentElement.scrollWidth])
    assert.equal(dim[0],dim[1],name+' overflows the viewport')
    await p.screenshot({timeout:25000,path:__dirname+'/'+name+'-'+width+'.png',animations:'disabled'})
  }
  const btn=(name,where=p)=>where.getByRole('button',{name,exact:true})
  const palettes={'深色主题':['dark','original'],'浅色主题':['light','original'],'极光主题':['dark','aurora']}
  const checkTheme=async name=>{
    await btn('切换主题').waitFor()
    const actual=await p.locator('html').evaluate(el=>[el.dataset.theme,el.dataset.backdrop])
    assert.deepEqual(actual,palettes[name],name)
  }
  const chooseTheme=async name=>{
    await btn('切换主题').click()
    const item=p.getByRole('menuitemradio',{name,exact:true})
    await item.click()
    await item.waitFor({state:'hidden'})
    await checkTheme(name)
  }
  const go=async area=>{
    const url=root+'/?area='+area
    try{await p.goto(url,{waitUntil:'domcontentloaded',timeout:35000})}
    catch(error){
      // Only retry this idempotent GET. Never replay a click, upload or task.
      if(error.name!=="TimeoutError"||!["about:blank",url].includes(p.url()))throw error
      console.warn("Retrying timed-out navigation",area)
      await p.goto(url,{waitUntil:'domcontentloaded',timeout:35000})
    }
    await p.waitForTimeout(440)
  }
  return {p,go,snap,btn,chooseTheme,checkTheme,errors,requests,posts}
}
async function run(fn){
 const b=await chromium.launch({channel:process.env.PF_CHANNEL || undefined,headless:true,args:['--enable-unsafe-swiftshader']})
 try{await fn(b)}finally{await b.close()}
}
module.exports={root,assert,fs,create,run}
