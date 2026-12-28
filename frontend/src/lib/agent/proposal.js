import {tools,toolFor,assertGraph} from "./catalog.js";
import {appendTool,permits} from "./plan.js";

const permittedSteps=policy=>Object.values(tools).filter(t=>
  permits(policy,t.id)&&!["plan","publish","web","library","role","recipe","extract"].includes(t.id));
export function proposalHint(policy){
  return '只提出 1–8 步创作建议。不要执行或声称执行。只返回 JSON {"steps":[{"tool":"工具ID","reason":"一句理由"}]}。'+
    '不可指定文件、参数、模型、费用、引用、授权、网址或命令。允许的工具如下。\n'+
    permittedSteps(policy).map(t=>t.id+" "+t.name).join("\n");
}
export function structuredText(reply){
  const raw=reply.trim().replace(/^```(?:json)?\s*/i,"").replace(/\s*```$/,"");
  try{return JSON.parse(raw);}catch{throw new Error("回复不符合约定的 JSON 格式，未继续调用其他工具。");}
}
export function parseProposal(value,policy){
  const allowed=new Set(permittedSteps(policy).map(t=>t.id));
  if(!Array.isArray(value?.steps)||Object.keys(value).length!==1||!value.steps.length||value.steps.length>8)
    throw new Error("模型方案未通过检查，请展开本步核对。");
  return {steps:value.steps.map(row=>{
    if(!allowed.has(row?.tool)||Object.keys(row).length!==2||typeof row.reason!=="string"||
        row.reason.length>180||!row.reason.trim())throw new Error("方案含未授权的操作或参数，不会执行。");
    return {tool:row.tool,reason:row.reason.trim()};
  })};
}
export function acceptProposal(task,proposal,indices){
  const steps=parseProposal(proposal,task.policy).steps.filter((_,i)=>indices.includes(i));
  if(!steps.length||task.status!=="completed")throw new Error("请在本次交付完成后选择建议。");
  let next=task;
  for(const s of steps){
    next=appendTool(next,s.tool);
    const step=next.steps.at(-1);
    step.reason="AI 建议 · "+s.reason;
    if(toolFor(step.tool).paid)step.refs=[];
  }
  assertGraph(next.steps);
  return {...next,approved:false,status:"ready",parent:task.version,version:task.version+1,error:"",
    events:[...task.events,{text:"采用建议　"+steps.map(s=>toolFor(s.tool).name).join("、"),at:Date.now()}].slice(-60)};
}

export function parseShots(value){
  if(!Array.isArray(value?.shots)||value.shots.length<1||value.shots.length>24)
    throw new Error("未收到 1 至 24 个有效分镜。");
  return {shots:value.shots.map(s=>{
    if(["title","description","camera"].some(k=>typeof s?.[k]!=="string"||!s[k].trim()||s[k].length>600))
      throw new Error("镜头缺少标题、画面或运镜。");
    return {title:s.title.trim().slice(0,60),description:s.description.trim(),camera:s.camera.trim()};
  })};
}
