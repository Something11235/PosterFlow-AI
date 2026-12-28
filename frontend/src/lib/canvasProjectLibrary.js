import { getStoryboard, setShotReference } from "./creationCanvasStoryboard.js";

import {categoryFields} from "./libraryCategories.js";
export {PROJECT_ASSET_TYPES} from "./libraryCategories.js";

export function getProjectLibrary(project) {
  return project?.projectLibrary || [];
}

function findAsset(project,id) {
  const row=getProjectLibrary(project).find(item=>item.id===id);
  if(!row)throw new Error("项目素材已被移除，请重新选择。");
  return row;
}

function updateAsset(project,id,update) {
  const row=findAsset(project,id);
  return {...project,projectLibrary:getProjectLibrary(project).map(item=>item.id===id?update(row):item)};
}

export function saveProjectLibraryImage(project, assetId, {id, name, category, filename}) {
  const title = String(name || "").trim();
  if (!assetId || !title || title.length > 64 || !category) {
    throw new Error("请填写素材名称和分类，并选择一张参考图。");
  }
  const version={id:crypto.randomUUID(),assetId,filename,createdAt:Date.now()};
  if (id) return updateAsset(project,id,item=>({...item,versions:[...item.versions,version]}));
  return {...project,projectLibrary:[...getProjectLibrary(project),{
    id:crypto.randomUUID(),title,...categoryFields(project,category),versions:[version],primaryId:version.id,
  }]};
}

export function setProjectLibraryPrimary(project,id,versionId) {
  return updateAsset(project,id,item=>{
    if (!item.versions.some(version=>version.id===versionId)) throw new Error("此素材版本已不存在。");
    return {...item,primaryId:versionId};
  });
}

export function renameProjectLibraryAsset(project,id,title,category) {
  const name=String(title).trim();
  if (!name || name.length>64) throw new Error("素材名称须为 1–64 字。");
  return updateAsset(project,id,item=>{
    const next={...item,title:name};
    if(category!==undefined){
      delete next.categoryId;
      Object.assign(next,categoryFields(project,category));
    }
    return next;
  });
}

export function removeProjectLibraryAsset(project,id) {
  return {...project,projectLibrary:getProjectLibrary(project).filter(item=>item.id!==id)};
}

export function libraryShotUsage(project,id) {
  const versions=new Map(project.nodes.filter(node=>node.libraryItemId===id).map(node=>[node.id,node.libraryVersionId]));
  return getStoryboard(project).shots.flatMap(shot => ["image","video"].flatMap(kind=>{
    const target=shot[kind+"NodeId"];
    return project.edges.filter(edge=>edge.to===target&&versions.has(edge.from))
      .map(edge=>({shotId:shot.id,title:shot.title,kind,versionId:versions.get(edge.from)}));
  }));
}

// Every selected target is checked against the existing model reference rules
// before the enclosing local transaction commits any changes.
export function bindProjectLibraryAsset(project,id,versionId,shotIds,kind,context) {
  const entry=findAsset(project,id);
  const version=entry.versions.find(row=>row.id===(versionId||entry.primaryId));
  if (!version || !["image","video"].includes(kind) || !shotIds.length) throw new Error("请选择素材版本和要更新的镜头。");
  let next=project;
  let node=project.nodes.find(row=>row.libraryItemId===id&&row.libraryVersionId===version.id&&row.assetId===version.assetId);
  if (!node) {
    node = {id:crypto.randomUUID(),type:"reference",assetKind:"image",assetId:version.assetId,
      title:entry.title,filename:version.filename,libraryItemId:id,libraryVersionId:version.id,...(version.personal&&{personal:version.personal}),x:0,
      y:project.nodes.reduce((top,row)=>Math.max(top,Number(row.y || 0)+235),0)};
    next={...project,nodes:[...project.nodes,node]};
  }
  for (const shotId of new Set(shotIds)) {
    const shot=getStoryboard(next).shots.find(row=>row.id===shotId);
    if (!shot) throw new Error("所选镜头已移出，请重新选择。");
    const target=shot[kind+"NodeId"];
    for (const edge of next.edges.filter(edge=>edge.to===target&&edge.from!==node.id)) {
      if (next.nodes.some(row=>row.id===edge.from&&row.libraryItemId===id)) {
        next=setShotReference(next,shotId,kind,edge.from,false,context);
      }
    }
    next=setShotReference(next,shotId,kind,node.id,true,context);
  }
  return next;
}
