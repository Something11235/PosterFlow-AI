import {FLUX3} from "../flux3.js";
import {OMNI_FLASH} from "../omniFlash.js";
import {SEEDANCE25,isSeedanceOmni} from "../seedance25.js";
import {isHappyWan} from "../happywan.js";
import {WAN30} from "../wan30.js";
import {KLING45} from "../kling45.js";
import {MUSE_VIDEO} from "../museVideo.js";
import {VIDEO_MODELS} from "../studioCatalog.js";
import {canvasModelCapabilities} from "../creationCanvasCapabilities.js";
import {buildVideoParameters,videoApi,videoFile,videoMediaDuration,videoQuote} from "../video.js";
import {dispatchHeaders,withinLimit} from "./serviceCommon.js";
import {toolFor} from "./catalog.js";

export const linkedVideo=name=>name==="continueVideo"||name==="finalVideo";
// Kling assigns frame roles by order and has no imageMode selector. Muse
// accepts a single starting frame. FLUX uses ordered, unlabelled keyframes.
function frameMode(model){
  if(!VIDEO_MODELS.some(m=>m.id===model&&m.available))return null;
  if(model===KLING45)return "ordered";
  if(model===MUSE_VIDEO)return "frame";
  if(model===FLUX3)return "keyframes";
  const mode=canvasModelCapabilities("video",model,{}).controls.find(c=>c.key==="imageMode");
  return mode?.options.some(o=>o.value==="frames")?"frames":null;
}
export function videoSupports(name,model){
  if(name==="ends")return ["ordered","frames"].includes(frameMode(model));
  if(name==="animate")return !!frameMode(model);
  if(name==="draft"||name==="finalVideo")return [FLUX3,SEEDANCE25].includes(model);
  if(name==="continueVideo")return model===OMNI_FLASH;
  if(name==="videoEdit"||name==="extend")return isSeedanceOmni(model)||isHappyWan(model)||model===OMNI_FLASH||name==="extend"&&model===FLUX3;
  if(name==="videoReference")return model===MUSE_VIDEO||canvasModelCapabilities("video",model,{}).maxVideos>0;
  return true;
}
export function videoParams(step,refs=[]){
  const {tool,model}=step;
  if(!videoSupports(tool,model))throw new Error(tool==="ends"?"此模型不支持指定首尾帧，请更换模型。":"所选模型不支持这项视频操作。");
  if(tool==="videoReference"){
    if(model===MUSE_VIDEO&&refs.some(r=>r.kind!=="image"))throw new Error("Muse 参考创作仅支持图片。");
    if(model===FLUX3&&refs.some(r=>r.kind==="image"))throw new Error("FLUX 仅支持有序关键帧，请改用图生视频或选择支持普通参考图的模型。");
  }
  const flags={...step.params.settings};
  // A reference URL or browsing expands the approved scope. Both must go through the web tool.
  delete flags.link_url;
  delete flags.web_search;
  delete flags.continue_request_id;
  delete flags.draft_request_id;
  delete flags.workflow;
  delete flags.task;
  delete flags.omni_reference_task_type;
  if(tool==="ends"||tool==="animate"&&step.params.filmShot!=null){
    const frame=frameMode(model);
    if(tool==="animate"&&(
      flags.imageMode!=null&&!["auto",frame==="keyframes"?"keyframes":"frames"].includes(flags.imageMode)||
      flags.generation_type!=null&&!["auto","frame"].includes(flags.generation_type)))
      throw new Error("逐镜短片必须以本镜分镜图作为首帧或首幅关键帧，请重新选择模型。");
    if(frame==="frame")flags.generation_type="frame";
    if(frame==="frames"||frame==="keyframes")flags.imageMode=frame;
  }
  if(tool==="draft")flags.workflow="draft";
  const mode=({videoEdit:"edit",extend:"extend",videoReference:"reference",draft:"reference"})[tool];
  if(mode){
    if(model===OMNI_FLASH)flags.task=mode==="reference"?"auto":mode;
    if(isSeedanceOmni(model)||isHappyWan(model))flags.omni_reference_task_type=mode;
    // No implicit first frame in mixed reference mode.
    if(model===MUSE_VIDEO)flags.generation_type="reference";
    else if(model!==FLUX3)flags.imageMode="reference";
  }
  return flags;
}
export function videoParent(task,step){
  const parent=task.steps.find(s=>step.deps.includes(s.id));
  const final=step.tool==="finalVideo";
  if(step.deps.length!==1||!parent||toolFor(parent.tool).runner!=="video"||final&&parent.tool!=="draft")
    throw new Error(final?"请选择同任务的一步样片。":"请选择同任务的一步 Omni 视频。");
  if(!videoSupports(step.tool,parent.model)||parent.model!==step.model||parent.source!==step.source||
     parent.source==="own_key"&&step.params.origin!==parent.params.origin)
    throw new Error("请选择与前一步相同的模型和计费来源。");
  return parent;
}
export async function videoReferences(ctx){
  const {step,signal}=ctx;
  const inputs=toolFor(step.tool).inputs;
  const refs=[];
  for(const kind of ["image","video","audio","document"]){
    if(!inputs.includes(kind))continue;
    const files=await ctx.files(kind);
    // A model may return four variants of the same shot. The second variant
    // must never silently become a last frame.
    const single=step.tool==="animate"&&step.params.filmShot!=null&&kind==="image";
    for(const file of single?files.slice(0,1):files){
      signal.throwIfAborted();
      if(videoFile(file,step.model)!==kind)throw new Error("不支持这份参考素材，请核对格式。");
      const ref={kind,name:file.name,blob:file};
      if(kind==="audio"||kind==="video")ref.duration_ms=Math.round(1000*await videoMediaDuration(file,kind,signal));
      refs.push(ref);
    }
  }
  if(refs.reduce((sum,r)=>sum+r.blob.size,0)>toolFor(step.tool).maxBytes)throw new Error("视频参考素材合计最多 30 MB。");
  if(step.tool==="videoReference"&&!refs.length)throw new Error("请选择图片、视频、音频或适用的参考文档。");
  if(["extend","videoEdit"].includes(step.tool)&&!refs.some(r=>r.kind==="video"))throw new Error("请先选择源视频。");
  if(refs.some(r=>r.kind==="document")&&step.model!==WAN30)throw new Error("当前模型不支持文档参考。");
  return refs;
}
export async function submitLinkedVideo(ctx,connection,prompt){
  const {step,task,authHeaders,signal,context}=ctx;
  const parent=videoParent(task,step);
  const options={...connection,model:step.model,mode:step.source,authHeaders,signal};
  const {job}=await videoApi("/tasks/"+encodeURIComponent(parent.rid),options);
  if(parent.status!=="done"||job?.request_id!==parent.rid||job.model!==step.model||job.status!=="completed"||
    !["settled","not_applicable"].includes(job.billing_status)||job.billing_mode!==step.source)
    throw new Error("前一步尚未完成结算，或原单的服务不一致。");
  const final=step.tool==="finalVideo";
  const fields=final?{model:step.model,workflow:"final",draft_request_id:parent.rid,resolution:step.model===FLUX3?"fhd":"1080p"}:
    {model:OMNI_FLASH,prompt,continue_request_id:parent.rid,task:"extend",resolution:step.params.settings?.resolution||"720p",
      aspect_ratio:step.params.settings?.aspect_ratio||"16:9"};
  const parameters=buildVideoParameters(fields);
  const rates=step.source==="platform"?await context.videoPricing.currentRates():undefined;
  const quote=videoQuote(fields,[],job,{rates});
  withinLimit(step,Number(quote.reservedText??quote.text));
  return videoApi("/generations",{...options,authHeaders:{...authHeaders,...dispatchHeaders(ctx)},
    body:{parameters,references:[],request_id:step.rid}});
}
