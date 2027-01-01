import {filmLabel} from "./filmPlan.js";
import {BlobReader,BlobWriter,TextReader,TextWriter,ZipReader,ZipWriter} from "@zip.js/zip.js/lib/zip-core-native.js";
import {allFiles,readInput,readOutput,agentTask,checkAssets,putTask,safeAgentName} from "./store.js";
import {manifest,recoverProgress} from "./server.js";
import {record,saveRecord} from "../creativeStore.js";
import {digest} from "../motion/store.js";
import {assertGraph,toolFor} from "./catalog.js";
import {constraints} from "./plan.js";

const limit=384*1024*1024,format="posterflow-agent-1";
const options={useWebWorkers:false,level:0},signed={checkSignature:true};
const valid=value=>typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const fileKey=id=>"content/"+id;
const allowedInput=["text","audio","video","image","document","srt","recipe","character","mask","project"];
const scalarKeys=/^(?:requestedModel|filmCount|filmShot|filmVoice|filmCaptions|url|ratio|style|fps|pages|target|page|textIndex|index|shot|n|(?:gain|in|out|mute|role|offset|split|copy)\d+|transition|overlap|originalGain|cueIndex|cueText|cueOffset|seconds|short|noScore|silent|p\d|format|maximum|quality|bpm|rate|vertical|edit|voice|voiceGrant|voicePage|duration|size|resolution|provider|type|mode|speed|language|count|query|prompt|origin|rights|instrumental|version)$/;
const scalarData=attrs=>Object.fromEntries(Object.entries(attrs||{}).filter(([k,v])=>scalarKeys.test(k)&&
  (typeof v==="string"&&v.length<4096||typeof v==="boolean"||Number.isFinite(v))));
const dataOf=attrs=>({...scalarData(attrs),...attrs?.settings&&{settings:Object.fromEntries(
  Object.entries(attrs.settings).filter(([k,v])=>/^(?:size|duration|resolution|aspect_ratio|ratio|mj_speed|mj_action|mj_stylize|mj_chaos|mj_weird|mj_seed|mj_raw|mj_tile|mj_hd|mj_thinking|fps|task|generate_audio|generation_type|imageMode|seed|watermark|output_format|audio|return_last_frame|nsfw_check)$/.test(k)&&
    (typeof v==="string"&&v.length<=120||typeof v==="boolean"||Number.isFinite(v))))}});
const pendingEdit=s=>s.status!=="done"&&s.params?.previous;
const editSources=data=>data.steps.flatMap(s=>s.editSource?[s.editSource]:[]);
const packageFiles=data=>[...data.assets,...allFiles(data),...editSources(data),...(data.motionMedia||[])];
function invalid(){
  return new Error("请检查工程包。只支持本站导出的完整文件，不能有缺失、超限或摘要不符的内容。");
}
function portableFile(f){
  return {id:f.id,kind:f.kind,name:f.name,size:f.size,hash:f.hash,mime:f.mime,internal:!!f.internal,
    ...(["3d","game"].includes(f.projectKind)&&{projectKind:f.projectKind}),...(f.duration_ms&&{duration_ms:f.duration_ms}),...(f.origin&&{origin:f.origin}),...(f.version&&{version:f.version}),note:f.note||""};
}
export function portableTask(task){
  const {id,version,policy,title,goal,status,spent,createdAt}=task;
  return {format,id,version,policy,title,goal,status,spent,createdAt,
    steps:task.steps.map(s=>({id:s.id,rid:s.rid,tool:s.tool,toolVersion:s.toolVersion,
      ...(pendingEdit(s)&&{editSource:portableFile(s.params.previous)}),
      params:dataOf(s.params),reason:s.reason,note:s.note,source:s.source,limit:s.limit,model:s.model,
      locked:s.locked,status:s.status,deps:s.deps,refs:s.refs,outputs:s.outputs.map(portableFile),
      allowUpload:!!s.allowUpload,dispatched:!!s.dispatched,receipt:s.receipt||null,elapsed:s.elapsed})),
    assets:task.assets.map(portableFile),events:task.events.slice(-60).map(({text,at})=>({text,at}))};
}
export async function exportAgent(owner,task){
  if(task.steps.some(s=>s.params?.bridgeId&&s.status!=="done"))
    throw new Error("精修版本还没交付。请先确认执行，或打开上一版再备份。");
  const sources=task.steps.flatMap(step=>{
    const file=pendingEdit(step);
    if(!file)return [];
    if(!["story","shot","spatial"].includes(step.tool)||file.taskId!==task.id||file.stepId!==step.id||file.kind!=="motion")
      throw new Error("无法核对修改前的分镜，请先打开原任务。");
    return [file];
  });
  const list=[...task.assets,...allFiles(task),...sources];
  const free=limit-2097152-list.reduce((n,f)=>n+f.size,0);
  if(list.length>480||free<0)
    throw new Error("工程备份上限为 384 MB，较大的视频可在作品列表单独下载。");
  const supplements=list.some(f=>f.kind==="motion")?
    await (await import("./archiveMotion.js")).motionSupplements(owner,task,list,free):[];
  const writer=new ZipWriter(new BlobWriter("application/zip"),options);
  const manifest=portableTask(task);
  if(supplements.length)manifest.motionMedia=supplements.map(item=>item.meta);
  checkMetadata(manifest);
  const data=JSON.stringify(manifest);
  if(new TextEncoder().encode(data).length>1048576)throw invalid();
  await writer.add("task.json",new TextReader(data));
  for(const meta of list){
    const blob=meta.taskId?await readOutput(owner,meta,true):await readInput(owner,meta);
    if(!meta.taskId&&await digest(blob)!==meta.hash)throw invalid();
    await writer.add(fileKey(meta.id),new BlobReader(blob));
  }
  for(const {meta,blob} of supplements)await writer.add(fileKey(meta.id),new BlobReader(blob));
  return writer.close();
}

