import {checkFilmFile} from "../canvasFilmMedia.js";
import {FILM_MAX_CLIPS} from "../canvasFilm.js";
import {imageReferenceLimits} from "../referenceImage.js";
import {toolFor} from "./catalog.js";
import {canvasModelCapabilities} from "../creationCanvasCapabilities.js";
import {canvasModelOptions,canvasGenerationSettings,validateCanvasInputs} from "../creationCanvasGeneration.js";
import {linkedImage,imageAction,editMethod} from "./imageModes.js";
import {isMidjourney,MIDJOURNEY_V9} from "../provider.js";
import {AUDIO_MODELS,SEED_TTS_MODEL} from "../audioModels.js";
import {studioModels} from "../spatial/generation.js";
import {chatAcceptsImages} from "../aiChat.js";
import {musicOperations} from "../musicReferences.js";
import {FLOW_VERSIONS,SUNO_VERSIONS} from "../music.js";
import {searchModel} from "../webSearch.js";
import {videoParams,videoSupports,linkedVideo,videoParent} from "./videoModes.js";
import {mediaOptions} from "./mediaService.js";
import {currentConnection,withinLimit} from "./serviceCommon.js";

const configs=new Map();
export async function serviceConfig(runner,videoPricing){
  if(runner==="video"){
    await videoPricing.currentRates();
    return {};
  }
  if(runner==="image")return {};
  const group=["audio","tts"].includes(runner)?"seed-audio":runner==="canvasAI"?"canvas-ai":runner;
  if(Date.now()<(configs.get(group)?.expires||0))return configs.get(group).promise;
  const value=fetch("/api/"+group+"/config",{signal:AbortSignal.timeout(15000),cache:"no-store"})
    .then(r=>{if(!r.ok)throw new Error();return r.json();}).catch(()=>{
      configs.delete(group);throw new Error("无法读取服务列表，请稍后重试。");
    });
  configs.set(group,{promise:value,expires:Date.now()+60000});
  return value;
}
// Use the same model and file rules for the picker, the estimate and execution.
// Unfinished producers contribute their declared output, never an unrelated upload.
export function mediaInputs(item,task){
  if(!task)return [];
  const accepts=f=>toolFor(item.tool).inputs.includes(f.kind)&&["image","audio","video","document"].includes(f.kind);
  const refs=item.refs.map(id=>task.assets.find(a=>a.id===id)).filter(a=>a && accepts(a));
  for(const s of task.steps.filter(d=>item.deps.includes(d.id))){
    const files=s.status==="done"?s.outputs:toolFor(s.tool).outputs.map(kind=>({kind}));
    refs.push(...files.filter(accepts));
  }
  return item.tool==="animate"&&item.params.filmShot?refs.slice(0,1):refs;
}

function checkImageSizes(model,refs){
  const {maxBytes,maxTotalBytes}=imageReferenceLimits(model);
  if(refs.some(f=>f.size>maxBytes))throw new Error("当前模型每张参考图最多 "+maxBytes/1048576+" MB。");
  if(refs.reduce((n,f)=>n+(f.size||0),0)>maxTotalBytes)throw new Error("参考图总大小超过当前模型上限。");
}

function compatible(item,context,refs,model){
  const kind=toolFor(item.tool).runner;
  if(kind==="video"&&!videoSupports(item.tool,model))return false;
  if(linkedImage(item.tool))return isMidjourney(model)&&(model!==MIDJOURNEY_V9||["mjVariation","mjReroll"].includes(item.tool));
  if(item.tool==="inpaint")return !!editMethod(model);
  if(!refs.length||linkedVideo(item.tool))return true;
  try{
    if(kind==="image")checkImageSizes(model,refs);
    const candidate={...item,model,params:{...item.params,settings:{}}};
    const params=kind==="video"?videoParams(candidate,refs):{};
    const settings=canvasGenerationSettings({kind,context,model,params,billingMode:item.source});
    validateCanvasInputs(settings,refs,{partial:true});
    return true;
  }catch{return false;}
}

