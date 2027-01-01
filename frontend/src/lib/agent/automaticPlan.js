import {prepareAccess,filmRequest,enforceIntent} from "./autoAccess.js";
import {serviceConfig} from "./serviceChoices.js";
import {checkPlan} from "./state.js";
import {unitLabel} from "./catalog.js";
import {readOutput} from "./store.js";
import {directionLocks,parseDirection} from "./filmDirection.js";

const memoize=load=>{
  const pending=new Map();
  return (key,pricing)=>{
    if(!pending.has(key))pending.set(key,Promise.resolve(load(key,pricing)));
    return pending.get(key);
  };
};

// A short list of viable formats is safer than asking the model to guess the
// provider's supported clip lengths. All candidates share the same config reads.
export async function prepareLaunch(args,load=serviceConfig){
  const {goal,assets=[],options={}}=args;
  enforceIntent(goal,options);
  const brief=filmRequest(goal,options,assets);
  if(!brief||options.film&&options.film.mode!=="ai")return prepareAccess(args,load);
  const cap=brief.maxUnits;
  if(cap===0)throw new Error("本次积分上限为 0，不能调用模型制作短片。");
  const config=memoize(load);
  const locks=directionLocks(goal,assets);
  // Do not let the director choose an unavailable optional voice after the
  // writing request has been paid. An explicit voice must still be honoured.
  if(locks.voice==null){
    const audio=await config("tts",args.context?.videoPricing).catch(()=>null);
    if(!audio?.tts_configured||!audio.tts_voices?.some(v=>v.id))locks.voice=false;
  }
  const ratios=brief.ratioPinned?[brief.ratio]:["16:9","9:16"];
  const counts=brief.countPinned?[brief.count]:Array.from({length:10},(_,i)=>i+1);
  const menu=[];
  let first,issue,blocked;
  for(const count of counts){
    const per=brief.fixed[0];
    const choices=brief.requestedSeconds?[brief.seconds]:per?[per*count]:[5,8,6,10,4,12].map(n=>n*count);
    for(const ratio of ratios){
      let valid=0;
      for(const seconds of choices){
        if(seconds>120||seconds<5||count>10)continue;
        if(args.signal?.aborted)args.signal.throwIfAborted();
        const film={count,seconds,ratio,voice:false,captions:false,music:false,effects:false,...locks};
        try{
          const {task}=await prepareAccess({...args,options:{...options,film}},config);
          first??=task;
          menu.push([count,seconds,ratio]);
          if(++valid===2)break;
        }catch(e){
          issue??=e;
          if(/积分|预算/.test(e.message))blocked??=e;
        }
      }
    }
  }
  if(!first)throw blocked||issue||new Error("没有可用的镜头组合。请核对时长（5～120 秒）和镜头数（1～10 镜）。");
  const index=first.steps.findIndex(s=>s.tool==="split");
  const script=first.steps[index];
  if(!script||script.source!=="platform"||first.steps.slice(0,index).some(s=>s.source!=="local"))
    throw new Error("本次需要先核对其他操作，请切回「请求批准」。");
  script.params={direction:{menu,locks,cap}};
  script.label="AI 决定制作参数并编写分镜";
  script.reason="结合创作要求和可用模型安排镜头、时长、画幅、配音、字幕、配乐与音效。";
  first.steps=first.steps.slice(0,index+1);
  first.policy.budget=script.limit;
  checkPlan(first);
  return {task:first,total:script.limit};
}

export function pendingDirection(task){
  return task.status==="completed"&&!task.archiveOnly&&task.steps.at(-1)?.tool==="split"&&
    !!task.steps.at(-1).params.direction;
}

// Use a new version of the SAME job. The server verifies the prior receipt,
// immutable parameters, dependency IDs and file hashes before accepting it.
export async function applyDirection(task,data,context,load=serviceConfig){
  const script=task.steps.at(-1);
  if(!pendingDirection(task)||script.receipt?.status!=="completed"||task.steps.some(s=>s.status!=="done"))
    throw new Error("请先核对原分镜任务的回执。");
  const {direction:policy}=script.params;
  const {direction:film}=parseDirection(data,policy);
  const options={film,budget:policy.cap==null?"":unitLabel(policy.cap)};
  const {task:planned}=await prepareAccess({goal:task.goal,assets:task.assets,context,options,chatModel:script.model},load);
  const prefix=planned.steps.slice(0,task.steps.length);
  if(prefix.length!==task.steps.length||task.steps.some((s,i)=>s.tool!==prefix[i].tool||s.source!==prefix[i].source||
    s.model!==prefix[i].model||s.refs.join()!==prefix[i].refs.join()))
    throw new Error("当前方案与最初的资料或模型不一致，请重新核对。");
  const ids=new Map(prefix.map((s,i)=>[s.id,task.steps[i].id]));
  const after=planned.steps.slice(prefix.length).map(s=>({...s,deps:s.deps.map(id=>ids.get(id)||id)}));
  const budget=task.spent+after.reduce((sum,s)=>sum+s.limit,0);
  if(policy.cap!=null&&budget>policy.cap)throw new Error("已完成分镜，后续生成将超过本次积分上限，未提交媒体任务。");
  const next={...task,version:task.version+1,parent:task.version,status:"ready",approved:false,
    policy:{...task.policy,budget},steps:[...task.steps,...after],error:"",syncError:""};
  checkPlan(next);
  return next;
}

export async function expandDirection(owner,task,context){
  const step=task.steps.at(-1),file=step?.outputs.find(o=>o.kind==="shots");
  if(!file||file.stepId!==step.id||file.taskId!==task.id)throw new Error("本次分镜文件不可用。");
  const data=JSON.parse(await (await readOutput(owner,file,true)).text());
  return applyDirection(task,data,context);
}
