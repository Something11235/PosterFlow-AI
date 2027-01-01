if(require.main===module)process.env.TOURS='1'
process.env.TEST_URL=process.env.PF_PREVIEW
const {run,create,assert}=require('./base.cjs')
const {six}=require('./board.cjs')
const all=[]
async function tour(t,id,min=2){
 const {p,btn,snap}=t,trigger=p.locator('[data-feature-guide="'+id+'"]:visible').first(),modal=p.locator('dialog.cc-tour[open]')
 await trigger.waitFor({timeout:5000})
 await modal.locator('h2').waitFor({timeout:4200})
 await p.waitForTimeout(100)
 const total=Number((await modal.locator('header b').innerText()).split('/').at(-1))
 assert.ok(total>=min,id+" count "+total)
 const verify=async()=>{
   const valid=await modal.evaluate(e=>{
     const a=e.querySelector('.cc-tour-highlight'),c=e.querySelector('.cc-tour-card').getBoundingClientRect()
     return !a.hidden&&a.offsetWidth>0&&a.offsetHeight>0&&c.left>=0&&c.right<=window.innerWidth+1&&c.bottom<=window.innerHeight+1
   })
   assert(valid,id)
 }
 await verify();await snap('guide-'+id)
 await btn("跳过",modal).click();await modal.waitFor({state:'detached'});
 await trigger.click();await modal.waitFor()
 await p.keyboard.press("ArrowRight");await p.keyboard.press("ArrowLeft");await p.keyboard.press("Escape")
 await modal.waitFor({state:'detached'});await trigger.click();await modal.waitFor()
 const filesSeen=[]
 for(let i=0;i<total;i++){
   await p.waitForTimeout(60);await verify()
   if(i>0&&await modal.locator('header b').innerText()===('1 / '+total))throw Error("no advance")
   if(id==='agent'){
     const heading=await modal.locator('h2').innerText()
     const copy=await modal.locator('p').innerText()
     const chat=heading.includes('对话附件'),production=heading.includes('制作附件')
     if(chat||production){
       const key=chat?'chat':'production',label="添加附件和工具"
       filesSeen.push(key)
       const box=await p.getByRole('button',{name:label,exact:true}).boundingBox()
       const spot=await modal.locator('.cc-tour-highlight').boundingBox()
       const card=await modal.locator('.cc-tour-card').boundingBox()
       assert(box&&spot&&card)
       assert(Math.abs(box.x+box.width/2-spot.x-spot.width/2)<2&&Math.abs(box.y+box.height/2-spot.y-spot.height/2)<2)
       assert(spot.width<=box.width+12&&spot.height<=box.height+12)
       assert(box.x+box.width<=card.x||box.x>=card.x+card.width||box.y+box.height<=card.y||box.y>=card.y+card.height)
       assert.match(copy,chat?/回形针.*发送.*(对话模型|AI)/:/原图.*不随.*(聊天|消息).*选用对话附件/)
       await snap('guide-attachment-'+key)
     }
   }
   if(id==='recent'&&i===1){
     const box=await p.locator('[data-recent-hide]').boundingBox()
     const highlight=await modal.locator('.cc-tour-highlight').boundingBox()
     assert(box&&highlight&&highlight.x<=box.x+box.width/2&&highlight.x+highlight.width>=box.x+box.width/2)
   }
   if(i===total-1){
     assert.match(await modal.locator('h2').innerText(),/重看/)
     assert.equal(await trigger.getAttribute('aria-expanded'),'true')
     if(['agent','recent','motion'].includes(id))await snap('replay-'+id)
     const help=await trigger.boundingBox(),spot=await modal.locator('.cc-tour-highlight').boundingBox()
     assert(help&&spot&&spot.x<=help.x+1&&spot.y<=help.y+1&&spot.x+spot.width>=help.x+help.width-1&&spot.y+spot.height>=help.y+help.height-1,id+' replay highlight')
   }
   await btn(i===total-1?'朕已知晓':'下一步',modal).click();
 }
 if(id==='agent')assert.deepEqual(filesSeen,['chat','production'])
 await modal.waitFor({state:'detached'});await trigger.waitFor()
 assert.equal(await trigger.getAttribute('aria-expanded'),'false')
 all.push(id);console.log(id,total)
}
module.exports={tour}
if(require.main===module)run(async b=>{
 for(const width of [1440,390,320]){
 const t=await create(b,width),{p,btn,go,snap,posts,errors}=t
 const check=(...args)=>tour(t,...args)
 console.log('size',width)
 try{
 await go("video&videoMode=code");await btn("分镜剪辑").click();await check("motionStart",4)
 await btn("打开六镜样例").click();await check("motion",4)
 await p.reload();await p.locator('.mv-strip img').first().waitFor();await p.waitForTimeout(180);assert.equal(await p.locator('dialog.cc-tour[open]').count(),0)
 await go("materials")
 await p.getByText(/我的资产 · 跨项目/).click();await check('assets',3)
 await p.getByText(/免费实用工具箱/).click();await check('utilities',3)
 await go('image');await check('inspiration',4);await p.locator('#prompt').fill('一份资料 @')
 await check('mentions',3)
 assert.equal(await p.locator('#prompt').inputValue(),'一份资料 @')
 await p.locator('.pf-recipes:visible summary').first().click();await check('recipes',3)
 await btn("多模型对比").first().click();await check("compare",3);await btn('关闭多模型对比').click()
 await go("canvas");await btn("画布助手").click();await check("assistant",3);await btn("关闭画布助手").click()
 await btn('成片工作台').click();await check('film',3)
 await six(t)
 await p.getByText('分镜预览与切分',{exact:true}).click();await check("frames",3)
 await btn('批量导出').click();await p.getByText('分享工作流',{exact:true}).click();await check('share');await btn('关闭导出窗口').click()
 await btn("打开项目素材库").click();await check("library",4)
 await go("home");await check("recent")
 await go("community");await check("community",3)
 await go("agent");await check("agent",4)
 await p.locator("#pa-goal").fill("搭建画布，给春茶拍一条短片，两个镜头")
 await btn("搭建画布").click()
 await check("canvasBatch",3)
 await btn("核对生成").click()
 await btn("返回画布").click()
 await p.reload({waitUntil:"domcontentloaded"})
 await btn("核对生成").waitFor()
 assert.equal(await p.locator("dialog.cc-tour[open]").count(),0)
 assert.deepEqual(posts.filter(path=>path!=="/api/community/session"),[]);assert.deepEqual(errors,[])
 await p.close()
 }catch(e){
   console.error("Guide failure",width,p.url(),e.message,await p.evaluate(()=>Array.from(document.querySelectorAll("[data-feature-guide]"),e=>[e.dataset.featureGuide,e.disabled,e.getAttribute("aria-expanded"),localStorage.getItem("posterflow_"+e.dataset.featureGuide+"_guide_seen:guest")])))
   await snap("guide-error").catch(()=>{})
   throw e
 }
 }
})
