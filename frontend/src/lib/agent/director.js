import {planMotion} from "../motion/plan.js";
import {motionRecord,createMotion,storeMedia,saveMotionVersion,updateMotion} from "../motion/store.js";
import {validateMotion,explainMotionEdit,patchMotion} from "../motion/document.js";
import {measuredRhythm,decodeMotionAudio,mixMotion} from "../motion/audio.js";
import {timeline} from "../motion/clock.js";
import {motionRenderer} from "../motion/render.js";
import {reviewMotion} from "../motion/review.js";
import {motionArchive,subtitles} from "../motion/archive.js";
import {singleShotIndex} from "../scopedEdit.js";
import {jsonFile} from "./content.js";

const project=doc=>({type:"motion",id:doc.id,version:doc.version});
const direction=ratio=>ratio==="9:16"?"竖版":ratio==="1:1"?"方版":"横版";
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("不能保存预览帧。")),"image/png"));
const format=blob=>blob.type.includes("webm")?"webm":"mp4";
const mediaFile=async(ctx,meta)=>{
  if(meta.taskId!==ctx.task.id)throw new Error("当前任务没有授权引用此文件。");
  const data=await ctx.read(meta);
  return new File([data],meta.name,{type:data.type});
};
async function beats(ctx){
  const audio=(await ctx.files("audio"))[0];
  const decoded=await decodeMotionAudio(audio);
  const {events,accents,bpm,offset}=measuredRhythm(decoded);
  return [jsonFile("节拍与时长.json","data",{duration:decoded.duration,events,accents,bpm,offset},
    {internal:ctx.task.steps.some(s=>s.tool==="story"),note:decoded.duration.toFixed(2)+" 秒 · "+Math.round(bpm)+" BPM · "+accents.length+" 个强拍"})];
}
async function planStory(ctx){
  const {task,info,step}=ctx;
  const {fps=30,seconds=30,ratio="16:9",silent,noScore}=step.params;
  const assets={},images=[];
  async function include(file,type){
    ctx.signal.throwIfAborted();
    const part=await storeMedia(ctx.owner,file,type,file.name);
    Object.assign(assets,part.assets);
    return part.key;
  }
  for(const file of await ctx.files("image"))images.push(await include(file,"image"));
  const musicRef=ctx.refs.find(f=>f.kind==="audio"&&["score","song","adapt","inspo","mix"].includes(f.tool));
  const voiceRef=ctx.refs.find(f=>f.kind==="audio"&&["voice","speech","personalVoice","dub"].includes(f.tool));
  const bed=ctx.inputs.find(i=>i.meta.kind==="audio")?.file||(musicRef&&await mediaFile(ctx,musicRef));
  const music=bed&&!silent&&!task.policy.noScore?await include(bed,"audio"):"";
  const spoken=voiceRef&&!silent&&!task.policy.noVoice?await mediaFile(ctx,voiceRef):null;
  if(spoken&&(await decodeMotionAudio(spoken)).duration>seconds+0.04)
    throw new Error("配音超过成片时长。请调整分镜片长或缩短台词，原音轨已保留。");
  const voice=spoken?await include(spoken,"audio"):"";
  const analysis=await ctx.data("data")||(music?measuredRhythm(await decodeMotionAudio(bed)):null);
  const facts=[info?.product&&"产品名称："+info.product,info?.claim&&"主张："+info.claim,info?.audience&&"受众："+info.audience];
  const prompt=[...facts,task.goal,step.note,...(info?.facts||[]).slice(0,4)].filter(Boolean).join("\n");
  const board=await ctx.data("shots");
  const doc=planMotion({prompt,fps,seconds,ratio,assets,images,music,analysis,board,instructions:task.goal});
  if(!board&&images.length&&doc.order.length===6)doc.shots[doc.order[2]].camera="近景，缓慢推进";
  if(silent||noScore||task.policy.noScore||task.policy.uploadsOnly||music)doc.tracks.score.enabled=false;
  if(silent||task.policy.uploadsOnly||task.policy.noScore||music)doc.tracks.foley.enabled=false;
  if(music)doc.tracks.music={...doc.tracks.music,enabled:true,locked:true};
  if(voice)doc.tracks.voice={...doc.tracks.voice,asset:voice,enabled:true};
  doc.brief.sound=[music?"保留原音轨":"",voice?"授权配音":"",doc.tracks.score.enabled?"程序配乐":"",doc.tracks.foley.enabled?"拟音":""].filter(Boolean).join("、")||"静音";
  return validateMotion(doc);
}

