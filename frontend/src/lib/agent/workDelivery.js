import {agentTask,putTask,saveVersion} from "./store.js";
import {checkPlan} from "./state.js";
import {runAgent} from "./runner.js";
import {accessTicket,consumeAccess} from "./accessGate.js";
import {trackPicture} from "./pictureActivity.js";
import {orderFingerprint} from "./workOrder.js";
import {workReceipts} from "./workEvidence.js";
export {workReceipts};
import {requiresRights} from "./workIntent.js";

function actor(owner,session){
  if(!owner||owner==="guest"||session?.user?.id!==owner)throw new Error("请先登录制作时使用的账号。");
}
const matches=(a,b)=>a===b||JSON.stringify(a)===JSON.stringify(b);

export async function deliverWork(order,connection,services={}){
  const {owner,session,control,context,authHeaders,link,automatic,rights}=connection;
  actor(owner,session);
  if(!control||!order.task||order.quoteKey!==orderFingerprint(order.task))throw new Error("本次设置有变化，请重新确认。");
  const {signal}=control;
  signal.throwIfAborted();
  const task=structuredClone(order.task);
  if(task.steps.some(s=>requiresRights(s.tool))){
    if(!rights||automatic)throw new Error("本次需要单独核对声音使用权。");
    for(const step of task.steps)if(requiresRights(step.tool))step.params.rights=true;
  }
  if(task.revision||task.parent||task.approved||task.archiveOnly||task.version!==1||task.status!=="ready"||
    task.owner&&task.owner!==owner||task.policy.allowCustom||task.policy.allowWeb||
    task.steps.some(s=>s.dispatched||s.receipt||s.approval||s.status!=="ready"||!["platform","local"].includes(s.source)))
    throw new Error("这次制作状态已改变，请查看原任务。");
  checkPlan(task);
  const save=services.save||putTask,execute=services.execute||runAgent,archive=services.archive||saveVersion;
  const saved=await save(owner,task);
  signal.throwIfAborted();
  const ticket=accessTicket(owner,saved);
  if(saved.owner!==owner||saved.id!==task.id||saved.revision!==1||!matches(saved.steps,task.steps)||
    !matches(saved.assets,task.assets)||!matches(saved.policy,task.policy)||saved.goal!==task.goal||
    !consumeAccess(ticket,owner,saved))throw new Error("任务状态已变化，请重新核对。");
  return trackPicture(owner,saved.id,control,"正在准备"+order.summary.title+"…",async progress=>{
    signal.throwIfAborted();
    link(saved.id);
    const options={context:{...context,billingMode:"platform",videoConnection:{mode:"platform"}},session,authHeaders,signal,
      display:(_,s)=>progress(s.message),accept:row=>{if(row.error)progress(row.error);}};
    let result=await execute(owner,saved,options);
    if(result.status==="completed"&&result.steps.at(-1)?.params.direction){
      const {expandDirection}=await import("./automaticPlan.js");
      signal.throwIfAborted();
      const next=await expandDirection(owner,result,options.context);
      signal.throwIfAborted();
      await archive(owner,result);
      const ready=await save(owner,next);
      if(!automatic||signal.aborted)return ready;
      result=await execute(owner,ready,options);
    }
    if(result.status==="completed")await archive(owner,result);
    return result;
  });
}

// Review only the unpaid tail of a validated director plan. Never replay the
// writing request or reuse a saved automatic permission after a reload.
export function filmReview(row){
  if(!row||row.status!=="ready"||row.approved||row.archiveOnly||row.version!==2||row.parent!==1||
    row.policy.allowCustom||row.policy.allowWeb||!Number.isSafeInteger(row.spent))return null;
  const split=row.steps.findIndex(s=>s.tool==="split"&&s.params.direction);
  if(split<0||row.steps.at(-1)?.tool!=="timeline")return null;
  const prefix=row.steps.slice(0,split+1);
  if(!workReceipts({id:row.id,steps:prefix}).complete||!prefix.at(-1).outputs.some(f=>f.kind==="shots"))return null;
  const rest=row.steps.slice(split+1);
  if(!rest.length||rest.some(s=>s.status!=="ready"||s.dispatched||s.receipt||s.approval||
    !["local","platform"].includes(s.source)||requiresRights(s.tool)||["search","publish","web","split"].includes(s.tool)))return null;
  try{checkPlan(row);}catch{return null;}
  const limit=rest.reduce((n,s)=>n+s.limit,0);
  const cap=prefix.at(-1).params.direction.cap;
  if(row.spent+limit!==row.policy.budget||cap!=null&&row.policy.budget>cap)return null;
  const timeline=rest.at(-1).params;
  return {limit,seconds:timeline.seconds,ratio:timeline.ratio,steps:rest.map(s=>s.label)};
}
export async function finishFilm(connection,approved,control,services={}){
  const {owner,session,authHeaders,context}=connection;
  actor(owner,session);
  if(!filmReview(approved)||approved.owner!==owner)throw new Error("请重新核对这份短片方案。");
  const {signal}=control;
  const key=JSON.stringify(approved);
  return trackPicture(owner,approved.id,control,"正在核对分镜…",async progress=>{
    const saved=await (services.read||agentTask)(owner,approved.id);
    signal.throwIfAborted();
    if(!saved||saved.owner!==owner||!filmReview(saved)||JSON.stringify(saved)!==key)
      throw new Error("这份方案已有变化，请重新检查。");
    const result=await (services.execute||runAgent)(owner,saved,{
      context:{...context,billingMode:"platform",videoConnection:{mode:"platform"}},session,authHeaders,signal,
      display:(_,s)=>progress(s.message),accept:row=>{if(row.error)progress(row.error);}});
    if(result.status==="completed")await (services.archive||saveVersion)(owner,result);
    return result;
  });
}

export function workLookup(row){
  if(!row?.approved||row.archiveOnly||row.steps.some(s=>s.approval))return "";
  const done=new Set(row.steps.filter(s=>s.status==="done").map(s=>s.id));
  return row.steps.find(s=>s.dispatched&&s.rid&&s.status!=="done"&&s.sent!==false&&s.source==="platform"&&
    s.receipt?.status!=="failed"&&s.deps.every(id=>done.has(id)))?.rid||"";
}
export async function queryWork(connection,id,rid,control,services={}){
  const {owner,session}=connection;
  actor(owner,session);
  control.signal.throwIfAborted();
  const row=await (services.read||agentTask)(owner,id);
  control.signal.throwIfAborted();
  if(!rid||row?.id!==id||row.owner!==owner||workLookup(row)!==rid)throw new Error("原任务状态已更新，请打开任务查看。");
  return trackPicture(owner,id,control,"正在查询原单…",progress=>(services.execute||runAgent)(owner,row,
    {...connection,signal:control.signal,queryOnly:true,workLookup:rid,accept:()=>{},display:(_,s)=>progress(s.message)}));
}