export function serviceModels(item,context,profile,config,task){
  const runner=toolFor(item.tool).runner;
  const own=item.source==="own_key";
  if(runner==="video"||runner==="image"){
    const scope=runner==="video"?{...context,videoConnection:own?profile:{mode:"platform"}}:
      {...context,billingMode:item.source};
    const refs=mediaInputs(item,task);
    return canvasModelOptions(runner,scope).filter(opt=>compatible(item,scope,refs,opt.value));
  }
  if(runner==="music")return (own?[profile.model==="custom"?profile.custom_model:profile.model]:["suno","flowmusic"]).filter(model=>model&&
    (item.tool==="song"||musicOperations(model).includes(item.tool==="inspo"?"inspo":model==="flowmusic"?"flow_cover":"upload_cover")))
    .map(value=>({value,label:value==="suno"?"Suno":value==="flowmusic"?"Flow Music":profile.custom_model||"自带音乐服务"}));
  if(runner==="ppt"||runner==="canvasAI"){
    const options=config?.models||[];
    return options.filter(v=>runner==="ppt"||v.id===config.model)
      .map(v=>({value:v.id,label:v.label+(runner==="canvasAI"&&item.tool!=="canvasAnalysis"?" · 自动切换":"")}));
  }
  if(runner==="chat"){
    if(["sceneAI","gameAI","pageAI"].includes(item.tool))return (config?.models||[]).filter(row=>studioModels.includes(row.id)).map(row=>({value:row.id,label:row.label}));
    if(own)return profile.model?[{value:profile.model,label:profile.model}]:[];
    return (config?.models||[]).filter(row=>item.tool==="search"?row.id===searchModel:
      item.tool!=="describe"||chatAcceptsImages(row.id,false)).map(row=>({value:row.id,label:row.label}));
  }
  return AUDIO_MODELS.filter(m=>m.available&&(runner==="tts")===(m.id===SEED_TTS_MODEL)).map(m=>({value:m.id,label:m.name}));
}
export const musicVersions=model=>model==="flowmusic"?FLOW_VERSIONS.map(v=>v.value):model==="suno"?SUNO_VERSIONS:[];
export function pricePreview(item,task,context,config){
  if(!item.model)return {};
  const runner=toolFor(item.tool).runner,own=item.source==="own_key";
  if(runner==="music")return {charge:config?.credits_per_request,error:!own&&config?.platform_configured===false?"音乐服务未开通":""};
  if(runner==="canvasAI"){
    const fallback=item.tool==="canvasAnalysis"?"仅限已选视觉模型":"原工作区自动切换顺序　"+[item.model,...config?.fallback_models||[]].join(" → ");
    return {detail:fallback+"。只按返回有效结果的模型结算一次。",error:config?.configured===false?"画布服务未配置":""};
  }
  if(runner==="ppt")return {detail:"每步一次演示稿请求，按实际用量结算。授权不包括额外联网搜索。"};
  if(runner==="chat")return {detail:"一次请求，按实际 Token 结算。到达上限时停止，不自动续写。"};
  if(runner==="tts"||runner==="audio"){
    const available=runner==="tts"?config?.tts_configured:config?.platform_configured;
    return {error:!own&&available===false?"该服务未配置":"",detail:runner==="tts"?"按朗读字符计费。":"按实测用量多退少补，提交前核价，超出授权会暂停。"};
  }
  const refs=mediaInputs(item,task);
  try{
    if(linkedImage(item.tool)){
      const {charge,detail}=imageAction(task,item);
      return {charge,detail};
    }
    if(linkedVideo(item.tool)){
      videoParent(task,item);
      return {detail:item.tool==="finalVideo"?"正式片单独计费，继承样片的素材。收到样片时长后按原模型核价，超过本步上限会暂停。":
        "仅用所选的原任务号与提示词续写，重新核价并单独计费。"};
    }
    if(runner==="image")checkImageSizes(item.model,refs);
    const {quote,controls,settings}=mediaOptions(item,context,refs);
    const caps=canvasModelCapabilities(runner,item.model,settings.params,settings);
    const images=refs.filter(r=>r.kind==="image").length;
    const use=item.tool==="animate"&&item.params.filmShot?(settings.params.imageMode==="keyframes"?"本镜首幅关键帧":"本镜首帧"):
      item.tool==="ends"?"按顺序使用首帧和尾帧":settings.params.imageMode==="keyframes"?"有序关键帧":
      settings.params.imageMode==="frames"||runner==="video"&&caps.maxImages===2?"首帧 / 首尾帧":"参考图";
    const inputs=images&&item.tool!=="inpaint"?(caps.referenceSupport==="unknown"?"自定义模型的参考图支持情况未知":
      use+" · "+images+" 张"+(item.tool==="ends"||item.params.filmShot&&runner==="video"?"":" / 最多 "+caps.maxImages+" 张")):"";
    const method=item.tool==="inpaint"?({region:"原图预分割免费，仅提交一次选区编辑。",mask:"按选区生成蒙版。",interactive:"按选区坐标指导编辑。"})[editMethod(item.model)]:"";
    return {charge:quote.reservedCredits,controls,inputs,detail:method+(own?"":("参考 "+quote.credits+" 积分。实际素材通过校验后核价。"))};
  }catch(e){return {error:e.message,controls:e.controls};}
}

// A bad combination anywhere in the plan must be caught before a paid script
// or a batch of images is submitted. Leave accepted jobs on their query path.
export function checkMediaPlan(task,owner,context){
  const end=task.steps.find(s=>s.tool==="timeline"&&s.params.filmCount);
  if(end){
    const music=task.assets.find(a=>end.refs.includes(a.id));
    if(music){
      checkFilmFile(music,"audio");
      const layers=task.steps.some(s=>s.tool==="foley"&&end.deps.includes(s.id))?1:0;
      if(music.duration_ms&&Math.ceil(end.params.seconds*1000/music.duration_ms)+layers>FILM_MAX_CLIPS)
        throw new Error("背景音乐过短，请选择更长的音频或缩短成片。");
    }
  }
  for(const item of task.steps){
    const kind=toolFor(item.tool).runner;
    if(item.status==="done"||item.dispatched||!["image","video"].includes(kind)||
      linkedImage(item.tool)||linkedVideo(item.tool))continue;
    const refs=mediaInputs(item,task);
    const scope=item.source==="own_key"&&kind==="video"?{...context,videoConnection:currentConnection(owner,kind,context)}:context;
    try{
      if(kind==="image")checkImageSizes(item.model,refs);
      const {settings,quote}=mediaOptions(item,scope,refs);
      if(item.tool!=="inpaint"||editMethod(item.model)!=="region")validateCanvasInputs(settings,refs);
      if(item.params.filmCount)withinLimit(item,quote.reservedCredits);
    }catch(error){
      // A video produced by an earlier step doesn't yet have a measured duration.
      if(refs.some(r=>r.kind==="video"&&!r.duration_ms)&&error.message.includes("等待读取参考视频时长"))continue;
      throw new Error("「"+item.label+"」"+item.model+"　"+error.message);
    }
  }
}
