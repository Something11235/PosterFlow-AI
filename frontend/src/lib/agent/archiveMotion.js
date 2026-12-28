import {readArchive} from "../motion/archive.js";
import {safeAgentName,readOutput} from "./store.js";
import {createMotion,storeMedia,usedAssets,mediaBlob,digest} from "../motion/store.js";
import {validateMotion} from "../motion/document.js";

// A partial edit can outlive its original workspace. Keep exactly the media
// used by the included shot documents, including changes from the editor.
export async function motionSupplements(owner,task,files,available){
  const included=new Set(files.filter(f=>["image","audio"].includes(f.kind)).map(f=>f.hash));
  const extras=[];
  for(const file of files.filter(f=>f.kind==="motion")){
    if(file.taskId!==task.id||file.size>2000000)throw new Error("请检查原任务中的分镜文件。");
    const doc=validateMotion(JSON.parse(await (await readOutput(owner,file,true)).text()));
    for(const key of usedAssets(doc)){
      if(included.has(key))continue;
      const item=doc.assets[key],blob=await mediaBlob(owner,key);
      if(!blob||blob.size!==item.size||await digest(blob)!==key)
        throw new Error("缺少原分镜使用的「"+item.name+"」，请先在专业工作区重连。");
      if(blob.size>available||files.length+extras.length>=480)throw new Error("分镜原件超过工程包上限，请单独备份分镜工程。");
      available-=blob.size;
      extras.push({meta:{id:crypto.randomUUID(),name:safeAgentName(item.name),mime:blob.type,
        kind:item.type,size:blob.size,hash:key,note:"分镜引用的原件",internal:true},blob});
      included.add(key);
    }
  }
  return extras;
}

// Original file hashes are checkpoint identities. Rebuild editable copies under
// fresh local IDs, never by opening a project ID supplied by an imported ZIP.
export async function restoreMotionProjects(owner,row,blobs,supplements=[]){
  const files=[...row.assets,...row.steps.flatMap(s=>s.outputs),...supplements];
  const media=new Map(),pending=[],projects=new Map();
  for(const file of files){
    if(["image","audio"].includes(file.kind))media.set(file.hash,{
      key:file.hash,type:file.kind,name:file.name,blob:blobs.get(file.id),
    });
  }
  for(const step of row.steps){
    const meta=step.outputs.find(o=>o.kind==="motion"||step.tool==="render"&&o.kind==="project")||step.params?.previous;
    if(!meta)continue;
    const blob=blobs.get(meta.id);
    let doc;
    if(meta.kind==="motion"){
      if(blob.size>2000000)throw new Error("分镜资料过大，请检查工程包。");
      doc=validateMotion(JSON.parse(await blob.text()));
    }else{
      const archive=await readArchive(blob);
      for(const asset of archive.media)media.set(asset.key,asset);
      doc=archive.doc;
    }
    delete doc.canvasId;
    pending.push({step,doc});
  }
  const used=new Set();
  for(const {doc} of pending){
    for(const key of usedAssets(doc)){
      const item=media.get(key);
      if(!item?.blob||item.blob.size!==doc.assets[key].size||item.type!==doc.assets[key].type)
        throw new Error("工程包缺少分镜使用的原始媒体。请先重连文件再备份。");
      if(!used.has(key))await storeMedia(owner,item.blob,item.type,item.name,key);
      used.add(key);
    }
  }
  if(supplements.some(f=>!used.has(f.hash)))throw new Error("工程包包含分镜未引用的媒体。");
  for(const {step,doc} of pending){
    const key=JSON.stringify(doc);
    if(!projects.has(key)){
      const row=await createMotion(owner,{...doc,id:crypto.randomUUID()});
      projects.set(key,{id:row.doc.id,type:"motion",version:row.doc.version});
    }
    if(step.params?.previous)step.params.previous.project=projects.get(key);
    for(const f of step.outputs)f.project=projects.get(key);
  }
  for(const step of row.steps.filter(s=>["inspect","captions","cover"].includes(s.tool))){
    const source=row.steps.findLast(s=>step.deps.includes(s.id)&&s.outputs.some(o=>o.kind==="motion"));
    const project=source?.outputs.find(o=>o.kind==="motion")?.project;
    if(project)for(const f of step.outputs)f.project=project;
  }
}
