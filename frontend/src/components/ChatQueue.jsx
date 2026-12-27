import { ArrowUpToLine, CornerUpRight, Pencil, X } from 'lucide-react';

export default function ChatQueue({queue, paused, changed, blocked, resume, busy, steering, onGuide, onEdit, onFirst, onRemove}) {
  return <section className="chat-queue" aria-label="待发送消息">
    <div>
      <small role="status">{queue.length} 条待发送 · {changed ? '服务已变更，请编辑后重发' :
        paused ? '已暂停' : '按顺序发送'}</small>
      {paused && !changed && !busy && !blocked && <button type="button" onClick={resume}>继续队列</button>}
    </div>
    <ol>{queue.map((entry,i)=>{
      const { text,files,images }=entry.request;
      const count=files.length+images.length;
      return <li key={entry.id}>
        <span title={text.slice(0,500)}>{i+1}. {text.slice(0,200)}</span>
        {entry.request.plan && <small className="chat-queue-plan">持续模式{!entry.custom && ' · 上限 '+entry.request.plan.budget+' 积分'}</small>}
        {count>0 && <small>{count} 个附件</small>}
        {steering && <button type="button" onClick={()=>onGuide(entry)} title="停止当前回复，立即按这条消息继续"><CornerUpRight/>引导</button>}
        {i>0 && <button type="button" disabled={busy} onClick={()=>onFirst(entry)} aria-label="移至队首" title="移至队首"><ArrowUpToLine/></button>}
        <button type="button" onClick={()=>onEdit(entry)} disabled={busy} aria-label="编辑待发送消息" title="移回输入框"><Pencil/></button>
        <button type="button" disabled={busy} onClick={()=>onRemove(entry)} aria-label="移除待发送消息" title="移除"><X/></button>
      </li>;
    })}</ol>
  </section>;
}
