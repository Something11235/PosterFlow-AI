import {pausedModelMessage} from "../modelBadges.js";
import {toolFor,unitLabel,UNITS} from "./catalog.js";
import {scopeFlags,constraints,permits} from "./plan.js";
import {checkPlan} from "./state.js";
import {prepareLaunch} from "./automaticPlan.js";
import {serviceConfig,serviceModels,pricePreview,checkMediaPlan} from "./serviceChoices.js";
import {requestedModel} from "./modelIntent.js";
import {requiresRights,workLabels} from "./workIntent.js";
import {workGraph} from "./workGraph.js";
import {audioFields,musicFields} from "./workSound.js";
import {videoSettings} from "./workVideo.js";

const tokens=new Set(["chat","canvasAI","ppt"]);
const modelTitles={video:"视频模型",music:"音乐模型",chat:"创作模型",tts:"朗读模型",audio:"音频模型",ppt:"文稿模型",image:"图片模型",canvasAI:"画布模型"};
const clean=options=>options.map(({value,label})=>({value,label:label||value}));
const capText=n=>unitLabel(n)+" 积分";
const safe=s=>!s.receipt&&!s.dispatched&&!s.approval&&s.status==="ready"&&["local","platform"].includes(s.source);
const issue=(message,kind,values)=>Object.assign(new Error(message),{choice:{kind,values}});
const modelField=(runner,model,list)=>({title:modelTitles[runner]||"制作模型",kind:"model",current:model,values:clean(list)});

function choose(item,task,scope,config,values,chatModel){
  const {runner}=toolFor(item.tool);
  const available=serviceModels(item,scope,null,config,task).filter(v=>v.value&&v.available!==false&&!v.disabled&&
    !config?.models?.some(m=>m.id===v.value&&m.available===false)&&!pausedModelMessage(v.value,"platform",scope.modelHealth));
  const explicit=requestedModel(task.goal,runner,null,undefined,true);
  const named=runner==="music"?(/flow\s*music/i.test(task.goal)?"flowmusic":/suno/i.test(task.goal)?"suno":""):"";
  const wanted=values.model||item.model||explicit?.model||named;
  const choices=available.filter(o=>!explicit?.exclude?.includes(o.value));
  if(!choices.length)throw new Error("当前没有支持这些素材的「"+item.label+"」模型，请核对附件或换一种做法。");
  const preferred=wanted||(runner==="chat"?chatModel:"")||config.default_model;
  const picked=choices.find(o=>o.value===preferred)||(!wanted&&choices[0]);
  if(!picked||explicit?.error&&!values.model)
    throw issue(explicit?.error||"原模型不支持这次制作。选一款可用模型继续。","model",clean(choices));
  item.model=picked.value;
  return {field:modelField(runner,picked.value,choices),label:picked.label||picked.value};
}

export function orderFingerprint(task){
  const index=new Map(task.steps.map((s,i)=>[s.id,i]));
  return JSON.stringify([task.goal,task.policy,task.assets.map(a=>[a.id,a.hash,a.kind,a.size,a.duration_ms]),
    task.steps.map(s=>[s.tool,s.toolVersion,s.source,s.model,s.params,s.limit,s.refs,s.deps.map(id=>index.get(id)),s.allowUpload])]);
}

function finish(task,job,fields,labels,cost,rights){
  const sensitive=task.steps.filter(s=>requiresRights(s.tool));
  const untrusted=task.steps.some(s=>!safe(s));
  if(untrusted||task.policy.allowCustom||task.policy.allowWeb||task.approved||task.status!=="ready"||task.spent)
    throw new Error("本次只支持平台服务和本机制作。联网和外部服务请单独核对。");
  if(sensitive.length!==Number(!!rights))throw new Error("请分开确认涉及原声音频或个人音色的步骤。");
  // Rights are granted by a fresh user gesture, never by the model or a restored draft.
  checkPlan(sensitive.length?{...task,steps:task.steps.map(s=>requiresRights(s.tool)?{...s,params:{...s.params,rights:true}}:s)}:task);
  const summary=[...new Set(labels)].filter(Boolean);
  const title=workLabels[job.kind];
  const details=fields.filter(f=>["resolution","duration","ratio","instrumental","pages","voice","speed"].includes(f.kind))
    .map(f=>f.values.find(v=>String(v.value??v)===String(f.current))?.label||String(f.current));
  const label=[...summary,...details].filter(Boolean).join(" · ")||title;
  const uploaded=new Set(),visited=new Set();
  function trace(s){
    if(!s||visited.has(s.id))return;
    visited.add(s.id);
    s.refs.forEach(id=>uploaded.add(id));
    s.deps.forEach(id=>trace(task.steps.find(p=>p.id===id)));
  }
  task.steps.filter(s=>s.allowUpload).forEach(trace);
  const uses=task.assets.filter(a=>uploaded.has(a.id)).map(a=>a.name);
  return {task,job,fields,rights,quoteKey:orderFingerprint(task),
    outputs:[...new Set(task.steps.flatMap(s=>toolFor(s.tool).outputs))],
    summary:{title,label,cost,uses,rights,steps:task.steps.map(s=>s.label),kind:job.kind}};
}

