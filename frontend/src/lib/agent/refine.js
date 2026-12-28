import {agentTask,saveVersion,putTask} from "./store.js";
import {createStep} from "./plan.js";
import {toolFor} from "./catalog.js";
import {revise} from "./state.js";
import {record,saveRecord} from "../creativeStore.js";
import {openCreativeProject} from "../creativeProjects.js";
import {jsonFile} from "./content.js";

const routes={ppt:"ppt",motion:"video",canvas:"canvas","3d":"3d",game:"game"};
const name={ppt:"一键 PPT",motion:"分镜",canvas:"创作画布","3d":"3D 创作",game:"游戏创作"};

async function current(owner,project){
  const {id,type}=project;
  let row;
  if(type==="motion")row=await (await import("../motion/store.js")).motionRecord(owner,id);
  if(type==="ppt")row=await (await import("../pptProject.js")).accessPptProject(owner,null,id);
  if(type==="canvas")row=await (await import("../creationCanvasProject.js")).loadCanvasProject(owner,id);
  if(type==="3d"||type==="game")row=(await (await import("../spatial/projects.js")).fetchProjects(owner,type)).find(r=>r.id===id);
  if(!row)throw new Error("找不到这份本机工程，请在创建它的账号中打开。");
  if(row.pending||row.nodes?.some(n=>["running","submitting"].includes(n.run?.status)))
    throw new Error("请先完成或暂停专业工作区的在途任务。");
  return {row,link:{id,type,version:type==="motion"?row.doc.version:type==="3d"||type==="game"?row.updated:row.revision}};
}

export async function startRefine(owner,task,file){
  const {project}=file;
  if(!Object.hasOwn(routes,project.type)||file.taskId!==task.id||task.status==="running")
    throw new Error("请暂停任务后再进入专业工作区。");
  await current(owner,project);
  if(project.type==="ppt")await (await import("../pptProject.js")).selectPptPresentation(owner,project.id);
  if(project.type==="canvas")await (await import("../creationCanvasProject.js")).setLastCanvasProject(owner,project.id);
  const key=crypto.randomUUID();
  await saveRecord(owner,"agent-refine",key,{project,taskId:task.id,version:task.version,
    fileId:file.id,stepId:file.stepId,label:name[project.type],title:task.title});
  const url=new URL(location.href);
  for(const param of ["task","post","works","motion","videoMode"])url.searchParams.delete(param);
  url.searchParams.set("area",routes[project.type]);url.searchParams.set("refine",key);
  if(project.type==="motion"){
    url.searchParams.set("motion",project.id);url.searchParams.set("videoMode","code");
  }
  history.pushState(history.state,"",url);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export async function refineSession(owner,key,area){
  const session=await record(owner,"agent-refine",key);
  return session&&routes[session.project.type]===area?session:null;
}
export async function bringBack(owner,session){
  const previous=await agentTask(owner,session.taskId);
  const origin=previous?.steps.find(s=>s.id===session.stepId);
  if(previous?.archiveOnly)throw new Error("导入副本不沿用原授权。请在专业工作区保存，或复用要求新建任务。");
  if(previous?.version!==session.version||!origin?.outputs.some(f=>f.id===session.fileId&&f.project?.id===session.project.id))
    throw new Error("原任务已更新，精修稿留在专业工作区。请从最新版本重新选择。");
  let step=origin;
  if(origin.tool==="workflow")step=previous.steps.find(s=>origin.deps.includes(s.id)&&s.tool==="canvas")||origin;
  if(["inspect","captions","cover"].includes(origin.tool))step=previous.steps.findLast(s=>origin.deps.includes(s.id)&&
    ["story","shot","spatial"].includes(s.tool))||origin;
  const {link}=await current(owner,session.project);
  const next=revise(previous,"",step.id);
  const target=next.steps.find(s=>s.id===step.id);
  if(toolFor(target.tool).runner==="ppt"){
    const brief=previous.steps.find(s=>s.tool==="brief");
    Object.assign(target,createStep("slides",{},brief?[brief.id]:[],[]),{id:step.id,dispatched:false,allowUpload:false});
  }
  if(["gameAI","sceneAI","pageAI"].includes(step.tool)){
    Object.assign(target,createStep("openStudio",{}),{id:step.id,dispatched:false,allowUpload:false});
  }
  const bridgeId=crypto.randomUUID();
  await saveRecord(owner,"agent-return",bridgeId,{taskId:previous.id,stepId:step.id,original:step.outputs,
    originalTool:target.tool,project:link});
  target.params={...target.params,bridgeId};
  target.reason="使用本次从「"+session.label+"」带回的工程，执行前再次检查版本。";
  next.events.at(-1).text="带回「"+session.label+"」精修稿，重新交付受影响的作品。";
  await saveVersion(owner,previous);
  await putTask(owner,next);
  openCreativeProject("agent",previous.id);
}
export async function refinedTool(ctx){
  const {owner,step,task}=ctx;
  const ref=await record(owner,"agent-return",step.params.bridgeId);
  if(!ref||ref.taskId!==task.id||ref.stepId!==step.id||ref.originalTool!==step.tool)
    throw new Error("精修稿引用不在本任务内。");
  const {row,link}=await current(owner,ref.project);
  if(link.version!==ref.project.version)throw new Error("精修工程已有新版本，请重新从专业工作区带回。");
  if(link.type==="motion"){
    const {director}=await import("./director.js");
    return director(ctx,row.doc);
  }
  if(link.type==="ppt"){
    const {exportPptFile}=await import("../pptFiles.js");
    const {verifyOffice}=await import("./office.js");
    const file={name:row.deck.title+"-精修.pptx",kind:"pptx",project:link,
      blob:row.originalPptx?await (await import("../pptOriginal.js")).exportOriginalPpt(row.deck,row.originalPptx,!!row.motionEnabled):
        await exportPptFile(row.deck,row.deckTemplate,row.motionEnabled),expectedPages:row.deck.slides.length};
    await verifyOffice(file);
    return row.originalPptx?[file]:[file,jsonFile("精修稿.json","deck",row.deck,{internal:true,project:link})];
  }
  if(link.type==="canvas"){
    if(["edit","timeline"].includes(step.tool)){
      const {filmDelivery}=await import("./timeline.js");
      return filmDelivery(ctx,row,row.name+"-精修",step.params.fps||30);
    }
    const {exportShotList}=await import("../storyboardFrames.js");
    const list={...exportShotList(row),name:row.name};
    if(!list.shots.length)throw new Error("没有镜头可以带回。");
    return [jsonFile(row.name+"-精修.json","canvas",list,{project:link}),
      jsonFile(row.name+"-镜头清单.json","shots",list,{project:link,internal:true})];
  }
  const {deliverInteractive}=await import("./interactive.js");
  const {importFile}=await import("../spatial/projects.js");
  const meta=ref.original.find(f=>f.kind==="project");
  const previous=meta?importFile(link.type,await (await ctx.read(meta)).text()).project:null;
  return deliverInteractive(ctx,{kind:link.type,project:row.project,title:row.title+"-精修",tool:step.tool,previous,link});
}
