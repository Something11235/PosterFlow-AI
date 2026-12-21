import { useEffect, useRef, useState } from "react";
import { ArrowRight, Clapperboard, Film, PanelsTopLeft, X } from "lucide-react";
import { SHORT_FILM } from "../lib/canvasShortFilm.js";
import WebReference from "./WebReference";
import "./creationCanvasTemplates.css";

export default function CreationCanvasTemplates({ onClose, onCreate }) {
  const dialog = useRef(null);
  const nameInput = useRef(null);
  const submitting = useRef(false);
  const [chosen, setChosen] = useState(false);
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const previous = document.activeElement;
    dialog.current.showModal();
    return () => previous?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (chosen) nameInput.current?.focus();
  }, [chosen]);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    const input = Object.fromEntries(new FormData(event.currentTarget));
    try { await onCreate(input); }
    catch (failure) {
      setError(failure.message || "创建失败，请重试。");
      setBusy(false);
      submitting.current = false;
    }
  }

  return <dialog ref={dialog} className="cc-dialog cw-template-dialog" aria-label="创作流程模板" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <header><h2><PanelsTopLeft size={20}/>创作流程模板</h2><button type="button" aria-label="关闭模板" disabled={busy} onClick={onClose}><X size={18}/></button></header>
    {!chosen ? <button className="cw-template-option" type="button" onClick={() => setChosen(true)}>
      <span className="cw-filmstrip" aria-hidden="true"><Film size={32}/></span>
      <span><strong>{SHORT_FILM.label}</strong><small>6 镜，每镜 5 秒。适合有起承转合的单场短片。</small></span>
      <ArrowRight size={19}/>
    </button> : <form className="cw-template-form" onSubmit={submit}>
      <h3><Clapperboard size={18}/>{SHORT_FILM.label}</h3>
      <label>项目名称<input ref={nameInput} name="name" defaultValue={SHORT_FILM.label} maxLength={64} disabled={busy} required/></label>
      <section>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="cc-template-brief">故事梗概</label>
          <WebReference value={brief} onChange={setBrief} maxLength={2400} disabled={busy}/>
        </div>
        <textarea name="brief" id="cc-template-brief" rows={4} maxLength={2400} disabled={busy} required
          value={brief} onChange={event=>setBrief(event.target.value)} placeholder="写下主角、遇到的阻碍，以及最后发生的变化。"/>
      </section>
      <div>
        <label>成片画幅<select name="ratio" disabled={busy}><option value="9:16">9:16 竖屏</option><option value="16:9">16:9 横屏</option></select></label>
        <label>视觉风格 <small>选填</small><input name="style" maxLength={80} disabled={busy} placeholder="例如，纪实、暖光"/></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={() => setChosen(false)}>返回模板</button>
        <button type="submit" className="cc-primary" disabled={busy}>{busy ? "正在创建…" : "创建项目"}<ArrowRight size={15}/></button></footer>
    </form>}
  </dialog>;
}
