const {run,create,assert,fs}=require('./base.cjs')
const {download}=require('./director-ui.cjs')
// A deterministic 150-frame animation. A small corner carries the exact source clock.
// This catches a reset to local time even when the shot looks visually plausible.
const source=`// 《向海》
// @duration:5
// @music:none
const horizon=h*.66, x=w*(.19+.62*progress), y=h*(.68-.36*Math.sin(Math.PI*progress))
const sky=ctx.createLinearGradient(0,0,0,h)
sky.addColorStop(0,'#0f244d');sky.addColorStop(.65,'#ee957c');sky.addColorStop(1,'#182d4f')
ctx.fillStyle=sky;ctx.fillRect(0,0,w,h)
ctx.fillStyle='#ffe2b5';ctx.beginPath();ctx.arc(x,y,h*.13,0,2*Math.PI);ctx.fill()
ctx.fillStyle='#162e4b';ctx.fillRect(0,horizon,w,h)
for(let i=1;i<112;i++){
 const a=Math.sin(i*185.8+t),r=i/112
 ctx.fillStyle='rgba(255,193,147,'+(1-r)*.56+')'
 ctx.fillRect(x-w*(.08+r*.09)+a*r*.12*w,horizon+r*h*.36,w*(.1+.06*Math.cos(i*44)+r*.12),h*.0025)
}
ctx.fillStyle='#f8efe2';ctx.fillRect(.071*w,.143*h,.055*w,h*.004)
ctx.font='600 '+h*.068+'px sans-serif';ctx.fillText('向 海',w*.071,h*.24)
ctx.fillStyle='rgb('+Math.round(t*fps)+','+Math.round(progress*240)+','+Math.round(beat*10+duration)+')'
ctx.fillRect(0,0,18,18)`
const original={format:'posterflow-motion-1',source,prompt:'向海',images:[],ratio:'16:9',fps:30,duration:5,bpm:120,music:'none',effort:'auto'}
const expected=n=>[n,Math.round(n/150*240),Math.round(n/30*20+5)]
async function exercise(b,width){
 const {p,go,btn,errors,posts,snap}=await create(b,width,'dark')
 const version=n=>p.locator('.mv-head').filter({hasText:'v'+n+' ·'}).waitFor()
 const see=(selector,values)=>p.waitForFunction(({selector,values})=>{
   const canvas=document.querySelector(selector)
   if(!canvas)return false
   const data=canvas.getContext('2d').getImageData(5,5,1,1).data
   return values.every((value,i)=>value===data[i])
 },{selector,values},{timeout:6000})
 const frame=async (n,originalFrame=n)=>{
   await p.locator('.mv-view input[type=range]').evaluate((el,n)=>{
     Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,n)
     el.dispatchEvent(new Event('input',{bubbles:true}))
   },n)
   await see('.mv-screen canvas',expected(originalFrame))
 }
 try{
  await go('video&videoMode=code')
  await p.locator('.cv-files input[type=file]').setInputFiles({name:'sun.pfvideo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(original))})
  await btn('另存为独立镜头').waitFor()
  const sourceDemo=p.locator('[data-tutorial="source"]')
  await sourceDemo.waitFor()
  await btn('分镜剪辑').click()
  await sourceDemo.waitFor()
  assert.equal(await btn('保留原画面').getAttribute('aria-pressed'),'true')
  await p.getByLabel('镜头数量',{exact:true}).fill('3')
  const cut=p.getByLabel('本镜结束时间（秒）')
  await cut.fill("4")
  assert(await btn('另存为 3 个镜头').isDisabled())
  await cut.fill("1.4")
  await see('.mv-source-frame canvas',expected(41))
  await btn('下一镜').click()
  await see('.mv-source-frame canvas',expected(99))
  await snap('17-source')
  await btn('另存为 3 个镜头').click()
  await version(1)
  await sourceDemo.waitFor()
  await p.locator('.mv-strip img').nth(2).waitFor()
  assert.equal(await p.locator('.mv-inspector [name=frames]').inputValue(),'42')
  for(const i of width===1440?Array.from({length:150},(_,i)=>i):[0,41,42,99,100,149])await frame(i)
  await btn('选择第 2 镜').click()
  await see('.mv-screen canvas',expected(71))
  assert.equal(await p.locator('.mv-inspector [name=frames]').inputValue(),'58')
  await snap('17-split')
  await btn('前移镜头').click();await version(2)
  await p.locator('.mv-strip img').nth(2).waitFor()
  await frame(0,42);await frame(57,99);await frame(58,0)
  await btn('复制镜头').click();await version(3)
  await p.locator('.mv-strip img').nth(3).waitFor()
  await frame(58,42);await frame(115,99)
  await p.getByLabel('镜头秒数').fill('3')
  await btn('预览本镜').click();await btn('采用修改').click();await version(4)
  await p.locator('.mv-strip img').nth(3).waitFor()
  await frame(58,42);await frame(103,71)
  await btn('返回代码视频').click()
  await download(p,btn('下载工程'),'17-unchanged-'+width+'.pfvideo.json')
  const data=JSON.parse(fs.readFileSync(__dirname+'/17-unchanged-'+width+'.pfvideo.json'))
  for(const k of ['source','fps','duration','ratio','bpm','prompt'])assert.equal(data[k],original[k])
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
  console.log('Matched source clock, recut, reorder, copy, retime and unmodified draft PASS',width)
 }catch(e){
  await snap('17-split-error').catch(()=>{})
  console.log((await p.locator('body').innerText()).slice(-420));throw e
 }finally{await p.close()}
}
run(async b=>{for(const width of [1440,390,320])await exercise(b,width)})