async function editStory(ctx){
  const {step,task,owner}=ctx;
  const prev=step.params.previous;
  if(prev&&(prev.stepId!==step.id||prev.kind!=="motion"||prev.taskId!==task.id))throw new Error("未找到本步骤的旧版工程。");
  const doc=validateMotion(prev?JSON.parse(await (await ctx.read(prev)).text()):await ctx.data("motion"));
  if(prev?.project?.type==="motion"&&prev.project.id!==doc.id){
    doc.id=prev.project.id;
    delete doc.canvasId;
  }
  const note=(step.note||step.params.edit||"").replace(/[，,。；]\s*(?:配乐|声音|音乐|其他|其它|其余|别的).*(?:不动|不变|别动|保留|照旧).*$/,"");
  const index=singleShotIndex(note)??Math.max(0,(step.params.shot||3)-1),id=doc.order[index];
  if(!id)throw new Error("找不到需要调整的镜头。");
  const next=step.tool==="spatial"&&!prev?patchMotion(doc,{id,patch:{engine:"spatial",origin:"独立三维镜头",asset:"",images:[]}}):
    explainMotionEdit(doc,note,id).doc;
  const row=await motionRecord(owner,doc.id);
  if(!row)throw new Error("本机缺少本版分镜，请先导入配套工程。");
  if(JSON.stringify(row.doc)===JSON.stringify(next))return row.doc;
  if(JSON.stringify(row.doc)!==JSON.stringify(doc))throw new Error("分镜已在专业工作区更新，请先带回精修版，当前版本未覆盖。");
  ctx.signal.throwIfAborted();
  return (await saveMotionVersion(owner,row,next)).doc;
}
async function story(ctx,refined){
  const editing=ctx.step.params.previous||ctx.step.tool!=="story";
  const doc=refined||(editing?await editStory(ctx):await planStory(ctx));
  const tl=timeline(doc);
  if(!editing&&!refined)await createMotion(ctx.owner,doc);
  const files=[jsonFile("分镜与时间线.json","motion",doc,{internal:true,project:project(doc),note:tl.clips.length+" 镜 · "+tl.seconds+" 秒"})];
  const renderer=motionRenderer(ctx.owner,doc,234,{signal:ctx.signal});
  const sheet=document.createElement("canvas"),draw=sheet.getContext("2d");
  try{
    const columns=Math.min(doc.ratio==="9:16"?6:3,tl.clips.length);
    for(const [i,clip] of tl.clips.entries()){
      ctx.report("提取第 "+(i+1)+" 镜关键帧",i/tl.clips.length);
      const {canvas}=await renderer.frame(Math.floor((clip.start+clip.end)/2));
      if(!i){
        sheet.width=(canvas.width+4)*columns-4;
        sheet.height=(canvas.height+4)*Math.ceil(tl.clips.length/columns)-4;
        draw.fillStyle="#09101c";draw.fillRect(0,0,sheet.width,sheet.height);
      }
      draw.drawImage(canvas,i%columns*(canvas.width+4),Math.floor(i/columns)*(canvas.height+4));
    }
    files.push({name:"分镜关键帧.png",kind:"image",blob:await png(sheet),project:project(doc),internal:true});
  }finally{renderer.destroy();}
  return files;
}
async function checked(ctx,doc,preparedMix){
  const result=await reviewMotion(ctx.owner,doc,{signal:ctx.signal,preparedMix,
    progress:p=>ctx.report(p.message,p.value*.4)});
  if(result.blocking){
    const first=result.issues.find(i=>i.blocking);
    throw new Error((first.id?"第 "+(first.index+1)+" 镜　":"")+first.message+" 请在分镜工程中检查并带回修订版。");
  }
  return result;
}
async function review(ctx,doc){
  const {signal,owner}=ctx;
  const mix=await mixMotion(owner,doc,{signal});
  const report=await checked(ctx,doc,mix);
  const row=await motionRecord(owner,doc.id);
  if(row?.doc.version===doc.version)await updateMotion(owner,row,r=>({...r,report}));
  const {exportVideo}=await import("../codeVideo/export.js");
  const {dimensions}=await import("../codeVideo/project.js");
  const size=288;
  const renderer=motionRenderer(owner,doc,size,{features:mix.features,signal});
  try{
    const blob=await exportVideo({...dimensions(doc.ratio,size),duration:Math.ceil(report.seconds),fps:30,signal,audio:mix.buffer,
      frame:async t=>createImageBitmap((await renderer.frame(Math.min(report.total-1,Math.round(t*doc.fps)))).canvas),
      onProgress:v=>ctx.report("低清试片",.4+.6*v)});
    return [{name:"低清试片."+format(blob),kind:"video",blob,internal:true,project:project(doc)},
      jsonFile("分镜质检.json","report",{...report,ratio:doc.ratio,project:doc.id},
        {note:report.frames.length+" 个抽检帧 · "+report.issues.length+" 项建议",internal:true})];
  }finally{renderer.destroy();}
}

