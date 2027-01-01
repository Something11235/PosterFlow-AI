import {canvasGenerationSettings,canvasModelOptions,canvasEffectiveControls,
  validateCanvasInputs,canvasGenerationQuoteDetails} from "../creationCanvasGeneration.js";
import {canvasInputInfo} from "../creationCanvasMedia.js";
import {inputMode} from "./canvasBrief.js";
import {requestedModel,productionModelLabel} from "./modelIntent.js";
import {videoParams,videoSupports} from "./videoModes.js";

function selected(brief,kind,i,context){
  const choice=requestedModel(brief.text,kind,i+1,brief.count,true);
  if(choice?.error)throw new Error(choice.error);
  const available=canvasModelOptions(kind,context).map(o=>o.value);
  if(choice?.model){
    if(!available.includes(choice.model))throw new Error(choice.label+" 不在当前服务中，请先更换服务配置。");
    return [choice.model];
  }
  const preferred=canvasGenerationSettings({kind,context}).model;
  return [preferred,...available.filter(id=>id!==preferred)].filter(id=>!choice?.exclude?.includes(id));
}

function settingsFor(kind,context,model,patch,brief,info){
  const base=canvasGenerationSettings({kind,context,model,params:patch});
  const changed={...base.params};
  const controls=canvasEffectiveControls(base,info);
  const resolution=kind==="image"?brief.imageResolution:brief.resolution;
  if(resolution){
    const field=controls.find(c=>c.key==="resolution");
    const option=field?.options?.find(o=>String(o.value).toLowerCase()===resolution.toLowerCase());
    if(!option)throw new Error(productionModelLabel(model)+" 不支持清晰度 "+resolution+"，请选择 "+(field?.options?.map(o=>o.label).join("、")||"其他模型")+"。");
    changed.resolution=option.value;
  }
  if(kind==="video"&&brief.sound!==null){
    const key=controls.find(c=>c.key==="generate_audio"||c.key==="audio")?.key;
    if(!key)throw new Error(productionModelLabel(model)+" 未提供声音开关，请换用其他模型。");
    changed[key]=brief.sound;
  }
  const aspect=controls.find(c=>/画幅|比例/.test(c.label));
  if(brief.ratio&&aspect&&!aspect.disabled){
    const option=aspect.options?.find(o=>o.label===brief.ratio||o.value===brief.ratio);
    if(!option)throw new Error(productionModelLabel(model)+" 不支持 "+brief.ratio+" 画幅。");
    changed[aspect.key]=option.value;
  }
  const task=canvasGenerationSettings({kind,context,model,params:changed});
  validateCanvasInputs(task,info);
  canvasGenerationQuoteDetails({...task,context,referenceInfo:info});
  return task;
}
function lengths(task,refs){
  return canvasEffectiveControls(task,refs).find(c=>c.key==="duration")?.options
    ?.map(option=>Number(option.value)).filter(s=>s>0)??[];
}

// Solve discrete, mixed-model durations as one timeline. Exact user choices
// win; otherwise prefer the selected service and spread time across shots.
export function canvasModels(brief,context){
  const choices=[];
  for(let i=0;i<brief.count;i++){
    const row=[];
    let reason;
    for(const model of selected(brief,"video",i,context)){
      try{
        const tool=inputMode(brief,i,model);
        const refs=tool==="movie"?[]:tool==="videoReference"?brief.assets.map(f=>canvasInputInfo({...f,type:'reference'})):
          Array.from({length:tool==="ends"?2:1},()=>({kind:"image"}));
        if(tool==="videoReference"&&!videoSupports(tool,model))
          throw new Error(productionModelLabel(model)+" 不支持普通多图参考，请指定首尾帧或选择其他模型。");
        const flags=videoParams({model,tool,params:{...tool==="animate"&&{filmShot:i+1}}},refs);
        const base=settingsFor("video",context,model,flags,brief,refs);
        const supported=lengths(base,refs);
        const auto=!supported.length&&!brief.requestedSeconds&&!brief.fixed[i];
        // Models without a duration control never receive a fabricated duration.
        // Use a nominal slot only in the distribution solver when time is unspecified.
        const durations=auto?[5]:supported.filter(t=>!brief.fixed[i]||t===brief.fixed[i]);
        if(!durations.length)throw new Error(productionModelLabel(model)+" 不支持第 "+(i+1)+" 镜的时长。");
        row.push({base,durations,refs,tool,auto});
        // There is no reason to change a working default for a balanced split.
        const mean=brief.seconds/brief.count;
        if(brief.fixed[i]||durations.includes(Math.floor(mean))&&durations.includes(Math.ceil(mean)))break;
      }catch(e){reason??=e;}
    }
    if(!row.length)throw reason||new Error("当前没有支持该输入的视频模型。");
    choices.push(row);
  }
  let states=new Map([[0,{score:0,steps:[]}]]);
  const mean=brief.seconds/brief.count;
  for(const row of choices){
    const next=new Map();
    for(const [total,state] of states)for(const [rank,task] of row.entries())for(const t of task.durations){
      const sum=total+t;
      if(sum>brief.seconds)continue;
      const score=state.score+rank*10000+(t-mean)**2;
      if(!next.has(sum)||next.get(sum).score>score)
        next.set(sum,{score,steps:[...state.steps,{...task,duration:t}]});
    }
    states=next;
  }
  const match=states.get(brief.seconds);
  if(!match)throw new Error("所选模型和镜头数无法组成 "+brief.seconds+" 秒，请核对每镜时长、总时长或模型。");
  return match.steps.map(({base,refs,duration,tool,auto},i)=>{
    const video=auto?base:settingsFor("video",context,base.model,{...base.params,duration},brief,refs);
    if(!auto&&video.params.duration!==duration)throw new Error("模型无法保留指定时长，请核对镜头参数。");
    let image;
    if(brief.mode==="illustrate"&&!(brief.chain&&i)){
      let reason;
      for(const model of selected(brief,"image",i,context)){
        try{
          image=settingsFor("image",context,model,{},brief,brief.images.map(canvasInputInfo));
          break;
        }catch(e){reason??=e;}
      }
      if(!image)throw reason||new Error("找不到可用的生图模型，请核对所选服务。");
    }
    return {image,video,tool,duration:auto?null:duration};
  });
}
