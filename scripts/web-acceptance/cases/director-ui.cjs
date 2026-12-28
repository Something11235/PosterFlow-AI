const {run,create,assert,fs}=require('./base.cjs')
async function download(p,el,name,timeout=20000){
  const event=p.waitForEvent("download",{timeout});await el.click();
  const file=await event;await file.saveAs(__dirname+"/"+name);console.log(name,fs.statSync(__dirname+"/"+name).size);
}
async function exercise(t,full=true){
 const {p,go,snap,btn,errors,posts,requests}=t;
 await go("video&videoMode=code");
 await p.evaluate(()=>{window.showSaveFilePicker=undefined});
 p.on("dialog",async d=>{console.log("dialog",d.type());await d.accept()})
 const stage=p.locator('.mv-studio'),click=label=>{console.log(label);return btn(label,stage).click()}
 const waitForText=async text=>stage.getByText(text,{exact:false}).first().waitFor()
 const exportAt=async (ratio,name,stop)=>{
  await click('导出');await click('测试导出能力');
  const exportBtn=stage.getByRole('button',{name:/检查并导出成片|继续导出/});
  await exportBtn.click()
  if(stop){
    await p.waitForFunction(()=>!!document.querySelector('.mv-status progress')&&/导出|渲染|绘制/.test(document.querySelector('.mv-status').textContent)&&document.querySelector('.mv-status progress').value>.22,null,{timeout:180000});
    await click('停止');await waitForText("已停止");await click("关闭提示");
    await click("继续导出");
  }
  await p.waitForFunction(()=>/成片已就绪/.test(document.querySelector('.mv-receipt')?.textContent)||document.querySelector('.mv-status[role=alert]'),null,{timeout:600000});
  console.log('receipt',await stage.locator(".mv-inspector").innerText())
  await waitForText('成片已就绪')
  await snap("17-finished-"+ratio)
  await download(p,btn('下载成片',stage),name+'.mp4')
  await stage.locator('summary').filter({hasText:'工程包'}).click()
  await download(p,btn("下载分镜工程",stage),name+".pfmotion.zip")
  await download(p,btn("另存字幕",stage),name+".srt")
 }
 try{
  const before=requests.length
  await btn("体验六镜样例").click();await waitForText("1800 帧")
  await p.waitForFunction(()=>document.querySelectorAll('.mv-strip img').length===6)
  await snap("17-director")
  console.log('sample',p.url(),requests.slice(before))
  await click("播放预览");await p.waitForTimeout(500);await click("暂停预览");
  await click("声音");await stage.locator('summary').first().click();await click("单独试听");
  await stage.locator('audio').waitFor();await stage.locator('audio').evaluate(e=>e.pause());
  await snap("17-tracks")
  await click("锁定原创程序配乐");await waitForText("原创程序配乐 · 已锁定")
  await click("选择第 3 镜");await click("锁定镜头");await waitForText("本镜已锁定");await click("锁定镜头")
  const direction=stage.getByPlaceholder(/金色/)
  await direction.fill("只改第三镜的产品颜色为金色");await click("本机预览修改");await click("查看修改前");await click("查看修改后")
  await stage.locator('.mv-change').scrollIntoViewIfNeeded();await snap('17-compare')
  await click("采用修改");await direction.waitFor()
  assert.equal(await stage.locator('input[name=color]').inputValue(),'#e8b965')
  await click("撤销上一版");await p.waitForFunction(()=>document.querySelector('[name=color]')?.value!=='#e8b965')
  console.log('pre-reload',await stage.locator('.mv-head').innerText());await p.reload();console.log('post-reload',p.url());await waitForText("1800 帧");await p.evaluate(()=>{window.showSaveFilePicker=undefined})
  assert.equal(await stage.locator('.mv-strip button').count(),6);
  assert.equal(posts.length,0);assert.deepEqual(errors,[])
  if(!full)return;
  await exportAt("wide","17-wide",true)
  await click("方案");await stage.locator('select[name=ratio]').selectOption("9:16")
  await click("预览方案修改");await click("采用修改");await waitForText("9:16 · 60 fps");
  await exportAt("vertical","17-tall",false)
  await click("送至成片工作台");await p.waitForURL(/area=canvas/);await p.waitForTimeout(900)
  console.log(p.url());await snap('17-transfer')
  await go('video&videoMode=code')
  await p.locator('.cv-files input[type=file]').setInputFiles(__dirname+'/17-wide.pfmotion.zip')
  await waitForText('1800 帧');await waitForText("16:9 · 60 fps");
  console.log('import',p.url())
  assert.deepEqual(posts,[]);assert.deepEqual(errors,[])
 }catch(e){
   console.log(e.message);await snap('17-error').catch(()=>{})
   console.log((await p.locator('body').innerText()).slice(-1100))
   throw e
 }
}
module.exports={download,exercise}
if(require.main===module)run(async b=>{
 for(const width of (process.argv[2]==="full"?[1440]:[1440,390,320])){
   const t=await create(b,width);await exercise(t,process.argv[2]==="full");await t.p.close()
 }
})
