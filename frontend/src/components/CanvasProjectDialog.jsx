import {useLayoutEffect, useRef, useState} from "react";
import {Check, FolderOpen, PanelsTopLeft, Plus, Save, Trash2, X} from "lucide-react";

const titles = {list:"我的画布项目", new:"新建项目", rename:"修改项目名称", remove:"删除画布项目？"};

export default function CanvasProjectDialog({project, rows, onClose, onTemplates, onSelect, onSave, onDelete}) {
  const dialog = useRef(null), restore = useRef(""), lock = useRef(false);
  const [mode, setMode] = useState("list"), [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [name, setName] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (mode === "remove") el.querySelector("[data-cancel]")?.focus();
    else if (mode === "list") {
      const buttons = Array.from(el.querySelectorAll("[data-delete]"));
      const last = buttons.find(b => b.dataset.delete === restore.current);
      (last || el.querySelector('[aria-current="true"]') || el.querySelector("button"))?.focus();
    } else el.querySelector("input")?.select();
  }, [mode]);
  function cancel() {
    if (lock.current) return;
    if (mode !== "remove") return onClose();
    setMode("list"); setError("");
  }
  async function run(action) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError("");
    try { await action(); }
    catch (reason) {
      setError(reason.message || "操作失败，请重新打开项目列表。");
      setMode("list");
    } finally { lock.current = false; setBusy(false); }
  }
  return <dialog ref={dialog} className="cc-dialog cc-project-dialog" aria-label="画布项目" aria-modal="true"
    aria-describedby={mode === "remove" ? "cc-deletion" : undefined}
    onCancel={event => {event.preventDefault(); cancel();}}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) cancel();
    }}>
    <header><h2>{titles[mode]}</h2>
      <button type="button" onClick={onClose} disabled={busy} aria-label="关闭项目窗口"><X size={18}/></button>
    </header>
    {error && <p className="cc-project-error" role="alert">{error}</p>}
    {mode === "list" ? <>
      <p>项目和素材保存在此浏览器。</p>
      <div className="cc-project-list">{rows.map(row =>
        <div className="cc-project-row" key={row.id}>
          <button type="button" disabled={busy} aria-current={row.id === project.id ? "true" : undefined}
            onClick={() => run(() => onSelect(row.id))}>
            <FolderOpen size={17}/><span title={row.name}>{row.name}</span>{row.id === project.id && <Check size={16}/>}
          </button>
          <button type="button" data-delete={row.id} className="cc-project-delete" aria-label={"删除项目 " + row.name}
            disabled={busy} onClick={() => {
              if (row.pending) { setError("「" + row.name + "」还有未结束的任务，请先查看任务状态。"); return; }
              restore.current = row.id;
              setTarget(row); setMode("remove"); setError("");
            }}><Trash2 size={15}/>删除</button>
        </div>)}</div>
      <footer>
        <button type="button" disabled={busy} onClick={() => { setError(""); setName(project.name); setMode("rename"); }}>重命名当前项目</button>
        <button type="button" disabled={busy} className="cc-primary" onClick={() => { setError(""); setName(""); setMode("new"); }}><Plus size={15}/>新建项目</button>
      </footer>
    </> : mode === "remove" ? <>
      <div id="cc-deletion">
        <div className="cc-delete-preview">
          <strong>{target.name}</strong>
          <span>{target.nodes} 个节点 · {target.shots} 个镜头 · {target.materials} 项素材</span>
        </div>
        <p>将永久删除此浏览器里的画布、分镜、时间线和项目内素材，无法撤销。「我的资产」中的独立副本和已下载文件会保留。</p>
        {rows.length === 1 && <p>这是最后一个项目。删除后会打开一个新的空白项目。</p>}
      </div>
      <footer><button type="button" data-cancel="" disabled={busy} onClick={cancel}>取消</button>
        <button type="button" className="cc-delete-confirm" disabled={busy} onClick={() => run(() => onDelete(target))}>
          <Trash2 size={15}/>{busy ? "正在删除…" : "确认删除"}
        </button>
      </footer>
    </> : <form onSubmit={event => {
      event.preventDefault();
      if (name.trim()) run(() => onSave(mode, name.trim()));
    }}>
      <label>项目名称<input required maxLength={64} value={name} onChange={event => setName(event.target.value)} placeholder="输入项目名称"/></label>
      {mode === "new" && <button type="button" disabled={busy} onClick={onTemplates}><PanelsTopLeft size={15}/>使用创作流程模板</button>}
      <button className="cc-primary" type="submit" disabled={busy || !name.trim()}><Save size={15}/>保存</button>
    </form>}
  </dialog>;
}
