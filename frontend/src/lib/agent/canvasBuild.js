import {newCanvasNode,canvasNodeBox} from "../../components/creationCanvasLayout.js";
import {addStoryboardShots,getShotNodes,getStoryboard} from "../creationCanvasStoryboard.js";
import {connectCanvasNodes,importCanvasProject} from "../creationCanvasProject.js";
import {prepareCanvasReference} from "../creationCanvasMedia.js";
import {canvasBrief,scenePlan,shotPrompts} from "./canvasBrief.js";
import {stillOnly} from "./visualIntent.js";
import {buildPictureCanvas} from "./pictureCanvas.js";
import {canvasModels} from "./canvasModels.js";
import {readInput} from "./store.js";

function projectName({script,shots},{general,scenes}){
  const named=script.match(/[《「“]([^》」”\n]{1,35})[》」”]/)?.[1];
  const title=named||general.split("，")[0]||shots[0]?.description||scenes[0]||"视频分镜";
  return title.slice(0,30)+" · Agent";
}

// Every node is constructed locally. The only inputs copied into a draft
// are editable text, validated canvas parameters and chosen local files.
export function buildAgentCanvas(args){
  if(!args.shots?.length&&stillOnly(args.goal))return buildPictureCanvas(args);
  const {context={}}=args;
  const brief=canvasBrief(args);
  const tasks=canvasModels(brief,context);
  const plan=scenePlan(brief);
  const rows=shotPrompts(brief,tasks.map(t=>t.duration),plan);
  const base=addStoryboardShots({nodes:[],edges:[],storyboard:{script:brief.script,shots:[]}},rows,context);
  let graph={name:projectName(brief,plan),canvasView:"graph",nodes:[],edges:[],storyboard:base.storyboard,
    film:{ratio:["9:16","3:4","2:3"].includes(brief.ratio)?"9:16":"16:9"}};
  const push=(node,x,y,fields={})=>{
    const entry={...node,x,y,...fields};
    graph.nodes.push(entry);
    return entry;
  };
  const link=(source,target)=>{graph=connectCanvasNodes(graph,source.id,target.id);};
  const groupHeight=brief.pair&&brief.mode==="illustrate"?580:360;
  const referenceHeight=brief.assets.length*220;
  const height=Math.max(groupHeight*rows.length,referenceHeight);
  const sources=brief.assets.map(({filename,assetKind,assetId,duration_ms},i)=>{
    const label=({image:"参考素材",video:"参考视频",audio:"参考音频"})[assetKind];
    if(!label||!assetId)throw new Error("请先添加可读取的图片、视频或音频。");
    return push(newCanvasNode("reference",0,0,label+" "+(i+1)),0,(height-referenceHeight)/2+i*220+10,
      {filename,assetKind,assetId,...duration_ms&&{duration_ms}});
  });
  const videoIds=[];
  let previous=brief.tailInput?sources[0]:null;
  for(const [i,task] of tasks.entries()){
    const shot=base.storyboard.shots[i];
    const nodes=getShotNodes(base,shot);
    const y=(height-groupHeight*rows.length)/2+i*groupHeight;
    const left=sources.length?315:0;
    const inputs=[];
    if(task.image){
      const frames=task.tool==="ends"?2:1;
      for(let f=0;f<frames;f++){
        const dy=y+f*263+30;
        const title=shot.title+(frames===2?f?" · 尾帧":" · 首帧":" · 分镜图");
        const prompt=push(f?newCanvasNode("prompt",0,0):nodes.imagePrompt,left,dy+19,{
          title:shot.title+(frames===2?f?" · 结束画面":" · 开始画面":" · 画面提示词"),
          text:f?"画面："+shot.description+"\n"+rows[i].imagePrompt.replace("动作开始前","动作完成后")+" 展示动作结束的状态。":nodes.imagePrompt.text});
        const image=push(f?newCanvasNode("image",0,0):nodes.image,left+305,dy,{title,model:task.image.model,params:task.image.params});
        link(prompt,image);
        for(const s of sources)link(s,image);
        inputs.push(image);
      }
    }else if(brief.chain&&previous){
      const frame=push(newCanvasNode("frame",0,0,"尾帧 · 衔接第 "+(i+1)+" 镜"),left+305,y+20);
      link(previous,frame);
      inputs.push(frame);
    }else inputs.push(...sources);
    const column=left+(task.image||brief.chain?627:0);
    const center=y+groupHeight/2;
    const words=push(nodes.videoPrompt,column,center+2,{title:shot.title+" · 动作提示词"});
    const video=push(nodes.video,column+309,center-110,{model:task.video.model,params:task.video.params});
    link(words,video);
    for(const s of inputs)link(s,video);
    previous=video;
    videoIds.push(video.id);
  }
  graph.agentDraft={version:1,id:crypto.randomUUID(),seconds:tasks.some(t=>!t.duration)?null:brief.seconds,maxUnits:brief.maxUnits,allowCustom:brief.allowCustom,
    nodeIds:graph.nodes.map(n=>n.id),videoIds,shotIds:base.storyboard.shots.map(s=>s.id)};
  return graph;
}

