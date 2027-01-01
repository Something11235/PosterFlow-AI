import {addStoryboardShots,getShotNodes} from "../creationCanvasStoryboard.js";
import {connectCanvasNodes} from "../creationCanvasProject.js";
import {newCanvasNode} from "../../components/creationCanvasLayout.js";
import {readInput} from "./store.js";
import {filmPromptText} from "./filmPrompts.js";
import {mediaInputs} from "./serviceChoices.js";
import {mediaOptions} from "./mediaService.js";

// Preserve the precise dependency chain and user-visible results from the
// finished film. Never replay a provider call or resolve a task ID from a URL.
export async function prepareFilmGraph(ctx,{board,sources},items){
  const {task,context,signal}=ctx;
  const originals=new Map(),rows=[];
  const params=s=>mediaOptions(s,context,mediaInputs(s,task)).options.params;
  const keep=blob=>items.push({blob})-1;
  const check=(step,kind,n)=>{
    const file=step?.outputs?.find(f=>f.kind===kind);
    if(step?.status!=="done"||!file||file.taskId!==task.id||file.stepId!==step.id||step.params.filmShot!==n)
      throw new Error("第 "+n+" 镜的画布素材与本次任务不一致。");
    return file;
  };
  for(const [i,shot] of board.shots.entries()){
    signal.throwIfAborted();
    const n=i+1;
    const video=task.steps.find(s=>ctx.step.deps.includes(s.id)&&s.tool==="animate"&&s.params.filmShot===n);
    const clip=check(video,"video",n);
    const image=task.steps.find(s=>video.deps.includes(s.id)&&["generate","reference"].includes(s.tool));
    const frame=check(image,"image",n);
    const videoIndex=items.indexOf(sources[i]);
    if(videoIndex<0)throw new Error("未找到第 "+n+" 镜的剪辑素材。");
    const spec={...shot,style:board.style};
    const videoParams=params(video);
    rows.push({shot:{...shot,duration:videoParams.duration,imagePrompt:filmPromptText(image,spec),videoPrompt:filmPromptText(video,spec)},
      image:{step:image,params:params(image),item:frame,index:keep(await ctx.read(frame))},
      video:{step:video,params:videoParams,item:clip,index:videoIndex}});
    for(const id of image.refs){
      if(originals.has(id))continue;
      const meta=task.assets.find(a=>a.id===id&&a.kind==="image");
      if(!meta)throw new Error("请重新关联第 "+n+" 镜的参考图。");
      const index=keep(await readInput(ctx.owner,meta));
      originals.set(id,{index,filename:meta.name,id:crypto.randomUUID()});
    }
  }
  // All asynchronous reads finish before opening the canvas transaction.
  return ids=>{
    let graph=addStoryboardShots({nodes:[],edges:[],storyboard:{script:task.goal,shots:[]}},rows.map(r=>r.shot),context);
    const left=originals.size?318:0;
    for(const [i,ref] of [...originals.values()].entries()){
      graph.nodes.push({...newCanvasNode("reference",0,i*238,"参考素材 "+(i+1)),id:ref.id,
        assetKind:"image",assetId:ids[ref.index],filename:ref.filename});
    }
    for(const [i,row] of rows.entries()){
      const nodes=getShotNodes(graph,graph.storyboard.shots[i]);
      for(const node of Object.values(nodes))node.x+=left;
      for(const kind of ["image","video"]){
        const {step,params,item,index}=row[kind];
        const assetId=ids[index];
        const run={status:"completed",kind,model:step.model,requestId:step.rid,assetId,filename:item.name,
          ...(item.duration_ms&&{duration_ms:item.duration_ms})};
        Object.assign(nodes[kind],{model:step.model,params,assetId,run});
      }
      for(const id of row.image.step.refs)graph=connectCanvasNodes(graph,originals.get(id).id,nodes.image.id);
      graph=connectCanvasNodes(graph,nodes.image.id,nodes.video.id);
    }
    return graph;
  };
}
