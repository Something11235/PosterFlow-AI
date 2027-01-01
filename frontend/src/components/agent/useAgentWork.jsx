import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState} from "react";
import {attachSource,referenceOutput} from "../../lib/agent/workSource.js";
import {workLabels,workRequest} from "../../lib/agent/workIntent.js";

const AgentWorkReply=lazy(()=>import("./AgentWorkReply.jsx"));
const descriptor=job=>({work:true,kind:job.kind,goal:job.goal,title:workLabels[job.kind]});
const option=(values,value)=>values.find(v=>String(v.value??v)===String(value));
const scopeKey=(assets,options)=>JSON.stringify([assets.map(f=>[f.id,f.hash]),options]);

export function useAgentWork({owner,session,context,authHeaders,onAccountRefresh,onOpenTask,automatic,assets,options,locked,report}){
  const [pending,display]=useState(null);
  const [preparing,setPreparing]=useState(false);
  const permit=useRef(null),run=useRef(null),scope=useRef(null);
  const key=scopeKey(assets,options);
  useLayoutEffect(()=>{scope.current={key,automatic};},[key,automatic]);
  useEffect(()=>()=>{permit.current=null;run.current?.abort("pause");},[owner]);

  function remember(entry){permit.current=entry;display(entry);}
  function reset(){
    run.current?.abort("stop");run.current=null;
    setPreparing(false);remember(null);
  }
  function cancel(){
    const entry=permit.current;
    if(!entry)return;
    reset();
    entry.update({agentCard:undefined,reply:"已取消，未提交制作。"});
  }
  function review(entry,order,notice){
    remember({...entry,order});
    entry.update({agentCard:{...descriptor(entry.job),offer:order.summary,notice}});
  }
  async function prepare(entry,action="offer",rights=false){
    if(locked||run.current||permit.current!==entry)return;
    const control=run.current=new AbortController();
    const {signal}=control;
    const {job,update}=entry;
    const card=descriptor(job);
    let linked=false;
    setPreparing(true);
    if(!entry.order)update({agentCard:{...card,waiting:"正在核对"+card.title+"设置…"}});
    try{
      const {prepareWork}=await import("../../lib/agent/workOrder.js");
      signal.throwIfAborted();
      let reference=entry.reference;
      if(job.missingSource)throw new Error("这段对话里没有找到要用的素材。请点「＋ → 添加制作附件」选好原件，再告诉我继续。");
      if(job.source&&!reference){
        reference=await referenceOutput(owner,job.source,job.referenceIndex);
        signal.throwIfAborted();
      }
      if(job.picture&&!reference){
        const {referencePicture}=await import("../../lib/agent/pictureDelivery.js");
        reference=await referencePicture(owner,job.picture,job.referenceIndex);
        signal.throwIfAborted();
      }
      const supplied=reference?[reference.input,...assets.filter(a=>a.hash!==reference.input.hash)]:assets;
      const order=await prepareWork(job,{assets:supplied,options,context,signal,chatModel:entry.model});
      signal.throwIfAborted();
      if(scope.current.key!==key)throw new Error("制作素材或偏好已变，请重新提交要求。");
      const ready={...entry,reference};
      const auto=action==="auto"&&scope.current.automatic&&automatic&&!order.rights;
      const confirmed=action==="confirm"&&entry.order&&(!order.rights||rights);
      if(confirmed&&entry.order.quoteKey!==order.quoteKey){
        review(ready,order,"制作设置或费用有变化，请核对后确认。");return;
      }
      if(!auto&&!confirmed){
        review(ready,order,job.notice);return;
      }
      const {deliverWork}=await import("../../lib/agent/workDelivery.js");
      signal.throwIfAborted();
      if(scope.current.key!==key||auto&&!scope.current.automatic){
        review(ready,order,"授权或设置有变，请重新核对。");return;
      }
      const {label}=order.summary;
      await deliverWork(order,{owner,session,context,control,authHeaders,automatic:auto,rights,
        link(taskId){
          linked=taskId;
          remember(null);setPreparing(false);run.current=null;
          const outputs=order.outputs;
          update({agentCard:{...card,label,taskId,outputs,tools:order.task.steps.map(s=>s.tool)}});
        }});
    }catch(error){
      if(signal.aborted)return;
      if(linked){
        update({agentCard:{...card,label:entry.order?.summary.label,taskId:linked,notice:error.message||"请查看原任务进度。"}});
        return;
      }
      if(permit.current!==entry)return;
      const choice=error.choice?.values?.length?error.choice:undefined;
      const notice=error.message||"未能核对制作设置。请补充要求后重试。";
      remember({...entry,order:null,job:{...job,choice,awaiting:true}});
      update({agentCard:{...card,notice,choice}});
    }finally{
      if(run.current===control){run.current=null;setPreparing(false);}
      if(linked)void onAccountRefresh?.();
    }
  }
  async function chooseRole(entry,{file,options}){
    if(!entry||entry!==permit.current||run.current||locked)return;
    const {addInput}=await import("../../lib/agent/store.js");
    const input=await addInput(owner,file,options);
    if(permit.current!==entry||run.current)return;
    const next={...entry,job:{...entry.job,awaiting:false},reference:{input}};
    remember(next);
    await prepare(next);
  }
  function adjust(entry,field,value){
    if(!field||!entry||entry!==permit.current||run.current||locked)return;
    const match=option(field.values,value);
    if(!match||!(field===entry.job.choice||entry.order?.fields.includes(field)))return;
    const values=field.kind==="model"?{}:{...entry.job.values};
    if(field.kind!=="reference")values[field.kind]=match.value??match;
    const job={...entry.job,values,awaiting:false,choice:undefined};
    if(field.kind==="reference")job.referenceIndex=Number(value);
    const next={...entry,job,reference:field.kind==="reference"?undefined:entry.reference};
    remember(next);void prepare(next);
  }
  function route(chat,imagePending){
    if(chat.custom||chat.previewOnly)return null;
    const previous=pending?.id===chat.threadId&&pending?.rid===chat.latest?.rid?pending:null;
    const latest=chat.turns.findLast(t=>t.agentCard?.taskId)?.agentCard;
    const job=workRequest({text:chat.text,latest,previous:previous&&{...previous.job,offer:!!previous.order},
      assets,options,imagePending});
    if(!job)return null;
    if(chat.hasChatFiles)return {blocked:"要将对话附件用于制作，请先选用为制作附件。"};
    if(run.current||locked)return {blocked:"正在核对上一条要求。"};
    if(job.confirm){
      if(previous.order.rights)return {blocked:"请先在确认卡中核对声音使用权。"};
      void prepare(previous,"confirm");return {handled:true,clear:true};
    }
    if(job.cancel){cancel();return {handled:true,clear:true};}
    if(job.repeat)return {blocked:job.hesitating?"好的，先不制作。决定后再补充就行。":"请补充刚才询问的信息，或告诉我可以自行决定。"};
    attachSource(job,chat.text,chat.turns,assets);
    if(chat.review)job.notice="已停止之前的后续操作。原单可能仍会扣费，这一版需要单独确认。";
    job.effort=chat.effort;
    const auto=automatic&&!chat.review;
    report("");remember(null);
    return {local:job.question||(auto?"我来制作。":"我准备好了。核对后就可以开始制作。"),finish:({id,turn,update})=>{
      const reference=job.kind==="character"&&job.goal.startsWith(previous?.job.goal+"\n")?previous?.reference:undefined;
      const entry={id,rid:turn.rid,job,model:chat.model,update,reference};
      remember(entry);
      if(job.kind==="character"&&!assets.some(a=>a.kind==="character")&&!entry.reference){
        remember({...entry,job:{...job,awaiting:true}});
        update({reply:"想让哪个角色出场？我只会使用你确认的简介和署名。",agentCard:{...descriptor(job),chooseRole:true}});
      }else if(job.question)update({agentCard:descriptor(job)});
      else void prepare(entry,auto?"auto":"offer");
    }};
  }
  function renderOrder(props){
    const entry=props.latest&&pending?.rid===props.turn.rid?pending:null;
    return <Suspense fallback={<p role="status">正在读取制作记录…</p>}>
      <AgentWorkReply {...props} entry={entry} disabled={props.disabled||preparing||locked}
        cancel={cancel} chooseRole={item=>chooseRole(entry,item)} confirm={agreed=>prepare(entry,"confirm",agreed)}
        tune={(field,value)=>adjust(entry,field,value)} resolve={(_,value)=>adjust(entry,entry.job.choice,value)}
        connection={{owner,session,context,authHeaders}} open={onOpenTask} refresh={onAccountRefresh}/>
    </Suspense>;
  }
  return {route,renderOrder,reset,preparing,cancel};
}
