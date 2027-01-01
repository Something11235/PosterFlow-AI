import {agentTask,putTask,readOutput,addInput} from "./store.js";
import {runAgent} from "./runner.js";
import {trackPicture} from "./pictureActivity.js";
import {accessTicket,consumeAccess} from "./accessGate.js";

// Never dispatch from mounting a card, loading history, or receiving a progress
// event. A single fresh platform image step is the entire authority of a ticket.
export async function deliverPicture(order,{owner,session,signal,context,authHeaders,link,control},services={}){
  const save=services.save||putTask,execute=services.execute||runAgent;
  const {task}=order,step=task.steps[0];
  if(!owner||owner==="guest"||session?.user?.id!==owner||task.steps.length!==1||
    !["generate","reference"].includes(step.tool)||step.source!=="platform"||step.limit!==task.policy.budget||
    task.id===step.id||task.approved||task.archiveOnly||task.revision)
    throw new Error("请重新核对账号和图片要求。");
  if(!control||control.signal!==signal)throw new Error("请重新发送这条制作要求。");
  signal.throwIfAborted();
  const payload=row=>JSON.stringify([row.id,row.policy,row.steps,row.assets]);
  const expected=payload(task);
  const saved=await save(owner,task);
  signal.throwIfAborted();
  const access=accessTicket(owner,saved);
  if(saved.owner!==owner||saved.revision!==1||payload(saved)!==expected||!consumeAccess(access,owner,saved))
    throw new Error("制作状态有变化，请查看原任务。");
  return trackPicture(owner,saved.id,control,"正在提交图片…",progress=>{
    signal.throwIfAborted();
    link(saved.id);
    return execute(owner,saved,{context:{...context,billingMode:"platform"},session,authHeaders,signal,
      display:(_,status)=>progress(status.message==="文字生图"?"正在生成图片…":status.message),
      accept:row=>{if(row.error)progress(row.error);}});
  });
}

export async function currentPicture(owner,taskId,read=agentTask){
  const task=await read(owner,taskId);
  if(!task||task.id!==taskId||task.owner!==owner||task.steps.length!==1||
    !["generate","reference"].includes(task.steps[0].tool))return null;
  const step=task.steps[0];
  const outputs=step.status==="done"&&step.receipt?.status==="completed"&&step.receipt.rid===step.rid?
    step.outputs.filter(o=>o.kind==="image"&&o.taskId===taskId&&o.stepId===step.id):[];
  const recoverable=lookupAllowed(task,step);
  return {outputs,spent:task.spent,status:task.status,error:step.error||task.error,model:step.model,
    cancelled:task.status==="stopped",submitted:step.sent===true||step.dispatched&&step.sent!==false,recoverable,rid:step.rid,settings:step.params?.settings||{},prompt:step.params?.prompt||""};
}

function lookupAllowed(task,step){
  return !!(task.approved&&!task.archiveOnly&&step.dispatched&&(step.status==="running"||step.sent!==false)&&step.rid&&
    step.source==="platform"&&!step.approval&&step.status!=="done"&&step.receipt?.status!=="failed");
}

export async function lookupPicture({owner,session,context,authHeaders},taskId,rid,services={}){
  const read=services.read||agentTask,execute=services.execute||runAgent;
  const task=await read(owner,taskId);
  const step=task?.steps?.[0];
  if(!owner||owner==="guest"||owner!==session?.user?.id||!task||task.owner!==owner||task.id!==taskId||
    task.steps.length!==1||!["generate","reference"].includes(step.tool)||step.rid!==rid||!lookupAllowed(task,step))
    throw new Error("没有可查询的生图原单。请查看原任务。");
  const control=new AbortController();
  return trackPicture(owner,taskId,control,"正在取回原图…",progress=>execute(owner,task,{
    context:{...context,billingMode:"platform"},session,authHeaders,signal:control.signal,pictureLookup:rid,
    display:(_,status)=>progress(status.message),accept:()=>{},
  }));
}

// A user can ask to edit the last result. Read only a settled output of
// their own task, never a URL or a filename supplied by the model.
export async function referencePicture(owner,id,index){
  const row=await currentPicture(owner,id);
  if(!row?.outputs.length)throw new Error("上一张图片尚未就绪。请等它生成后再修改，或添加一张参考图。");
  if(index==null&&row.outputs.length>1)throw Object.assign(new Error("想接着改哪张图？"),{
    choice:{kind:"reference",values:row.outputs.map((_,i)=>({label:"第 "+(i+1)+" 张",value:String(i+1)}))},
  });
  const meta=row.outputs[(index||1)-1];
  if(!meta)throw new Error("找不到这张原图，请重新选择。");
  const blob=await readOutput(owner,meta,true);
  const file=new File([blob],meta.name,{type:blob.type});
  const input=await addInput(owner,file,{origin:"对话生图"});
  return {input,model:row.model,settings:row.settings};
}
