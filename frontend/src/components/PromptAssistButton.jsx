import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles, X } from "lucide-react";
import WebReference from "./WebReference";
import { tokenBillingHint } from "../lib/textBilling";
import { ASSIST_MODEL_NAME, canvasTextFailure, canvasTextReceipt, fetchCanvasText } from "../lib/creationCanvasText";
import { PromptAssistSession, promptSkillNames } from "../lib/promptAssistSession";
import "./promptAssist.css";

const modes = { draft: "助写", polish: "润色", complete: "补全" };

function AssistDialog({ close, children, title }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(<dialog ref={ref} className="pf-prompt-dialog" aria-label={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={e => e.stopPropagation()} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape" && !event.nativeEvent.isComposing) {event.preventDefault(); close();}
    }}>
    <header><strong>{title}</strong><button type="button" aria-label="关闭提示词助手" onClick={close}><X size={16}/></button></header>
    {children}
  </dialog>, document.body);
}

function FieldAssistant({ value = "", onApply, purpose = "text", maxLength, fieldLabel, disabled, session }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("draft");
  const [context, setContext] = useState("");
  const [selection, setSelection] = useState(null);
  const [task, setTask] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const source = String(value ?? "");
  const selected = selection?.source === source && selection.end > selection.start ? selection : null;
  const part = selected ? source.slice(selected.start, selected.end) : source;
  const capacity = Math.min(6000, (maxLength || Infinity) - (source.length - part.length));
  const valid = part.length <= 6000 && capacity > 0 && (mode !== "complete" || part.length + 1 < capacity)
    && (part.trim() || (mode === "draft" && context.trim()));
  const skills = promptSkillNames(purpose);
  const stale = task && (source !== task.source || disabled);

  async function run(previous = null, submit = true) {
    if (lock.current || (!previous && (!valid || disabled)) || !session.owner) return;
    lock.current = true;
    setBusy(true); setMessage("");
    try {
      const active = previous || { id: crypto.randomUUID(), source, start: selected?.start ?? 0,
        end: selected?.end ?? source.length, input: { action: mode, kind: purpose, text: part,
          context, fieldLabel, maxLength: capacity } };
      setTask(active);
      const response = await fetchCanvasText(session.authHeaders, active, submit);
      if (response.status === "processing") {setMessage("任务处理中，可稍后查询。"); return;}
      Promise.resolve(session.refresh?.()).catch(() => {});
      if (response.status === "succeeded" && response.prompt?.trim()) {
        setResult(response);
      } else {
        setTask(null);
        setMessage(canvasTextFailure(response, "未获得可用建议。"));
      }
    } catch (error) {
      if (error.code === "CANVAS_AI_NOT_FOUND" && previous) {
        setTask({ ...previous, retryOriginal: true });
        setMessage("尚未查到记录，可以用原任务编号重试。");
      } else if (error.notSubmitted || [400,401,403,429].includes(error.status) || error.code === "INSUFFICIENT_CREDITS") {
        setTask(null); setMessage(error.message);
      } else {
        setMessage("暂未确认结果，请查询原任务。");
      }
    } finally {lock.current = false; setBusy(false);}
  }

  const replacement = result && task ? task.source.slice(0,task.start) + result.prompt + task.source.slice(task.end) : "";
  const tooLong = maxLength && replacement.length > maxLength;
  function reset() {setTask(null); setResult(null); setMessage(""); setSelection(null);}
  return <>
    <button type="button" className="pf-assist-trigger" disabled={disabled} title={[ASSIST_MODEL_NAME, ...skills].join(" · ")}
      aria-label={`${fieldLabel || "提示词"}：AI 助写、润色、补全 · ${ASSIST_MODEL_NAME}`} onClick={event => {
        event.preventDefault(); event.stopPropagation();
        if (!task) {setMode(source.trim() ? "polish" : "draft"); setSelection(null); setMessage("");}
        setOpen(true);
      }}><Sparkles size={13}/>AI 助写 <small>{ASSIST_MODEL_NAME}</small></button>
    {open && <AssistDialog close={() => setOpen(false)} title={fieldLabel ? fieldLabel + " · 提示词助手" : "提示词助手"}>
      <small className="pf-skill-line" title={skills.join(" · ")}>{result ? canvasTextReceipt(result) : ASSIST_MODEL_NAME}</small>
      {!session.owner ? <p>请先登录账户后使用提示词助手。{!document.querySelector('dialog[open]:not(.pf-prompt-dialog)') && session.login && <button type="button" onClick={() => {setOpen(false); session.login();}}>登录</button>}</p> : result ? <>
        <label>AI 建议<textarea rows={6} readOnly value={result.prompt}/></label>
        {(stale || tooLong) && <p role="status">{stale ? "原字段已变化，可以复制建议。" : "建议超过当前字段字数，可以复制后调整。"}</p>}
        <footer><button type="button" onClick={reset}>放弃建议</button><button type="button" className="pf-primary" disabled={stale || tooLong}
          onClick={() => {onApply(replacement); reset(); setContext(""); setOpen(false);}}>采用建议</button></footer>
      </> : <>
        <div className="pf-assist-modes" role="group" aria-label="处理方式">{Object.entries(modes).map(([key,label]) => <button type="button" key={key}
          aria-pressed={mode === key} disabled={Boolean(task)} onClick={() => setMode(key)}>{label}</button>)}</div>
        {source && <label>当前内容<textarea rows={3} readOnly value={source} onSelect={event => { const el = event.currentTarget;
          if (!task) setSelection({source,start:el.selectionStart,end:el.selectionEnd});
        }}/></label>}
        {source.length > 6000 && !selected && <small>请在原文里选中要处理的段落，每次最多 6000 字。</small>}
        {selected && <small>仅修改选中的 {part.length} 字</small>}
        <label>创作要求<textarea rows={2} maxLength={6000} disabled={Boolean(task)} value={context} onChange={e=>setContext(e.target.value)} placeholder="希望保留或完善哪些内容？"/></label>
        <WebReference value={context} onChange={setContext} maxLength={6000} disabled={Boolean(task)}/>
        {message && <p role="status">{message}</p>}
        <footer><small>{tokenBillingHint}</small><button type="button" className="pf-primary" disabled={busy || (!task && !valid)}
          onClick={() => run(task, !task || Boolean(task.retryOriginal))}>{busy ? "处理中…" : task ? task.retryOriginal ? "重试原任务" : "查询结果" : "生成建议"}</button></footer>
      </>}
    </AssistDialog>}
  </>;
}

export default function PromptAssistButton({hideReference, onImage, imageDisabled, ...props}) {
  const session = useContext(PromptAssistSession);
  return <>
    <FieldAssistant key={[session.owner, props.purpose, props.fieldLabel].join("/")} {...props} session={session}/>
    {!hideReference && <WebReference value={props.value} onChange={props.onApply} maxLength={props.maxLength}
      plain={['music','image','video'].includes(props.purpose)} disabled={props.disabled}
      onImage={onImage} imageDisabled={imageDisabled}/>}
  </>;
}
