import {createCanvasProject,loadCanvasProject,updateCanvasProject} from "../creationCanvasProject.js";
import {addStoryboardShots,setStoryboardScript} from "../creationCanvasStoryboard.js";
import {prepareCanvasReference} from "../creationCanvasMedia.js";
import {saveProjectLibraryImage,bindProjectLibraryAsset} from "../canvasProjectLibrary.js";
import {exportShotList} from "../storyboardFrames.js";
import {shareWorkflow,restoreWorkflow} from "../canvasWorkflow.js";
import {jsonFile} from "./content.js";

const link=row=>({id:row.id,type:"canvas",version:row.revision});
async function workflow(ctx){
  const source=ctx.refs.findLast(f=>f.kind==="canvas"&&f.project?.type==="canvas");
  const row=source&&await loadCanvasProject(ctx.owner,source.project.id);
  if(!row||row.revision!==source.project.version)throw new Error("画布已更新或不在当前账号，请重新带入该版本。");
  const graph=shareWorkflow(row);
  restoreWorkflow(graph);
  return [jsonFile("工作流草稿.json","workflow",graph,{project:link(row),note:"已移除私有文字、文件与账号信息，尚未发布"})];
}
export async function board(ctx){
  if(ctx.step.tool==="workflow")return workflow(ctx);
  const {owner,info,step,context,signal}=ctx;
  const script=(step.note||ctx.task.goal).trim().slice(0,2400);
  const ratio=/竖版|竖屏|9:16/.test(script)?"9:16":"16:9";
  const title=info.product+" · 创作画布";
  const files=await ctx.files("image");
  const metadata=[];
  for(const f of files)metadata.push(await prepareCanvasReference(f,signal));
  const base=await ctx.data("shots");
  const titles=["建立场景","产品出场","近看细节","使用情境","信息落点","片尾主张"];
  const scenes=[info.audience,info.product,info.facts[0]||info.pages[2][1][0],info.pages[1][1].at(-1),
    info.price==null?info.claim:"单价 "+info.price+" 元",info.claim];
  const descriptions=base?.shots||titles.map((label,i)=>({title:label,description:scenes[i],
    camera:["全景推近","平视中景","微距特写","侧向跟拍","正面停留","缓慢拉远"][i]}));
  const shots=descriptions.map(s=>({title:s.title,description:s.description,camera:s.camera,
    imagePrompt:s.imagePrompt||[info.product,s.description,s.camera,ratio].join("，"),
    videoPrompt:s.videoPrompt||[info.product,s.description,s.camera].join("，"),ratio,
    duration:s.endMs?Math.max(1,Math.round((s.endMs-s.startMs)/1000)):s.duration||5}));
  const initial={name:title,canvasView:"storyboard",film:{ratio}};
  const fields=addStoryboardShots(setStoryboardScript({...initial,nodes:[],edges:[]},script),shots,context);
  signal.throwIfAborted();
  const created=await createCanvasProject(owner,fields);
  const row=files.length?await updateCanvasProject(owner,created.id,(p,ids)=>{
    let next=p;
    ids.forEach((assetId,i)=>{
      const filename=metadata[i].filename;
      next=saveProjectLibraryImage(next,assetId,{name:filename.slice(0,64),category:"reference",filename});
      const item=next.projectLibrary.find(row=>row.versions.some(v=>v.assetId===assetId));
      const selected=next.storyboard.shots.filter((_,n)=>n%files.length===i);
      if(selected.length)next=bindProjectLibraryAsset(next,item.id,item.primaryId,selected.map(s=>s.id),"image",context);
    });
    return next;
  },files):created;
  const list={...exportShotList(row),ratio,name:title};
  return [jsonFile(title+".json","canvas",list,{project:link(row),note:list.shots.length+" 镜 · "+row.nodes.length+" 个节点 · 原件保留在本机"}),
    jsonFile("画布分镜清单.json","shots",list,{internal:true,project:link(row)})];
}
