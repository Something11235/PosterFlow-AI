const {run,create,assert,start,waitDone,fail,output,download}=require("./agent.cjs")
run(async b=>{
 const jobs={ppt:'做一个五页 PPT',game:'做一个小游戏',canvas:'做一份画布和工作流',motion:'制作一个 6 秒横版宣传片',scene:"制作一件可旋转的 3D 展品"}
 for(const [id,text] of Object.entries(jobs)){
  if(process.argv[2]&&!process.argv.slice(2).includes(id))continue;
  const w=id==='game'||id==='motion'?390:1440
  const t=await create(b,w),{p,btn,posts,snap,errors}=t
  p.setDefaultTimeout(16000)
  try{
   await start(t,"为「澄音 H1」耳机"+text,['product.png'])
   await btn("确认执行").click()
   const before=await waitDone(t)
   await btn('打开专业工作区').click()
   await btn('带回精修版').waitFor()
   console.log('open',id,p.url(),before.id)
   await p.waitForTimeout(750)
   await snap("18-refine-"+id)
   if(id==='ppt'){
    await btn("新建页").first().click()
    await p.getByLabel('页标题',{exact:true}).fill("新增测试页")
    await btn("新建此页").click()
    await p.getByText("2 / 6 页",{exact:true}).waitFor()
   }else if(id==='canvas'){
    await p.locator('.cs-select-shot').first().click()
    const field=p.getByLabel('镜头名称',{exact:true}).first()
    await field.fill("回传后的片头");await field.blur()
   }else if(id==='motion'){
    const shot=btn("选择第 3 镜")
    if(await shot.isVisible())await shot.click()
    if(await btn("锁定镜头").isVisible())await btn('锁定镜头').click()
   }else if(id==='game'){
    await btn('源码').first().click()
    const code=p.getByLabel('index.html 源码',{exact:true}).first()
    const prev=await code.inputValue()
    assert.ok(prev.includes('拾起音符'))
    await code.fill(prev.replace('拾起音符','音符接力'))
    await btn('应用并运行').first().click()
   }else if(id==='scene'){
    await btn('源码').first().click()
    const code=p.locator('textarea:visible').first()
    const prev=await code.inputValue()
    assert.ok(prev.includes('THREE.'))
    await code.fill(prev.replace('0x0e1a2d','0x0b173d'))
    await btn('应用并运行').first().click()
   }
   await p.waitForTimeout(750)
   await btn('带回精修版').click()
   await btn('确认执行').waitFor();await btn("确认执行").click()
   const after=await waitDone(t)
   assert.equal(after.id,before.id);assert.equal(after.version,2)
   console.log('after',id,after.steps.filter(s=>s.outputs.some(f=>f.version===2)).map(s=>s.tool))
   if(id==='ppt'){
    await p.locator('.pa-preview pre').filter({hasText:"新增测试页"}).waitFor()
    await download(p,btn("下载 "+after.steps.find(s=>s.tool==="slides").outputs[0].name),"18-refined.pptx")
   }
   if(id==='canvas')assert.equal((await output(p,after,'canvas','canvas')).shots[0].title,"回传后的片头")
   if(id==='game')assert.ok((await output(p,after,'game','project')).project.html.includes("音符接力"))
   if(id==='scene')assert.ok((await output(p,after,'scene','project')).project.code.includes('0x0b173d'))
   await snap("18-return-"+id)
   assert.deepEqual(posts,[]);assert.deepEqual(errors,[])
   await p.close()
  }catch(e){await fail(t,e,'18-refine-fail-'+id)}
 }
})