export async function prepareWork(job,{assets=[],options={},context={},signal,chatModel},services={}){
  const {goal,kind,values={}}=job;
  if(!Object.hasOwn(workLabels,kind)||!goal?.trim()||goal.length>6000)throw new Error("请核对任务类型和制作要求。");
  signal?.throwIfAborted();
  const load=services.config||serviceConfig;
  const scope={...context,billingMode:"platform",videoConnection:{mode:"platform"}};
  const cap=constraints(goal,options,null).budget;
  const flags=scopeFlags(goal,options);
  if(flags.onlyPlan)throw new Error("这次只讨论方案，未提交制作。");
  if(kind==="film"){
    const {task,total}=await prepareLaunch({goal,assets,options:{...options,allowCustom:false},context:scope,signal,chatModel},load);
    const directed=!!task.steps.at(-1).params.direction;
    return finish(task,job,[],[directed?"先设计分镜":"逐镜生图、视频与合成"],
      (directed?"本次只授权分镜，按用量结算，最高 ":"本次上限 ")+capText(total),false);
  }
  const task=workGraph(job,assets,{...options,allowCustom:false,allowWeb:false},scope);
  const configs=new Map();
  const paid=task.steps.filter(s=>toolFor(s.tool).paid);
  const rights=paid.some(s=>requiresRights(s.tool));
  const fields=[],labels=[],metered=[];
  let total=0,estimate=0;
  for(const step of task.steps){
    const {runner,paid:billable}=toolFor(step.tool);
    if(!safe(step)||!permits(task.policy,step.tool))throw new Error("这项操作超出本次制作偏好，未提交。请核对素材、授权和积分上限。");
    if(!billable)continue;
    if(cap===0)throw new Error("当前积分上限为 0，未调用模型。可调整上限，或改用本机功能。");
    if(!configs.has(runner))configs.set(runner,await load(runner,context.videoPricing)||{});
    const config=configs.get(runner);
    signal?.throwIfAborted();
    const modelKey=paid.length===1?"model":runner==="image"?"image":"model-"+step.tool;
    let selection;
    try{selection=choose(step,task,scope,config,{model:values[modelKey]},chatModel);}
    catch(e){
      if(e.choice?.kind==="model")e.choice.kind=modelKey;
      throw e;
    }
    const {label,field}=selection;
    labels.push(label);
    if(!fields.some(f=>f.kind===modelKey))fields.push({...field,kind:modelKey,
      title:paid.length>1&&runner==="chat"?step.label+"模型":field.title});
    if(step.refs.length||step.deps.length)step.allowUpload=true;
    let charge;
    if(runner==="video"){
      const video=videoSettings(step,task,scope,values);
      fields.push(...video.fields);
      charge=video.quote.reservedCredits;
      estimate+=Math.round((video.quote.credits||charge)*UNITS);
    }else if(runner==="music"){
      fields.push(...musicFields(step,goal,values));
    }else if(runner==="tts"||runner==="audio"){
      const setup=await audioFields(step,task,values,config,signal,services);
      fields.push(...setup.fields);charge=setup.charge;
    }else if(runner==="ppt"&&step.params.pages){
      fields.push({title:"页数",kind:"pages",current:step.params.pages,
        values:Array.from({length:16},(_,i)=>({value:i+1,label:(i+1)+" 页"}))});
    }
    const quote=pricePreview(step,task,scope,config);
    if(quote.error)throw new Error(quote.error);
    if(tokens.has(runner)){metered.push(step);continue;}
    step.limit=Math.round((charge??quote.charge)*UNITS);
    if(!Number.isSafeInteger(step.limit)||step.limit<=0)throw new Error("暂时无法核对制作费用，没有提交。");
    total+=step.limit;
    if(runner!=="video")estimate+=step.limit;
  }
  for(const [i,step] of metered.entries()){
    const limit=cap==null?100*UNITS:Math.floor((cap-total)/(metered.length-i));
    step.limit=Math.max(100,Math.min(100*UNITS,limit));
    total+=step.limit;
  }
  if(cap!=null&&total>cap)throw new Error("本次需要预留 "+capText(total)+"，超出了你设置的上限，未提交。");
  task.policy.budget=total;
  checkMediaPlan(task,null,scope);
  const cost=metered.length?"按实际用量结算，最高 "+capText(total):
    !total?"本机处理 · 0 积分":estimate!==total?"预计 "+capText(estimate)+" · 预留 "+capText(total):
    ["speech","sound"].includes(kind)?"预留 "+capText(total):capText(total);
  return finish(task,job,fields,labels,cost,rights);
}
