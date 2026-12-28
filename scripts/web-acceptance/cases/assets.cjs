const {create,run,fs,assert}=require('./base.cjs');
const {six,board,example}=require('./board.cjs');
run(async b=>{
 for(const width of [1440,390,320]){
 const t=await create(b,width),{p,go,snap,btn,errors,posts}=t;
 p.setDefaultTimeout(5800)
 try{
 await six(t);const file=await example(p)
 await btn('打开项目素材库').click()
 await btn('新建素材').click()
 await p.getByPlaceholder('例如，主角雨衣').fill('耳机')
 await p.locator('.cl-new input[type=file]').setInputFiles(file);
 await btn('保存当前版本到我的资产').click()
 await p.getByText(/已保存到我的资产/).first().waitFor()
 const a=await board(p)
 await btn('我的项目').click()
 await btn('新建项目').click()
 await btn('使用创作流程模板').click()
 await p.locator('.cw-template-option').click();await p.fill('#cc-template-brief','第二个项目');await btn('创建项目').click();await btn('使用六镜结构草稿').click();
 await btn('打开项目素材库').click()
 await p.locator('.cl-workbench summary').filter({hasText:'从我的资产'}).click();
 await p.getByLabel('搜索我的资产').fill("耳机")
 await btn('引用').click();await p.getByText(/本项目保存独立副本/).waitFor()
 await p.getByLabel('绑定镜头 3',{exact:true}).check();await btn('应用到 1 个镜头').click()
 await p.waitForTimeout(180)
 const c=await board(p);assert.notEqual(a.id,c.id)
 assert.equal(c.projectLibrary[0].versions[0].personal.number,1)
 assert.equal(c.edges.at(-1).to,c.storyboard.shots[2].imageNodeId)
 await snap('08-library')
 await go('materials')
 await p.getByText(/我的资产 · 跨项目/).click()
 await btn('添加资产').click();await p.getByLabel("新资产类型").selectOption("scene");await p.getByLabel("新资产名称").fill("车站")
 await p.getByLabel("添加个人资产图片").setInputFiles(file)
 await p.getByText(/已存入/).waitFor()
 await p.getByLabel("删除资产 耳机").click()
 await p.getByText(/相关项目/).waitFor();await snap('08-delete')
 await btn('取消',p.locator('.pf-shelf')).click();
 await go('image');const f=p.locator('#prompt');
 await f.fill('@耳机')
 const panel=p.locator('.pf-mentions:visible')
 await btn('引用',panel).click();await p.waitForTimeout(100)
 assert.equal(await f.inputValue(),'@图1')
 await f.fill('@图1 在 @车站');await btn('引用',panel).click();await p.waitForTimeout(100)
 await p.keyboard.insertText(' 等车')
 await panel.locator('summary').click()
 await btn('前移图2').click()
 assert.equal(await f.inputValue(),'@图2 在 @图1 等车')
 await panel.evaluate(e=>e.scrollIntoView({block:'center'}));await snap('09-mention')
 const recipe=p.locator('.pf-recipes:visible')
 await recipe.locator('summary').click();await p.getByLabel('配方名称').fill('车站灯光')
 await btn('保存当前配方').click();await btn('预览套用').click()
 await recipe.getByText(/替换当前模型/).waitFor()
 await recipe.evaluate(e=>e.scrollIntoView({block:'center'}));await snap("10-recipe")
 await btn('取消套用').click()
 await f.fill('原文不变')
 await btn('预览套用').click()
 await btn('取消套用').click()
 assert.equal(await f.inputValue(),'原文不变')
 await btn('预览套用').click()
 if(await btn('确认套用').isDisabled())console.log((await recipe.innerText()).slice(-210))
 await btn('确认套用').click()
 assert.equal(await f.inputValue(),'@图2 在 @图1 等车')
 assert.deepEqual(posts,[]);assert.deepEqual(errors,[])
 console.log('08-10 OK',width)
 }catch(e){await snap('08-fail');console.log((await p.locator('body').innerText()).slice(0,690));throw e}finally{await p.close()}
 }
})
