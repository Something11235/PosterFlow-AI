const {run,create,assert,fs,start,waitDone,fail,output}=require('./agent.cjs')
run(async b=>{
 const t=await create(b,390),{btn,p,errors,posts,snap}=t
 const report=[]
 try{
  for(const [goal,files,expected] of [
   ['把图片做 3×2 网格切分，裁剪，拼接图片，加水印，批量命名和读取参数，打包。',['six.png','product.png'],['slice','crop','join','watermark','rename','probe','package']],
   ['为「澄音 H1」建立创作画布和可分享的工作流，保留参考图。',['product.png'],['canvas','workflow']],
   ['视频截帧、提取音轨，读取参数。',['clip1.mp4'],['still','wav','probe']],
   ['把 6 秒素材混音并分析节拍。',['sound.wav','sound.wav'],['mix','beats']],
   ['为云层转场做 6 秒拟音。',[],['foley']],
  ]){
   await start(t,goal,files)
   await btn("确认执行").click()
   const task=await waitDone(t)
   console.log(task.id,task.steps.map(s=>s.tool+" × "+s.outputs.length))
   for(const tool of expected)assert.ok(task.steps.find(s=>s.tool===tool)?.outputs.length,tool)
   if(expected.includes('slice'))assert.equal(task.steps.find(s=>s.tool==='slice').outputs.length,6)
   if(expected.includes('workflow')){
    const board=await output(p,task,'canvas','canvas')
    assert.equal(board.shots.length,6)
    assert.ok(board.shots.every(s=>s.references.length===1))
    const flow=await output(p,task,'workflow','workflow')
    assert.ok(flow.nodes.length>20)
    assert.doesNotMatch(JSON.stringify(flow),/product.png|澄音|assetId|owner|requestId/)
    await snap("18-flow")
   }
   report.push(task)
   fs.writeFileSync(__dirname+'/18-local.json',JSON.stringify(report,null,2))
  }
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
 }catch(e){await fail(t,e,'18-local-fail')}
})
