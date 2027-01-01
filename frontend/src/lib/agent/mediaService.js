import {linkedVideo,videoParams,videoReferences,submitLinkedVideo} from "./videoModes.js";
import {canvasGenerationSettings,canvasGenerationQuoteDetails,canvasEffectiveControls,validateCanvasInputs,
  submitCanvasGeneration,queryCanvasGeneration} from "../creationCanvasGeneration.js";
import {areaEdit,editMethod,region,linkedImage,imageAction} from "./imageModes.js";
import {jsonFile} from "./content.js";
import {toolFor} from "./catalog.js";
import {boundedFiles,creativePrompt,dispatchHeaders,pauseForQuery,withinLimit} from "./serviceCommon.js";
import {filmMediaPrompt} from "./filmPrompts.js";

// Derive defaults from the same model controls for the quote and the request.
// Frame-based models may lock the aspect ratio to that of the input image.
function filmMediaSettings(options,settings,{ratio,seconds,filmCount}){
  const {params,referenceInfo}=options;
  for(const c of canvasEffectiveControls(settings,referenceInfo)){
    if(c.disabled||params[c.key]!=null)continue;
    if(["generate_audio","audio","return_last_frame"].includes(c.key))params[c.key]=false;
    if(c.key==="size"||c.key==="aspect_ratio"){
      const match=c.options.find(o=>o.value===ratio||o.label===ratio);
      if(match)params[c.key]=match.value;
    }
    if(c.key==="duration"){
      const lengths=c.options.map(o=>o.value).filter(n=>n>0);
      if(lengths.length)params.duration=lengths.find(n=>n>=seconds/filmCount)??lengths.at(-1);
    }
  }
  return canvasGenerationSettings(options);
}

export function mediaOptions(step,context,referenceInfo){
  const kind=toolFor(step.tool).runner;
  const params=kind==="video"?videoParams(step,referenceInfo):{...step.params.settings};
  for(const key of ["mj_stylize","mj_chaos","mj_weird","mj_seed"]){
    if(params[key]==="")delete params[key];
    else if(params[key]!=null)params[key]=Number(params[key]);
  }
  const film=step.params.filmShot!=null;
  if(film&&step.tool==="animate")referenceInfo=referenceInfo?.slice(0,1);
  const options={kind,model:step.model,context,billingMode:step.source,params,
    providerOrigin:step.params.origin,referenceInfo,...(kind==="image"&&{imageCount:step.params.imageCount})};
  let settings=canvasGenerationSettings(options);
  if(film)settings=filmMediaSettings(options,settings,step.params);
  if(step.tool==="inpaint"){
    const method=editMethod(settings.model);
    if(!method)throw new Error("请选择支持选区重绘的模型。");
    if(method==="region")options.referenceInfo=[];
  }
  const controls=canvasEffectiveControls(settings,referenceInfo).filter(c=>
    !["task","web_search","link_url","omni_reference_task_type","workflow","safety_tolerance"].includes(c.key)&&
    (c.key!=="mj_action"||step.tool!=="generate")&&
    (!["imageMode","generation_type"].includes(c.key)||step.tool==="animate"&&!film)&&
    (c.type!=="select"||c.options?.length));
  try{
    const quote=canvasGenerationQuoteDetails(options);
    return {options,settings,controls,quote};
  }catch(error){
    error.controls=controls;
    throw error;
  }
}
export async function mediaTool(ctx,connection){
  const {step,signal}=ctx;
  const kind=toolFor(step.tool).runner;
  const context=connection&&kind==="video"?{...ctx.context,videoConnection:connection}:ctx.context;
  const original={kind,context,signal,requestId:step.rid,model:step.model,billingMode:step.source,providerOrigin:step.params.origin,
    ...(kind==="image"&&{imageCount:step.params.imageCount})};
  let result;
  if(!ctx.querying&&linkedVideo(step.tool)){
    await submitLinkedVideo(ctx,connection,creativePrompt(ctx));
  }else if(!ctx.querying&&linkedImage(step.tool)){
    const action=imageAction(ctx.task,step);
    withinLimit(step,action.charge);
    result=await submitCanvasGeneration({...original,model:step.model,action:action.body,references:[],prompt:step.label,
      dispatchHeaders:()=>dispatchHeaders(ctx)});
  }else if(!ctx.querying){
    const film=step.params.filmCount!=null||step.params.filmShot!=null;
    const prompt=film?await filmMediaPrompt(ctx):creativePrompt(ctx);
    const references=kind==="video"?await videoReferences(ctx):await boundedFiles(ctx,"image");
    if(step.tool==="ends"&&references.length!==2)throw new Error("请选择一张首帧和一张尾帧。");
    if(step.tool==="inpaint"&&references.length!==1)throw new Error("重绘请选择一张原图。");
    if((step.tool==="reference"||step.tool==="animate")&&!references.length)throw new Error("参考图缺失。");
    const {options,settings,quote}=mediaOptions(step,context,references);
    if(step.tool!=="inpaint"||editMethod(step.model)!=="region")validateCanvasInputs(settings,references);
    withinLimit(step,quote.reservedCredits);
    const edit=step.tool==="inpaint"?await areaEdit(step,references[0],prompt):{prompt};
    signal.throwIfAborted();
    result=await submitCanvasGeneration({...options,...original,...edit,references,
      expectedCredits:quote.credits,expectedReservedCredits:quote.reservedCredits,
      verifyReservation:credits=>withinLimit(step,credits),
      dispatchHeaders:()=>dispatchHeaders(ctx)});
  }
  for(let n=0;!result||result.status==="pending";n++){
    if(result?.awaitingBalance)throw new Error(result.message);
    if(result)await pauseForQuery(ctx,n);
    result=await queryCanvasGeneration(original);
    if(result.filename&&!result.blob)throw new Error(result.message);
  }
  if(result.status!=="completed")throw new Error(result.message||"生成未完成。");
  const entries=result.outputs||[result];
  const files=entries.map(({blob},i)=>{
    if(!blob?.size)throw new Error("原单已返回链接，但浏览器未能读取媒体文件。请核对原单下载权限。");
    const ext=({"image/jpeg":"jpg","image/webp":"webp","image/gif":"gif","video/webm":"webm","video/quicktime":"mov"})[blob.type]||
      (kind==="video"?"mp4":"png");
    return {blob,kind,name:step.label+"-"+step.model+"-"+(i+1)+"."+ext};
  });
  if(kind==="video"&&result.lastFrameBlob?.size){
    const blob=result.lastFrameBlob;
    const ext=({"image/jpeg":"jpg","image/webp":"webp"})[blob.type]||"png";
    files.push({name:step.label+"-尾帧."+ext,kind:"frame",blob});
  }
  if(step.tool==="inpaint"&&!ctx.queryOnly)files.push(jsonFile("重绘选区.json","report",{original:step.refs[0]||ctx.refs.find(f=>f.kind==="image")?.id,method:editMethod(step.model),request:step.rid,model:step.model,percentage:region(step.params)}));
  return files;
}
