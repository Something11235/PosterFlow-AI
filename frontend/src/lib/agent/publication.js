import {toolFor} from "./catalog.js";
import {readOutput} from "./store.js";
import {publicText} from "../creativeRecipe.js";
import {restoreWorkflow,shareWorkflow} from "../canvasWorkflow.js";
import {publishCommunityWork} from "../community.js";

async function projectPreview(owner,step,file){
  const {importFile,checkProject,thumbnail}=await import("../spatial/projects.js");
  const {trialProject}=await import("../spatial/trial.js");
  const meta=step.outputs.find(f=>f.kind==="project");
  if(!meta||meta.project?.id!==file.project?.id)throw new Error("请核对原工程与预览属于同一版本。");
  const kind=meta.project.type;
  const draft=importFile(kind,await (await readOutput(owner,meta,true)).text());
  const project=checkProject(kind,draft.project);
  const result=await trialProject(kind,project,AbortSignal.timeout(18000),"png");
  const frame=document.createElement("canvas");
  frame.width=640;frame.height=384;
  const g=frame.getContext("2d");
  if(result.blob){
    const bitmap=await createImageBitmap(result.blob);
    const scale=Math.max(frame.width/bitmap.width,frame.height/bitmap.height);
    g.drawImage(bitmap,(640-scale*bitmap.width)/2,(384-scale*bitmap.height)/2,bitmap.width*scale,bitmap.height*scale);
    bitmap.close();
  }else if(kind==="game"&&project.mode==="html"&&result.error?.includes("画布尚未就绪")){
    // DOM-only projects have no canvas. Do not read a sandbox document to make a cover.
    const grad=g.createLinearGradient(0,0,640,384);
    grad.addColorStop(0,"#133558");grad.addColorStop(1,"#286589");
    g.fillStyle=grad;g.fillRect(0,0,640,384);g.fillStyle="#ecf8ff";g.textAlign="center";
    g.font="bold 36px system-ui";g.fillText(publicText(draft.title,36),320,204,550);
  }else throw new Error(result.pause||result.error||"无法获取封面，请先在专业工作区打开作品。");
  return {kind,title:publicText(draft.title,36),content:project,cover:thumbnail(frame)};
}

// A draft is always local. Only the existing, user-confirmed community form may post it.
export async function preparePublication(owner,task,file){
  const step=task.steps.find(s=>s.id===file.stepId&&s.outputs.some(o=>o.id===file.id&&o.hash===file.hash));
  if(task.archiveOnly||!step||step.status!=="done"||file.taskId!==task.id||file.internal)throw new Error("请从本机已完成的原版本打开。");
  if(file.kind==="workflow"){
    const graph=JSON.parse(await (await readOutput(owner,file,true)).text());
    const content=shareWorkflow(restoreWorkflow(graph));
    return {kind:"workflow",content,title:"创作工作流"};
  }
  if(file.kind==="text"&&["canvasPrompt","describe"].includes(step.tool)){
    const prompt=publicText(await (await readOutput(owner,file,true)).text(),6000);
    return {kind:"prompt",prompt,model:step.model,title:"创作提示词"};
  }
  if(["game","3d"].includes(file.project?.type))return projectPreview(owner,step,file);
  const runner=toolFor(step.tool).runner;
  if(step.source==="platform"&&step.receipt?.status==="completed"&&step.receipt.rid===step.rid&&
    ["image","video","music"].includes(runner)&&file.kind===(runner==="music"?"audio":runner)){
    const index=step.outputs.filter(o=>o.kind===file.kind).findIndex(o=>o.id===file.id);
    return {kind:runner,source_id:step.rid,asset_index:index};
  }
  throw new Error("广场仅接受已结算的平台媒体、指定工程、提示词和脱敏工作流。");
}
export async function openPublication(owner,task,file,signal){
  const draft=await preparePublication(owner,task,file);
  signal.throwIfAborted();
  publishCommunityWork({...draft,fromAgent:true});
}
