import {toolFor} from "./catalog.js";
import {canvasModelOptions} from "../creationCanvasGeneration.js";
import {linkedImage,imageAction,editMethod} from "./imageModes.js";
import {isMidjourney} from "../provider.js";
import {AUDIO_MODELS,SEED_TTS_MODEL} from "../audioModels.js";
import {studioModels} from "../spatial/generation.js";
import {chatAcceptsImages} from "../aiChat.js";
import {musicOperations} from "../musicReferences.js";
import {FLOW_VERSIONS,SUNO_VERSIONS} from "../music.js";
import {searchModel} from "../webSearch.js";
import {videoSupports,linkedVideo,videoParent} from "./videoModes.js";
import {mediaOptions} from "./mediaService.js";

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
export function serviceModels(item,context,profile,config){
  const runner=toolFor(item.tool).runner;
  const own=item.source==="own_key";
  if(runner==="video"||runner==="image"){
    const scope=runner==="video"?{...context,videoConnection:own?profile:{mode:"platform"}}:
      {...context,billingMode:item.source};
    return canvasModelOptions(runner,scope).filter(opt=>runner==="video"?videoSupports(item.tool,opt.value):
      linkedImage(item.tool)?isMidjourney(opt.value):item.tool!=="inpaint"||editMethod(opt.value));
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
  const supports=f=>toolFor(item.tool).inputs.includes(f.kind)&&["image","audio","video","document"].includes(f.kind);
  const refs=task.assets.filter(a=>item.refs.includes(a.id)&&supports(a));
  for(const s of task.steps.filter(d=>item.deps.includes(d.id))){
    if(s.status==="done")refs.push(...s.outputs.filter(supports));
    else refs.push(...toolFor(s.tool).outputs.map(kind=>({kind})).filter(supports));
  }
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
    const {quote,controls}=mediaOptions(item,context,refs);
    const method=item.tool==="inpaint"?({region:"原图预分割免费，仅提交一次选区编辑。",mask:"按选区生成蒙版。",interactive:"按选区坐标指导编辑。"})[editMethod(item.model)]:"";
    return {charge:quote.reservedCredits,controls,detail:method+(own?"":("参考 "+quote.credits+" 积分。实际素材通过校验后核价。"))};
  }catch(e){return {error:e.message,controls:e.controls};}
}
