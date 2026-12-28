import {makeSoundtrack} from "../codeVideo/soundtrack.js";
import {analyzeTrack} from "../codeVideo/analyze.js";
import {SAMPLE_RATE,beatAt,frameAt,sampleAt,timeline} from "./clock.js";
import {mediaBlob} from "./store.js";
import {TRACKS} from "./document.js";

const rate=SAMPLE_RATE;
const silent=()=>({events:[],accents:[],levels:[],silent:true,bpm:0,offset:0});
const bufferFor=(length,channels=2)=>new AudioBuffer({numberOfChannels:channels,length,sampleRate:rate});
const clamp=x=>Math.min(1,Math.max(0,x));

// Read independent filter bands in absolute 60 Hz windows, with short decay for animation.
export function energy(buffer){
  const l=buffer.getChannelData(0),r=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1));
  const values=[];
  let bassL=0,bassR=0,midL=0,midR=0,max=.0001,previous=0,prevBass=0;
  // A sample belongs to its nearest visual timestamp, not the preceding frame.
  // Clip the two edge windows so the first and last samples remain measurable.
  const bins=Math.ceil(buffer.duration*60);
  for(let n=0;n<bins;n++){
    const start=Math.max(0,Math.round((n-.5)*buffer.sampleRate/60));
    const end=n+1===bins?l.length:Math.min(l.length,Math.round((n+.5)*buffer.sampleRate/60));
    let square=0,low=0,high=0;
    for(let i=start;i<end;i++){
      // Average channel power, not samples. A wide stereo recording can have
      // genuine transients of opposite polarity in the two channels.
      const x=l[i],y=r[i];
      bassL+=(x-bassL)*.024;midL+=(x-midL)*.35;
      bassR+=(y-bassR)*.024;midR+=(y-midR)*.35;
      square+=x*x+y*y;low+=bassL*bassL+bassR*bassR;high+=(x-midL)**2+(y-midR)**2;
    }
    const size=2*Math.max(1,end-start);
    const rms=Math.sqrt(square/size),lo=Math.sqrt(low/size),hi=Math.sqrt(high/size);
    max=Math.max(max,rms);
    const attack=Math.max(0,rms-previous);
    previous=Math.max(rms,previous*.84);prevBass=Math.max(lo,prevBass*.87);
    values.push([previous,prevBass,hi,attack]);
  }
  if(max<=.00016)return [];
  return values.map(row=>row.map((v,i)=>Math.round(clamp(v/max*(i>1?2:1))*255)));
}

export function measuredRhythm(buffer,bpm=0,offset=0){
  if(!buffer)return silent();
  const levels=energy(buffer);
  if(!levels.length)return silent();
  const analyzed=bpm?{bpm,offset,accents:[]}:analyzeTrack(buffer);
  const events=[],downbeats=[];
  if(bpm){
    if(!Number.isFinite(bpm)||bpm<1||bpm>1000||!Number.isFinite(offset)||offset<0)
      throw new Error("请核对节拍速度和起点。");
    const a=buffer.getChannelData(0),b=buffer.getChannelData(Math.min(1,buffer.numberOfChannels-1));
    for(let i=0;beatAt(i,bpm,offset)<buffer.duration;i++){
      const seconds=beatAt(i,bpm,offset);
      const from=Math.round(seconds*buffer.sampleRate);
      const until=Math.min(from+Math.ceil(buffer.sampleRate/60),buffer.length);
      // Look at the actual window. The visual decay can extend into silence.
      let peak=0;
      for(let j=from;j<until;j++)peak=Math.max(peak,Math.abs(a[j]),Math.abs(b[j]));
      if(peak<=.00016)continue;
      events.push(seconds);
      if(i%4===0)downbeats.push(seconds);
    }
  }else{
    // Uploaded music can change tempo. Retain real onsets instead of extrapolating a fixed grid.
    for(let i=0;i<levels.length;i++){
      const attack=levels[i][3];
      if(attack>35&&attack>(levels[i-1]?.[3]??0)&&attack>=(levels[i+1]?.[3]??0)&&i/60-(events.at(-1)??-1)>.16)events.push(i/60);
    }
  }
  const accents=bpm?downbeats:analyzed.accents.map(t=>{
    const frame=events.find(event=>Math.abs(t-event)<=.02);
    return frame??t;
  });
  return {levels,events,accents,bpm:analyzed.bpm,offset:analyzed.offset,silent:false};
}

export function soundAt(features,seconds){
  const [level=0,bass=0,air=0,attack=0]=features?.levels[Math.round(seconds*60)]||[];
  let pulse=0;
  if(level>1)for(const mark of features.events){
    if(mark>seconds+.0001)break;
    if(seconds-mark<.25)pulse=Math.max(pulse,Math.exp(-15*Math.max(0,seconds-mark)));
  }
  return {level:level/255,bass:bass/255,air:air/255,attack:Math.max(attack/255,pulse)};
}

