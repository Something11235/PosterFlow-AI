import React, {useEffect, useRef, useState} from 'react';
import { ArrowLeft, ArrowRight, Eye, ShieldCheck } from 'lucide-react';
import { communityDate, communityRequest } from '../../lib/community.js';
import { CommunityDialog } from './CommunityParts';

const TYPES = {post: '作品', comment: '评论'};
const PAGE_SIZE = 20;

export function ModerationAction({target, headers, onClose, onComplete, onDenied}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const verb = target.hidden ? '隐藏' : '恢复';
  const label = verb + TYPES[target.kind];

  async function submit(event) {
    event.preventDefault();
    if (lock.current || (target.hidden && !reason.trim())) return;
    lock.current = true;
    setBusy(true); setError('');
    try {
      await communityRequest('moderation/' + target.kind + '/' + encodeURIComponent(target.id), headers, {
        method: 'POST', body: {hidden: target.hidden, reason: reason.trim()},
      });
      onComplete(target);
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401 || cause.status === 403) onDenied();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <CommunityDialog title={label} onClose={onClose} busy={busy}>
    <form className="community-dialog-body community-mod-form" onSubmit={submit}>
      <p className="community-mod-title">{target.title}</p>
      {target.hidden
        ? <label>隐藏原因<textarea required maxLength={300} rows={3} value={reason} disabled={busy}
            onChange={event => setReason(event.target.value)}/></label>
        : <p className="community-muted">确认恢复这条{TYPES[target.kind]}的展示？</p>}
      {error && <p className="community-error" role="alert">{error}</p>}
      <div className="community-mod-actions">
        <button type="button" className="community-secondary" disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className={target.hidden ? 'community-danger' : 'community-primary'}
          disabled={busy || (target.hidden && !reason.trim())}>{busy ? '正在处理…' : '确认' + verb}</button>
      </div>
    </form>
  </CommunityDialog>;
}

export default function CommunityModeration({headers, revision, onRestore, onClose, onDenied}) {
  const [offsets, setOffsets] = useState([0]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const offset = offsets[offsets.length - 1];
  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setError('');
    communityRequest('moderation?limit=' + PAGE_SIZE + '&offset=' + offset, headers, {signal: controller.signal})
      .then(value => {
        if (controller.signal.aborted) return;
        if (!value.items.length && offset) setOffsets(current => current.slice(0, -1));
        else setResult(value);
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setError(cause.message);
        if (cause.status === 401 || cause.status === 403) onDenied();
      });
    return () => controller.abort();
  }, [headers, offset, retry, revision, onDenied]);

  return <CommunityDialog wide title="广场管理" onClose={onClose}>
    <div className="community-dialog-body">
      <h3 className="community-mod-heading">已隐藏的作品与评论</h3>
      {error ? <div role="alert" className="community-error">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>重试</button></div>
        : !result ? <p className="community-muted" role="status">正在读取管理记录…</p>
        : !result.items.length ? <div className="community-mod-empty"><ShieldCheck size={24}/><p>暂无隐藏记录</p></div>
        : <ul className="community-mod-list">{result.items.map(item => <li key={item.kind + ':' + item.id}>
            <div className="community-mod-copy">
              <div className="community-mod-meta"><span>{TYPES[item.kind]}{item.adult && " · R18"}</span> <time dateTime={item.moderated_at}>{communityDate(item.moderated_at)}</time></div>
              <p className="community-mod-title">{item.title}</p>
              <p className="community-muted">隐藏原因 · {item.reason}</p>
            </div>
            <button type="button" className="community-secondary" onClick={() => onRestore({...item, hidden: false})}><Eye size={15}/>恢复</button>
          </li>)}</ul>}
      {result && (offset || result.has_more) ? <div className="community-pages">
        <button type="button" className="community-secondary" disabled={!offset} onClick={() => setOffsets(current => current.slice(0, -1))}><ArrowLeft size={15}/>上一页</button>
        <span>第 {offsets.length} 页</span>
        <button type="button" className="community-secondary" disabled={!result.has_more}
          onClick={() => setOffsets(current => [...current,offset + result.items.length])}>下一页<ArrowRight size={15}/></button>
      </div> : null}
    </div>
  </CommunityDialog>;
}
