import {appendFilmSources,setFilmClip,setFilmTrack,setFilmTransition,filmTimeline} from "../canvasFilm.js";
import {prepareFilmFile} from "../canvasFilmMedia.js";
import {omissions} from "../productionInstructions.js";
import {filmDelivery} from "./timeline.js";
import {createCanvasProject,updateCanvasProject} from "../creationCanvasProject.js";
import {timeline} from "../motion/clock.js";
import {validateMotion} from "../motion/document.js";
import {mixMotion} from "../motion/audio.js";
import {motionRenderer} from "../motion/render.js";
import {subtitles} from "../motion/archive.js";
import {encodeSilent,probeMotion} from "../motion/encode.js";
import {wavBlob} from "../localTools.js";

// Keep a frame-accurate head and tail. Only the middle interval is replaced by source footage.
export function layoutInserts(durationMs,items){
  const reserved=Math.max(450,Math.min(3500,Math.floor(durationMs*.18)));
  const middle=durationMs-reserved*2;
  if(!items.length||middle<items.length*160)throw new Error("视频片段过多，请增加片长或减少输入。");
  let room=middle;
  const inserts=items.map((item,i)=>{
    const span=Math.min(item.durationMs,Math.floor(room/(items.length-i)));
    room-=span;
    return {item,span};
  });
  const overlap=Math.min(240,Math.floor(Math.min(...inserts.map(i=>i.span))/4));
  const intro=reserved+Math.floor(room/2);
  const outro=reserved+room-Math.floor(room/2);
  return {intro,outro,inserts,overlap};
}
async function codeClip(renderer,spec,doc,from,ms,ctx,title){
  const frames=Math.ceil(ms*spec.fps/1000);
  const index=Math.floor(from*doc.fps/1000);
  const last=timeline(doc).frames-1;
  const blob=await encodeSilent(spec,frames,async i=>(await renderer.frame(Math.min(index+i,last))).canvas,ctx.signal,
    n=>ctx.report(title,n/frames*.25));
  return {blob,source:{id:crypto.randomUUID(),kind:"video",title,durationMs:Math.ceil(frames*1000/doc.fps)}};
}
async function footage(ctx){
  const local=ctx.inputs.filter(i=>i.meta.kind==="video").map(i=>i.file);
  const inputs=ctx.refs.filter(f=>f.kind==="video"&&f.tool!=="inspect");
  for(const meta of inputs){
    const blob=await ctx.read(meta);
    local.push(new File([blob],meta.name,{type:blob.type}));
  }
  if(!local.length)throw new Error("缺少实拍或生成的视频素材。");
  if(local.length>24)throw new Error("单条时间线最多加入 24 段原视频。");
  const result=[];
  for(const file of local)result.push(await prepareFilmFile(file,"video",ctx.signal));
  return result;
}
export async function hybrid(ctx){
  const {owner,signal,step}=ctx;
  const base=validateMotion(await ctx.data("motion"));
  const ratio=step.params.ratio||base.ratio;
  if(!["16:9","9:16"].includes(ratio))throw new Error("混合剪辑支持横版和竖版。");
  const doc=validateMotion({...base,ratio});
  const source=await footage(ctx);
  const tl=timeline(doc);
  const duration=Math.round(tl.seconds*1000);
  const {intro,outro,inserts,overlap}=layoutInserts(duration,source.map(i=>i.source));
  const short=step.params.short||720;
  const spec=await probeMotion(ratio,doc.fps,short,false,signal);
  const mix=await mixMotion(owner,doc,{signal});
  const renderer=motionRenderer(owner,doc,short,{features:mix.features,signal});
  let head,tail;
  try{
    head=await codeClip(renderer,spec,doc,0,intro+overlap,ctx,"动效片头");
    tail=await codeClip(renderer,spec,doc,duration-outro-overlap,outro+overlap,ctx,"动效片尾");
  }finally{renderer.destroy();}
  const materials=[head,...source,tail];
  const blobs=materials.map(i=>i.blob);
  const narration=!!doc.tracks.voice.enabled;
  const tracks=[];
  for(const role of narration?["voice","music"]:["music"]){
    if(!mix.buffer)break;
    const part=!narration?mix:role==="voice"?await mixMotion(owner,doc,{signal,solo:"voice"}):
      await mixMotion(owner,{...doc,tracks:{...doc.tracks,voice:{...doc.tracks.voice,enabled:false}}},{signal});
    if(!part.buffer)continue;
    const index=blobs.push(wavBlob(part.buffer))-1;
    tracks.push({role,index,source:{kind:"audio",id:crypto.randomUUID(),title:role==="music"?"背景音轨":"配音",durationMs:duration}});
  }
  const custom=ctx.inputs.find(i=>i.meta.kind==="srt")?.file;
  const cues=custom?await custom.text():subtitles(doc);
  if(cues.trim()&&(custom||/字幕/.test(ctx.task.goal))&&!omissions(ctx.task.goal).noCaptions){
    const index=blobs.push(new Blob([cues],{type:"text/plain"}))-1;
    tracks.push({role:"captions",index,source:{kind:"subtitle",id:crypto.randomUUID(),title:"成片字幕"}});
  }
  const title=doc.brief.product+"-混合剪辑-"+(ratio==="9:16"?"竖版":"横版");
  const originalGain=/静音|无声|不要原声|去除原声/.test(ctx.task.goal)?0:mix.buffer?24:100;
  const draft=await createCanvasProject(owner,{name:title,canvasView:"film"});
  const saved=await updateCanvasProject(owner,draft.id,(p,ids)=>{
    let row=appendFilmSources({...p,film:{ratio,originalGain,clips:[]}},materials.map((it,i)=>({...it.source,assetId:ids[i]})));
    const spans=[intro+overlap,...inserts.map(i=>i.span),outro+overlap];
    for(const [i,clip] of row.film.clips.entries()){
      row=setFilmClip(row,clip.id,{endMs:spans[i]});
      if(overlap&&(i===0||i===materials.length-2))row=setFilmTransition(row,clip.id,"blend",overlap);
    }
    for(const track of tracks)row=setFilmTrack(row,track.role,{gain:100,source:{...track.source,assetId:ids[track.index]}});
    return {...row,filmUndo:[]};
  },blobs);
  if(filmTimeline(saved.film).durationMs!==duration)throw new Error("时间线长度不符，请重新检查素材时长。");
  return filmDelivery(ctx,saved,title,doc.fps,.25);
}
