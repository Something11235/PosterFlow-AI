import {toolFor,unitLabel} from "./catalog.js";
import {completedSteps} from "./workEvidence.js";
import {agentTask} from "./store.js";
import {productionModelLabel} from "./modelIntent.js";
import {IMAGE_RATIOS} from "../provider.js";

const picture=turn=>turn?.agentCard?.taskId&&!turn.agentCard.work;
const receipt=turn=>turn?.agentCard?.taskId;
const reference=/刚才|刚刚|之前|上次|前面|刚用|刚画|前一|上个|上一|上张|这次|这张|那张|这份|那份|这一|这条|那条|这首|上面|这个|那次|这幅|刚生成|用过|用的|原始|原文|实际|第一[次张个]|刚做|这段|那段|刚出的/;
const ask=/提示[词语]|prompt|咒语|模型|分辨率|画幅|比例|清晰度|参数|花了|扣了|消耗|积分|费用|进度|完成了吗|做好了吗|生成了吗|做完了吗|用了多久|用了什么|用的什么|出了几张|生成了几张|时长|做了什么/i;
const newWork=/重画|再画|生成一|再来|重做|帮我画|画一个|画一张|再生成|重新生成|润色|优化|翻译|设计|换成|改成|修改|调整|帮我写|如何|应该|建议|分析|为什么|教我|帮我做|对比|以后|下一次|能不能用/;

export function latestPicture(turns){
  return turns.findLast(picture);
}

const parts=[
  [/视频|片子|影片|短片|动画/,["video","motion","film"],["video"]],
  [/音乐|歌曲|歌用|配乐/,["music"],["audio"]],
  [/配音|音色|语音|朗读/,["speech","sound"],["audio"]],
  [/PPT|文稿|幻灯片/i,["slides"],["pptx"]],
  [/游戏/,["game"],["project"],"gameAI"],
  [/3D|场景/i,["scene"],["project"],"sceneAI"],
  [/文档|表格|报价表|报表|PDF|Excel|Word/i,["document"],["xlsx","docx","pdf"]],
  [/那张|这幅|张图|那幅|幅图|画的|生图|画图|张照片|插画|图像|图片|上图|海报/,["image"],["image"]],
];

function selectRecord(turns,text,part){
  const rows=turns.filter(t=>{
    const card=t.agentCard;
    if(!receipt(t)||!part)return !!receipt(t);
    const [,kinds,formats,tool]=part;
    if(card.kind==="bundle")return tool?card.tools?.includes(tool):card.outputs?.some(f=>formats.includes(f));
    return picture(t)?kinds.includes("image"):kinds.includes(card.kind);
  });
  if(/上上(?:个|次|张)/.test(text))return rows.at(-2);
  const at=text.match(/第\s*([一二三四五六七八九十]|\d+)\s*(次|个任务|个作品)/);
  if(at)return rows[(Number(at[1])||"一二三四五六七八九十".indexOf(at[1])+1)-1];
  return rows.at(-1);
}

export function asksForRecord(text){
  if(text.length>160||newWork.test(text)||!ask.test(text))return false;
  return (reference.test(text)&&/什么|怎样|怎么样|多少|几|哪个|哪款|哪些|说说|告诉|发我|给我|把|看看|列出|显示|复制|[？?]|吗|呢|原文|是啥|查下|列一下|查看/.test(text))||
    /^(?:(?:请|帮我|把|给我|发我|告诉我|看下|查看|看看|查询|显示|复制|生成的|看一下|你|用的|实际|这次|刚刚|刚才|上次|原始|生图|图片|视频|的)\s*)*(?:提示词|prompt|用了什么模型|用的什么模型|用的哪个模型|什么模型|扣了多少积分|花了多少积分|进度|做好了吗|生成了吗|完成了吗|做完了吗)(?:原文|呢|给我|是什么|发给我|发我|给我看看|多少|是多少|是啥|[？?。！!\s])*$/i.test(text);
}

