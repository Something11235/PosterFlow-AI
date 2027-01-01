import {toolFor,unitLabel,UNITS} from "./catalog.js";
import {planGoal,constraints,scopeFlags} from "./plan.js";
import {canvasBrief} from "./canvasBrief.js";
import {canvasModels} from "./canvasModels.js";
import {automaticFilm,canvasCommand} from "./creativeSkills.js";
import {serviceConfig,serviceModels,pricePreview,checkMediaPlan,musicVersions} from "./serviceChoices.js";
import {checkPlan} from "./state.js";
import {filmSpec} from "./filmSetup.js";
export {accessTicket,consumeAccess} from "./accessGate.js";

const manual=text=>new Error(text+" 请切回「请求批准」逐步核对。");
const sensitive=new Set(["personalVoice","adapt","inspo","dub","soundReference","publish","web","search","plan"]);
const tokenRunners=new Set(["chat","canvasAI","ppt"]);
const serviceOnly={mode:"platform"};
export function filmRequest(goal,options,assets){
  if(options.film===false){
    if(canvasCommand(goal))throw new Error("自动成片需开启「逐镜制作短片」。只搭画布请选择「请求批准」。");
    return null;
  }
  if(!options.film&&!automaticFilm(goal))return null;
  if(scopeFlags(goal,options).onlyPlan)return null;
  if(options.uploadsOnly||scopeFlags(goal).uploadsOnly)throw manual("只用提供的素材时，不能自动制作分镜图。");
  const brief=canvasBrief({goal,options});
  if(brief.multi||brief.pair||brief.chain||brief.mode==="text"||/首尾帧|文生视频|多图参考|尾帧续|图[一二三四五六七八九十\d]+.{0,5}[首尾]帧/.test(goal))
    throw manual("短片自动制作会先为每镜生图。指定参考顺序、首尾帧或文生视频时请用「搭建画布」。");
  if(brief.ratio&&!["9:16","16:9"].includes(brief.ratio))throw manual("自动成片需横屏或竖屏。");
  if(brief.resolution&& !["720p","1080p"].includes(brief.resolution))throw manual("自动合成支持 720p 和 1080p。要保留 "+brief.resolution+" 清晰度，可用画布单独生成。");
  if(brief.sound===true)throw manual("自动配音的短片默认关闭视频原声。");
  const ratio=brief.ratio||"16:9";
  return {...brief,ratio,ratioPinned:!!brief.ratio,images:assets.filter(f=>f.kind==="image").map(f=>({...f,assetKind:"image"}))};
}

export function enforceIntent(goal,options){
  if(!goal.trim()||/[?？]|怎么|如何|是否|能不能|会不会|是什么|可以吗|吗\s*[！!。]?$|先聊|解释一下|帮我看看|举个例子|如果|假如|建议一下/.test(goal))
    throw manual("请直接写下要制作的作品。提问可用普通对话。");
  if(/(?:先|请|暂时)?(?:别|不|勿|无需|禁止)(?:要|需要|用|会|能)?(?:自动|直接|立即|马上|实际)?(?:执行|扣费|制作|付费|花钱|运行|提交|生成视频)|只(?:要|需|用)?(?:搭|建|做画布|做 workflow)|等我确认|先给我看|先看(?:一下)?方案/i.test(goal))
    throw manual("要求中有限制自动执行的指令。");
  if(options.allowCustom||/自带\s*(?:API|Key)|自定义服务|中转站/i.test(goal))throw manual("完全访问只使用平台积分，不授权自带 Key。");
  if(/发布(?:到|至)|发到广场|上传到|替我发送|帮我发给|删除文件|我的音色|个人音色|克隆音色|联网搜索|搜索资料/.test(goal))
    throw manual("联网、发布、个人音色和本机文件操作需单独授权。");
  if(!/帮我|请|做|生成|创作|制作|导出|写|搭|建|整理|设计|画|给我|拍|剪辑|合成|转成|处理|输出|来一/.test(goal))
    throw manual("请写明要制作的内容。");
}

