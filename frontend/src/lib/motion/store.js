import {motionIndex,openCreativeProject} from "../creativeProjects.js";
import {changeRecord,record,records,saveRecord} from "../creativeStore.js";
import {planMotion} from "./plan.js";
import {validateMotion} from "./document.js";
import {timeline} from "./clock.js";

export async function digest(value) {
  const data=value instanceof Blob?await value.arrayBuffer():typeof value==="string"?new TextEncoder().encode(value):value;
  const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}

export const mediaBlob=async(owner,id)=>(await record(owner,"motion-media",id))?.blob;
export async function storeMedia(owner,blob,type,name,expected) {
  if(!(blob instanceof Blob)||!blob.size||blob.size>30000000)throw new Error("素材须有内容，单个文件最多 30 MB。");
  const key=await digest(blob);
  if(expected&&key!==expected)throw new Error("所选文件与工程记录的摘要不符。请重连原件，或在镜头中另行替换。");
  if(type==="image"){
    const bitmap=await createImageBitmap(blob);
    const valid=bitmap.width*bitmap.height<=40000000;
    bitmap.close();
    if(!valid)throw new Error("图片过大，请先在本机工具箱缩小。");
  }else if(type!=="audio")throw new Error("请选择图片或音频。");
  const metadata={name:(name||"本机素材").split(/[\\/]/).at(-1).slice(0,170),size:blob.size,type};
  const existing=await record(owner,"motion-media",key);
  if(!existing)await saveRecord(owner,"motion-media",key,{blob,type});
  return {key,assets:{[key]:metadata}};
}

export function usedAssets(doc){
  const keys=new Set(Object.values(doc.tracks).map(t=>t.asset));
  for(const id of doc.order){
    const shot=doc.shots[id];
    keys.add(shot.asset);
    shot.images.forEach(key=>keys.add(key));
  }
  return [...keys].filter(Boolean);
}

export async function missingMedia(owner,doc){
  const missing=[];
  for(const key of usedAssets(doc))if(!await mediaBlob(owner,key))missing.push(key);
  return missing;
}

// The original draft stays in the v1 store. Its service choices and task IDs do not enter v2.
export async function fromClassic(owner,project,asCopy=false,{ratio,seconds,fps,shotCount,customShots,markers}={}){
  const images=[],assets={};
  const shots=customShots?.map(({title,caption,picture,camera,seconds})=>({title,caption,picture,camera,seconds}));
  const input=customShots?customShots.map(shot=>shot.image):project.images;
  for(const [index,item] of input.entries()){
    if(!item)continue;
    const blob=new Blob([Uint8Array.from(atob(item.jpeg.split(",")[1]),c=>c.charCodeAt(0))],{type:"image/jpeg"});
    const saved=await storeMedia(owner,blob,"image",item.name||"参考图 "+(index+1));
    if(shots)shots[index].asset=saved.key;
    else images.push(saved.key);
    Object.assign(assets,saved.assets);
  }
  let music="";
  if(project.track){
    const blob=new Blob([Uint8Array.from(atob(project.track.base64),c=>c.charCodeAt(0))]);
    const saved=await storeMedia(owner,blob,"audio",project.track.name);
    music=saved.key;Object.assign(assets,saved.assets);
  }
  return planMotion({prompt:project.prompt,script:(project.scripts||[]).map(v=>v.text||"").join("\n"),
    music,analysis:project.track?.analysis,assets,images:asCopy?[]:images,ratio,seconds,fps,shotCount,customShots:shots,markers,
    ...(asCopy&&{legacy:project,legacyImages:images})});
}

export async function fromCanvas(owner,project){
  const [{exportShotList},{getCanvasAsset}]=await Promise.all([import("../storyboardFrames.js"),import("../creationCanvasProject.js")]);
  const board={...exportShotList(project),name:project.name};
  const assets={},images=[];
  for(const [i,shot] of board.shots.entries()){
    const assetId=shot.frame?.assetId||shot.references.find(n=>n.assetId)?.assetId;
    if(!assetId){images.push("");continue;}
    const blob=await getCanvasAsset(owner,project.id,assetId);
    if(!blob)throw new Error("第 "+(i+1)+" 镜缺少本机原图，请回画布重连素材。");
    const link=shot.frame?.personal;
    const saved=await storeMedia(owner,blob,"image","分镜 "+(i+1)+" · v"+(shot.frame?.version||1)+(link?" · "+link.title+" V"+link.number:""));
    images.push(saved.key);Object.assign(assets,saved.assets);
  }
  return planMotion({board,assets,images,prompt:project.name});
}

export const motionRecord=(owner,id)=>record(owner,"motion",id);
export const motionLibrary=owner=>records(owner,"motion");
const snapshot=doc=>({name:doc.brief.name,frames:timeline(doc).frames,ratio:doc.ratio,fps:doc.fps,doc});
export async function createMotion(owner,doc){
  const clean=validateMotion(doc);
  return changeRecord(owner,"motion",clean.id,previous=>{
    if(previous)throw new Error("本机已存在同编号的工程。请打开原件，或导入为副本。");
    return {...snapshot(clean),history:[],report:null};
  },motionIndex);
}
export function updateMotion(owner,row,change){
  return changeRecord(owner,"motion",row.id,current=>{
    if(!current||current.revision!==row.revision)throw new Error("工程已在其他页面更新，请重新打开。");
    return change(current);
  },motionIndex);
}
export async function saveMotionVersion(owner,row,doc){
  const clean=validateMotion(doc);
  return updateMotion(owner,row,current=>{
    if(current.doc.id!==clean.id||current.doc.version!==clean.parent||current.pending)
      throw new Error("请确认原任务已结束，并在最新版本上修改。");
    return {...current,...snapshot(clean),candidate:null,history:[...current.history.slice(-9),current.doc],report:null};
  });
}
export function undoMotion(owner,row){
  return updateMotion(owner,row,current=>{
    const previous=current.history.at(-1);
    if(!previous||current.pending)throw new Error("当前版本无法撤销，请核对原任务。");
    const doc=validateMotion({...previous,version:current.doc.version+1,parent:current.doc.version});
    return {...current,...snapshot(doc),candidate:null,history:current.history.slice(0,-1),report:null};
  });
}

export function openMotion(id) {
  openCreativeProject("motion",id);
}
