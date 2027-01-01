process.env.TEST_URL||=process.env.PF_PREVIEW
const {create,run,assert,root}=require('./base.cjs')
const api=root+'/api/community/'
async function actor(b,account,w){
 const t=await create(b,w),{p}=t
 await p.route(api+'**',r=>r.continue())
 p.on('response',async r=>{if(r.url().startsWith(api)&&r.status()>=400)console.log(r.status(),r.url(),(await r.text().catch(()=>'' )).slice(0,160))})
 const json=async res=>{const v=await res.json();assert(res.ok(),JSON.stringify(v));return v}
 const post=(path,data)=>p.request.post(api+path,{data}).then(json)
 const session=await post('session',{account});assert.ok(session)
 async function feed(id){await p.getByLabel('作品排序').selectOption(id);await p.waitForTimeout(250)}
 const open=title=>p.locator('.community-card-open').filter({visible:true}).and(p.getByRole('button',{name:new RegExp(title)})).first().click()
 return {...t,feed,open,post,json}
}
module.exports={actor,api}
if(require.main===module)run(async b=>{
 const a=await actor(b,'admin',1440),c=await actor(b,'creator',390),r=await actor(b,'reader',320)
 const n=String(Date.now()).slice(-6),title='雨后站台 '+n
 await c.post('posts',{title,description:'夜里刚停的雨',kind:'prompt',request_id:require('crypto').randomUUID(),content:'晚归的旅人，潮湿的站台，远处一盏暖黄的灯。'})
 await a.go('community')
 assert.equal(await a.p.locator('.community-sort option[value=groups]').count(),0)
 await a.open(title)
 await a.btn('添加 R18 标签').click()
 await a.btn('移除 R18 标签').waitFor()
 await a.p.locator('dialog .cq-reveal').waitFor()
 await a.p.locator('summary').filter({hasText:'作品管理'}).click()
 await a.btn('设为精选').click();await a.btn('移出精选').waitFor();await a.p.keyboard.press('Escape')
 await c.go('community');await c.feed('featured');await c.open(title)
 await c.p.getByText('管理员已标记',{exact:false}).waitFor()
 assert.equal(await c.btn('移除 R18 标签').count(),0)
 await c.p.keyboard.press('Escape')
 await r.go('community')
 const card=r.p.locator('.community-card').filter({hasText:title})
 await card.locator('.cq-reveal').waitFor()
 await r.snap('13-veil')
 await r.feed('adult')
 await card.waitFor()
 assert.equal(await card.locator('.cq-reveal').count(),0)
 await r.open(title)
 await r.p.locator('dialog .community-detail-section').waitFor()
 await r.p.keyboard.press('Escape')
 await r.feed('latest')
 await card.locator('.cq-reveal').click()
 await r.snap('13-revealed')
 await r.btn('点赞《'+title+'》').click()
 await r.btn('收藏《'+title+'》').click()
 await r.open(title)
 await r.p.getByPlaceholder('和创作者聊聊这件作品…').fill('这个镜头让人想起回家的路。')
 await r.btn('发送评论').click();await r.p.getByText('这个镜头让人想起回家的路。').waitFor()
 await r.p.locator('.cq-author-link').click()
 await r.p.locator('.cq-discover .pf-primary').waitFor();if(await r.btn('取消关注').isVisible()){await r.btn('取消关注').click();await r.btn('关注作者').waitFor()};await r.btn('关注作者').click();await r.btn('取消关注').waitFor()
 await r.snap('13-profile')
 await r.feed('following');await r.p.locator('.community-card').filter({hasText:title}).waitFor()
 await r.feed('rank7');await r.p.locator('.community-card').filter({hasText:title}).waitFor()
 await r.snap('13-rank')
 await c.feed('notices');await c.p.locator('.cq-discover').getByText(/关注了你/).first().waitFor()
 await c.snap('13-notices')
 await c.feed('latest');await c.open(title)
 await c.p.locator('summary').filter({hasText:'作品管理'}).click()
 c.p.once('dialog',async d=>d.accept());await c.btn('转为私密').click()
 await c.p.locator('dialog:modal').waitFor({state:'hidden'})
 await c.feed('private');await c.p.locator('.cq-discover summary').filter({hasText:title}).waitFor()
 for(const v of ['rank7','featured','following','adult','latest']){
   await r.feed(v)
   assert.equal(await r.p.locator('.community-card').filter({hasText:title}).count(),0)
 }
 for(const t of [a,c,r]){assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[]);await t.p.close()}
 console.log('13 all three account roles, author, follow, notifications, rank, private, R18 label and filtering OK')
})
