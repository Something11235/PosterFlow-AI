const {run,setup,start,output,data,waitDone,approve,config,assert,verifyTask}=require('./paid.cjs')
const cases=[
  ['AI 制作新的 3D 场景',['product.png'],'sceneAI'],
  ['AI 制作一个小游戏',[],'gameAI'],
  ['AI 制作交互网页',[],'pageAI'],
  ['AI 修改游戏，把标题做些调整',['18-game.json'],'gameAI'],
  ['AI 修改附件中的场景，换个背景',['18-scene.json'],'sceneAI'],
  ['打开此游戏，把「拾起音符」改为「音符接力」',['18-game.json'],'openStudio'],
  ['打开此游戏，把「拾起音符」改为「音符接力」',['18-game.html'],'openStudio'],
  ['导入 3D 工程，将「Color(0x0e1a2d)」改为「Color(0x224466)」',['18-scene.json'],'openStudio'],
  ['重新打开',['18-interaction.json'],'openStudio'],
]
run(async b=>{
 for(const [i,[goal,files,name]] of cases.entries()){
  if(process.argv[2]&&!process.argv[2].split(',').includes(String(i)))continue
  const t=await setup(b,i%3===1?390:1440),{p,btn}=t
  p.setDefaultTimeout(16000)
  try{
   await start(t,goal,files)
   if(name.endsWith('AI'))await config(t,name,'1','gpt-6.3-astra')
   await approve(t,'2')
   const task=await verifyTask(t,17000)
   const file=await output(p,task,name,"project")
   const check=await output(p,task,name,"report")
   assert(!check.repair&&check.final.detail)
   const steps=task.steps.filter(s=>s.tool===name)
   assert.equal(steps.length,1)
   assert.equal(steps[0].outputs.find(f=>f.kind==='project').project.type,file.kind)
   assert.equal(file.kind,[0,4,7].includes(i)?"3d":"game")
   if(i===0)assert.equal(t.calls.find(c=>c.headers["x-posterflow-agent"]).body.studio.reference.slice(0,23),"data:image/jpeg;base64,")
   if(i===3)assert(file.project.html.includes('拾起星星'))
   if(i===4)assert(file.project.code.includes("0x1b3654"))
   if(i===5||i===6)assert(file.project.html.includes("音符接力"))
   if(i===7)assert(file.project.code.includes("0x224466"))
   if(i===1||i===2){
    if(await btn('作品').isVisible())await btn('作品').click()
    const frame=p.frameLocator('.pa-preview iframe')
    await frame.getByText("启动",{exact:true}).click()
    await frame.getByText("已启动",{exact:true}).waitFor()
   }
   if(i===1){
     await btn('打开专业工作区').click()
     await btn('带回精修版').waitFor()
     await p.waitForTimeout(700)
     await btn('带回精修版').click()
     await btn('确认执行').click()
     const after=await waitDone(t,13000)
     assert.equal(after.spent,task.spent)
     assert.equal(after.steps.at(-1).tool,'openStudio')
     assert.equal(task.id,after.id)
   }
   await t.snap('18-studio-'+i)
   assert.deepEqual(t.errors,[])
   console.log("ok",i,task.id)
  }catch(e){
    const task=await data(p).catch(()=>null)
    console.log("bad",i,e.message.slice(0,220),task?.error,task?.steps.map(s=>s.tool).join('/'),(await p.locator(".pa-error,[role=alert]").allTextContents()).join(" ").slice(-200))
    await t.snap("18-studio-error-"+i).catch(()=>{})
    process.exitCode=1
  }finally{await p.close()}
 }
})
