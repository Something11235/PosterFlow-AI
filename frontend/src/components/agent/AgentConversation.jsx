import {useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowDownToLine, History, MessageCirclePlus, X} from "lucide-react";
import {discussionBrief} from "../../lib/agent/discussion.js";
import "./conversation.css";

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

export function AgentConversation({chat,goal,onUse,locked}) {
  const [review,choose]=useState(null);
  const {turns,history,hasHistory,historyPanel,busy,pending,reading,waiting}=chat;
  const unavailable=busy||locked||reading||waiting;
  const apply=text=>{choose(null);onUse(text);};
  function fill(text){
    const brief=discussionBrief(text);
    if(!goal.trim()&&brief.length<=6000)apply(brief);
    else choose(brief);
  }
  if(!hasHistory&&!turns.length)return null;
  return <section className="pa-talk" aria-label="Agent 对话">
    <div className="pa-talk-title"><span>{turns.length?"本次对话":"之前的对话"}</span>
      {turns.length>0&&<button type="button" disabled={unavailable||pending} onClick={chat.onNew}><MessageCirclePlus size={15}/>新对话</button>}
      <button type="button" aria-label="对话记录" disabled={unavailable} aria-expanded={history} onClick={chat.onHistory}>
        <History size={15}/>对话记录
      </button>
    </div>
    {history&&<Dialog title="Agent 对话记录" onClose={chat.onHistory}><div className="ai-chat">{historyPanel}</div></Dialog>}
    {turns.length>0&&<div className="ai-chat pa-thread">{chat.renderTranscript(reply=>
      <button type="button" className="pa-use-answer" disabled={unavailable||pending}
        onClick={()=>fill(reply)}><ArrowDownToLine size={14}/>用作制作要求</button>
    )}</div>}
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
  </section>;
}

export function AgentChatInput({chat,signedIn}){
  const {ready,paused,custom,busy}=chat;
  return <>
    <div className="ai-chat pa-agent-input">{chat.composer}</div>
    <div className="pa-chat-note">
      <small className="pa-chat-cost" id="pa-chat-cost">
        {custom?"自带 Key · 对话和对话附件由中转站处理并计费":!signedIn?"登录后可对话 · 按实际 Token 计费":paused?"模型暂停，请更换模型":!ready?"正在读取对话模型…":"对话按实际 Token 计费，独立于制作预算"}
      </small>
      <small className="pa-send-hint">{busy?"Enter 排队 · Ctrl / ⌘ + Enter 引导":"Enter 发送 · Shift + Enter 换行"}</small>
    </div>
  </>;
}
