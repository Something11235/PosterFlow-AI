import {connectCanvasNodes,getCanvasAsset,importCanvasProject,loadCanvasProject} from "../creationCanvasProject.js";
import {newCanvasNode,CANVAS_NODE_TYPES} from "../../components/creationCanvasLayout.js";
import {PROJECT_ASSET_TYPES,validateCategories} from "../libraryCategories.js";
import {canvasPortableParams} from "../canvasWorkflow.js";
import {FILM_FORMATS,FILM_MAX_CLIPS,FILM_MAX_MS,FILM_TRANSITIONS,filmTimeline,editFilmCues} from "../canvasFilm.js";
import {digest} from "../motion/store.js";
import {jsonFile} from "./content.js";

const format="posterflow-agent-canvas-1";
function requireValid(condition){
  if(!condition)throw new Error("画布或时间线备份不完整，请重新选择原始工程包。");
}
function label(value="",max=200){
  requireValid(typeof value==="string"&&value.length<=max);
  return value;
}
function identifier(value){
  requireValid(typeof value==="string"&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value));
  return value;
}
function rows(value=[],limit=512){
  requireValid(Array.isArray(value)&&value.length<=limit);
  return value;
}
function number(value,min,max=Number.MAX_SAFE_INTEGER){
  requireValid(Number.isSafeInteger(value)&&value>=min&&value<=max);
  return value;
}
function projectFilm(value={},asset){
  const ratio=value.ratio||"9:16";
  requireValid(Object.hasOwn(FILM_FORMATS,ratio));
  const source=(s,kind)=>{
    requireValid(s.kind===kind&&s.assetId);
    return {id:crypto.randomUUID(),kind,title:label(s.title,512),assetId:asset(s.assetId),
      ...(s.shotId&&{shotId:identifier(s.shotId)}),...(kind!=="subtitle"&&{durationMs:number(s.durationMs,1)})};
  };
  const trim=item=>({startMs:number(item.startMs??0,0),endMs:number(item.endMs??item.source.durationMs,
    (item.startMs??0)+1,item.source.durationMs),muted:!!item.muted});
  const clips=rows(value.clips,FILM_MAX_CLIPS).map(c=>{
    const t=c.transition;
    if(t)requireValid(Object.hasOwn(FILM_TRANSITIONS,t.kind));
    return {id:identifier(c.id),source:source(c.source,"video"),...trim(c),
      transition:t?{kind:t.kind,ms:number(t.ms,1,3000)}:null};
  });
  const gain=n=>{requireValid(Number.isFinite(n)&&n>=0&&n<=100);return n;};
  const track=(t,role)=>{
    requireValid(["music","voice","captions"].includes(role));
    return {source:source(t.source,role==="captions"?"subtitle":"audio"),offsetMs:number(t.offsetMs??0,0,FILM_MAX_MS-1),
      gain:gain(t.gain??100),...(role!=="captions"&&trim(t))};
  };
  const film={ratio,clips,originalGain:gain(value.originalGain??100),layers:rows(value.layers,62).map(t=>{
    requireValid(t.role==="voice"||t.role==="music");
    return {id:identifier(t.id),role:t.role,...track(t,t.role)};
  }),mutes:Object.fromEntries(["original","voice","music"].map(key=>[key,!!value.mutes?.[key]]))};
  requireValid(filmTimeline(film).durationMs<=FILM_MAX_MS);
  for(const role of ["music","voice","captions"])if(value[role])film[role]=track(value[role],role);
  return value.captions?.cues?editFilmCues({film},film.captions.source.id,rows(value.captions.cues,2000)).film:film;
}

