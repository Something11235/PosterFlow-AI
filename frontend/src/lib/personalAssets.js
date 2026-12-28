import {changeRecord, record, records} from "./creativeStore.js";
import {preparePersonalImage, personalMaterialFile} from "./personalMaterials.js";
import {getCanvasAsset,listCanvasProjects,loadCanvasProject} from "./creationCanvasProject.js";
import {PROJECT_ASSET_TYPES,saveProjectLibraryImage} from "./canvasProjectLibrary.js";

import {categoryName,categoryKey,ensureCategory} from "./libraryCategories.js";

export const ASSET_TYPES={...PROJECT_ASSET_TYPES,voice:"授权音色"};
export const myAssets=owner=>records(owner,"asset");
export const assetCategoryLabel=item=>item.customCategory||ASSET_TYPES[item.category];
export const assetCategoryKey=item=>item.customCategory?"custom:"+categoryKey(item.customCategory):item.category;
export const personalCategories=items=>Object.fromEntries([
  ...Object.entries(ASSET_TYPES),...(items||[]).filter(i=>i.customCategory).map(i=>[assetCategoryKey(i),i.customCategory])
]);
const labels=new WeakMap();
const key=value=>typeof value==="string" && /^[\w-]{1,100}$/.test(value);
export const fileLink=file=>labels.get(file);
export function assetLink(item,version) {
  return {id:item.id,version:version.id,number:version.number,title:item.title,category:item.category,...item.customCategory&&{customCategory:item.customCategory},hash:version.sha256};
}
export function selectedVersion(item,id){
  const v=item?.versions?.find(v=>v.id===id);
  if (!v || (item.category!=="voice"&&!v.blob?.size))throw new Error("「"+(item?.title||"素材")+"」的原件或指定版本缺失，请重新关联。");
  return v;
}
export function assetFile(item,version) {
  const v=selectedVersion(item,version.id);
  if(item.category==="voice")throw new Error("请选择参考图片。");
  const file=personalMaterialFile({...v,name:item.title+"-v"+v.number+"-"+v.id.slice(-8)+"."+v.type.split("/")[1]});
  labels.set(file,assetLink(item,v));
  return file;
}
export async function readAssetFile(owner,link) {
  const item=await record(owner,"asset",link.id);
  const version=selectedVersion(item,link.version);
  if(link.hash && link.hash!==version.sha256) throw new Error(item.title+"已变化，请重新关联。");
  return assetFile(item,version);
}
export function addVersion(item,{title,category,source,customCategory},version) {
  title=String(title||"").trim();
  if (!title || title.length>64 || !Object.hasOwn(ASSET_TYPES,category))throw new Error("请填写 1–64 字名称和分类。");
  if(item && item.category!==category)throw new Error("资产类别不一致，请另存。");
  const custom=item?item.customCategory:customCategory===undefined?null:categoryName(customCategory);
  if(custom&&category!=="reference")throw new Error("自定义分类仅可用于图片资产。");
  const versions=item?.versions||[];
  if (versions.some(v=>v.sha256===version.sha256)) return item;
  if (versions.length>=40)throw new Error("此资产已有 40 个版本，请另存。");
  const next={...version,number:versions.length+1,source};
  return {title:item?.title||title,category,...custom&&{customCategory:custom},versions:[...versions,next]};
}

export async function saveAsset(owner,input,file) {
  let version;
  if(input.category==="voice"){
    const voiceId=String(input.voiceId||"").trim();
    if (!input.authorized||!/^[a-zA-Z0-9_.:-]{1,120}$/.test(voiceId)||/^sk-/i.test(voiceId))throw new Error("请核对音色 ID 和复用授权。");
    version={id:crypto.randomUUID(),voiceId,sha256:"voice/"+voiceId,authorized:true,createdAt:Date.now()};
  }else version=await preparePersonalImage(file);
  return changeRecord(owner,"asset",input.id||crypto.randomUUID(),old=>{
    if(input.id && !old)throw new Error("原资产已删除，请另存。");
    return addVersion(old,input,version);
  });
}

