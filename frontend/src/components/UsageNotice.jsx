import React, { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink } from "lucide-react";
import notice from "../lib/usageNotice.json";
import "./usageNotice.css";

function NoticeBrand() {
  return (
    <div className="usage-notice-brand" aria-label="PosterFlow AI">
      <img src="/pwa/posterflow-p-32.png" width="24" height="24" alt="" />
      PosterFlow AI
    </div>
  );
}

export default function UsageNotice({ onAccept, accountLabel, saving = false, error }) {
  const [agreed, setAgreed] = useState(false);
  const dialogRef = useRef(null);
  const titleRef = useRef(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    titleRef.current.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  return (
    <dialog
      className="usage-notice-dialog"
      ref={dialogRef}
      aria-labelledby="usage-notice-title"
      aria-describedby="usage-notice-intro"
      onCancel={event => event.preventDefault()}
    >
      <div className="usage-notice-reading" tabIndex={0} role="region" aria-label="声明摘要">
        <header className="usage-notice-heading">
          <NoticeBrand />
          <h1 id="usage-notice-title" tabIndex={-1} ref={titleRef}>{notice.title}</h1>
          <p id="usage-notice-intro">{notice.intro}</p>
        </header>
        <ul className="usage-notice-cards">
          {notice.sections.map(({ title, summary }) => (
            <li key={title}>
              <h2>{title}</h2>
              <p>{summary}</p>
            </li>
          ))}
        </ul>
        <a className="usage-notice-link" href="/legal/" target="_blank" rel="noopener noreferrer"
          aria-label="阅读完整声明（在新标签页打开）">
          阅读完整声明 <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
      <form className="usage-notice-actions" onSubmit={event => {
        event.preventDefault();
        if (agreed && !saving) onAccept();
      }}>
        {accountLabel && <p className="usage-notice-account">确认账号：{accountLabel}</p>}
        {error && <p className="usage-notice-error" role="alert">{error}</p>}
        <label className="usage-notice-agreement">
          <input type="checkbox" required disabled={saving} checked={agreed} onChange={event => setAgreed(event.target.checked)} />
          <span>{notice.agreement}</span>
        </label>
        <div className="usage-notice-choices">
          <a href="/legal/">暂不进入</a>
          <button className="usage-notice-accept" type="submit" disabled={!agreed || saving}>
            {saving ? "正在保存…" : "同意并进入工作台"} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function UsageNoticePage() {
  return (
    <main className="usage-notice-page">
      <div className="usage-notice-document">
        <header className="usage-notice-page-nav">
          <NoticeBrand />
          <a href="/"><ArrowLeft size={15} aria-hidden="true" /> 返回工作台</a>
        </header>
        <article>
          <h1>{notice.title}</h1>
          <p className="usage-notice-date">声明版本 {notice.version}</p>
          {notice.sections.map(({ title, summary, detail }) => (
            <section key={title} className="usage-notice-section">
              <h2>{title}</h2>
              <p>{summary}</p>
              <p>{detail}</p>
            </section>
          ))}
          <section className="usage-notice-section">
            <h2>{notice.feedback.title}</h2>
            <p>{notice.feedback.text}</p>
            <a className="usage-notice-link" href={notice.feedback.url} target="_blank" rel="noopener noreferrer"
              aria-label="提交公开反馈（在新标签页打开）">
              {notice.feedback.label} <ExternalLink size={14} aria-hidden="true" />
            </a>
          </section>
        </article>
        <footer className="usage-notice-license">
          <a className="usage-notice-link" href={notice.license.url}
            target="_blank" rel="noopener noreferrer" aria-label="软件许可（在新标签页打开）">
            {notice.license.label} <ExternalLink size={14} aria-hidden="true" />
          </a>
          <p>{notice.license.text}</p>
        </footer>
      </div>
    </main>
  );
}