function checkMetadata(data){
  if(!data||data.format!==format||!valid(data.id)||!Number.isSafeInteger(data.version)||data.version<1||
    typeof data.title!=="string"||typeof data.goal!=="string"||data.goal.length>6000||
    !Array.isArray(data.assets)||!data.policy||!Array.isArray(data.events)||data.events.length>60||
    !Number.isSafeInteger(data.spent)||data.spent<0)throw invalid();
  const booleans=Object.keys(constraints("")).filter(k=>k!=="budget");
  if(booleans.some(k=>typeof data.policy[k]!=="boolean")||!Number.isSafeInteger(data.policy.budget)||
    data.policy.budget<0||data.events.some(m=>typeof m?.text!=="string"||!Number.isSafeInteger(m.at)))throw invalid();
  assertGraph(data.steps);
  checkAssets(data.assets);
  if(data.assets.some(f=>!allowedInput.includes(f.kind)))throw invalid();
  if(data.motionMedia!==undefined&&(!Array.isArray(data.motionMedia)||data.motionMedia.length>480||
    !data.steps.some(s=>s.editSource||s.outputs.some(o=>o.kind==="motion"))||
    data.motionMedia.some(f=>!["image","audio"].includes(f.kind)||!f.internal||f.size>30000000)))throw invalid();
  const refs=new Set(data.assets.map(f=>f.id));
  for(const s of data.steps){
    const tool=toolFor(s.tool);
    if(s.editSource&&(!["story","shot","spatial"].includes(s.tool)||s.status==="done"||
      s.editSource.kind!=="motion"||!s.editSource.internal||s.editSource.size>2000000||
      !Number.isSafeInteger(s.editSource.version)||s.editSource.version>=data.version||!s.params?.edit))throw invalid();
    if(!valid(s.id)||!valid(s.rid)||typeof s.allowUpload!=="boolean"||typeof s.dispatched!=="boolean"||
      (s.elapsed!=null&&(!Number.isFinite(s.elapsed)||s.elapsed<0))||
      !["ready","running","done","paused","unknown","failed"].includes(s.status)||!Array.isArray(s.outputs)||s.refs.some(id=>!refs.has(id))||
      (s.status==="done")!==(s.outputs.length>0)||s.outputs.some(f=>!tool.outputs.includes(f.kind))||
      typeof s.model!=="string"||typeof s.note!=="string"||typeof s.reason!=="string"||
      typeof s.locked!=="boolean"||s.receipt&&(!Number.isSafeInteger(s.receipt.units)||s.receipt.rid!==s.rid||
        s.receipt.units<0||s.receipt.units>s.limit))throw invalid();
  }
  const seen=new Set();
  for(const meta of packageFiles(data)){
    if(!valid(meta.id)||seen.has(meta.id)||!Number.isSafeInteger(meta.size)||meta.size<=0||
      typeof meta.mime!=="string"||meta.mime.length>256||/[\p{Cc}\p{Cf}]/u.test(meta.mime)||
      typeof meta.hash!=="string"||!/^[a-f0-9]{64}$/.test(meta.hash)||typeof meta.note!=="string"||
      typeof meta.name!=="string"||safeAgentName(meta.name)!==meta.name||typeof meta.internal!=="boolean"||
      (meta.origin!=null&&(typeof meta.origin!=="string"||meta.origin.length>160))||
      (meta.version!=null&&(!Number.isSafeInteger(meta.version)||meta.version<1))||
      (meta.duration_ms!=null&&(!Number.isFinite(meta.duration_ms)||meta.duration_ms<=0))||
      /\.(?:exe|bat|cmd|ps1|js|vbs|com|scr|msi|url|lnk|hta|svg|dll|reg|cpl|jar|mjs|xhtml|sh|apk|dmg)$/i.test(meta.name)||
      (meta.kind==="html"?!/\.html$/i.test(meta.name):/\.html?$/i.test(meta.name)))throw invalid();
    seen.add(meta.id);
  }
}
export async function readAgent(file){
  if(!file?.size||file.size>limit)throw invalid();
  const reader=new ZipReader(new BlobReader(file),options);
  try{
    const entries=new Map(),blobs=new Map();
    let bytes=0;
    for(const entry of await reader.getEntries()){
      bytes+=entry.uncompressedSize;
      if(entry.encrypted||entry.directory||entry.compressionMethod!==0||entry.compressedSize!==entry.uncompressedSize||
        bytes>file.size||entries.size>=481||entries.has(entry.filename))throw invalid();
      entries.set(entry.filename,entry);
    }
    const item=entries.get("task.json");
    if(!item||item.uncompressedSize>1048576)throw invalid();
    const data=JSON.parse(await item.getData(new TextWriter(),signed));
    checkMetadata(data);
    const list=packageFiles(data);
    if(list.length!==entries.size-1)throw invalid();
    for(const meta of list){
      const file=entries.get(fileKey(meta.id));
      if(!file||file.uncompressedSize!==meta.size)throw invalid();
      const blob=await file.getData(new BlobWriter(meta.mime),signed);
      if(blob.size!==meta.size||await digest(blob)!==meta.hash)throw invalid();
      blobs.set(meta.id,blob);
    }
    return {data,blobs};
  }catch{throw invalid();}
  finally{await reader.close();}
}

