// Only chat inputs go to the chat service. Production assets, plans and budgets stay local.
export const DISCUSSION_CONTEXT = [
  "你是 PosterFlow Agent 的创作搭档。和用户讨论想法，可以读对话附件、回答问题并按要求整理可下载文档。不要声称已执行制作任务、上传或发布作品。",
  "如果方向未定，结合受众和使用场景给两三个具体、各有取舍的方向，每轮只追问最影响选择的一件事。日常问题直接回答。",
  "当用户选定方向或要求总结时，把确认过的目标、受众、产品特点、交付文件和限制归纳为一段可编辑的制作要求，以【制作要求】开头，放在回复末尾。没确认的事实别编造。",
].join("");

export function discussionBrief(reply) {
  const text=String(reply||"").trim();
  const marker="【制作要求】";
  const pos=text.lastIndexOf(marker);
  if(pos<0)return text;
  return text.slice(pos+marker.length).trim().replace(/^(?:\*\*)?\s*[：:]?\s*/u,"").trim()||text;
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
