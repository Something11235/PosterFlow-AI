const {run,create,assert,fs,download,start,waitDone,fail,output}=require('./agent.cjs')
run(async b=>{
 for(const w of [1440,390,320]){
 const t=await create(b,w),{p,btn,errors,posts,snap}=t
 const once=w===1440
 p.setDefaultTimeout(16000)
 if(once)await p.addInitScript(()=>{
   if(window.top!==window.self)return;
   const desc=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,"srcdoc")
   Object.defineProperty(HTMLIFrameElement.prototype,"srcdoc",{...desc,set(v){
    if(this.title==='隔离试跑'&&v.includes("拾起音符")&&!window.fixtureTriggered){
      window.fixtureTriggered=true
      v=v.replace("const brand=","throw new Error('test script failed'); const brand=")
    }
    desc.set.call(this,v)
   }})
 })
 try{
  await start(t,'为虚构品牌「澄音 H1」耳机制作可旋转的 3D 展品和接住音符的小游戏，另做交互网页。',['product.png'])
  await btn("确认执行").click()
  const task=await waitDone(t,80000)
  console.log(w,task.id,task.steps.map(s=>s.tool+':'+s.elapsed))
  const record=await output(p,task,"game","report")
  console.log(w,record.first,record.repair)
  if(once){
   assert.match(record.first.error,/test script failed/)
   assert.ok(record.repair)
   fs.writeFileSync(__dirname+"/18-play.json",JSON.stringify(task,null,2))
  }
  assert.equal((await output(p,task,"scene","report")).repair,'')
  for(const tool of ['scene','game','interaction']){
    const item=task.steps.find(s=>s.tool===tool),html=item.outputs[0]
    await p.locator('.pa-file button').filter({hasText:html.name}).click()
    await p.waitForTimeout(550)
    console.log('view',tool,await Promise.all(p.frames().map(f=>f.locator('button').allTextContents().then(a=>a.slice(0,3)).catch(()=>[]))))
    const frame=p.frameLocator('.pa-preview iframe')
    if(tool==='scene'){
      await frame.locator('canvas').waitFor()
      await frame.getByRole('button',{name:'暂停旋转'}).click()
      await frame.getByRole('button',{name:'自动旋转'}).waitFor()
      await p.locator(".pa-preview").scrollIntoViewIfNeeded()
      await snap('18-scene')
      const pix=await frame.locator('canvas').evaluate(c=>c.toDataURL().slice(-130))
      let r=await frame.locator('canvas').boundingBox()
      await p.mouse.move(r.x+r.width*.43,r.y+r.height*.5)
      await p.mouse.down();await p.mouse.move(r.x+r.width*.72,r.y+r.height*.42,{steps:8});await p.mouse.up()
      await p.waitForTimeout(200)
      assert.notEqual(await frame.locator('canvas').evaluate(c=>c.toDataURL().slice(-130)),pix)
    }else if(tool==='game'){
      await frame.locator('#start').click()
      await p.waitForTimeout(1200)
      await frame.locator('#pause').waitFor()
      await snap('18-game')
      await frame.locator('#pause').click()
      await frame.locator('#start').click()
    }else{
      await frame.getByRole("button",{name:"细节"}).click()
      assert.ok((await frame.locator("p").innerText()).length>5)
      await snap('18-interact')
    }
    if(once){
     for(const [i,ext] of ["html","json"].entries()){
       await download(p,btn('下载 '+item.outputs[i].name),'18-'+tool+'.'+ext)
     }
     const offline=await b.newPage()
     await offline.context().setOffline(true)
     const path=require('node:url').pathToFileURL(__dirname+'/18-'+tool+'.html')
     await offline.goto(path.href)
     await offline.frameLocator('iframe').locator(tool==='interaction'?'nav':'canvas').waitFor({timeout:12000})
     await offline.close()
    }
  }
  if(once){
    await p.getByLabel('补充要求',{exact:true}).fill('游戏改为绿色，速度慢一点')
    await btn('调整方案').click();await btn('确认执行').click()
    const v2=await waitDone(t)
    assert.equal(task.steps[1].rid,v2.steps[1].rid)
    assert.notEqual(task.steps[2].rid,v2.steps[2].rid)
    assert.equal(task.steps[3].rid,v2.steps[3].rid)
    console.log("isolated",task.steps[2].id)
  }
  assert.deepEqual(errors.filter(e=>!once||e!=="test script failed"),[]);assert.deepEqual(posts,[])
  await p.close()
 }catch(e){await fail(t,e,'18-play-fail')}
 }
})
