import sha from "js-sha256";
import {toolFor} from "./catalog.js";

function binding(task,s){
  if(toolFor(s.tool).local)return "";
  // Only this commitment goes to the checkpoint. Never transmit the original brief
  // or private endpoint as part of a task list.
  const canonical=(_,value)=>!value||typeof value!=="object"||Array.isArray(value)?value:
    Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]]));
  return sha.sha256(JSON.stringify({goal:task.goal,params:s.params,note:s.note},canonical));
}
export function manifest(task){
  return {id:task.id,version:task.version,policy:task.policy,status:task.status,
    assets:task.assets.map(({id,kind,hash,size})=>({id,kind,hash,size})),
    steps:task.steps.map(s=>({id:s.id,tool:s.tool,version:s.toolVersion,
      ...s.tool==="personalVoice"&&{voiceGrant:s.params.rights?s.params.voiceGrant:""},binding:binding(task,s),deps:s.deps,refs:s.refs,
      source:s.source,limit:s.limit,model:s.model||"",rid:s.rid,locked:s.locked,allowUpload:!!s.allowUpload,
      status:s.status,outputs:s.outputs.map(({id,kind,hash,size})=>({id,kind,hash,size}))}))};
}
export async function agentRequest(headers,path="",data){
  const response=await fetch("/api/agent/tasks"+path,{method:data?"POST":"GET",
    headers:{...headers,...data&&{"Content-Type":"application/json"}},credentials:"include",cache:"no-store",
    body:data?JSON.stringify(data):undefined});
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.success)throw Object.assign(new Error(result.error||"无法核对服务端进度，请稍后重试。"),{code:result.code});
  return result;
}
export async function mergeRemote(headers,local){
  const {tasks}=await agentRequest(headers);
  const ids=new Set(local.map(r=>r.id));
  return [...local,...tasks.filter(task=>!ids.has(task.id)).map(r=>({...r,remote:true,title:"服务端任务 · "+r.id.slice(-6)}))]
    .sort((a,b)=>b.updatedAt-a.updatedAt);
}
export function recoverProgress(task,remote,event){
  if(remote.id!==task.id||remote.version!==task.version||!Number.isSafeInteger(remote.spent)||remote.spent<task.spent)
    throw new Error("服务器进度和当前任务不一致，请重新打开原任务。");
  const steps=task.steps.map(local=>{
    const item=remote.steps.find(s=>s.id===local.id&&s.rid===local.rid);
    if(!item)throw new Error("原请求号不匹配，请重新打开任务。");
    if(item.receipt&&(item.receipt.rid!==local.rid||!Number.isSafeInteger(item.receipt.units)||item.receipt.units<0||item.receipt.units>local.limit))
      throw new Error("原始账单与本次授权不一致，请先核对。");
    if(item.state==="done"){
      if(local.status!=="done"||item.outputs.length!==local.outputs.length||
         item.outputs.some(o=>!local.outputs.some(f=>o.hash===f.hash&&o.id===f.id)))
        throw Object.assign(new Error("这一步已在其他窗口保存。请重新打开最新任务或导入对应工程包。"),{code:"AGENT_NEWER"});
    }
    if(!toolFor(local.tool).paid)return local;
    if(item.approval&&(!Number.isSafeInteger(item.approval)||!item.sent||item.receipt||item.approval<=local.limit))
      throw new Error("无法核对原单的追加费用。");
    const waiting=item.sent||item.reserved>0||item.state==="running";
    const denied=event.action==="interrupt"&&!item.sent;
    const status=item.receipt?.status==="failed"?"failed":denied&&local.status==="unknown"?"paused":local.status;
    return {...local,status,approval:item.approval||0,sent:item.sent,dispatched:waiting&&!denied,receipt:item.receipt||null,
      ...(denied&&local.status==="unknown"&&{error:"服务未受理，请核对参数和账户后继续。"})};
  });
  return {...task,steps,spent:remote.spent,remoteRevision:remote.revision};
}
export function mirror({owner,session,authHeaders}){
  return {async sync(task,event){
    if(owner==="guest"){
      if(task.steps.some(s=>!toolFor(s.tool).local&&s.source!=="public"))throw new Error("使用模型前请登录并重新核对本次授权。");
      return task;
    }
    if(!session?.user?.id||session.user.id!==owner)throw new Error("当前账号已改变，请重新登录原账号。");
    const step=event.id&&task.steps.find(s=>s.id===event.id);
    const body={action:event.action,version:task.version,...step&&{id:step.id,rid:step.rid}};
    const plan=manifest(task);
    if(event.action==="authorize")body.plan=plan;
    if(event.action==="approve")Object.assign(body,{units:event.units,budget:event.budget});
    if(event.action==="complete")body.outputs=plan.steps.find(s=>s.id===step.id).outputs;
    if(event.action==="finish")body.status=task.status;
    if(event.action==="interrupt")body.status=step.status;
    const post=async e=>(await agentRequest(authHeaders,"/"+task.id,e)).task;
    let remote=await post(body);
    if(event.action==="authorize"){
      // A tab can close between committing an output locally and receiving the acknowledgement.
      for(const item of plan.steps){
        const host=remote.steps.find(s=>s.id===item.id&&s.rid===item.rid);
        if(host&&item.status==="done"&&host.state!=="done"){
          remote=await post({action:"complete",id:item.id,rid:item.rid,version:task.version,outputs:item.outputs});
        }
      }
    }
    return recoverProgress(task,remote,event);
  }};
}