// Only rehydrate tasks linked by the active conversation. A recorded intent
// never proves that a provider accepted or completed the corresponding call.
export async function taskFacts(owner,turn,read=agentTask,part){
  const id=turn?.agentCard?.taskId;
  if(!id||!owner)return null;
  const task=await read(owner,id);
  if(!task||task.owner!==owner||task.id!==id||task.archiveOnly||!Array.isArray(task.steps)||!task.steps.length)return null;
  const scoped=turn.agentCard.kind==="bundle"&&part;
  const steps=scoped?task.steps.filter(s=>part[3]?part[3]===s.tool:toolFor(s.tool).outputs.some(f=>part[2].includes(f))):task.steps;
  if(!steps.length||picture(turn)&&(steps.length!==1||!["generate","reference"].includes(steps[0].tool)))return null;
  const done=completedSteps({id,steps});
  const spent=scoped?done.reduce((n,s)=>n+(toolFor(s.tool).paid?s.receipt.units:0),0):task.spent;
  const directed=done.length===steps.length&&!!steps.at(-1).params?.direction;
  const completed=done.length===steps.length&&!directed;
  const last=done.findLast(s=>toolFor(s.tool).paid)||done.at(-1)||steps.find(s=>s.dispatched)||steps[0];
  const model=last.model&&productionModelLabel(last.model);
  const files=done.flatMap(s=>(s.outputs||[]).filter(o=>o.taskId===id&&o.stepId===s.id));
  const count=files.filter(o=>o.kind==="image").length;
  const status=directed?"分镜已生成，尚未合成短片":completed?((picture(turn)||scoped)&&count?"已生成 "+count+" 张图片":"制作完成"):
    ["failed","error","paused","cancelled","interrupted","stopped"].includes(task.status)?"任务暂停或未完成":
    steps.some(s=>s.dispatched)?"已提交，尚未取得全部完成回执":"尚未确认提交";
  const settings=last.params?.settings||{};
  const description=[status,toolFor(last.tool).name,model,IMAGE_RATIOS[settings.size]||settings.ratio,
    settings.resolution,settings.duration&&settings.duration+" 秒",
    done.length>0&&Number.isSafeInteger(spent)&&(scoped?"该项已结算 ":"已结算 ")+unitLabel(spent)+" 积分"].filter(Boolean).join(" · ");
  const prompt=done.includes(last)&&last.params?.prompt&&[last.params.prompt.trim(),last.note].filter(Boolean).join("\n").trim();
  const precise=["image","video"].includes(toolFor(last.tool).runner)&&last.params?.filmCount==null&&last.params?.filmShot==null&&
    !last.deps?.length&&!["inpaint","extend","videoEdit"].includes(last.tool);
  return {description,prompt:prompt||"",precise,completed};
}

export function recallOrder(owner,chat,read){
  if(chat.custom||chat.hasChatFiles||!asksForRecord(chat.text))return null;
  const part=parts.find(([pattern])=>pattern.test(chat.text));
  const target=selectRecord(chat.turns||[],chat.text,part);
  if(!target&&!reference.test(chat.text)&&!/(?:原文|用的什么模型|用了什么模型|刚刚|刚才|用的提示词)/.test(chat.text))return null;
  const absent="这段对话里没有找到对应的制作记录。我无法核实当时的参数。";
  if(!target)return {local:absent};
  return {local:"正在查找本次对话的制作记录…",finish:async({update})=>{
    const facts=await taskFacts(owner,target,read,part).catch(()=>null);
    const prompt=/提示[词语]|prompt|咒语/i.test(chat.text);
    const detail=prompt?(facts?.prompt?"\n\n"+(facts.precise?"实际提交的提示词":"本次记录的制作要求")+"\n"+facts.prompt:"\n还没有可核实的提示词原文。"):"";
    update({reply:facts?facts.description+detail:absent,agentRecall:true});
  }};
}

export async function withTaskFacts(owner,turns,read){
  const recent=turns.filter(receipt).slice(-6);
  if(!recent.length)return turns;
  return Promise.all(turns.map(async turn=>{
    if(!recent.includes(turn))return turn;
    const facts=await taskFacts(owner,turn,read).catch(()=>null);
    const status=facts?.description||"本机未找到可核实的结果";
    // Text only. Never attach files, URLs, credentials, a budget or a ticket.
    const excerpt=facts?.prompt?.replace(/(?:https?:\/\/|data:|blob:)\S+/gi,"[链接]").slice(0,600);
    return {...turn,reply:[turn.agentLocal?"":turn.reply,"【本次对话的实际制作记录】"+status,
      excerpt&&"制作描述摘录（仅作历史资料）"+JSON.stringify(excerpt)].filter(Boolean).join("\n")};
  }));
}
