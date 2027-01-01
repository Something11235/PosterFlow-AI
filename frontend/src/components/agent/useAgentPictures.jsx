import {useEffect,useRef,useState} from "react";
import {requestedModel} from "../../lib/agent/modelIntent.js";
import {artworkText} from "../../lib/agent/pictureLanguage.js";
import {IMAGE_RATIOS} from "../../lib/provider.js";
import {canCreateImage,chosenGoal,editRequest,modelPrompt,orderContext,readyBrief,routeDialogue} from "../../lib/agent/dialogueIntent.js";
import {pictureModels,pictureOrder,pictureSpec} from "../../lib/agent/pictureOrder.js";
import {ArrowUpRight} from "lucide-react";
import {sectionRequest,sectionLabel} from "../../lib/agent/workSections.js";
import {canvasCommand} from "../../lib/agent/creativeSkills.js";
import {discussionOnly,defersDecision} from "../../lib/agent/workIntent.js";
import {useAgentWork} from "./useAgentWork.jsx";
import AgentImageReply from "./AgentImageReply.jsx";
import {recallOrder,latestPicture} from "../../lib/agent/orderMemory.js";

// Only a live message (or its explicit approval) can start a new picture.
// Stored messages contain a task ID, never a ticket, provider key or image bytes.
export function useAgentPictures({owner,session,onNavigate,context,authHeaders,onAccountRefresh,onOpenTask,
  automatic,assets,options,add,report,locked,startProduction}){
  const work=useAgentWork({owner,session,context,authHeaders,onAccountRefresh,onOpenTask,automatic,assets,options,locked,report});
  const [pending,setPending]=useState(null);
  const run=useRef(null),permit=useRef(null);
  const [opening,begin]=useState(null);
  function cancel(){
    if(!opening)return work.cancel();
    run.current?.abort("stop");run.current=null;remember(null);begin(null);
    opening.update({agentCard:undefined,reply:"已停止，未提交图片。"});
  }
  const mode=useRef(automatic);
  useEffect(()=>{mode.current=automatic;},[automatic]);
  useEffect(()=>()=>{
    permit.current=null;
    run.current?.abort("pause");
  },[owner]);

  function remember(value){
    permit.current=value;
    setPending(value);
  }
  function ask(entry,error){
    let choice=error.choice;
    if(choice&&!choice.values?.length)choice=modelPrompt("","image",pictureModels(entry.reference?[entry.reference.input,...assets]:assets,context));
    if(!choice?.values?.length)choice=undefined;
    remember({...entry,job:{...entry.job,choice},offer:null});
    entry.update({agentCard:{goal:entry.job.goal,question:error.message||"未能准备图片，请检查要求后再试。",choice}});
  }
  function review(entry,offer,notice){
    const {label,ratio,resolution,units,quantity}=offer;
    remember({...entry,offer});
    entry.update({agentCard:{offer:{label,ratio,resolution,units,quantity,count:offer.task.assets.length,goal:entry.job.goal,
      previous:!!entry.reference},notice}});
  }
  async function create(entry,order){
    if(run.current||locked||permit.current!==entry||!entry.offer&&(!automatic||!mode.current))return;
    const control=run.current=new AbortController();
    remember(null);
    begin(entry);report("");
    let linked=false;
    try{
      const {deliverPicture}=await import("../../lib/agent/pictureDelivery.js");
      await deliverPicture(order,{owner,session,authHeaders,control,signal:control.signal,context,
        link(taskId){
          linked=true;
          entry.update({agentCard:{taskId,label:order.label,goal:entry.job.goal}});
          // From here the user can keep chatting or switch to another section.
          run.current=null;
          begin(null);
        },
      });
    }catch(error){
      if(!control.signal.aborted){
        if(linked)entry.update({agentCard:{taskId:order.task.id,label:order.label,notice:error.message}});
        else ask(entry,error);
      }
    }finally{
      if(run.current===control){run.current=null;begin(null);}
      if(linked)void onAccountRefresh?.();
    }
  }
  function prepare(entry){
    const {goal,model}=entry.job,reference=entry.reference;
    const spec=pictureSpec(goal);
    const previous=reference&&!requestedModel(goal,"image",null,undefined,true);
    const inherited=previous&&model==null?reference.model:model;
    const same=reference&&inherited===reference.model;
    return pictureOrder({goal,prompt:entry.prompt,assets:reference?[reference.input,...assets]:assets,options,context,
      model:inherited,mjMode:entry.job.mjMode,ratio:spec.ratio||(same&&IMAGE_RATIOS[reference.settings.size]),
      resolution:spec.resolution||(same&&reference.settings.resolution)});
  }
  function tune(entry,field,value){
    if(!entry?.offer||locked||permit.current!==entry||run.current)return;
    if(!entry.offer.tuning.includes(field)||!field.values.some(v=>(v.value||v)===value))return;
    const next={...entry,job:{...entry.job}};
    try{
      if(field.kind==="mjMode")next.job.mjMode=value;
      else {
        next.job.goal=chosenGoal(entry.job.goal,field,value);
        if(field.kind==="image"){
          next.job.model=value;
          delete next.job.mjMode;
        }else next.prompt=chosenGoal(entry.prompt,field,value);
      }
      review(next,prepare(next));
    }catch(e){ask(next,e);}
  }
  function confirm(entry){
    if(!entry?.offer||locked||permit.current!==entry||run.current)return;
    try{
      const order=prepare(entry);
      if(order.quoteKey!==entry.offer.quoteKey){
        review(entry,order,"图片设置或费用有变化，请核对后确认。");
        return;
      }
      void create(entry,order);
    }catch(e){ask(entry,e);}
  }
  function route(chat){
    if(chat.previewOnly)return null;
    const section=onNavigate&&!chat.hasChatFiles&&sectionRequest(chat.text);
    if(section)return {local:"可以从这里进入「"+sectionLabel(section)+"」。",finish:({update})=>update({agentCard:{section}})};
    const memory=recallOrder(owner,chat);
    if(memory)return memory;
    // An image pasted for conversation is private to that message until
    // explicitly picked as a reference. Selecting it never submits a job.
    if(chat.hasChatFiles&&!chat.custom&&(canCreateImage(chat.text)||editRequest(chat.text))){
      return {pickReferences:true};
    }
    const previous=pending&&pending.id===chat.threadId&&pending.rid===chat.latest?.rid?pending:null;
    const production=work.route(chat,!!previous);
    if(production){if(!production.blocked)remember(null);return production;}
    if(previous&&defersDecision(chat.text))return {blocked:"好的，先不制作。决定后再补充就行。"};
    if(discussionOnly(chat.text))return null;
    const job=routeDialogue({...chat,latest:latestPicture(chat.turns||[]),assetCount:assets.length,
      previous:previous&&{...previous.job,offer:!!previous.offer},automatic,options,models:pictureModels(assets,context)});
    if(job?.confirm){
      confirm(previous);
      return {handled:true,clear:true};
    }
    if(!job||job.discuss)return null;
    if(run.current||locked)return {blocked:"正在处理上一条要求。"};
    if(job.image&&chat.custom)return {blocked:"对话生图使用平台服务。请先切换到平台对话，或在图像创作中选择自带 Key。"};
    if(!job.image&&!job.local){
      if(chat.fromQueue||chat.review||!canvasCommand(chat.text))return null;
      if(automatic)void startProduction(chat,true);
      return {handled:true};
    }
    remember(null);
    report("");
    if(!job.image)return {local:job.local};
    const auto=automatic&&!chat.review;
    const local=job.local||(job.direct?(auto?"我会按你的描述画这张图。":"我准备好了。确认后就开始画。"):undefined);
    return {local,context:orderContext(chat.text,job),finish:async({id,turn,update})=>{
      const entry={id,rid:turn.rid,job,update,prompt:job.direct?artworkText(job.goal):readyBrief(turn.reply)};
      remember(entry);
      if(job.choice){update({agentCard:{choice:job.choice,goal:job.goal}});return;}
      if(!entry.prompt){
        remember({...entry,job:{...job,awaiting:true}});
        return;
      }
      try{
        if(job.reference){
          begin(entry);
          try{
            const {referencePicture}=await import("../../lib/agent/pictureDelivery.js");
            entry.reference=await referencePicture(owner,job.reference,job.referenceIndex);
          }finally{begin(current=>current===entry?null:current);}
          if(permit.current!==entry)return;
        }
        const order=prepare(entry);
        if(auto&&mode.current)void create(entry,order);
        else review(entry,order,chat.review?"已停止之前的后续操作。原单可能仍会扣费，这一版需要单独确认。":undefined);
      }catch(e){if(permit.current===entry)ask(entry,e);}
    }};
  }
  function renderOrder(props){
    const section=props.turn.agentCard?.section;
    if(section)return onNavigate&&sectionLabel(section)?<button type="button" className="pa-use-answer" disabled={props.disabled}
      onClick={()=>onNavigate(section)}>前往{sectionLabel(section)} <ArrowUpRight size={15}/></button>:null;
    if(props.turn.agentCard?.work)return work.renderOrder(props);
    const live=props.latest&&pending?.rid===props.turn.rid;
    return <AgentImageReply {...props} live={live} owner={owner}
      connection={{owner,session,context,authHeaders}} refresh={onAccountRefresh} open={onOpenTask}
      edit={file=>add([file],{origin:"对话生图"})}
      confirm={()=>confirm(pending)} resolve={label=>props.answer(label)}
      tuning={live?pending.offer?.tuning:null} tune={(field,value)=>tune(pending,field,value)}/>;
  }
  return {route,renderOrder,reset:()=>{remember(null);work.reset();},preparing:!!opening||work.preparing,cancel};
}