function matchHost(row,remote){
  if(row.id!==remote.id||row.version!==remote.version||row.steps.length!==remote.steps.length||row.assets.length!==remote.assets.length)return false;
  const claim=manifest(row);
  if(!claim.assets.every(a=>remote.assets.some(f=>f.id===a.id&&a.hash===f.hash&&a.size===f.size&&a.kind===f.kind)))return false;
  return claim.steps.every((s,i)=>{
    const r=remote.steps[i];
    return ["id","rid","tool","source","model","limit","locked","allowUpload","version","binding"].every(k=>s[k]===r[k])
      &&s.refs.join()===r.refs.join()&&s.deps.join()===r.deps.join()&&
      (s.status==="done")===(r.state==="done")&&s.outputs.length===r.outputs.length&&
      s.outputs.every(f=>r.outputs.some(o=>f.id===o.id&&f.hash===o.hash&&f.size===o.size&&f.kind===o.kind));
  });
}

async function restoreEditable(owner,row,blobs,motionMedia){
  if(row.steps.some(s=>s.outputs.some(f=>f.kind==="canvasData"))){
    const {restoreCanvasProjects}=await import("./archiveCanvas.js");
    await restoreCanvasProjects(owner,row,blobs);
  }
  if(row.steps.some(s=>["story","shot","spatial","render"].includes(s.tool))){
    const {restoreMotionProjects}=await import("./archiveMotion.js");
    await restoreMotionProjects(owner,row,blobs,motionMedia);
  }
  for(const step of row.steps){
    const output=step.outputs.find(o=>o.kind==="project"||o.kind==="pptx");
    if(!output)continue;
    let link;
    const blob=blobs.get(output.id);
    if(toolFor(step.tool).outputs.includes("html")){
      const {importFile,saveProject}=await import("../spatial/projects.js");
      const raw=await blob.text();
      const kind=JSON.parse(raw).kind;
      if(!["game","3d"].includes(kind))throw invalid();
      const draft=importFile(kind,raw);
      delete draft.source;
      await saveProject(owner,kind,draft);
      link={type:kind,id:draft.id,version:draft.updated};

    }else if(output.kind==="pptx"){
      const {importOriginalPpt}=await import("../pptOriginal.js");
      const {createPptPresentation}=await import("../pptProject.js");
      const original=await importOriginalPpt(new File([blob],output.name,{type:blob.type}));
      const result=await createPptPresentation(owner,original.deck.title,original);
      link={type:"ppt",id:result.activeId,version:0};
    }
    if(link)for(const f of step.outputs)f.project=link;
  }
}
async function storeCopy(owner,kind,meta,blob,same){
  if(same){
    const previous=await record(owner,kind,meta.id);
    if(previous&&(previous.hash!==meta.hash||kind==="agent-file"&&meta.taskId!==previous.taskId))throw invalid();
  }
  await saveRecord(owner,kind,meta.id,{...meta,blob});
}

