import {requestedModel} from "./modelIntent.js";
import {quantities} from "../productionInstructions.js";

// Only chat inputs go to the chat service. Production assets, plans and budgets stay local.
export const DISCUSSION_CONTEXT = [
  "你是 PosterFlow Agent 的创作搭档。和用户讨论想法，可以读对话附件、回答问题并按要求整理可下载文档。关于本次对话的历史操作，只能依据系统附带的实际制作记录回答。已完成的作品应如实说明，不能把制作意向、示例或待确认方案当成已执行，也不能虚构提示词、扣费、上传或发布。",
  "如果方向未定，结合受众和使用场景给两三个具体、各有取舍的方向，每轮只追问最影响选择的一件事。日常问题直接回答。",
  "当用户选定方向或要求总结时，把确认过的目标、受众、产品特点、交付文件、指定的模型原名和用途、镜头数及限制归纳为一段可编辑的制作要求，以【制作要求】开头，放在回复末尾。没确认的事实别编造。",
].join("");

export function discussionBrief(reply) {
  const text=String(reply||"").trim();
  const marker="【制作要求】";
  const pos=text.lastIndexOf(marker);
  if(pos<0)return text;
  return text.slice(pos+marker.length).trim().replace(/^(?:\*\*)?\s*[：:]?\s*/u,"").trim()||text;
}

// Carry explicit model choices from the selected turn only. No other question
// text, attachments, price limits, credentials or approvals follow the reply.
export function productionBrief(reply,question){
  const brief=discussionBrief(reply);
  if(!question)return brief;
  const shots=new Set([null]);
  for(const m of quantities(question).matchAll(/第\s*(\d+)\s*个?\s*(?:分镜|镜头|镜)/g)){
    if(+m[1]>0&&+m[1]<=10)shots.add(+m[1]);
  }
  const lines=[brief];
  for(const shot of shots){
    for(const [runner,role] of [["image","图片"],["video","视频"],["chat","脚本"],["tts","配音"],["audio","配音"]]){
      const choice=requestedModel(question,runner,shot);
      if(!choice?.model||choice.model===requestedModel(brief,runner,shot)?.model||
        shot&&choice.model===requestedModel(question,runner)?.model)continue;
      lines.push((shot?"第"+shot+"镜":"")+role+"用 "+choice.label);
    }
  }
  return lines.join("\n");
}

// Hand off only an unsent guest question in this tab, never a thread,
// credential, attachment, budget or authorization. Consume at most once.
const pendingQuestion="posterflow.agent.login-question";
export function rememberQuestion(text){
  try{
    if(text?.trim())sessionStorage.setItem(pendingQuestion,JSON.stringify({text,until:Date.now()+900000}));
  }catch{ /* An existing guest draft remains in IndexedDB. */ }
}
export function takeQuestion(){
  try{
    const raw=sessionStorage.getItem(pendingQuestion);
    sessionStorage.removeItem(pendingQuestion);
    const saved=JSON.parse(raw);
    if(typeof saved?.text==="string"&&saved.text.length<=6000&&Date.now()<saved.until)return saved.text;
  }catch{ /* Storage may be unavailable. */ }
  return "";
}
