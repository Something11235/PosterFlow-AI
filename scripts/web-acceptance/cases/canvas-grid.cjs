const {run,create,assert,fs}=require('./base.cjs')

const legacyScene=()=>new Promise((resolve,reject)=>{
 const open=indexedDB.open('posterflow-ai-fabric-canvas')
 open.onerror=()=>reject(open.error)
 open.onsuccess=()=>{
  const db=open.result
  const tx=db.transaction('scenes','readwrite')
  const store=tx.objectStore('scenes'),read=store.get('main-v1')
  let count
  read.onsuccess=()=>{
   if(!read.result)return
   count=read.result.canvas.objects.length
   read.result.canvas.background='#111821'
   store.put(read.result,'main-v1')
  }
  tx.oncomplete=()=>{db.close();resolve(count)}
  tx.onabort=()=>reject(tx.error)
 }
})
async function checkImage(data) {
 const image=new Image()
 image.src='data:image/png;base64,'+data
 await image.decode()
 const c=document.createElement('canvas')
 c.width=image.width;c.height=image.height
 const ctx=c.getContext('2d')
 ctx.drawImage(image,0,0)
 const pix=ctx.getImageData(0,0,c.width,c.height).data
 let red=0,white=0,other=0
 for(let i=0;i<pix.length;i+=4){
  if(pix[i]===255&&pix[i+1]===255&&pix[i+2]===255&&pix[i+3]===255)white++
  else if(pix[i+3]===255&&pix[i]>200&&pix[i]>=pix[i+1]&&pix[i]>=pix[i+2])red++
  else other++
 }
 return {red,white,other}
}
run(async b=>{
 for(const width of [1440,390,320]){
  const {p,go,snap,btn,chooseTheme,checkTheme,errors,posts}=await create(b,width,null)
  try{
   async function gridStyles(sel){
    const pattern=await p.locator(sel).first().evaluate(el=>{
     const c=getComputedStyle(el)
     return [c.backgroundColor,c.backgroundImage,c.backgroundSize,c.backgroundPosition]
    })
    assert.match(pattern[1],/radial-gradient/)
    assert.equal(pattern[2],'18px 18px')
    return pattern
   }
   async function themes(sel){
    await checkTheme('极光主题')
    const list=[await gridStyles(sel)]
    for(const label of ['浅色主题','极光主题','深色主题','极光主题']){
     await chooseTheme(label)
     await p.waitForTimeout(320)
     list.push(await gridStyles(sel))
    }
    assert.deepEqual(list[0],list[2]);assert.deepEqual(list[0],list[4])
    assert.equal(new Set(list.map(x=>x[0])).size,3)
    return list
   }
   await go('canvas')
   await chooseTheme('极光主题')
   const board=await themes('.cc-board')
   const grid=p.locator('.iw-infinite-grid'),mask=grid.locator('canvas.lower-canvas')
   const noPaint=async()=>{
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    assert.equal(await mask.evaluate(el=>el.getContext('2d').getImageData(8,8,1,1).data[3]),0)
   }
   const start=async()=>{
    await go('image')
    await btn('无限画布').click()
    await grid.locator('[aria-label="矩形框"]:enabled').waitFor()
    await noPaint()
   }
   await start()
   assert.deepEqual(await themes('.iw-infinite-grid'),board)
   await snap('infinite-grid')
   if(width===1440){
    const rect=await mask.boundingBox()
    await btn('圆形框',grid).click()
    const x=rect.x+rect.width*.34,y=rect.y+rect.height*.32
    await p.mouse.move(x,y);await p.mouse.down()
    await p.mouse.move(x+170,y+110,{steps:7});await p.mouse.up()
    await grid.locator('[aria-label="撤销"]:enabled').waitFor()
    await p.keyboard.press('Control+z')
    await grid.locator('[aria-label="重做"]:enabled').waitFor()
    await noPaint()
    await p.keyboard.press('Control+y')
    await grid.locator('[aria-label="撤销"]:enabled').waitFor()
    await p.waitForTimeout(520)
    assert.equal(await p.evaluate(legacyScene),1)
    await start()
    const [download]=await Promise.all([
      p.waitForEvent('download'),p.locator('[title="导出选区或整页 PNG"]').click()
    ])
    const pixels=await p.evaluate(checkImage,fs.readFileSync(await download.path()).toString('base64'))
    assert(pixels.red>120&&pixels.white>5000&&pixels.other===0,JSON.stringify(pixels))
    await noPaint()
    console.log('Legacy scene, undo/redo and ungridded PNG PASS',pixels)
   }
   assert.deepEqual(errors,[]);assert.deepEqual(posts,[])
   console.log('Same grid and transparent surface across all themes PASS',width)
  }finally{await p.close()}
 }
})