export async function importAgent(owner,file,remote){
  const {data,blobs}=await readAgent(file);
  if(data.steps.some(s=>s.status!=="done"&&s.params?.edit&&!s.editSource&&["story","shot","spatial"].includes(s.tool)))
    throw new Error("这份旧备份缺少修改前的分镜。请从原浏览器重新备份，或导入上一版再调整。");
  if(remote){
    if(!matchHost(data,remote))throw new Error("工程包与原任务的版本或文件摘要不一致，请选择同一版的备份。");
    if(await agentTask(owner,data.id))throw new Error("本机已有同名任务，请重新打开。原件未改动。");
  }
  const id=remote?data.id:crypto.randomUUID();
  const privateCopy=!remote&&(owner!=="guest"||data.steps.some(s=>!toolFor(s.tool).local));
  const completed=data.steps.every(s=>s.status==="done");
  const assets=data.assets.map(a=>({...portableFile(a),id:remote?a.id:crypto.randomUUID()}));
  const refMap=new Map(data.assets.map((a,i)=>[a.id,assets[i].id]));
  const remap=new Map();
  const steps=data.steps.map(s=>{
    const spec=toolFor(s.tool);
    const refs=s.refs.map(key=>refMap.get(key));
    const outputs=s.outputs.map(out=>{
      const newId=remote?out.id:crypto.randomUUID();
      remap.set(newId,blobs.get(out.id));
      return {...portableFile(out),id:newId,taskId:id,stepId:s.id,tool:s.tool,source:s.source,refs};
    });
    const params=dataOf(s.params);
    if(s.editSource){
      // A base for an unfinished edit is not a delivered output and does not
      // belong to the checkpoint. Always give it a fresh, local-only handle.
      const baseId=crypto.randomUUID();
      remap.set(baseId,blobs.get(s.editSource.id));
      params.previous={...portableFile(s.editSource),id:baseId,taskId:id,stepId:s.id,
        tool:s.tool,source:s.source,refs};
    }
    return {id:s.id,tool:s.tool,toolVersion:s.toolVersion,label:filmLabel(s.tool,params,spec.name),params,
      deps:s.deps,refs,note:s.note,reason:s.reason,source:s.source,locked:s.locked,limit:s.limit,model:s.model,
      rid:remote?s.rid:crypto.randomUUID(),allowUpload:!!remote&&s.allowUpload,status:outputs.length?"done":"ready",
      elapsed:s.elapsed,outputs,dispatched:false};
  });
  const message=privateCopy?"已导入文件副本，原任务的授权没有转移。可使用相同要求新建任务。":
    completed?"工程已恢复。":"本机文件已重连，继续时先核对进度。";
  let row={id,version:data.version,steps,assets,title:data.title.slice(0,100),goal:data.goal,
    events:data.events.map(e=>({text:e.text.slice(0,1600),at:e.at})),status:completed?"completed":"paused",
    approved:!!remote||completed||privateCopy,spent:0,archiveOnly:privateCopy,archiveNote:message,
    policy:remote?remote.policy:{...constraints(data.goal),allowCustom:false,allowWeb:false,budget:0}};
  if(remote){
    row=recoverProgress(row,remote,{action:"authorize"});
    if(remote.steps.some(s=>s.authorizedIncrease))row.settlementBudget=remote.policy.budget;
  }
  // Rebuild trusted wrappers from the checked free-project source, never display a supplied wrapper.
  for(const meta of allFiles(row).filter(f=>f.kind==="html")){
    const {restoreProject,offlinePage,previewPage}=await import("../spatial/previewPage.js");
    const sibling=row.steps.find(s=>s.id===meta.stepId)?.outputs.find(f=>f.kind==="project");
    if(!sibling)throw invalid();
    const kind=JSON.parse(await remap.get(sibling.id).text()).kind;
    if(!["3d","game"].includes(kind))throw invalid();
    const text=await remap.get(meta.id).text();
    const restored=restoreProject(text,kind);
    const page=offlinePage(meta.name.slice(0,-5),restored,await previewPage(restored,kind),kind);
    if(text!==page)throw new Error("交互网页与当前隔离预览版本不匹配，请先在专业工作区导入 JSON 工程。");
  }
  assets.forEach((meta,i)=>remap.set(meta.id,blobs.get(data.assets[i].id)));
  const media=data.motionMedia||[];
  for(const file of media)remap.set(file.id,blobs.get(file.id));
  await restoreEditable(owner,row,remap,media);
  for(const step of steps){
    const base=step.params.previous;
    if(base)await storeCopy(owner,"agent-file",base,remap.get(base.id),false);
  }
  for(const [n,meta] of assets.entries())await storeCopy(owner,"agent-input",meta,blobs.get(data.assets[n].id),remote);
  for(const meta of allFiles(row))await storeCopy(owner,"agent-file",meta,remap.get(meta.id),remote);
  return putTask(owner,row);
}
