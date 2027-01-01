import {LauncherAction} from "../LauncherAction.jsx";
import {inLauncher} from "../../lib/launcher.js";
import {useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowDownToLine, Workflow, History, Plus, X} from "lucide-react";
import {videoRequest} from "../../lib/agent/creativeSkills.js";
import {productionBrief} from "../../lib/agent/discussion.js";
import "./conversation.css";
import "./chatDock.css";

function Dialog({title,children,onClose}) {
  const ref=useRef(null);
  useLayoutEffect(()=>{
    const modal=ref.current;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  return createPortal(<dialog className="pa-talk-dialog" aria-label={title} ref={ref}
    onCancel={e=>{e.preventDefault();onClose();}}>{children}</dialog>,document.body);
}

export function AgentConversation({chat,goal,onUse,locked,onCanvas,serviceHost}) {
  const [review,choose]=useState(null);
  const {turns,history,historyPanel,busy,pending,reading,waiting}=chat;
  const unavailable=busy||locked||reading||waiting;
  const apply=text=>{choose(null);onUse(text);};
  function fill(text,question){
    const brief=productionBrief(text,question);
    if(!goal.trim()&&brief.length<=6000)apply(brief);
    else choose(brief);
  }
  return <>
    {serviceHost&&createPortal(<>
      {chat.serviceButton}
      {chat.onHistory&&<button type="button" className="pa-nav-action" aria-label="历史记录" title="历史记录"
        disabled={unavailable} aria-expanded={history} onClick={chat.onHistory}><History size={16}/><span>历史记录</span></button>}
      {chat.onNew&&<button type="button" className="pa-nav-action" aria-label="新对话" title="新对话"
        disabled={unavailable||!!pending} onClick={chat.onNew}><Plus size={16}/><span>新对话</span></button>}
    </>,serviceHost)}
    {history&&<Dialog title="Agent 对话记录" onClose={chat.onHistory}><div className="ai-chat">{historyPanel}</div></Dialog>}
    {turns.length>0&&<section className="ai-chat pa-thread" aria-label="Agent 对话">{chat.renderTranscript((reply,question)=>
      <><button type="button" className="pa-use-answer" disabled={unavailable||pending}
        onClick={()=>fill(reply,question)}><ArrowDownToLine size={14}/>用作制作要求</button>
      {onCanvas&&videoRequest(question+" "+reply)&&<button type="button" className="pa-use-answer" disabled={unavailable||pending}
        title="使用这条回复和已选制作附件，原画布不变" onClick={()=>onCanvas(productionBrief(reply,question),question)}>
        <Workflow size={14}/>按回复搭画布</button>}
      {inLauncher()&&<LauncherAction className="pa-use-answer" kind="fileText" disabled={unavailable||pending} value={reply}>
        <ArrowDownToLine size={14}/>存为本机文稿</LauncherAction>}
</>
    )}</section>}
    {review!==null&&<Dialog title="带入制作要求" onClose={()=>choose(null)}>
      <div className="pa-review pf-tools">
        <header><h3>带入制作要求</h3><button type="button" aria-label="关闭" onClick={()=>choose(null)}><X size={16}/></button></header>
        <p>仅修改输入框，可以先编辑再带入。不会发送或执行制作。</p>
        <textarea rows={7} aria-label="编辑制作要求" value={review} onChange={e=>choose(e.target.value)}/>
        <small>{review.length} / 6000 字符</small>
        <div className="pf-row">
          <button type="button" onClick={()=>choose(null)}>取消</button>
          {goal.trim()&&<button type="button" disabled={!review.trim()||goal.length+review.length+1>6000}
            onClick={()=>apply(goal+"\n"+review)}>追加到原文</button>}
          <button type="button" className="pf-primary" disabled={!review.trim()||review.length>6000}
            onClick={()=>apply(review)}>{goal.trim()?"替换原文":"放入输入框"}</button>
        </div>
      </div>
    </Dialog>}
  </>;
}

export function AgentChatInput({chat,signedIn,tools}){
  const {ready,paused,custom,busy,buildingCanvas,chooseAttachments}=chat;
  function cost(){
    if(chat.automatic)return signedIn?"完全访问 · 需求明确后自动制作并扣积分，模型对话按 Token 计费。":"登录后可用完全访问，登录不会自动制作。";
    if(chooseAttachments)return "本次只选择附件，不提交生成任务、不扣费。";
    if(buildingCanvas)return "本次只搭建画布，不生成视频、不扣费。点「确认生成」后才开始制作。";
    if(custom)return "自带 Key · 对话和对话附件由中转站处理并计费";
    if(!signedIn)return "登录后可对话 · 按实际 Token 计费";
    if(paused)return "模型暂停，请更换模型";
    return ready?"对话按实际 Token 计费，制作需确认后才开始。":"正在读取对话模型…";
  }
  const action=chooseAttachments?"选附件":buildingCanvas?"搭画布":"发送";
  return <>
    <div className="ai-chat pa-agent-input">{chat.composer}</div>
    <div className="pa-chat-note">
      {tools}
      <small className="pa-chat-cost" id="pa-chat-cost" role="status">{cost()}</small>
      {!!chat.draftLength&&<small className="pa-goal-count">{chat.draftLength} 字符</small>}
      <small className="pa-send-hint">{busy?"Enter 排队 · Ctrl / ⌘ + Enter 引导":"Enter "+action+" · Shift + Enter 换行"}</small>
    </div>
  </>;
}
