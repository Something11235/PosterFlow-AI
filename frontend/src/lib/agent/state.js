import {checkShotFilm,shotRevision} from "./filmPlan.js";
import {assertGraph,toolFor} from "./catalog.js";
import {publicLink} from "../webReference.js";
import {planGoal,permits,constraints} from "./plan.js";
import {CINEMATIC_PRESET} from "../cinematicPreset.js";
import {singleShotIndex} from "../scopedEdit.js";

export function budgetState(task){
  const inFlight=task.steps.reduce((sum,s)=>sum+(s.dispatched&&!s.receipt&&s.source==="platform"?s.limit:0),0);
  return {spent:task.spent,inFlight,available:task.policy.budget-task.spent-inFlight};
}
export function checkPlan(task){
  assertGraph(task.steps);
  const refs=new Set(task.assets.map(a=>a.id));
  if(task.policy.budget>Math.max(task.settlementBudget||0,constraints(task.goal,{budget:(task.policy.budget/10000).toFixed(4)}).budget))
    throw new Error("授权总额超过要求中的上限。请修改要求或调低预算。");
  if(task.spent>task.policy.budget)throw new Error("授权总额不能低于已结算的费用。");
  if(task.questions?.length)throw new Error(task.questions.join(" "));
  if(!Number.isSafeInteger(task.spent)||task.spent<0||!Number.isSafeInteger(task.policy.budget)||task.policy.budget<0)
    throw new Error("积分授权无效。");
  for(const s of task.steps){
    if(s.status==="done")continue;
    const t=toolFor(s.tool);
    if(!permits(task.policy,s.tool))throw new Error("这一步超出本次授权。");
    if(s.refs.some(id=>!refs.has(id)))throw new Error("发现本次未选择的附件。");
    if(t.paid&&(!s.model||s.source==="platform"&&!s.limit))throw new Error("请为「"+s.label+"」确认可用模型与本步最高费用。");
    if(["chat","ppt","canvasAI"].includes(t.runner)&&s.source==="platform"&&(s.limit<100||s.limit>1000000))throw new Error("文本步骤上限为 0.01 至 100 积分。");
    if(["adapt","inspo","dub","personalVoice","soundReference"].includes(s.tool)&&!s.params.rights)throw new Error("请核对「"+s.label+"」的使用授权。");
    if(s.tool==="personalVoice"&&!/^[0-9a-f]{64}$/.test(s.params.voiceGrant||""))throw new Error("请先选择本次获准使用的个人音色。");
    if(s.tool==="speech"&&!s.params.voice)throw new Error("请指定可用的系统朗读音色。");
    if((["ppt","canvasAI","tts"].includes(t.runner)||["sceneAI","gameAI","pageAI"].includes(s.tool))&&s.source!=="platform")throw new Error("本步骤仅支持平台服务。");
    if(s.source==="own_key"&&(!task.policy.allowCustom||s.limit))throw new Error("本次尚未允许开通自带 Key 服务。");
    if((s.source==="public"||s.tool==="search")&&!task.policy.allowWeb)throw new Error("请先确认允许读取列出的公开网址。");
    if(s.tool==="web")publicLink(s.params.url||"");
    if(s.tool==="search"&&!s.params.query?.trim())throw new Error("请先核对要发送的检索词。");
    if(t.paid&&(s.refs.length||s.deps.length)&&!s.allowUpload)throw new Error("请核对并勾选允许发送给「"+s.label+"」的文件。");
    if(t.paid&&task.assets.filter(a=>s.refs.includes(a.id)).reduce((n,a)=>n+a.size,0)>t.maxBytes)throw new Error("模型输入最多 30 MB，请在本机压缩。");
    const types=new Set([...task.assets.filter(a=>s.refs.includes(a.id)).map(a=>a.kind),
      ...task.steps.filter(dep=>s.deps.includes(dep.id)).flatMap(dep=>toolFor(dep.tool).outputs)]);
    const require=(kind,label)=>{if(!types.has(kind))throw new Error("「"+s.label+"」需要"+label+"，请补充资料。");};
    if(["crop","join","slice","watermark","reference","inpaint","animate","ends","describe","photoSound","canvasAnalysis"].includes(s.tool))require("image","图片");
    if(s.tool==="pickImage"&&!types.has("frame"))require("image","图片或尾帧");
    if(s.tool==="ends"&&s.refs.filter(id=>task.assets.some(a=>a.id===id&&a.kind==="image")).length!==2)
      throw new Error("首尾帧需要按顺序选择两张图片。");
    if(s.tool==="videoReference"&&!["video","image","audio","document"].some(kind=>types.has(kind)))
      throw new Error("请选择参考素材。");
    if(s.tool==="draft"||s.tool==="videoEdit"||s.tool==="extend"){
      if(s.refs.some(id=>task.assets.find(a=>a.id===id)?.kind==="document"))throw new Error("该操作不支持文档素材。");
    }
    if(["finalVideo","continueVideo"].includes(s.tool)){
      const parent=task.steps.find(dep=>dep.id===s.deps[0]);
      if(s.refs.length||s.deps.length!==1||!parent||parent.model!==s.model||parent.source!==s.source||
        (s.tool==="finalVideo"?parent.tool!=="draft":toolFor(parent.tool).runner!=="video"))
        throw new Error("请选择同一模型和计费来源的前置视频步骤。");
    }
    if(s.tool.startsWith("mj")){
      const parent=task.steps.find(dep=>dep.id===s.deps[0]);
      if(s.refs.length||s.deps.length!==1||!parent||toolFor(parent.tool).runner!=="image"||parent.model!==s.model||parent.source!==s.source)
        throw new Error("请选择同一 Midjourney 模型和服务下的原图步骤。");
      if(s.tool!=="mjReroll"&&![1,2,3,4].includes(s.params.index??1))throw new Error("请选择原图的编号。");
    }
    if(s.tool==="inpaint"){
      const values=[0,1,2,3].map(n=>s.params["p"+n]);
      const [x,y,w,h]=values.map(Number);
      if(values.some(v=>!String(v??"").trim()||!Number.isFinite(Number(v)))||x<0||y<0||w<=0||h<=0||x+w>100||y+h>100)
        throw new Error("请核对重绘选区的左、上、宽、高百分数。");
    }
    if(["beats","separate","adapt","inspo","mix","soundReference"].includes(s.tool))require("audio","音频");
    if(["sound","edit","timeline","dub","still","videoEdit","extend"].includes(s.tool)&&!task.assets.some(a=>s.refs.includes(a.id)&&a.kind==="video")&&
      !task.steps.some(dep=>dep.tool!=="inspect"&&s.deps.includes(dep.id)&&toolFor(dep.tool).outputs.includes("video")))
      throw new Error("「"+s.label+"」需要视频，请补充资料。");
    if(["inspect","render","edit","cover","captions","shot","spatial"].includes(s.tool))require("motion","分镜工程");
    if(["poster","copy","outline","slides","document","pdf","table","chart","scene","game","interaction","canvas","publish","role","story"].includes(s.tool))
      require("brief","前置创作资料");
    if(s.tool==="pptPage")require("outline","PPT 智能大纲");
    if(s.tool==="pptEdit")require("deck","前一步制作的可编辑演示稿");
    if(["pptRevise","pptMotion"].includes(s.tool)&&!types.has("document"))require("pptx","原稿 PPTX");
    if(s.tool==="workflow")require("canvas","前置创作画布");
    if(["openStudio","glb","captureStudio","gameSource","godot"].includes(s.tool)&&!s.params.bridgeId){
      const origins=s.refs.filter(id=>task.assets.some(a=>a.id===id&&a.kind==="project")).length+
        task.steps.filter(dep=>s.deps.includes(dep.id)&&toolFor(dep.tool).outputs.includes("html")).length;
      if(origins!==1)throw new Error("请为「"+s.label+"」选择一份交互工程。");
    }
    if(s.tool==="repair"&&!task.steps.some(d=>s.deps.includes(d.id)&&toolFor(d.tool).outputs.includes("html")))
      throw new Error("请选择要检查的 3D 展品、游戏或交互网页。");
    if(["role","dialogue"].includes(s.tool))require("character","明确选用的角色");
    if(["probe","rename","wav","extract","recipe","library","revise"].includes(s.tool)&&!s.refs.length)throw new Error("请先添加「"+s.label+"」所需的文件。");
  }
  checkShotFilm(task);
}
export function approveAmount(task,item){
  if(!Number.isSafeInteger(item.approval)||item.approval<=item.limit||!item.dispatched||item.receipt||task.status==="running")
    throw new Error("请先停止派发并核对原始回执。");
  const {spent,inFlight}=budgetState(task);
  const budget=Math.max(task.policy.budget,spent+inFlight-item.limit+item.approval);
  const summary="原单补授权　"+item.label+"，本步 "+item.approval/10000+" 积分，任务上限 "+budget/10000+" 积分";
  return {budget,summary,event:{action:"approve",units:item.approval,budget,id:item.id},
    task:updateStep({...task,error:"",policy:{...task.policy,budget},settlementBudget:budget,
      events:[...task.events,{text:summary,at:Date.now()}].slice(-60)},item.id,{limit:item.approval,approval:0,error:""})};
}
export function editVersion(task,patch){
  if(task.status==="running"||task.steps.some(s=>s.dispatched&&!s.receipt))
    throw new Error("请先停止派发并核对在途的原单。");
  const steps=task.steps.map(s=>{
    const item=s.status!=="done"&&s.dispatched?clearStep(s):s;
    return item.id===patch?.id?{...item,locked:!item.locked}:item;
  });
  return newRevision(task,patch?(patch.locked?"解锁":"锁定")+"「"+patch.label+"」":"重新核对方案和授权",steps);
}
export function reserve(task,step){
  if(step.dispatched||step.status==="done")throw new Error("原请求已经受理，请查询原单。");
  if(step.source==="platform"&&step.limit>budgetState(task).available)throw new Error("剩余授权不足，已保留完成的部分。请调整预算或移除这一步。");
}
export function updateStep(task,id,changes){
  return {...task,steps:task.steps.map(s=>s.id===id?{...s,...changes}:s)};
}
export function settle(task,rid,receipt){
  const step=task.steps.find(s=>s.rid===rid);
  if(!step?.dispatched||step.receipt)return task;
  if(!Number.isSafeInteger(receipt.units)||receipt.units<0||receipt.units>step.limit||receipt.rid!==rid)
    throw new Error("结算与授权不一致，请先核对原账单。");
  return updateStep({...task,spent:task.spent+receipt.units},step.id,{receipt});
}
export function clearStep(step){
  const {id,tool,toolVersion,params,deps,refs,label,reason,source,limit,model,note,locked}=step;
  const reset=tool==="personalVoice"?{...params,rights:false,voiceGrant:""}:
    params.rights?{...params,rights:false}:params;
  return {...{id,tool,toolVersion,params:reset,deps,refs,label,reason,source,limit,model,note,locked},
    rid:crypto.randomUUID(),status:"ready",outputs:[]};
}
const newRevision=(task,note,steps)=>({...task,steps,parent:task.version,version:task.version+1,status:"ready",approved:false,
  error:"",events:[...task.events,{text:note,at:Date.now()}].slice(-60)});