// The reader and writer share a projection. There are no URLs, account links, actions,
// requests, tokens, undo stacks or references to a different project's object store.
export function projectCanvas(row,asset){
  const libraryCategories=validateCategories(row.libraryCategories);
  const projectLibrary=rows(row.projectLibrary).map(entry=>{
    requireValid(Object.hasOwn(PROJECT_ASSET_TYPES,entry.category));
    if(entry.categoryId!==undefined)requireValid(entry.category==="reference"&&libraryCategories.some(c=>c.id===entry.categoryId));
    const versions=rows(entry.versions).map(v=>({id:identifier(v.id),assetId:asset(v.assetId),
      filename:label(v.filename,512),createdAt:number(v.createdAt??0,0)}));
    requireValid(versions.some(v=>v.id===entry.primaryId));
    return {id:identifier(entry.id),title:label(entry.title,64),category:entry.category,...entry.categoryId&&{categoryId:entry.categoryId},versions,primaryId:entry.primaryId};
  });
  const shots=rows(row.storyboard?.shots,200).map(s=>{
    const frame=s.frame;
    return {id:identifier(s.id),title:label(s.title,512),description:label(s.description,20000),camera:label(s.camera,2048),
      ...(s.suggestedDuration&&{suggestedDuration:number(s.suggestedDuration,1)}),
      ...Object.fromEntries(["imageNodeId","imagePromptNodeId","videoNodeId","videoPromptNodeId"].map(k=>[k,identifier(s[k])])),
      ...(frame&&{frame:{assetId:asset(frame.assetId),ratio:label(frame.ratio,24),cell:number(frame.cell,1),
        locked:!!frame.locked,version:number(frame.version,1)}})};
  });
  const nodes=rows(row.nodes,1000).map(n=>{
    requireValid(Object.hasOwn(CANVAS_NODE_TYPES,n.type)&&[n.x,n.y].every(x=>Number.isFinite(x)&&Math.abs(x)<=1000000));
    const node=newCanvasNode(n.type,n.x,n.y,label(n.title,512));
    node.id=identifier(n.id);
    for(const key of ["width","height"])if(Number.isFinite(n[key]))node[key]=Math.max(1,Math.min(n[key],1600));
    node.text=label(n.text,64000);
    if(n.type==="reference"){
      if(n.assetKind){
        requireValid(["image","video","audio","document"].includes(n.assetKind));
        node.assetKind=n.assetKind;
      }
      if(n.libraryItemId){
        node.libraryItemId=identifier(n.libraryItemId);
        node.libraryVersionId=identifier(n.libraryVersionId);
      }
      if(n.frameOf)node.frameOf=identifier(n.frameOf);
    }
    if(n.type==="video"||n.type==="image"){
      if(n.model&&typeof n.model==="string"&&/^[\w.-]{1,100}$/.test(n.model))node.model=n.model;
      node.params=canvasPortableParams(n.params);
    }
    if(node.audioValues)node.audioValues={...node.audioValues,...canvasPortableParams(n.audioValues,true)};
    if(n.assetId){
      node.assetId=asset(n.assetId);
      node.filename=label(n.filename,512);
    }
    return node;
  });
  requireValid(new Set(nodes.map(n=>n.id)).size===nodes.length&&new Set(shots.map(s=>s.id)).size===shots.length);
  let graph={nodes,edges:[]};
  for(const {from,to} of rows(row.edges,2000))graph=connectCanvasNodes(graph,identifier(from),identifier(to));
  return {...graph,name:label(row.name,512),canvasView:["film","storyboard","graph"].includes(row.canvasView)?row.canvasView:"graph",
    storyboard:{script:label(row.storyboard?.script,100000),shots},film:projectFilm(row.film,asset),projectLibrary,...libraryCategories.length&&{libraryCategories}};
}

export async function packCanvas(ctx,link,fileCount){
  const row=await loadCanvasProject(ctx.owner,link.id);
  if(row.revision!==link.version)throw new Error("画布已更新，请重新带回当前版本。");
  const known=new Set([...ctx.inputs.map(i=>i.meta),...ctx.refs].map(f=>f.hash));
  const ids=new Map(),extra=[];
  projectCanvas(row,id=>{ids.set(id,null);return id;});
  for(const id of ids.keys()){
    ctx.signal.throwIfAborted();
    const blob=await getCanvasAsset(ctx.owner,row.id,id);
    if(!blob?.size)throw new Error("画布素材在本机缺失，请重新关联。");
    const hash=await digest(blob);
    ids.set(id,hash);
    if(!known.has(hash)){
      known.add(hash);
      extra.push({kind:"canvasMedia",name:"工程素材-"+(extra.length+1)+".bin",blob,internal:true});
    }
  }
  if(extra.length+fileCount+1>120)throw new Error("画布新增素材过多，请拆分为多个工程。");
  const doc=projectCanvas(row,id=>ids.get(id));
  const snapshot=jsonFile("可编辑画布.json","canvasData",{format,doc},{internal:true});
  if(snapshot.blob.size>8388608)throw new Error("画布文字内容超过 8 MB，请分段保存。");
  return [snapshot,...extra];
}

export async function restoreCanvasProjects(owner,row,blobs){
  for(const step of row.steps){
    const data=step.outputs.find(f=>f.kind==="canvasData");
    if(!data)continue;
    requireValid(["edit","timeline","canvas"].includes(step.tool)&&data.internal&&data.size<=8388608);
    const {format:tag,doc}=JSON.parse(await blobs.get(data.id).text());
    requireValid(tag===format);
    const available=new Map([
      ...row.assets.filter(f=>step.refs.includes(f.id)),
      ...row.steps.filter(s=>step.deps.includes(s.id)).flatMap(s=>s.outputs),
      ...step.outputs.filter(f=>f.kind==="canvasMedia"&&f.internal),
    ].map(f=>[f.hash,blobs.get(f.id)]));
    const indices=new Map();
    projectCanvas(doc,hash=>{
      requireValid(available.get(hash)?.size);
      if(!indices.has(hash))indices.set(hash,indices.size);
      return hash;
    });
    const files=[...indices.keys()].map(key=>available.get(key));
    const saved=await importCanvasProject(owner,files,ids=>projectCanvas(doc,key=>ids[indices.get(key)]));
    const link={type:"canvas",id:saved.id,version:saved.revision};
    for(const f of step.outputs)if(f.kind!=="canvasData"&&f.kind!=="canvasMedia")f.project=link;
    for(const child of row.steps.filter(s=>s.tool==="workflow"&&s.deps.includes(step.id)))
      for(const f of child.outputs)f.project=link;
  }
}
