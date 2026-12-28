import {isFree,projectPageLimit,sourceLimit} from "../spatial/source.js";
import {newProject,exportFile,importFile,checkProject} from "../spatial/projects.js";
import {restoreProject,prepareSceneSource} from "../spatial/previewPage.js";

// Convert only an explicitly attached project. No history, embedded account link,
// model preferences, private prompt buffers or in-flight request are copied.
export async function projectInput(file){
  const name=file.name.replace(/\.(?:posterflow\.)?(?:json|html?|zip|js)$/i,"");
  const ext=file.name.split(".").at(-1).toLowerCase();
  let draft,kind;
  if(ext==="json"){
    if(file.size>3*sourceLimit)return null;
    const text=await file.text();
    let header;
    try{header=JSON.parse(text);}catch{return null;}
    if(header?.format!=="posterflow"||!["3d","game"].includes(header.kind))return null;
    kind=header.kind;
    draft=importFile(kind,text);
  }else if(ext==="zip"){
    const {importGameSources}=await import("../spatial/gameArchive.js");
    kind="game";
    draft=newProject(kind,name,await importGameSources([file]));
  }else{
    if(file.size>projectPageLimit)throw new Error("网页工程不能大于 16 MB。");
    const text=await file.text();
    kind=ext==="js"||/<template data-posterflow="(?:three|scene-html)">/.test(text)?"3d":"game";
    const project=kind==="3d"?await prepareSceneSource(text):restoreProject(text,kind);
    draft=newProject(kind,name,project);
  }
  const json=exportFile(kind,{title:draft.title,project:draft.project});
  return {file:new File([json],name+".posterflow.json",{type:"application/json"}),kind};
}
export async function selectedStudio(ctx,required=false){
  const list=await ctx.files("project");
  if(list.length>1||required&&!list.length)throw new Error("请只选择一份 3D、游戏或交互网页工程。");
  if(!list.length)return null;
  const source=await projectInput(list[0]);
  if(!source)throw new Error("此文件不是 3D 或游戏工程。");
  const {kind}=source,raw=await source.file.text();
  const draft=importFile(kind,raw);
  checkProject(kind,draft.project);
  delete draft.source;
  return {kind,draft};
}
export async function editStudio(ctx){
  const {kind,draft}=await selectedStudio(ctx,true);
  const {step}=ctx,project=draft.project;
  const {p0:before,p1:after}=step.params;
  if(!before)return {kind,project,title:draft.title+"-副本"};
  if(!isFree(project))throw new Error("结构化场景和关卡请在专业工作区修改属性。");
  if(typeof before!=="string"||typeof after!=="string"||before===after)throw new Error("请提供要精确替换的原文和新内容。");
  const key=project.mode==="html"?"html":"code";
  const locations=[{name:key,content:project[key]},...(project.files||[])];
  const matches=locations.filter(f=>f.content.includes(before));
  if(matches.length!==1||matches[0].content.indexOf(before)!==matches[0].content.lastIndexOf(before))
    throw new Error("在工程中没有找到唯一匹配，请提供更准确的原文。");
  const fixed=matches[0].content.replace(before,()=>after);
  const next=matches[0].name===key?{...project,[key]:fixed}:
    {...project,files:project.files.map(f=>f===matches[0]?{...f,content:fixed}:f)};
  return {kind,project:checkProject(kind,next),title:draft.title+"-改稿",previous:project};
}
