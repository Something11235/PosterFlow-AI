const {run,create,assert,fs,download,start,waitDone,fail}=require('./agent.cjs')
run(async b=>{
 for(const w of process.argv.includes('all')?[1440,390,320]:[1440]){
 const t=await create(b,w),{p,btn,snap,errors,posts}=t
 p.on('console',m=>{if(m.type()==="error")console.log(m.text().slice(0,200))})
 try{
  await start(t,'为虚构品牌「澄音 H1」做一份五页 PPT、两张海报和一张报价表。产品是深蓝色耳机，面向通勤人群。样品报价 269 元，数量 20 副。'+(w===1440?'另做 Word 文档，PDF、图表，打包。':''),w===390?[]:['product.png'])
  await snap('18-proposal-plan')
  await btn("确认执行").click()
  const task=await waitDone(t)
  console.log('plan',task.id,task.steps.map(s=>s.tool))
  assert.equal(task.steps.filter(s=>s.tool==='poster').length,2)
  const files=task.steps.flatMap(s=>s.outputs).filter(f=>!f.internal)
  console.log(files.map(f=>[f.name,f.size]))
  assert.ok(files.every(f=>f.size>60))
  if(w===1440)fs.writeFileSync(__dirname+'/18-proposal.json',JSON.stringify(task,null,2))
  await snap("18-proposal")
  for(const [i,file] of files.entries()){
   const ext=file.name.split('.').at(-1)
   await p.locator('.pa-file button').filter({hasText:file.name}).first().click()
   await p.locator(".pa-preview").waitFor()
   if(['pptx','docx','xlsx'].includes(ext)){
     const text=await p.locator('.pa-preview pre').innerText()
     assert.match(text,/澄音 H1/)
     assert.match(text,/269/)
   }
   if(ext==='png')await snap('18-product-'+i)
   if(w===1440)await download(p,btn("下载 "+file.name),'18-'+file.name)
  }
  if(w===1440){
   await p.getByLabel('补充要求',{exact:true}).fill("同一品牌再出一份三页 PPT")
   await btn('调整方案').click()
   await btn("确认执行").click()
   const next=await waitDone(t)
   assert.equal(next.steps.at(-1).params.pages,3)
   assert.deepEqual(task.steps.map(s=>s.rid),next.steps.slice(0,task.steps.length).map(s=>s.rid))
   console.log('added',next.steps.at(-1).outputs[0].note)
   const values=files.filter(f=>['docx','xlsx','pptx'].includes(f.kind)).map(f=>'../18-'+f.name)
   await start(t,'修改已有的文件，将指定名称替换为新品牌',values)
   const edit=p.locator('[data-tool=revise]')
   await edit.locator(':scope > summary').click()
   await edit.getByLabel('原文').fill('澄音 H1')
   await edit.getByLabel('替换为').fill('澄音 H2')
   await btn('确认执行').click()
   const revised=await waitDone(t)
   console.log('updated',revised.steps.at(-1).outputs.map(o=>o.note))
   for(const f of revised.steps.at(-1).outputs)await download(p,btn('下载 '+f.name),'18-'+f.name)
  }
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
  await p.close()
 }catch(e){await fail(t,e,'18-proposal-fail')}
 }
})
