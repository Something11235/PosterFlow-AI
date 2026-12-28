import {linkedVideo,videoParams,videoReferences,submitLinkedVideo} from "./videoModes.js";
import {canvasGenerationSettings,canvasGenerationQuoteDetails,canvasEffectiveControls,validateCanvasInputs,
  submitCanvasGeneration,queryCanvasGeneration} from "../creationCanvasGeneration.js";
import {areaEdit,editMethod,region,linkedImage,imageAction} from "./imageModes.js";
import {jsonFile} from "./content.js";
import {toolFor} from "./catalog.js";
import {boundedFiles,creativePrompt,dispatchHeaders,pauseForQuery,withinLimit} from "./serviceCommon.js";

export function mediaOptions(step,context,referenceInfo){
  const kind=toolFor(step.tool).runner;
  const params=kind==="video"?videoParams(step):{...step.params.settings};
  for(const key of ["mj_stylize","mj_chaos","mj_weird","mj_seed"]){
    if(params[key]==="")delete params[key];
    else if(params[key]!=null)params[key]=Number(params[key]);
  }
  const options={kind,model:step.model,context,billingMode:step.source,params,
    providerOrigin:step.params.origin,referenceInfo};
  const settings=canvasGenerationSettings(options);
  if(step.tool==="inpaint"){
    const method=editMethod(settings.model);
    if(!method)throw new Error("请选择支持选区重绘的模型。");
    if(method==="region")options.referenceInfo=[];
  }
  if(step.tool==="ends"&&settings.params.imageMode!=="frames")throw new Error("此模型不支持指定首尾帧，请更换模型。");
  const controls=canvasEffectiveControls(settings,referenceInfo).filter(c=>
    !["task","web_search","link_url","omni_reference_task_type","workflow","safety_tolerance"].includes(c.key)&&
    (c.key!=="mj_action"||step.tool!=="generate")&&(c.key!=="imageMode"||step.tool==="animate")&&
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
  const original={kind,context,signal,requestId:step.rid,model:step.model,billingMode:step.source,providerOrigin:step.params.origin};
  let result;
  if(!ctx.querying&&linkedVideo(step.tool)){
    await submitLinkedVideo(ctx,connection,creativePrompt(ctx));
  }else if(!ctx.querying&&linkedImage(step.tool)){
    const action=imageAction(ctx.task,step);
    withinLimit(step,action.charge);
    result=await submitCanvasGeneration({...original,model:step.model,action:action.body,references:[],prompt:step.label,
      dispatchHeaders:()=>dispatchHeaders(ctx)});
  }else if(!ctx.querying){
    const references=kind==="video"?await videoReferences(ctx):await boundedFiles(ctx,"image");
    if(step.tool==="ends"&&references.length!==2)throw new Error("请选择一张首帧和一张尾帧。");
    if(step.tool==="inpaint"&&references.length!==1)throw new Error("重绘请选择一张原图。");
    if((step.tool==="reference"||step.tool==="animate")&&!references.length)throw new Error("参考图缺失。");
    const {options,settings,quote}=mediaOptions(step,context,references);
    if(step.tool!=="inpaint"||editMethod(step.model)!=="region")validateCanvasInputs(settings,references);
    withinLimit(step,quote.reservedCredits);
    const prompt=creativePrompt(ctx);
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
