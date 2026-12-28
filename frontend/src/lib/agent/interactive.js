import {safeAgentName} from "./store.js";
import exhibit from "./experience/exhibit.txt?raw";
import game from "./experience/game.txt?raw";
import showcase from "./experience/showcase.txt?raw";
import {sourceProject,isFree} from "../spatial/source.js";
import {trialProject} from "../spatial/trial.js";
import {previewPage,offlinePage,restoreProject} from "../spatial/previewPage.js";
import {newProject,exportFile,importFile,saveProject} from "../spatial/projects.js";
import {illustration} from "./visuals.js";
import {jsonFile} from "./content.js";

const names={scene:"旋转展品",game:"拾起音符",interaction:"互动展示"};
const templates={scene:exhibit,game,interaction:showcase};
const colorOf=(value,initial)=>value.match(/#[\da-f]{6}/i)?.[0]||
  (/暖红|红色/.test(value)?"#b13940":/绿色|墨绿/.test(value)?"#196963":/紫色/.test(value)?"#7859ae":initial);
const escaped=value=>JSON.stringify(value).replaceAll("<","\\u003c").replaceAll(">","\\u003e").replaceAll("&","\\u0026");
function generated(tool,kind,brand){
  const text=templates[tool].replace("__BRAND__",()=>escaped(brand));
  return sourceProject(kind,text);
}
async function settings(ctx){
  const {info}=ctx;
  const file=(await ctx.files("image"))[0];
  const visual=await illustration(info,file,512);
  const image=visual.toDataURL("image/webp",.88);
  const note=ctx.step.note;
  const sections=[["主张",info.claim],["细节",info.pages[2][1].join(" ")],["受众",info.audience]];
  if(info.price!=null)sections.push(["报价",info.pages[3][1].join(" ")]);
  return {image,name:info.product,subject:info.subject,sections,color:colorOf(note,info.color),
    slow:/放慢|慢一点|简单|容易/.test(note||ctx.task.goal)};
}
export async function deliverInteractive(ctx,{kind,project,title,tool,previous,brand,link}){
  const {owner,signal}=ctx;
  ctx.report("隔离试跑",.22);
  const first=await trialProject(kind,project,signal);
  signal.throwIfAborted();
  if(first.pause)throw new Error(first.pause);
  let final=first,repair="";
  if(first.error){
    if(!previous&&!brand)throw new Error(first.position?"试跑发现脚本错误。"+first.position+" "+first.error:first.error);
    // A single bounded repair of the affected artifact. No network access or arbitrary source execution in the host.
    ctx.report("仅重检当前作品",.55);
    project=previous||generated(tool,kind,{...brand,image:brand.image.startsWith("data:image/")?brand.image:"",slow:true});
    final=await trialProject(kind,project,signal);
    if(final.error||final.pause)throw new Error((final.position||"")+" 试跑未通过。"+(final.error||final.pause));
    repair=previous?"已回退到本作品上次通过检查的脚本。":"已重建当前项目并通过第二次试跑。";
  }
  signal.throwIfAborted();
  const row=newProject(kind,title,project);
  const json=exportFile(kind,row);
  importFile(kind,json);
  let file;
  if(!isFree(project)&&kind==="3d"){
    const capture=await trialProject(kind,project,signal,"png");
    if(!capture.blob?.size)throw new Error("无法读取场景渲染结果。");
    file={name:title+"-场景预览.png",kind:"frame",blob:capture.blob,note:"3D 场景 · 打开工程可继续编辑"};
  }else{
    const free=isFree(project)?project:sourceProject("game",(await import("../spatial/gameExport.js")).gamePage(row));
    const preview=await previewPage(free,kind);
    const name=safeAgentName(title+".html");
    const html=offlinePage(name.slice(0,-5),free,preview,kind);
    if(restoreProject(html,kind).mode!==free.mode)throw new Error("离线导出回读失败。");
    file={name,kind:"html",blob:new Blob([html],{type:"text/html;charset=utf-8"})};
  }
  signal.throwIfAborted();
  if(!ctx.queryOnly&&(!link||repair))await saveProject(owner,kind,row);
  const ref=link&&!repair?link:{type:kind,id:row.id,version:row.updated};
  const extra=kind==="3d"?"示意结构与参考图纹理，非精确扫描":"键盘或触控";
  return [{...file,project:ref,note:repair||file.note||extra},
    {name:title+".json",kind:"project",blob:new Blob([json],{type:"application/json"}),project:ref,note:"可在专业工作区重新导入"},
    jsonFile(title+"-试跑记录.json","report",{tool,first,final,repair,offline:true},{internal:true})];
}
export async function interactive(ctx){
  let tool=ctx.step.tool;
  if(tool==="openStudio"){
    const {editStudio}=await import("./studioSource.js");
    return deliverInteractive(ctx,{...await editStudio(ctx),tool});
  }
  if(tool==="repair"){
    const meta=ctx.refs.findLast(f=>f.kind==="project"&&["3d","game"].includes(f.project?.type));
    if(!meta)throw new Error("请选择要检查的交互工程。");
    const {fetchProjects}=await import("../spatial/projects.js");
    const kind=meta.project.type;
    const file=importFile(kind,await (await ctx.read(meta)).text());
    const row=(await fetchProjects(ctx.owner,kind)).find(p=>p.id===meta.project.id);
    if(row?.pending)throw new Error("请先处理专业工作区的在途请求。");
    return deliverInteractive(ctx,{kind,tool:meta.tool,title:file.title+"-检查",project:row?.project||file.project,previous:file.project});
  }
  const kind=tool==="scene"?"3d":"game";
  const brand=await settings(ctx);
  const title=ctx.info.product+"-"+names[tool];
  return deliverInteractive(ctx,{kind,project:generated(tool,kind,brand),title,tool,brand});
}
