import {changeStep,constraints} from "./plan.js";
import {toolFor,units} from "./catalog.js";

export const filmSpec=task=>task.steps.find(s=>s.tool==="timeline"&&s.params.filmCount)?.params;
export const filmEditable=(task,step)=>!task.approved&&!task.archiveOnly&&task.status!=="running"&&
  !step.dispatched&&!step.receipt&&!["running","done","unknown"].includes(step.status);
const serviceReady=s=>!!s.model&&(s.source==="own_key"?!!s.params.origin:s.source==="platform"&&s.limit>0)&&
  (s.tool!=="speech"||!!s.params.voice);
const hasInputs=s=>s.deps.length+s.refs.length>0;
export function filmNeeds(step){
  if(step.status==="done"||!toolFor(step.tool).paid)return "";
  if(!serviceReady(step))return "待设置";
  if(step.tool==="personalVoice"&&(!step.params.voiceGrant||!step.params.rights))return "待选音色并授权";
  if(hasInputs(step)&&!step.allowUpload)return "待授权";
  return "";
}

export function filmBudget(task){
  const pending=task.steps.filter(s=>s.source==="platform"&&s.status!=="done"&&!s.receipt);
  const total=task.spent+pending.reduce((sum,s)=>sum+s.limit,0);
  const missing=pending.filter(s=>!s.limit).length;
  const canSet=!task.approved&&!task.archiveOnly&&task.status!=="running"&&!missing&&total>task.policy.budget&&
    total<=units("9999999.9999")&&total<=Math.max(task.settlementBudget||0,constraints(task.goal,{budget:(total/10000).toFixed(4)}).budget);
  return {total,missing,canSet};
}

function servicePatch(source,target){
  const params={...target.params};
  for(const key of ["origin","version","settings",...(source.tool==="speech"?["voice","speed"]:[])]){
    if(source.params[key]===undefined)delete params[key];
    else params[key]=key==="settings"?{...source.params[key]}:source.params[key];
  }
  const patch={};
  if(target.limit!==source.limit)patch.limit=source.limit;
  if(target.model!==source.model||target.source!==source.source||JSON.stringify(params)!==JSON.stringify(target.params)){
    if(source.tool==="personalVoice")Object.assign(params,{voiceGrant:"",rights:false});
    Object.assign(patch,{source:source.source,model:source.model,params});
  }
  return Object.keys(patch).length?patch:null;
}

// A service change invalidates dependent inputs. Never reach through a locked or settled step.
export function filmBatch(task,id){
  const source=task.steps.find(s=>s.id===id);
  const empty={targets:[],inputs:[]};
  if(!source?.params.filmShot||!filmSpec(task)||!serviceReady(source)||
    !["generate","reference","animate","speech","voice","personalVoice"].includes(source.tool)||
    task.steps.some(s=>s.dispatched&&!s.receipt||s.status==="running"))return empty;
  const blocked=new Set();
  for(let i=task.steps.length-1;i>=0;i--){
    const s=task.steps[i];
    if(s.locked||!filmEditable(task,s))blocked.add(s.id);
    if(blocked.has(s.id))for(const dep of s.deps)blocked.add(dep);
  }
  if(!filmEditable(task,source)||source.locked)return empty;
  const peers=task.steps.filter(s=>s.tool===source.tool&&s.params.filmShot&&
    s.params.filmCount===source.params.filmCount&&filmEditable(task,s)&&!s.locked);
  const targets=peers.filter(s=>s.id!==id&&!blocked.has(s.id)&&
    (!s.params.requestedModel||s.params.requestedModel===source.model)&&servicePatch(source,s));
  const inputs=source.tool==="personalVoice"?[]:peers.filter(s=>hasInputs(s)&&serviceReady(s)&&
    s.source===source.source&&s.model===source.model&&s.params.origin===source.params.origin);
  return {targets,inputs};
}

export function syncFilmService(task,id){
  const {targets}=filmBatch(task,id);
  const source=task.steps.find(s=>s.id===id);
  return targets.reduce((next,target)=>changeStep(next,target.id,servicePatch(source,target)),task);
}

export function setFilmInputs(task,id,allowUpload){
  const {inputs}=filmBatch(task,id);
  if(inputs.length<2||typeof allowUpload!=="boolean")return task;
  return inputs.reduce((next,s)=>changeStep(next,s.id,{allowUpload}),task);
}
