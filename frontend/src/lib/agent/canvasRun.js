import {incomingNodes,needsFrameUpdate} from "../../components/creationCanvasLayout.js";
import {canvasGenerationQuoteDetails,canvasGenerationSettings,canvasEffectiveControls,validateCanvasInputs} from "../creationCanvasGeneration.js";
import {canvasInputInfo,canvasInputSource} from "../creationCanvasMedia.js";
import {canvasNodePrompt,canvasPromptMeter,storyboardItemSignature} from "../creationCanvasStoryboard.js";
import {referenceLayout} from "../canvasReferenceOrder.js";
import {productionModelLabel} from "./modelIntent.js";
import {unitLabel,UNITS} from "./catalog.js";

const changed="节点、素材、费用或任务状态已变化，请重新核对后再生成。";
const isJob=n=>n.type==="image"||n.type==="video";
const ready=n=>!!(canvasInputSource(n)?.assetId||canvasInputSource(n)?.url);
const stamp=n=>[n.id,n.type,n.run?.requestId,n.run?.status,n.run?.outputIndex,n.run?.assetId,n.run?.url,n.assetId,n.url,n.sourceRequestId,n.sourceNodeId,n.sourceAssetId];
const sum=(rows,key)=>rows.reduce((v,r)=>v+Math.round(r.quote[key]*UNITS),0);

// Walk from the planned image or video outputs. A manually connected node from
// outside the plan can contribute an existing result, never a new charge.
function dependencies(project){
  const draft=project.agentDraft;
  const images=draft?.imageIds;
  if(!draft||draft.version!==1||!Array.isArray(draft.videoIds)||
    (images?!Array.isArray(images)||!images.length||draft.videoIds.length:!draft.videoIds.length))
    throw new Error("画布中没有可核对的 Agent 节点。");
  const allowed=new Set(draft.nodeIds),seen=new Set(),stack=new Set(),nodes=[];
  const visit=node=>{
    if(!node||stack.has(node.id))throw new Error("连线缺失或形成循环，请先检查画布。");
    if(seen.has(node.id))return;
    if(!allowed.has(node.id)){
      if(isJob(node)&&(node.run?.status!=="completed"||!ready(node)))
        throw new Error("「"+node.title+"」是手动连接的节点，请先单独生成该素材。");
      return;
    }
    stack.add(node.id);
    if(node.type==="frame"||isJob(node)){
      for(const child of incomingNodes(project,node.id))visit(child);
      nodes.push(node);
    }
    stack.delete(node.id);seen.add(node.id);
  };
  for(const id of images||[]){
    const image=project.nodes.find(n=>n.id===id&&n.type==="image");
    if(!image||!allowed.has(id))throw new Error("原生图节点已被移除。请单独生成保留的节点，或重新搭建。");
    visit(image);
  }
  for(const id of draft.videoIds){
    const video=project.nodes.find(n=>n.id===id&&n.type==="video");
    if(!video||!allowed.has(id))throw new Error("原视频节点已被移除。请单独生成保留的节点，或重新搭建。");
    visit(video);
  }
  return nodes;
}

function describe(project,node,context,allowed){
  const input=incomingNodes(project,node.id);
  const media=input.filter(n=>n.type!=="prompt");
  const info=media.map(canvasInputInfo);
  for(const source of media){
    const pendingSource=allowed.has(source.id)&&(isJob(source)||source.type==="frame");
    if(!pendingSource&&(!ready(source)||needsFrameUpdate(project,source)))throw new Error("请先补齐或更新「"+source.title+"」。");
    if((source.type==="video"||source.assetKind==="video"||source.assetKind==="audio")&&node.type!=="frame"&&
       !canvasInputInfo(source).duration_ms)throw new Error("请先在画布核对「"+source.title+"」的素材时长。");
  }
  const id=node.id,title=node.title,type=node.type;
  const sources=media.map(n=>allowed.has(n.id)&&(isJob(n)||n.type==="frame")?[n.id,n.type]:[stamp(n),canvasInputInfo(n)]);
  if(type==="frame"){
    if(media.length!==1||!(media[0].type==="video"||media[0].assetKind==="video"))throw new Error("请为尾帧接入一段视频。");
    return {id,title,type,source:media[0].id,done:ready(node)&&!needsFrameUpdate(project,node),definition:[id,type,sources]};
  }
  const settings=canvasGenerationSettings({kind:type,model:node.model,params:node.params,context});
  const prompt=canvasNodePrompt(project,id);
  if(!input.some(n=>n.type==="prompt"&&n.text?.trim())||!prompt)throw new Error("请给「"+title+"」连接并填写提示词。");
  validateCanvasInputs(settings,info);
  const price=canvasGenerationQuoteDetails({...settings,context,referenceInfo:info});
  if(![price.credits,price.reservedCredits].every(v=>Number.isFinite(v)&&v>=0))throw new Error("报价暂时不可用，请稍后刷新。");
  const quote={...settings,...price,inputSignature:storyboardItemSignature(project,id)};
  const promptInfo=canvasPromptMeter(type,settings.model,prompt);
  const controls=canvasEffectiveControls(settings,info);
  const control=controls.find(c=>/画幅|比例/.test(c.label));
  const aspect=control?.options?.find(o=>o.value===control.effectiveValue)?.label;
  const labels=referenceLayout(settings,media).items;
  const inputs=media.map((n,i)=>({id:n.id,label:labels.find(r=>r.node.id===n.id)?.label||"素材 "+(i+1),title:n.filename||n.title}));
  const done=node.run?.status==="completed";
  if(done&&!ready(node))throw new Error("「"+title+"」的结果已失效，请恢复原件后再试。");
  return {id,title,type,prompt,inputs,quote,aspect,done,promptInfo,model:productionModelLabel(settings.model),
    state:node.run?.status||"ready",requestId:node.run?.requestId??null,
    definition:[id,type,prompt,input.map(n=>n.id),sources,settings,price]};
}