export function revise(task,instruction="",redo){
  if(task.steps.some(s=>s.dispatched&&!s.receipt))throw new Error("有未结算的原单。请先核对，避免重复派发。");
  if(!instruction.trim()&&!redo)throw new Error("请写下修改要求。");
  if(task.status==="running")throw new Error("请暂停后再调整。");
  const targets=new Set(),patches=new Map();
  if(redo){
    if(!task.steps.some(s=>s.id===redo))throw new Error("找不到该步骤。");
    targets.add(redo);
  }else{
    const index=singleShotIndex(instruction);
    if(index!==null&&task.steps.some(s=>s.params.filmCount)){
      const step=shotRevision(task.steps,index,instruction);
      targets.add(step.id);
      patches.set(step.id,step.params);
    }else if(index!==null){
      const story=task.steps.findLast(s=>["story","shot","spatial"].includes(s.tool)&&s.outputs.some(f=>f.kind==="motion"));
      if(!story?.outputs?.length)throw new Error("请先完成可编辑分镜。");
      const source=story.outputs.find(f=>f.kind==="motion");
      if(!source)throw new Error("没有可修改的分镜工程。");
      targets.add(story.id);
      patches.set(story.id,{...story.params,previous:source,edit:instruction});
    }else if(/竖版|横版|方版|16:9|9:16|1:1/.test(instruction)){
      const ratio=/竖版|9:16/.test(instruction)?"9:16":/方版|1:1/.test(instruction)?"1:1":"16:9";
      const video=task.steps.find(s=>["render","edit","timeline"].includes(s.tool)&&s.params.ratio!==ratio);
      if(!video)throw new Error("请确认需要改版的成片。");
      if(task.steps.some(s=>s.tool===video.tool&&s.params.ratio===ratio&&s.status==="done"))throw new Error("已有该画幅的成片，可直接在作品中打开。");
      targets.add(video.id);patches.set(video.id,{...video.params,ratio});
    }else if(/再(出|加|做|来)|追加|另外|同一?品牌|还要/.test(instruction)){
      const extra=planGoal(instruction,task.assets,{budget:"0"});
      const shared=new Map(),additions=[];
      for(const step of extra.steps){
        const original=task.steps.find(s=>s.tool===step.tool&&s.status==="done");
        if(original&&["extract","library","recipe","brief","copy","beats"].includes(step.tool)){
          shared.set(step.id,original.id);continue;
        }
        if(!permits(task.policy,step.tool))throw new Error("新增要求超出本次范围，请新建任务并核对授权。");
        additions.push({...step,deps:step.deps.map(id=>shared.get(id)||id)});
      }
      const steps=task.steps.concat(additions);
      assertGraph(steps);
      return newRevision(task,instruction,steps);
    }else{
      for(const s of task.steps){
        if((s.tool==="poster"&&/海报/.test(instruction))||(s.tool==="slides"&&/PPT|演示/i.test(instruction))||
          (s.tool==="game"&&/游戏/.test(instruction))||(s.tool==="scene"&&/展品|3D/i.test(instruction))||
          (s.tool==="brief"&&/文案|主张|标语|品牌/.test(instruction)))targets.add(s.id);
      }
      if(!targets.size)throw new Error("请指定要修改的镜头或作品，也可展开对应步骤选择重做。");
    }
  }
  const direct=new Set(targets);
  const steps=task.steps.map(s=>{
    if(!targets.has(s.id)&&!s.deps.some(id=>targets.has(id)))return s;
    if(s.locked){
      if(s.params.filmCount&&!direct.has(s.id))throw new Error("改动会影响已锁定的「"+s.label+"」，请先解锁。");
      if(direct.has(s.id))throw new Error("已锁定「"+s.label+"」，请先解锁。");
      if(s.status==="done")return s;
      throw new Error("这项改动会影响已锁定的后续步骤。");
    }
    targets.add(s.id);
    const updated=clearStep(s);
    const params={...(patches.get(s.id)||updated.params)};
    delete params.bridgeId;
    return {...updated,params,
      note:direct.has(s.id)&&instruction?(
        params.filmShot&&["speech","voice","personalVoice"].includes(s.tool)?"":instruction.slice(0,500)):s.note};
  });
  if(steps.some(s=>s.params.filmCount&&s.status!=="done"&&s.dispatched))
    throw new Error("还有其他已派发的镜头未完成。请先核对原单，或点「调整步骤与授权」逐项核对后再执行。");
  return newRevision(task,instruction||"重做已选步骤",steps);
}
export const safeGoal=value=>value.replace(CINEMATIC_PRESET.text,"").trim();