export async function createAgentCanvas(owner,{assets=[],...args},signal){
  const allowed=assets.filter(f=>["image","video","audio"].includes(f.kind));
  if(allowed.length!==assets.length)throw new Error("搭画布只读取制作图片、视频和音频。请先把脚本写在输入框，移除其他附件或使用「查看方案」。");
  const blobs=new Map(),metadata=[];
  for(const meta of allowed){
    signal?.throwIfAborted();
    const file=await readInput(owner,meta);
    const info=await prepareCanvasReference(file,signal);
    if(info.assetKind!==meta.kind)throw new Error("附件类型与实际文件不一致，请重新选择。");
    metadata.push({...info,assetId:meta.id});
    blobs.set(meta.id,file);
  }
  const graph=buildAgentCanvas({...args,assets:metadata});
  const refs=graph.nodes.filter(n=>n.type==="reference");
  signal?.throwIfAborted();
  return importCanvasProject(owner,refs.map(n=>blobs.get(n.assetId)),ids=>{
    signal?.throwIfAborted();
    refs.forEach((n,i)=>{n.assetId=ids[i];});
    return graph;
  });
}

// Appending is an explicit operation in the active canvas. Never wire in
// existing user material or include unrelated nodes in the new batch.
export function appendAgentCanvas(current,graph){
  if(current.textRequest||current.textProposal||current.nodes.some(n=>n.run?.status==="pending"))
    throw new Error("当前项目还有待处理的任务，请处理后再追加镜头。");
  if(graph.nodes.some(n=>n.assetId))throw new Error("请先在当前画布添加素材。");
  const top=current.nodes.reduce((y,n)=>Math.max(y,n.y+canvasNodeBox(n).height+120),0);
  const board=getStoryboard(current);
  const offset=graph.nodes.map(n=>({...n,y:n.y+top}));
  const undo={revision:(current.revision||0)+1};
  for(const key of ["canvasView","viewport","agentDraft"]){
    if(current[key]!==undefined)undo[key]=current[key];
  }
  if(undo.agentDraft?.undo)undo.agentDraft={...undo.agentDraft,undo:undefined};
  if(!current.storyboard)undo.noBoard=true;
  return {...current,canvasView:"graph",viewport:undefined,
    nodes:[...current.nodes,...offset],edges:[...current.edges,...graph.edges],
    storyboard:{...board,shots:[...board.shots,...graph.storyboard.shots]},agentDraft:{...graph.agentDraft,name:graph.name,ratio:graph.film?.ratio,undo}};
}
export function undoAgentCanvas(current){
  const {undo,nodeIds,shotIds}=current.agentDraft||{};
  if(!undo||current.revision>undo.revision||current.nodes.some(n=>nodeIds.includes(n.id)&&(n.run||n.assetId)))
    throw new Error("项目已有变化或生成任务，无法撤销这次追加。");
  const next={...current,nodes:current.nodes.filter(n=>!nodeIds.includes(n.id)),
    edges:current.edges.filter(e=>!nodeIds.includes(e.from)&&!nodeIds.includes(e.to)),
    storyboard:{...current.storyboard,shots:current.storyboard.shots.filter(s=>!shotIds.includes(s.id))}};
  if(undo.noBoard)delete next.storyboard;
  for(const key of ["canvasView","viewport","agentDraft"]){
    if(undo[key]===undefined)delete next[key];else next[key]=undo[key];
  }
  return next;
}