export function reviewCanvasBatch(project,context={}){
  const draft=project.agentDraft;
  const nodes=dependencies(project);
  const allowed=new Set(nodes.map(n=>n.id));
  // Keep all definitions stable while the approved job advances, but never
  // dispatch an unfinished input whose only consumer is already complete.
  const all=nodes.map(n=>{
    try{return describe(project,n,context,allowed);}
    catch(e){
      const model=n.model&&productionModelLabel(n.model);
      throw new Error([n.title,model,e.message].filter(Boolean).join(" · "));
    }
  });
  const needed=new Set(draft.imageIds||draft.videoIds);
  for(let i=all.length-1;i>=0;i--){
    const item=all[i];
    if(!needed.has(item.id)||item.done)continue;
    for(const source of incomingNodes(project,item.id))needed.add(source.id);
  }
  const items=all.filter(item=>needed.has(item.id)||item.done);
  const jobs=items.filter(i=>i.type!=="frame");
  const remaining=jobs.filter(i=>!i.done);
  const custom=remaining.some(i=>i.quote.billingMode==="own_key");
  const credits=sum(remaining,"credits"),reserve=sum(remaining,"reservedCredits");
  const already=nodes.reduce((total,n)=>total+(n.run?.status==="completed"&&n.run.billingMode==="platform"?
    Math.round((n.run.chargedCredits??n.run.canvasReserved??0)*UNITS):0),0);
  const blocker=remaining.some(i=>i.state==="pending")?"已有任务正在处理，请等待原任务完成。":
    remaining.length&&draft.maxUnits!=null&&reserve+already>draft.maxUnits?"预计超出本次预算 "+unitLabel(draft.maxUnits)+" 积分。请调整模型参数或修改制作要求。":
    custom&&!draft.allowCustom?"方案没有允许自带 Key，请先在制作偏好中选择允许，或改用平台服务。":"";
  const definition=JSON.stringify([project.id,project.owner,draft.id,draft.maxUnits,draft.allowCustom,all.map(i=>i.definition)]);
  const states=new Map(nodes.map(n=>[n.id,JSON.stringify(stamp(n))]));
  const seconds=jobs.filter(i=>i.type==="video").reduce((s,i)=>s===null||!(i.quote.duration>0)?null:s+i.quote.duration,0);
  return {items,remaining,credits,reserve,seconds,already,custom,blocker,states,definition,
    signature:JSON.stringify([definition,...states.values()])};
}

// No permission is serialized to the project. Only the in-memory invocation
// from the review dialog can continue the queue. Reloading never replays it.
export async function runCanvasBatch(approved,{read,submit,extract,wait,active,progress}){
  const states=new Map(approved.states);
  const check=async (current,request)=>{
    if(!active())throw new Error("已暂停后续步骤，已提交的任务仍可查询。");
    const {project,context}=await read();
    const now=reviewCanvasBatch(project,context);
    if(!active()||now.definition!==approved.definition)throw new Error(changed);
    for(const item of now.items){
      if(states.get(item.id)===now.states.get(item.id))continue;
      // Frame extraction can finish asynchronously after the video receipt.
      // Accept only the exact new source produced by this confirmed operation.
      const derived=item.type==="frame"&&item.source===current?.id&&request&&item.done&&
        project.nodes.find(n=>n.id===item.id)?.sourceRequestId===request;
      if(derived){states.set(item.id,now.states.get(item.id));continue;}
      if(item.id!==current?.id||request&&item.requestId!==request)throw new Error(changed);
    }
    if(now.blocker&&!request)throw new Error(now.blocker);
    return now;
  };
  let latest=await check();
  if(approved.blocker||latest.signature!==approved.signature)throw new Error(approved.blocker||changed);
  let completed=0;
  for(const item of approved.items){
    if(item.done)continue;
    latest=await check();
    let next=latest.items.find(i=>i.id===item.id);
    if(next.done)continue;
    progress?.(completed,next);
    let request;
    if(next.type==="frame"){
      await extract(next);
    }else{
      request=await submit(next);
      if(!request)throw new Error("本次提交已中止，请检查画布提示后再试。");
    }
    const start=Date.now();
    for(;;){
      latest=await check(item,request);
      next=latest.items.find(i=>i.id===item.id);
      if(next.done)break;
      if(next.type==="frame")throw new Error("尾帧暂未就绪，请重新取帧后继续。");
      if(next.state!=="pending")throw new Error("「"+next.title+"」未完成。请先处理此节点，再继续后续步骤。");
      if(Date.now()-start>30*60*1000)throw new Error("原任务仍在进行，暂停后续步骤。请稍后查询任务中心。");
      await wait();
    }
    states.set(item.id,latest.states.get(item.id));
    if(request)completed++;
  }
  return completed;
}