function designSound(doc,tl,role){
  const buffer=bufferFor(tl.samples,1),out=buffer.getChannelData(0);
  let seed=doc.seed,air=0;
  const noise=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1);
  if(role==="ambience"){
    for(let i=0;i<out.length;i++){
      air+=(noise()-air)*.019;
      out[i]=air*(.48+.14*Math.sin(i/rate*.78));
    }
  }else{
    for(const c of tl.clips){
      const start=c.startSample,length=Math.min(c.endSample-start,Math.floor(rate*.46));
      const power=c.index===4?1:.57;
      for(let n=0;n<length;n++){
        const t=n/rate;
        air+=(noise()-air)*.16;
        out[start+n]=power*(.42*air+.36*Math.sin(2*Math.PI*(98*t-75*t*t)))*Math.exp(-10*t)*Math.min(1,500*t)*Math.min(1,(length-n)/240);
      }
    }
  }
  return buffer;
}

export async function decodeMotionAudio(blob){
  if(!blob)throw new Error("本机缺少音频，请先重连。");
  const result=await new OfflineAudioContext(2,1,rate).decodeAudioData(await blob.arrayBuffer());
  if(!result.duration||result.duration>600)throw new Error("请使用 10 分钟以内的可解码音轨。");
  return result;
}

export async function mixMotion(owner,doc,{signal,solo}={}){
  const tl=timeline(doc),tracks=doc.tracks;
  const roles=["voice","music","score","ambience","foley"].filter(role=>solo?role===solo:tracks[role].enabled&&tracks[role].gain>0);
  if(!roles.length)return {buffer:null,features:silent(),peak:0,rawPeak:0};
  const mix=bufferFor(tl.samples);
  let voice=[],features=null;
  for(const role of roles){
    signal?.throwIfAborted();
    const item=tracks[role];
    let source;
    if(item.asset)source=await decodeMotionAudio(await mediaBlob(owner,item.asset));
    else if(role==="score")source=makeSoundtrack({duration:tl.seconds,bpm:doc.bpm});
    else if(["ambience","foley"].includes(role))source=designSound(doc,tl,role);
    else throw new Error(TRACKS[role]+"缺少音频，请添加文件或关闭音轨。");
    const offset=sampleAt(item.offsetMs/1000);
    const length=Math.max(0,Math.min(tl.samples-offset,item.loop?tl.samples:source.length));
    const track=role==="voice"||(!features&&(role==="music"||role==="score"))?bufferFor(tl.samples):null;
    for(let channel=0;channel<2;channel++){
      const samples=source.getChannelData(Math.min(channel,source.numberOfChannels-1));
      const out=mix.getChannelData(channel),meter=track?.getChannelData(channel);
      for(let i=0;i<length;i++){
        const j=i+offset,k=i%samples.length;
        const fade=Math.min(1,i/240,(length-i)/1800,item.loop?Math.min(k,samples.length-k)/160:1);
        const sample=samples[k]*fade*(item.gain/100);
        if(meter)meter[j]=sample;
        const duck=voice.length&&role!=="voice"?voice[Math.min(voice.length-1,Math.round(j*60/rate))]||1:1;
        out[j]+=sample*duck;
      }
    }
    if(track&&role==="voice"){
      const values=energy(track);
      let volume=1;
      voice=values.map((_,i)=>{
        const speaking=values[Math.min(i+3,values.length-1)][0]>16;
        volume+=((speaking ? .36:1)-volume)*(speaking ? .4:.054);
        return volume;
      });
    }else if(track)features=measuredRhythm(track,role==="score"&&!item.asset?doc.bpm:0,item.offsetMs/1000);
  }
  let rawPeak=0,peak=0;
  for(let ch=0;ch<2;ch++){
    const out=mix.getChannelData(ch);
    for(let i=0;i<out.length;i++){
      const value=out[i];
      rawPeak=Math.max(rawPeak,Math.abs(value));
      if(Math.abs(value)>.82)out[i]=Math.sign(value)*(.82+.12*Math.tanh((Math.abs(value)-.82)/.12));
      peak=Math.max(peak,Math.abs(out[i]));
    }
  }
  signal?.throwIfAborted();
  return {buffer:mix,features:features||measuredRhythm(mix),peak,rawPeak};
}

export function nearestMotionBeat(features,frame,fps){
  const marks=features.events.map(t=>frameAt(t,fps));
  return marks.reduce((a,b)=>Math.abs(b-frame)<Math.abs(a-frame)?b:a,Infinity);
}
