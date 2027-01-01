import { useLayoutEffect, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { promptExcerpt, promptMeasure } from "../lib/promptDelivery.js";
import "./promptDelivery.css";

export default function PromptDelivery({ fields, finish }) {
  const dialog = useRef(null);
  const [copies, change] = useState(() => fields.map(field => ({
    mode: "start", value: promptExcerpt(field.original, field.limit),
  })));
  const [active, select] = useState(0);
  const field = fields[active], copy = copies[active];
  const lengths = copies.map(({value}, i) => promptMeasure(value, fields[i].limit));
  const invalid = lengths.findIndex(({count, extra}) => !count || extra > 0);
  const setCopy = (mode, value) => change(list => list.map((row, index) => index === active ? {mode, value} : row));
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const send = () => {
    if (invalid >= 0) return;
    finish(Object.fromEntries(fields.map((item, i) => [item.key, copies[i].value.trim()])));
  };
  return <dialog ref={dialog} className="pf-delivery" aria-labelledby="pf-delivery-title" aria-describedby="pf-delivery-note"
    onCancel={event => {event.preventDefault(); finish(null);}} onKeyDown={e => e.stopPropagation()}>
    <header>
      <FileText size={20} aria-hidden="true"/><h2 id="pf-delivery-title">提示词超过单次发送上限</h2>
      <button type="button" aria-label="取消发送" onClick={() => finish(null)}><X size={18}/></button>
    </header>
    <div className="pf-delivery-main">
      {fields.length > 1 && <label className="pf-delivery-picker">共 {fields.length} 项超长
        <select aria-label="核对超长提示词" value={active} onChange={e => select(Number(e.target.value))}>
          {fields.map((item, i) => <option key={item.key} value={i}>{i + 1}. {item.label} · 超出 {item.extra} 字符</option>)}
        </select>
      </label>}
      <p id="pf-delivery-note"><strong>{field.label}</strong> 共 {field.count} 个字符，本站当前接口一次最多发送 <strong>{field.limit}</strong> 个，超出 {field.extra} 个。</p>
      <p>只发送下方的节选，原稿保持不变。你也可以返回精简内容或更换模型。</p>
      <div className="pf-delivery-options" role="group" aria-label="选取方式">
        {[["start","保留开头"], ["both","保留首尾"], ["end","保留结尾"]].map(([mode, label]) =>
          <button type="button" key={mode} aria-pressed={copy.mode === mode}
            onClick={() => setCopy(mode, promptExcerpt(field.original, field.limit, mode))}>{label}</button>)}
      </div>
      <div className="pf-delivery-label"><label htmlFor="pf-delivery-text">本次发送内容 · 可编辑</label>
        <span role="status" data-invalid={Boolean(lengths[active].extra || !lengths[active].count)}>{lengths[active].count} / {field.limit}</span>
      </div>
      <textarea id="pf-delivery-text" key={active} rows={6} value={copy.value}
        onChange={e => setCopy("custom", e.target.value)} spellCheck={false}/>
      <details key={"source-"+active}><summary>对照完整原文</summary><pre>{field.original}</pre></details>
      {invalid >= 0 && <p role="alert">请把第 {invalid + 1} 项调整到 1–{fields[invalid].limit} 个字符。</p>}
    </div>
    <footer>
      <button type="button" onClick={() => finish(null)}>返回修改</button>
      <button type="button" className="pf-delivery-send" disabled={invalid >= 0} onClick={send}>
        {fields.length === 1 ? "确认发送节选" : "确认发送全部 " + fields.length + " 项节选"}
      </button>
    </footer>
  </dialog>;
}
