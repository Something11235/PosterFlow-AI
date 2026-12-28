const {create,run,fs,assert}=require('./base.cjs')
const {board}=require('./board.cjs')
const {execFileSync}=require('node:child_process')
const probe=path=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,width,height,duration','-of','json',path])).streams
const out=name=>__dirname+'/'+name
const settle=async p=>{await p.waitForTimeout(230);await p.locator('.cf-feedback').filter({hasText:/读取素材|保存中|正在保存/}).waitFor({state:'hidden'})}
async function fresh(t){
 const {p,go,btn}=t
 await go('canvas');await btn('成片工作台').click()
 await p.evaluate(()=>{window.showSaveFilePicker=undefined})
}
async function put(p,label,name){
 await p.getByLabel(label+'（上传文件）',{exact:true}).setInputFiles(out('samples/'+name))
 await settle(p)
}
module.exports={fresh,put,settle,probe,out}
if(require.main===module)run(async b=>{
 for(const w of [1440,390,320]){
 const t=await create(b,w),{p,btn,snap}=t
 try{
 await fresh(t)
 p.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,500))})
 await put(p,'加入画布视频','clip1.mp4');await put(p,'加入画布视频','clip2.mp4')
 const count=async n=>assert.equal((await board(p)).film.clips.length,n)
 const click=async (label,where)=>{await btn(label,where).click();await settle(p)}
 await count(2)
 await p.getByLabel('定位成片时间').evaluate(e=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'1200');e.dispatchEvent(new Event('input',{bubbles:true}))})
 await settle(p)
 await click('播放头分割');await count(3);assert.equal((await board(p)).film.clips[0].endMs,1200)
 await click('撤销剪辑');await count(2)
 await click('复制片段');await click('片段静音');await count(3)
 let film=(await board(p)).film;assert(film.clips[1].muted&&!film.clips[0].muted)
 await click('撤销剪辑');await click('撤销剪辑');await count(2)
 await p.locator('.cf-clip-title').first().click()
 await p.locator('summary').filter({hasText:'转场至'}).click()
 await p.getByLabel('转场方式').selectOption('blend')
 await p.getByLabel('重叠时长（秒）').fill('0.5');await click('应用转场')
 for(const role of ['对白 / 配音','背景音乐']){
   for(let i=0;i<2;i++)await put(p,'选择'+role,'sound.wav')
   await click(role+'片段 2')
   const area=p.getByRole('region',{name:role,exact:true})
   if(role==='背景音乐'){
     await p.getByLabel(role+'开始（秒）').fill('1.6')
     await click('应用音频调整',area)
     await click('背景音乐静音')
   }
 }
 await put(p,'选择字幕 SRT','dialogue.srt')
 await p.getByText('逐条编辑字幕',{exact:true}).click()
 await p.getByLabel('选择字幕',{exact:true}).selectOption('1')
 await p.getByLabel('当前字幕').fill('静听一场雨')
 await p.getByLabel('起点（秒）',{exact:true}).fill('2.10')
 await p.getByLabel('终点（秒）',{exact:true}).fill('3.85')
 await click('应用字幕')
 film=(await board(p)).film;assert.equal(film.layers.length,2);assert.equal(film.captions.cues[1].text,'静听一场雨');assert(film.mutes.music)
 await snap('15-caption')
 const fileWait=async(label,name)=>{
   const got=p.waitForEvent('download',{timeout:65000})
   await btn(label).click()
   const file=await got;await file.saveAs(out(name))
 }
 await fileWait('导出 SRT','15-'+w+'.srt')
 assert.match(fs.readFileSync(out('15-'+w+'.srt'),'utf8'),/02,100 --> 00:00:03,850/)
 await p.getByLabel('成片画幅').selectOption(w===1440?'16:9':'9:16');await settle(p)
 await click('预览成片')
 const player=p.getByLabel('成片连续预览')
 await player.waitFor({timeout:20000})
 await p.waitForFunction(()=>document.querySelector('.cf-viewer video').readyState>=1)
 const duration=await player.evaluate(e=>e.duration)
 assert.ok(Math.abs(duration-5)<.06,'preview='+duration)
 await player.evaluate(e=>{e.currentTime=2.25});await settle(p)
 await snap('15-timeline')
 const name='15-'+w+'.mp4'
 await fileWait('导出 MP4',name)
 const meta=probe(out(name))
 assert.equal(meta[0].codec_name,'h264');assert.equal(meta[1].codec_name,'aac')
 assert.equal(meta[0].width,w===1440?1280:720)
 for(const stream of meta)assert.ok(Math.abs(parseFloat(stream.duration)-5)<.06,JSON.stringify(meta))
 await click('节点画布');await click('成片工作台');await p.reload();await p.locator('.cf-timeline').waitFor()
 assert.deepEqual((await board(p)).film,film.ratio===(w===1440?'16:9':'9:16')?film:{...film,ratio:w===1440?'16:9':'9:16'})
 assert.deepEqual(t.errors,[]);assert.deepEqual(t.posts,[])
 console.log('15 passes',w,duration,meta)
 }catch(e){await snap('15-fail'); console.log((await p.locator('body').innerText()).slice(-620));throw e}
 finally{await p.close()}
 }
})