function mediaSettings(item,shot,runner,brief){
  if(!shot||!["image","video"].includes(runner))return;
  const chosen=shot[runner];
  if(!chosen||item.model&&item.model!==chosen.model)throw manual("无法保留你指定的模型。");
  item.model=chosen.model;
  const keys=runner==="video"?["duration","resolution"]:["size","resolution","aspect_ratio"];
  item.params.settings=Object.fromEntries(keys.filter(k=>chosen.params[k]!=null).map(k=>[k,chosen.params[k]]));
  if(runner==="video"&&brief.requestedSeconds&&!shot.duration)throw manual("无法保留指定片长。");
}

// The ledger requires a finite reservation for this exact plan, even when the user leaves the optional spending limit empty.
// Every charge is still computed by the original provider, adapter and ledger.
function ceiling(runner,preview){
  if(preview.charge>0&&Number.isFinite(preview.charge))return Math.round(preview.charge*UNITS);
  if(tokenRunners.has(runner))return 100*UNITS;
  if(runner==="tts")return UNITS;
  throw manual("当前服务无法给出可核对的费用上限。");
}

export async function prepareAccess({goal,assets=[],options={},context={},chatModel},load=serviceConfig){
  enforceIntent(goal,options);
  const brief=filmRequest(goal,options,assets);
  const opts={...options,allowCustom:false,allowWeb:false,services:{},...brief&&{
    film:{...options.film,count:brief.count,seconds:brief.seconds,ratio:brief.ratio},
    resolution:brief.resolution==="720p"?720:1080,
  }};
  const task=planGoal(goal,assets,opts);
  if(task.questions.length)throw new Error(task.questions.join(" "));
  if(task.steps.some(s=>sensitive.has(s.tool)||!["platform","local"].includes(s.source)))
    throw manual("方案中有需要单独核对权限的步骤。");
  if(brief&&!filmSpec(task))throw manual("没有找到可执行的逐镜短片方案。");
  if(task.steps.at(-1)?.tool==="outline"&&!task.policy.onlyPlan&&!/提纲|大纲|方案/.test(goal))
    throw manual("没有找到与这条要求匹配的制作步骤。");
  const scope={...context,billingMode:"platform",videoConnection:serviceOnly};
  const paid=task.steps.filter(s=>s.source==="platform");
  const runners=[...new Set(paid.map(s=>toolFor(s.tool).runner))];
  const configs=new Map(await Promise.all(runners.map(async name=>[name,await load(name,context.videoPricing)])));
  const shots=brief?canvasModels(brief,scope):[];
  const variable=[];
  let total=0;
  for(const item of paid){
    const runner=toolFor(item.tool).runner,config=configs.get(runner);
    mediaSettings(item,shots[item.params.filmShot-1],runner,brief);
    const models=serviceModels(item,scope,null,config,task);
    const preferred=item.model||(runner==="chat"&&chatModel)||config?.default_model;
    const choice=models.find(m=>m.value===preferred)||(!item.model&&!(runner==="chat"&&chatModel)&&models[0]);
    if(!choice)throw manual("「"+item.label+"」不支持当前选择的模型或素材。");
    item.model=choice.value;
    if(runner==="tts"){
      const selected=config?.tts_voices?.find(v=>v.id&&goal.includes(v.displayName||v.name||v.id))||config?.tts_voices?.find(v=>v.id);
      if(!selected||!config.tts_configured)throw manual("暂无可用的系统配音音色。");
      item.params.voice=selected.id;
    }
    if(runner==="music")item.params.version=musicVersions(item.model)[0];
    const preview=pricePreview(item,task,scope,config);
    if(preview.error)throw new Error("「"+item.label+"」"+preview.error);
    item.limit=ceiling(runner,preview);
    if(item.deps.length||item.refs.length)item.allowUpload=true;
    if(tokenRunners.has(runner))variable.push(item);
    else total+=item.limit;
  }
  // Reserve fixed media first. A small explicit cap must still work for an
  // inexpensive script. The backend independently enforces 0.01–100 per call.
  const cap=constraints(goal,options,null).budget;
  for(const [i,item] of variable.entries()){
    if(cap!=null)item.limit=Math.min(item.limit,Math.max(100,Math.floor((cap-total)/(variable.length-i))));
    total+=item.limit;
  }
  if(cap!=null&&total>cap)throw new Error("本次各步共需授权 "+unitLabel(total)+" 积分，超过预算 "+unitLabel(cap)+" 积分。请调整要求或预算。");
  task.policy.budget=total;
  checkPlan(task);
  checkMediaPlan(task,null,scope);
  return {task,total};
}