async function render(ctx,base){
  const {step,owner,signal}=ctx;
  const {ratio=base.ratio,short=1080}=step.params;
  const {probeMotion}=await import("../motion/encode.js");
  const {exportMotion}=await import("../motion/delivery.js");
  let doc=base;
  if(ratio!==base.ratio){
    const label=direction(ratio);
    const copy={...base,ratio,id:step.id,brief:{...base.brief,name:base.brief.name+" · "+label,delivery:label+"播放"}};
    const existing=await motionRecord(owner,copy.id);
    if(!existing)doc=(await createMotion(owner,copy)).doc;
    else if(JSON.stringify(existing.doc)===JSON.stringify(validateMotion(copy)))doc=existing.doc;
    else if(existing.doc.version===base.parent&&existing.doc.ratio===ratio)doc=(await saveMotionVersion(owner,existing,copy)).doc;
    else doc=(await createMotion(owner,{...copy,id:crypto.randomUUID()})).doc;
  }
  ctx.report("检查设备与编码能力",0);
  const mix=await mixMotion(owner,doc,{signal});
  const spec=await probeMotion(ratio,doc.fps,short,!!mix.buffer,signal);
  let report=await ctx.data("report");
  if(!report||report?.ratio!==doc.ratio||report?.project!==doc.id||report?.version!==doc.version)report=await checked(ctx,doc,mix);
  if(report.blocking)throw new Error("请先处理分镜检查结果。");
  const out=await exportMotion(owner,doc,spec,{signal,agentId:ctx.task.id,preparedMix:mix,progress:p=>ctx.report(direction(ratio)+" · "+p.message,p.value)});
  const name=doc.brief.product+"-"+direction(ratio)+"-v"+doc.version;
  const note=out.width+" × "+out.height+" · "+out.check.frames+" 帧 · "+out.check.seconds.toFixed(2)+" 秒 · 复用 "+out.hits.length+" 镜";
  const link=project(doc);
  const zip=await motionArchive(owner,doc,report);
  return [{name:name+"."+format(out.blob),blob:out.blob,kind:"video",project:link,note},
    {name:name+".pfmotion.zip",blob:zip,kind:"project",project:link,note:"分镜、原件、时间线与字幕"},
    jsonFile(direction(ratio)+"-成片校验.json","report",{width:out.width,height:out.height,codec:out.codec,check:out.check,
      encoded:out.encoded,reused:out.hits,issues:report.issues},{internal:true,project:link})];
}
async function cover(ctx,doc){
  const renderer=motionRenderer(ctx.owner,doc,1080,{signal:ctx.signal});
  try{
    const clip=timeline(doc).clips.at(-1);
    const {canvas}=await renderer.frame(Math.round(clip.start+.53*(clip.end-clip.start)));
    return [{name:doc.brief.product+"-封面.png",kind:"image",blob:await png(canvas),project:project(doc)}];
  }finally{renderer.destroy();}
}
export async function director(ctx,refined){
  switch(ctx.step.tool){
    case "beats":return beats(ctx);
    case "story":case "shot":case "spatial":return story(ctx,refined);
  }
  const doc=validateMotion(refined||await ctx.data("motion"));
  switch(ctx.step.tool){
    case "render":return render(ctx,doc);
    case "cover":return cover(ctx,doc);
    case "inspect":return review(ctx,doc);
    case "captions":return [{name:doc.brief.product+"-字幕.srt",kind:"srt",
      blob:new Blob([subtitles(doc)],{type:"application/x-subrip;charset=utf-8"}),project:project(doc)}];
    default:throw new Error("不支持此分镜操作。");
  }
}
