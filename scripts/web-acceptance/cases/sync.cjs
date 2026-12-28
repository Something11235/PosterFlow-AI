const {boot}=require('./motion.cjs')
const {run,assert,fs}=require('./base.cjs')
const {execFileSync}=require('node:child_process')

// The source is an instrument calibration signal: short noise bursts separated by silence.
// Check the actual MP4, including priming/delay, not only the planned frame numbers.
run(async b=>{
  const p=await boot(b,['encode','../localTools'])
  const save=p.waitForEvent('download',{timeout:90000})
  const rows=await p.evaluate(async()=>{
    const rate=48000,fps=60,seconds=6,owner="clock-probe"
    const channel=new AudioBuffer({numberOfChannels:2,length:seconds*rate,sampleRate:rate})
    const marks=[.5,1,1.5,2,2.5,2.976,3.399,3.83,4.22,4.62,5.06,5.594]
    let state=15451
    for(const at of marks)for(let i=0;i<192;i++){
      const j=m.sampleAt(at)+i
      state=state*16807%2147483647
      const sample=(state/2147483647-.5)*1.4*(1-i/192)
      channel.getChannelData(0)[j]=sample
      channel.getChannelData(1)[j]=-sample
    }
    const source=await m.storeMedia(owner,m.wavBlob(channel),"audio","impulses.wav")
    const doc=m.planMotion({prompt:m.DEMO_BRIEF,music:source.key,assets:source.assets,seconds,fps})
    doc.tracks.foley.enabled=false
    const {features,buffer}=await m.mixMotion(owner,doc,{})
    if(features.events.length!==marks.length)throw Error('Lost stereo events '+features.events.length+'/'+marks.length)
    const tl=m.timeline(doc)
    const spec=await m.probeMotion("16:9",fps,720,true)
    const c=document.createElement("canvas");c.width=spec.width;c.height=spec.height
    const draw=c.getContext("2d"),parts=[]
    for(const clip of tl.clips){
      const blob=await m.encodeSilent(spec,clip.end-clip.start,index=>{
        const pt=m.atFrame(tl,clip.start+index)
        const pulse=m.soundAt(features,pt.seconds).attack>.9
        draw.fillStyle=pulse?"white":"black"
        draw.fillRect(0,0,c.width,c.height)
        return c
      })
      parts.push({clip,blob})
    }
    const video=await m.muxMotion(parts,spec,buffer,tl)
    const link=document.createElement("a")
    link.href=URL.createObjectURL(video);link.download="impulses.mp4";link.click()
    return marks.map(t=>({t,frame:m.nearestMotionBeat(features,t*fps,fps)}))
  })
  const path=__dirname+'/impulses.mp4'
  await (await save).saveAs(path)
  const decode=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-i',path,...args,'pipe:1'])
  const picture=decode('-an','-vf','scale=1:1,format=gray','-f','rawvideo')
  const audio=decode('-vn','-af','pan=mono|c0=c0','-ar','48000','-f','s16le')
  assert.equal(picture.length,360)
  for(const row of rows){
    const near=Math.round(row.t*48000)
    let max=0,peak=-1
    for(let i=near-4800;i<near+4800;i++){
      const level=Math.abs(audio.readInt16LE(i*2))
      if(level>max){peak=i;max=level}
    }
    assert(max>500,'missing pulse')
    assert.equal(row.frame,Math.round(row.t*60))
    assert(picture[row.frame]>200,'missing picture at '+row.frame)
    row.peak=peak/48000
    row.driftMs=Number((1000*(row.peak-row.frame/60)).toFixed(3))
  }
  console.log(rows)
  fs.writeFileSync(__dirname+'/sync.json',JSON.stringify(rows,null,2))
  assert(rows.every(x=>Math.abs(x.driftMs)<=1000/60),'onset is more than one frame away')
  await p.close()
})
