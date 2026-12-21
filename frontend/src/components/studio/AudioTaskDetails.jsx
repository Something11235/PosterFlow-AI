import { Check, ChevronRight, Copy } from "lucide-react";
import { useState } from "react";
import "./audio-task-details.css";

export default function AudioTaskDetails({ requestId, model }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(requestId);
      setMessage("已复制");
    } catch {
      setMessage("请选择编号手动复制");
    }
  }
  return <details className="audio-task-details" onToggle={() => setMessage("")}>
    <summary><ChevronRight size={14} aria-hidden="true"/>任务详情</summary>
    {model && <p>模型　{model}</p>}
    <div><span>任务编号</span>
      <button type="button" onClick={copy} aria-label="复制任务编号">
        {message === "已复制" ? <Check size={14}/> : <Copy size={14}/>}
        <span aria-live="polite">{message || "复制"}</span>
      </button>
    </div>
    <code>{requestId}</code>
  </details>;
}
