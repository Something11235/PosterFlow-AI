const {run,setup,start,output,data,waitDone,fail,approve,config,assert,verifyTask,fs}=require('./paid.cjs')
const {download}=require('./agent.cjs')
const cases=[
 ['按画布智能拆镜，展示耳机',[],['canvasStory']],
 ['画布图片反推',['product.png'],['canvasAnalysis']],
 ['画布提示词助写，设计一副耳机',[],['canvasPrompt']],
 ['给一份 PPT 内容建议',['brief.txt'],['pptCoach']],
 ['请做三页 PPT 智能大纲',['brief.txt'],['pptOutline','pptPage']],
 ['请 AI 制作三页 PPT',['brief.txt'],['pptCompose','pptEdit']],
 ['AI 修改这份 PPT 第2页，润色文案',['base.pptx'],['pptRevise']],
 ['给 PPT 第2页添加动效',['base.pptx'],['pptMotion']],
]
run(async b=>{
 let failures=0
 for(const [i,[goal,files,tools]] of cases.entries()){
  if(process.argv[2]&&!process.argv[2].split(',').includes(String(i)))continue
  const t=await setup(b,i===4?390:1440),{p,btn}=t
  p.setDefaultTimeout(16000)
  try{
    await start(t,goal,files)
    for(const tool of tools){
      const step=p.locator('[data-tool="'+tool+'"]')
      if(!await step.count()){
        if(!['pptPage','pptEdit'].includes(tool))throw Error('Missing '+tool)
        await btn("添加制作步骤").click()
        await p.getByLabel("搜索制作工具").fill(tool)
        await p.locator('[data-add-tool="'+tool+'"]').click()
      }
      await config(t,tool,'1',null,async s=>{
        if(tool==='pptPage'||tool==='pptEdit')await s.getByLabel("指定页码").fill("2")
        if(tool==='pptEdit')await s.getByLabel('发给模型的要求').fill('把标题改成「改动标题」')
      })
    }
    await approve(t,'3')
    const task=await verifyTask(t,20000)
    const res=task.steps.find(s=>s.tool===tools.at(-1))
    assert.equal(task.spent,6257*tools.length)
    const calls=t.calls.filter(c=>c.headers['x-posterflow-agent'])
    if(i===0){
      const actual=await output(p,task,"canvasStory","shots")
      assert.equal(actual.shots.length,6)
      assert.equal(actual.shots[1].imagePrompt,"蓝色耳机")
      assert.equal(task.steps.at(-1).tool,"canvas")
    }
    if(i===1)assert.equal(calls[0].body.image.slice(0,23),"data:image/jpeg;base64,")
    if(i===4)assert.equal(calls.at(-1).body.page_index,1)
    if(i===5){
      const a=await output(p,task,'pptCompose','deck'),c=await output(p,task,'pptEdit','deck')
      assert.equal(a.slides.length,3)
      assert.deepEqual(a.slides[0],c.slides[0])
      assert.deepEqual(a.slides[2],c.slides[2])
      assert.equal(c.slides[1].elements[0].text,"改动标题")
    }
    if(i>=6){
      const body=calls[0].body
      assert(body[i===6?'original_edit':'motion_only'])
      assert(!JSON.stringify(body).includes('base64'))
      assert.equal(body.page_index,1)
    }
    if(i>=4){
      const f=res.outputs.find(o=>o.kind==='pptx')
      assert(f.size>1024&&f.project.type==="ppt")
      if(await btn("作品").isVisible())await btn("作品").click()
      await p.locator('.pa-file button').filter({hasText:f.name}).first().click()
      await download(p,btn("下载 "+f.name),"18-"+res.tool+".pptx")
    }
    assert.deepEqual(t.errors,[])
    await t.snap('18-'+tools.at(-1))
    console.log('ok',i)
  }catch(e){
    failures++
    const task=await data(p).catch(()=>null)
    console.log('bad',i,e.message.slice(0,220),task?.status,task?.error,(await p.locator('.pa-error').allTextContents()).join(' '),task?.steps.map(s=>s.tool).join('/'))
    await t.snap('18-writing-error-'+i)
  }finally{await p.close()}
 }
 if(failures)throw Error(failures+' failed')
})
