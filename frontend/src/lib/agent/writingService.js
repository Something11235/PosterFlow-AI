import {toolFor} from "./catalog.js";
import {dispatchHeaders,boundedFiles,pauseForQuery,creativePrompt} from "./serviceCommon.js";
import {canvasTextFailure,canvasTextReceipt,fetchCanvasText} from "../creationCanvasText.js";
import {analysisImageData} from "../imageAnalysis.js";
import {textFile,jsonFile} from "./content.js";
import {parseShots} from "./proposal.js";

async function canvasInput(ctx){
  const {step}=ctx;
  if(step.tool==="canvasAnalysis"){
    const files=await boundedFiles(ctx,"image");
    if(files.length!==1)throw new Error("反推请只选择一张图片。");
    const image=new Image();
    image.src=URL.createObjectURL(files[0]);
    try{
      await image.decode();
      return {action:"image-analysis",image:analysisImageData(image)};
    }finally{URL.revokeObjectURL(image.src);}
  }
  const message=creativePrompt(ctx),excerpt=await ctx.readText();
  if(step.tool==="canvasStory"){
    const script=[message,excerpt].filter(Boolean).join("\n");
    return {action:"split",script,shot_count:step.params.count||6};
  }
  return {action:step.params.mode||"polish",kind:step.params.target||"image",
    text:message,context:excerpt.slice(0,6000)};
}
async function canvasTool(ctx){
  const {step,authHeaders,querying,signal}=ctx;
  const task={id:step.rid,input:querying?null:await canvasInput(ctx)};
  const request=submit=>fetchCanvasText(submit?{...authHeaders,...dispatchHeaders(ctx)}:authHeaders,task,submit,signal);
  let data=await request(!querying);
  for(let n=0;data.status==="processing";n++){
    await pauseForQuery(ctx,n);
    data=await request(false);
  }
  if(data.status!=="succeeded")throw new Error(canvasTextFailure(data));
  if(data.request_id!==step.rid||data.requested_model&&data.requested_model!==step.model)
    throw new Error("回读的画布请求号或模型不一致。");
  const note=canvasTextReceipt(data);
  if(step.tool==="canvasStory"){
    const value=parseShots(data);
    value.shots.forEach((shot,i)=>{
      const {imagePrompt,videoPrompt,duration}=data.shots[i];
      Object.assign(shot,{imagePrompt,videoPrompt,duration});
    });
    return [jsonFile("智能分镜.json","shots",value,{note})];
  }
  if(!data.prompt?.trim())throw new Error("没有收到有效提示词。");
  return [textFile(step.label+".txt",data.prompt.trim(),{note})];
}
export async function writingTool(ctx){
  const {step}=ctx;
  if(step.source!=="platform")throw new Error("此步骤需要使用平台服务。");
  if(toolFor(step.tool).runner==="canvasAI")return canvasTool(ctx);
  const {pptTool}=await import("./pptService.js");
  return pptTool(ctx);
}