export async function promoteAsset(scope,entry,version,project) {
  const {owner,projectId}=scope;
  const blob=await getCanvasAsset(owner,projectId,version.assetId);
  if(!blob?.size) throw new Error("此版本的原图已缺失。");
  const source={projectId,entry:entry.id,version:version.id};
  const match=(await myAssets(owner)).find(i=>i.versions.some(v=>v.source?.projectId===projectId&&v.source.entry===entry.id));
  const customCategory=project?.libraryCategories?.find(c=>c.id===entry.categoryId)?.name;
  return saveAsset(owner,{id:match?.id,title:entry.title,category:match?.category||entry.category,customCategory,source},new File([blob],version.filename||"原图.png",{type:blob.type}));
}

export function copyToProject(project,assetId,link,filename){
  const old=project.projectLibrary?.find(row=>row.personalId===link.id);
  if(old?.versions.some(v=>v.personal?.version===link.version))throw new Error("本项目已有这一版，请在素材库选择版本。");
  const group=!old&&link.customCategory?ensureCategory(project,link.customCategory):null;
  const next=saveProjectLibraryImage(group?.project||project,assetId,{id:old?.id,name:link.title,category:group?.id||link.category,filename});
  const entry=old ? next.projectLibrary.find(row=>row.id===old.id) : next.projectLibrary.at(-1);
  entry.personalId=link.id;
  entry.versions.at(-1).personal=link;
  return next;
}

export async function affectedProjects(owner,id){
  const affected=[];
  for(const {id:pid,name} of await listCanvasProjects(owner)){
    const p=await loadCanvasProject(owner,pid);
    if(p?.storyboard?.shots?.some(s=>s.frame?.personal?.id===id)||p?.projectLibrary?.some(item=>item.personalId===id)||p?.nodes.some(n=>n.personal?.id===id)||p?.voiceAssets?.some(v=>v.id===id))affected.push(name);
  }
  for(const r of await records(owner,"recipe"))if(r.refs?.some(ref=>ref.id===id))affected.push("配方 · "+r.title);
  return affected;
}

// Local backup of the selected image asset only. Bound metadata and binary
// payload separately before decoding. Voice permissions cannot travel in a backup.
export async function backupAsset(item){
  if(item.category==="voice")throw new Error("音色授权不可转移。");
  const versions=item.versions.map(v=>({id:v.id,size:v.blob.size,sha256:v.sha256}));
  const header=new TextEncoder().encode(JSON.stringify({format:"posterflow-asset-1",id:item.id,title:item.title,category:item.category,...item.customCategory&&{customCategory:item.customCategory},versions}));
  return new Blob([String(header.length)+"\n",header,...item.versions.map(v=>v.blob)],{type:"application/octet-stream"});
}
export async function restoreAsset(owner,file){
  const prefix=(await file.slice(0,12).text()).split("\n")[0];
  if(!/^\d{1,5}$/.test(prefix))throw new Error("无效的资产备份。");
  let pos=prefix.length+1;
  const info=JSON.parse(await file.slice(pos,pos+Number(prefix)).text());
  pos+=Number(prefix);
  if(info.format!=="posterflow-asset-1"||!key(info.id)||info.category==="voice"||!Array.isArray(info.versions)||!info.versions.length||info.versions.length>40)throw new Error("备份版本或类型不受支持。");
  if(info.customCategory!==undefined){
    if(info.category!=="reference")throw new Error("资产备份中的自定义分类无效。");
    categoryName(info.customCategory);
  }
  const verified=[];
  for(const data of info.versions){
    if(!key(data.id)||verified.some(v=>v.id===data.id)||!Number.isInteger(data.size)||data.size<=0||data.size>16*1024*1024)throw new Error("备份中的文件信息无效。");
    const image=await preparePersonalImage(new File([file.slice(pos,pos+data.size)],"恢复图片"));
    if(image.sha256!==data.sha256)throw new Error("备份中第 "+(verified.length+1)+" 版已损坏。");
    verified.push({...image,id:data.id});
    pos+=data.size;
  }
  if(pos!==file.size)throw new Error("备份长度不符。");
  return changeRecord(owner,"asset",info.id,old=>{
    let row=old;
    for(const version of verified) {
      if(row?.versions.some(v=>v.id===version.id&&v.sha256!==version.sha256))throw new Error("版本冲突，已保留本机原件。");
      row=addVersion(row,{title:info.title,category:info.category,customCategory:info.customCategory},version);
    }
    return row;
  });
}
