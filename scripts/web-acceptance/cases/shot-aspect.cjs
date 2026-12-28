const {create,run,assert}=require('./base.cjs')
const {board}=require('./board.cjs')
run(async b=>{
 for(const w of [1440,390,320]){
  const t=await create(b,w),{p,go,snap,btn,errors,posts}=t
  try{
    await go('canvas')
    await p.locator('[data-canvas-guide="storyboard"]').click()
    await btn("手动添加镜头").click()
    await p.locator('.cs-select-shot').first().waitFor()
    const settings=p.locator('.cs-setup .cc-param-more')
    const modal=p.locator('.cc-param-dialog[open]')
    const aspect=modal.getByRole('combobox',{name:'画幅'})
    const selected=()=>aspect.evaluate(el=>el.selectedOptions[0]?.textContent)
    const close=async()=>{await btn('关闭生成参数',modal).click();await modal.waitFor({state:'detached'})}
    await settings.click()
    assert.equal(await selected(),"由提示词决定")
    await snap("07-shot-aspect")
    await aspect.selectOption({label:"9:16"})
    await p.waitForFunction(()=>document.querySelector('.cc-param-dialog select[aria-label="画幅"]')?.value==="portrait_9_16")
    await close()
    const before=await board(p),shot=before.storyboard.shots[0]
    const video=doc=>doc.nodes.find(n=>n.id===shot.videoNodeId)
    assert.equal(before.nodes.find(n=>n.id===shot.imageNodeId).params.size,"portrait_9_16")
    await btn('视频',p.locator('.cs-mode')).click()
    await settings.click()
    assert.notEqual(await selected(),'9:16')
    await close()
    await btn('分镜图',p.locator('.cs-mode')).click()
    await settings.click()
    assert.equal(await selected(),"9:16")
    await aspect.selectOption({label:"由提示词决定"})
    await close()
    const after=await board(p)
    assert.deepEqual(video(before),video(after))
    assert.equal(after.nodes.find(n=>n.id===shot.imageNodeId).params.size,"")
    assert(!posts.length)
    assert.deepEqual(errors,[])
    console.log("New shot, explicit ratio, reset and independent video PASS",w)
  }catch(e){await snap("07-aspect-error").catch(()=>{});throw e}
  finally{await p.close()}
 }
})
