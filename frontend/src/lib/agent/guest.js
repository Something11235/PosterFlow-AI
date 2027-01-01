import {agentTask,addInput,readInput} from "./store.js";
import {digest} from "../motion/store.js";
import {assertGraph,toolFor} from "./catalog.js";
import {requestedModel} from "./modelIntent.js";
import {createStep} from "./plan.js";

const key="posterflow.agent.login-intent";
export function rememberGuest(row){
  if(row.owner!=="guest"||row.approved||row.archiveOnly)throw new Error("请先在访客模式确认待制作方案。");
  sessionStorage.setItem(key,JSON.stringify({id:row.id,revision:row.revision,count:row.assets.length,until:Date.now()+900000}));
}
export function guestIntent(id){
  try{
    const current=JSON.parse(sessionStorage.getItem(key));
    return current?.id===id&&Date.now()<current.until?current:null;
  }catch{return null;}
}
export const forgetGuest=()=>sessionStorage.removeItem(key);

// Invoked by a second, explicit confirmation from a signed-in user. The original
// remains in the guest partition. Never copy service configuration or approvals.
export async function copyGuestPlan(owner,intent){
  if(!owner||owner==="guest"||guestIntent(intent.id)?.revision!==intent.revision)
    throw new Error("登录等待已过期，请重新打开原访客方案。");
  const prev=await agentTask("guest",intent.id);
  if(!prev||prev.revision!==intent.revision||prev.approved||prev.archiveOnly||prev.assets.length!==intent.count)
    throw new Error("原访客方案已变化。请先核对原方案。");
  const assets=[],mapping=new Map();
  for(const meta of prev.assets){
    const file=await readInput("guest",meta);
    if(await digest(file)!==meta.hash)throw new Error("访客附件已变化。请重新选择原件。");
    const copy=await addInput(owner,file,{origin:"访客方案",kind:meta.kind});
    assets.push(copy);mapping.set(meta.id,copy.id);
  }
  const steps=prev.steps.map(s=>{
    const params={...s.params};
    for(const key of ["bridgeId","previous","origin","rights","voice","voiceGrant","voicePage","settings","version","speaker","authorization"])delete params[key];
    const next=createStep(s.tool,params,s.deps.map(id=>mapping.get(id)),s.refs.map(id=>mapping.get(id)),s.reason);
    // Restore only a public name explicitly present in the goal, with no
    // provider configuration, spending limit or permission from the guest.
    if(params.requestedModel){
      const choice=requestedModel(prev.goal,toolFor(s.tool).runner,params.filmShot,params.filmCount);
      if(choice?.model===params.requestedModel)next.model=choice.model;
    }
    mapping.set(s.id,next.id);
    return {...next,note:s.note,locked:s.locked&&toolFor(s.tool).local};
  });
  assertGraph(steps);
  return {id:crypto.randomUUID(),version:1,parent:null,title:prev.title,goal:prev.goal,
    policy:{...prev.policy,allowWeb:false,allowCustom:false,budget:0},steps,assets,questions:prev.questions||[],
    approved:false,spent:0,status:"ready",events:[],archiveNote:"已复制访客方案。请重新选择服务、核对资料与授权。本机原件已保留。"};
}
