import {markExport} from "../creativeProjects.js";
import {record,saveRecord,deleteRecord,records} from "../creativeStore.js";
import {mixMotion} from "./audio.js";
import {motionRenderer,renderKey} from "./render.js";
import {timeline} from "./clock.js";
import {requireSpec,encodeSilent,muxMotion,inspectResult} from "./encode.js";
import {missingMedia} from "./store.js";

export const outputInfo=(owner,id)=>record(owner,"motion-output",id);
export const exportReceipt=(owner,id)=>record(owner,"motion-export",id);

export async function clearMotionCache(owner,id){
  const entries=await records(owner,"motion-segment");
  for(const item of entries)if(item.project===id)await deleteRecord(owner,"motion-segment",item.id,item.revision);
}

async function renderVersion(owner,doc,spec,{signal,progress,refresh=false,preparedMix,agentId}){
  requireSpec(doc,spec);
  const tl=timeline(doc);
  const missing=await missingMedia(owner,doc);
  if(missing.length)throw new Error("需要重连 "+missing.length+" 份素材，请先在工程中处理。");
  const parts=[],hits=[],encoded=[];
  const job={...(agentId&&{agentId}),version:doc.version,ratio:doc.ratio,fps:doc.fps,short:spec.short,total:doc.order.length,completed:0};
  const save=(status,extra)=>saveRecord(owner,"motion-export",doc.id,{...job,status,...extra});
  await save("rendering");
  let renderer;
  try{
    const {features,buffer}=preparedMix||await mixMotion(owner,doc,{signal});
    renderer=motionRenderer(owner,doc,spec.short,{features,signal});
    for(const clip of tl.clips){
      signal?.throwIfAborted();
      const id=await renderKey(doc,clip,spec.short,features,spec.video);
      const cached=!refresh&&await record(owner,"motion-segment",id);
      const status="第 "+(clip.index+1)+" / "+tl.clips.length+" 镜";
      const count=clip.end-clip.start;
      let blob=cached?.blob;
      if(!blob){
        const update=n=>progress?.({message:status+" · 绘制",value:.92*(clip.start+n)/tl.frames});
        update(0);
        blob=await encodeSilent(spec,count,async i=>(await renderer.frame(clip.start+i)).canvas,signal,update);
        await saveRecord(owner,"motion-segment",id,{project:doc.id,shotId:clip.id,blob});
        encoded.push(clip.id);
      }else hits.push(clip.id);
      parts.push({id,clip,blob});
      job.completed=parts.length;
      await save("rendering");
      progress?.({message:status+(cached?" · 已复用":" · 已保存"),value:.92*clip.end/tl.frames});
    }
    renderer.destroy();
    progress?.({message:"装配成片与音轨",value:.94});
    const blob=await muxMotion(parts,spec,buffer,tl,signal);
    const check=await inspectResult(blob,tl,Boolean(buffer));
    signal?.throwIfAborted();
    const summary={...job,check,hits,encoded,width:spec.width,height:spec.height,codec:spec.video,type:blob.type,
      name:doc.brief.name,keys:parts.map(p=>p.id)};
    const result=await saveRecord(owner,"motion-output",doc.id,{...summary,blob});
    await save("complete",{check,hits,encoded});
    progress?.({message:"成片已保存到本机",value:1});
    return result;
  }catch(error){
    await save(signal?.aborted?"paused":"failed",{error:error.message,shotId:error.shotId}).catch(()=>{});
    throw error;
  }finally{renderer?.destroy();}
}

export function exportMotion(owner,doc,spec,options={}){
  const run=async()=>{
    markExport(owner,doc.id,true);
    try{return await renderVersion(owner,doc,spec,options);}
    finally{markExport(owner,doc.id,false);}
  };
  if(!navigator.locks)return run();
  return navigator.locks.request("posterflow.motion.export."+owner,{ifAvailable:true},lock=>{
    if(!lock)throw new Error("此账号已有一个本机视频在导出，请等它完成。");
    return run();
  });
}

// Copy segment references into a fresh, editable timeline, plus a single 48 kHz mix.
// Signed service URLs and identity are never part of the transfer.
export async function sendToFilm(owner,doc,output){
  if(!output||output.version!==doc.version||output.id!==doc.id)throw new Error("请先导出当前版本。");
  const [{createCanvasProject,updateCanvasProject},{appendFilmSources,setFilmTrack},{wavBlob}]=await Promise.all([
    import("../creationCanvasProject.js"),import("../canvasFilm.js"),import("../localTools.js"),
  ]);
  const {clips}=timeline(doc),blobs=[],media=[];
  let intact=true;
  for(const clip of clips){
    const item=await record(owner,"motion-segment",output.keys[clip.index]);
    if(!item?.blob){intact=false;break;}
    blobs.push(item.blob);
    const shot=doc.shots[clip.id];
    media.push({kind:"video",shotId:clip.id,id:crypto.randomUUID(),motionId:doc.id,version:doc.version,
      sourceFrames:[clip.start,clip.end],fps:doc.fps,title:shot.title||shot.goal||doc.brief.name,durationMs:clip.endMs-clip.startMs});
  }
  if(!intact)throw new Error("分段缓存已清理。请重新导出本版再送至成片工作台。");
  const {buffer}=await mixMotion(owner,doc);
  if(buffer)blobs.push(wavBlob(buffer));
  const ratio=doc.ratio==="1:1"?"16:9":doc.ratio;
  const fresh=await createCanvasProject(owner,{name:doc.brief.name+" · v"+doc.version,canvasView:"film"});
  const saved=await updateCanvasProject(owner,fresh.id,(p,ids)=>{
    let result=appendFilmSources({...p,film:{ratio,clips:[],originalGain:0}},media.map((s,i)=>({...s,assetId:ids[i]})));
    if(buffer)result=setFilmTrack(result,"music",{gain:100,source:{id:crypto.randomUUID(),kind:"audio",
      assetId:ids[media.length],durationMs:clips.at(-1).endMs,title:"分镜版混音"}});
    return {...result,filmUndo:[]};
  },blobs);
  return saved;
}
