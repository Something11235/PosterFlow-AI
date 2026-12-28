const {create,run,assert}=require('./base.cjs')
const text='帮我制作一支电影级的产品宣传片，你可以使用本站所有工具，自行决定制作方案。'
async function verify(t) {
  const {p,btn,snap,requests,posts}=t,field=p.locator('#cv-prompt'),preset=btn('试试电影级宣传片')
  const start=requests.length,post=posts.length
  const current=()=>field.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e.selectionDirection,e===e.ownerDocument.activeElement])
  await field.fill('我的产品是耳机🌿')
  await field.evaluate(e=>{e.setSelectionRange(1,4,'backward');e.dispatchEvent(new CompositionEvent('compositionstart',{data:'产',bubbles:true}))})
  await preset.click();assert.equal(await field.inputValue(),'我的产品是耳机🌿')
  await field.evaluate(e=>e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})))
  await preset.click();await preset.click()
  assert.deepEqual((await current()).slice(0,3),[text,text.length,text.length]);assert((await current())[4])
  assert.equal(await field.getAttribute('title'),text.length+' 字符')
  assert.equal(await p.locator('.cv-right .pf-cinema-fill small,.cv-right .cv-prompt small,.cv-motion-entry small,.cv-right fieldset>small').count(),0)
  assert(await btn('分镜剪辑').isVisible())
  await p.keyboard.insertText('产品名称：听见');await snap('17a-fill')
  await btn('撤销填充').click()
  assert.deepEqual(await current(),['我的产品是耳机🌿',1,4,'backward',true])
  await btn('重做填充').click();assert.equal(await field.inputValue(),text+'产品名称：听见')
  await btn('撤销填充').click()
  await preset.focus();await p.keyboard.press('Enter');assert.equal(await field.inputValue(),text)
  await btn('撤销填充').click();await preset.focus();await p.keyboard.press('Space');assert.equal(await field.inputValue(),text)
  assert.equal(await preset.getAttribute('data-preset'),'product-film-v1')
  await p.waitForTimeout(350)
  assert.equal(posts.length,post)
  assert.equal(requests.length,start,'extra traffic after fill '+requests.slice(start).join(','))
}
module.exports={text}
if(require.main===module)run(async b=>{
 for(const width of [1440,390,320]){
  const t=await create(b,width),{p,go,btn}=t
  await go('video&videoMode=code')
  await p.getByLabel('上传图片、音乐或脚本').setInputFiles(__dirname+'/samples/six.png')
  await btn('移除图1').waitFor()
  const model=await p.locator('.cv-service').innerText()
  await verify(t)
  assert(await btn('移除图1').isVisible());assert.equal(model,await p.locator('.cv-service').innerText())
  assert.deepEqual(t.errors,[])
  console.log('17a',width,'attachment, model, IME, focus, keyboard and network OK')
  await p.close()
 }
})
