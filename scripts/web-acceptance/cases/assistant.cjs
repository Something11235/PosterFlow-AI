const {create,run,assert}=require('./base.cjs')
const {six,board}=require('./board.cjs')
run(async b=>{
 for (const width of [1440,390,320]){
  const t=await create(b,width),{p,btn,snap}=t
  try{
   await six(t);await p.waitForTimeout(280)
   const baseline=await board(p), req=t.requests.length
   await btn('画布助手').click();const box=p.getByRole('dialog',{name:'画布助手'})
   await box.getByLabel('修改要求').fill('仅将第三镜改成特写')
   await btn('本机预览修改').click();await box.getByText('修改前',{exact:true}).waitFor()
   await snap('16-review');await btn('取消修改').click()
   assert.deepEqual((await board(p)).storyboard,baseline.storyboard)
   await btn('本机预览修改').click();await btn('确认修改').click()
   await btn('撤销助手修改').waitFor()
   const now=await board(p)
   const shots=structuredClone(baseline.storyboard.shots)
   shots[2].camera='特写';assert.deepEqual(now.storyboard.shots,shots)
   assert.deepEqual(now.nodes,baseline.nodes)
   await btn('撤销助手修改').click(); await box.getByText(/已撤销编辑/).waitFor()
   assert.deepEqual((await board(p)).storyboard,baseline.storyboard)
   await btn('关闭画布助手').click();await snap('16-restored')
   assert(!t.requests.slice(req).some(path=>path.includes('canvas-ai')))
   assert.deepEqual(t.posts,[]);assert.deepEqual(t.errors,[])
   console.log('16 scoped preview cancel confirm undo',width)
  }catch(e){await snap('16-fail');console.log((await p.locator('body').innerText()).slice(-420));throw e}
  finally{await p.close()}
 }
})
