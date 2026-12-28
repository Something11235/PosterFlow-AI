import {changeRecord,record,records,saveRecord,deleteRecord} from "../creativeStore.js";
import {digest} from "../motion/store.js";
import {MAX_FILES,MAX_BYTES,toolFor} from "./catalog.js";

export const agentTask=(owner,id)=>record(owner,"agent",id);
export const agentLibrary=owner=>records(owner,"agent-index");
export const draftRecord=owner=>record(owner,"agent-draft","new");
export const saveDraft=(owner,value)=>saveRecord(owner,"agent-draft","new",value);
export const removeDraft=owner=>deleteRecord(owner,"agent-draft","new");
const typeFor={image:"image",video:"video",music:"music",audio:"audio",tts:"audio"};
const readyLabels={ready:"等待确认",running:"处理中",paused:"等待继续",stopped:"已停止",failed:"有步骤未完成",unknown:"正在核对原单",completed:"交付完成"};
export const statusName=value=>readyLabels[value]||"尚未开始";
export const allFiles=task=>task.steps.flatMap(s=>s.outputs||[]);

export function taskIndex(task){
  const {id,title,status,steps,version,createdAt}=task;
  const completed=steps.filter(s=>s.status==="done").length;
  const state=status==="completed"?"completed":status==="running"?"running":["failed","stopped"].includes(status)?"failed":"unknown";
  const summary={projectId:id,id,createdAt,status:state,title,
    billing:steps.some(s=>s.source==="platform")?"platform":steps.some(s=>s.source==="own_key")?"custom":"free",
    model:"v"+version+" · "+completed+"/"+steps.length,
    hint:statusName(status)+" · "+steps.filter(s=>s.status==="done").map(s=>s.label).join("、")};
  const calls=steps.filter(s=>s.dispatched&&toolFor(s.tool).paid).map(s=>({
    id:s.rid,projectId:id,nodeId:s.id,type:typeFor[toolFor(s.tool).runner]||"agent",createdAt:s.startedAt||createdAt,
    title:s.label+" · "+title,model:s.model,billing:s.source==="platform"?"platform":"custom",
    status:s.status==="done"?"completed":s.status==="failed"?"failed":s.status==="running"?"running":"unknown",
    hint:"来自 Agent · "+title,
  }));
  return {id,title,version,status,count:allFiles(task).filter(f=>!f.internal).length,tasks:task.approved||task.events.length||calls.length?[summary,...calls]:[]};
}
export async function putTask(owner,task){
  return changeRecord(owner,"agent",task.id,current=>{
    if((current?.revision||0)!==(task.revision||0)||task.owner&&task.owner!==owner)
      throw new Error("此任务已被另一个窗口更新，请重开最新进度。");
    return {...task,createdAt:task.createdAt||Date.now()};
  },taskIndex);
}
export async function saveVersion(owner,row){
  const snapshot={...row,savedAt:Date.now()};
  await saveRecord(owner,"agent-version",row.id+"-"+row.version,{snapshot,projectId:row.id});
}
export async function history(owner,id){
  return (await records(owner,"agent-version")).filter(item=>item.projectId===id).map(item=>item.snapshot);
}
export function classify(file){
  const name=file.name.toLowerCase(),type=file.type||"";
  if(/^image\/(png|jpeg|webp|avif|gif|bmp)$/.test(type)||/\.(png|jpe?g|webp|avif|gif|bmp)$/.test(name))return "image";
  if(type.startsWith("audio/")||/\.(mp3|wav|aac|flac|m4a|ogg)$/.test(name))return "audio";
  if(type.startsWith("video/")||/\.(mp4|webm|mov|m4v)$/.test(name))return "video";
  if(/\.(docx|xlsx|pptx|pdf)$/.test(name))return "document";
  if(name.endsWith(".srt"))return "srt";
  if(name.endsWith(".pfagent.zip"))return "archive";
  if(/\.(html?|js|zip)$/.test(name))return "project";
  if(/^text\/(plain|csv|markdown)/.test(type)||/\.(md|txt|csv|tsv|json)$/.test(name))return "text";
  throw new Error("暂不支持「"+file.name+"」。可用图片、音视频、Office、PDF、文本或字幕文件。");
}
export function safeAgentName(name){
  const base=String(name||"文件").split(/[\\/]/).at(-1)
    .replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu,"-").trim().replace(/[. ]+$/g,"")||"文件";
  const leaf=/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i.test(base)?"_"+base:base;
  if(leaf.length<=160)return leaf;
  const suffix=leaf.match(/(?:\.[a-z0-9_-]{1,16}){1,2}$/i)?.[0]||"";
  return leaf.slice(0,160-suffix.length).replace(/[\uD800-\uDBFF]$/,"").replace(/[. ]+$/g,"")+suffix;
}
export function uniqueAgentName(value,used){
  const name=safeAgentName(value);
  if(!used.has(name))return name;
  const ext=name.match(/(?:\.[a-z0-9_-]{1,16}){1,2}$/i)?.[0]||"";
  for(let copy=2;;copy++){
    const suffix=" ("+copy+")"+ext;
    const stem=name.slice(0,name.length-ext.length).slice(0,160-suffix.length).replace(/[\uD800-\uDBFF]$/,"");
    const candidate=stem+suffix;
    if(!used.has(candidate))return candidate;
  }
}
export function checkAssets(items){
  if(items.length>MAX_FILES||items.reduce((n,a)=>n+a.size,0)>MAX_BYTES)
    throw new Error("每个任务最多选择 "+MAX_FILES+" 个文件，合计不超过 128 MB。可先用本机工具压缩。");
}
export async function addInput(owner,file,{origin="upload",kind,link}={}){
  if(!file.size||file.size>MAX_BYTES)throw new Error("请检查文件是否为空或超过 128 MB。");
  const item={id:crypto.randomUUID(),origin,name:safeAgentName(file.name),kind:kind||classify(file),mime:file.type,size:file.size,
    hash:await digest(file),...(link&&{link})};
  if(item.kind==="project"||item.kind==="text"&&/\.json$/i.test(item.name)){
    const {projectInput}=await import("./studioSource.js");
    const source=await projectInput(file);
    if(source){
      item.kind="project";item.projectKind=source.kind;
      if(!/\.json$/i.test(item.name)){
        file=source.file;
        Object.assign(item,{importName:item.name,name:safeAgentName(file.name),size:file.size,mime:file.type,hash:await digest(file)});
      }
    }
  }
  if(["video","audio"].includes(item.kind)){
    try{
      const {videoMediaDuration}=await import("../video.js");
      const duration=await videoMediaDuration(file,item.kind);
      if(Number.isFinite(duration)&&duration>0)item.duration_ms=Math.round(duration*1000);
    }catch{/* The receiving tool requests re-encoding if the browser cannot read the file. */}
  }
  const {id,...metadata}=item;
  await saveRecord(owner,"agent-input",id,{...metadata,blob:file});
  return item;
}
export async function relink(owner,meta,file){
  if(meta.kind==="project"&&!/\.json$/i.test(file.name)){
    const {projectInput}=await import("./studioSource.js");
    file=(await projectInput(file))?.file||file;
  }
  if(file.size!==meta.size||await digest(file)!==meta.hash)throw new Error("文件与原件摘要不一致，未替换。请选择原文件。");
  await saveRecord(owner,"agent-input",meta.id,{...meta,blob:file});
}
export async function readInput(owner,meta){
  const item=await record(owner,"agent-input",meta.id);
  if(!item?.blob||item.hash!==meta.hash||item.blob.size!==meta.size)
    throw new Error("当前账号需要重连「"+meta.name+"」。");
  return new File([item.blob],meta.name,{type:meta.mime||item.blob.type});
}
export async function saveOutput(owner,task,step,out){
  const blob=out.blob;
  if(!(blob instanceof Blob)||!blob.size)throw new Error("没有获得可用文件，未标为完成。");
  const meta={id:crypto.randomUUID(),taskId:task.id,stepId:step.id,version:task.version,tool:step.tool,
    name:safeAgentName(out.name),kind:out.kind,internal:!!out.internal,mime:blob.type,size:blob.size,hash:await digest(blob),
    note:out.note||"",project:out.project||null,source:step.source,refs:step.refs,
    ...out.duration_ms&&{duration_ms:out.duration_ms}};
  await saveRecord(owner,"agent-file",meta.id,{...meta,blob});
  return meta;
}
export async function readOutput(owner,meta,verify=false){
  const saved=await record(owner,"agent-file",meta.id);
  if(!saved?.blob||saved.taskId!==meta.taskId||saved.hash!==meta.hash||saved.blob.size!==meta.size||
    (verify&&await digest(saved.blob)!==meta.hash))throw new Error("文件「"+meta.name+"」在当前账号不可用，请重做该步骤或重连原件。");
  return saved.blob;
}
