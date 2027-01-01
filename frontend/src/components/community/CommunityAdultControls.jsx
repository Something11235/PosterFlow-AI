import React, { useId, useRef, useState } from 'react';
import { LockKeyhole, Tag, Tags } from 'lucide-react';
import { adultTagRole, updateAdultTag } from '../../lib/communityAdult.js';
import './community-adult-controls.css';

export function CommunityAdultChoice({checked, onChange}) {
  const hint = useId();
  return <label className="community-checkbox community-adult-choice">
    <input type="checkbox" aria-label="R18 成人内容" aria-describedby={hint} checked={checked}
      onChange={event => onChange(event.target.checked)}/>
    <span><strong>R18</strong> 成人内容
      <span id={hint}>勾选后，作品预览默认模糊，访客点击「显示」后才能查看。</span>
    </span>
  </label>;
}

export function CommunityAdultAction({post, access, headers, disabled, onUpdated}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  const role = adultTagRole(post, access);
  if (!role) return null;
  if (role === 'locked') return <span className="community-adult-locked" title="仅管理员可移除此标签">
    <LockKeyhole size={14} aria-hidden/>R18 · 管理员已标记
  </span>;

  async function save(active) {
    if (pending.current || disabled) return;
    pending.current = true;
    setBusy(true); setMessage(''); setError('');
    try {
      const updated = await updateAdultTag(post, access, headers, active);
      setMessage(updated.adult_locked ? '已锁定 R18 标签，只有管理员可以移除。'
        : active ? '已添加 R18 标签，作品预览默认模糊。' : '已移除 R18 标签。');
      onUpdated(updated);
    } catch (cause) {
      setError(cause.message);
      if (cause.status === 401 || cause.status === 403) access.refresh?.();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const label = post.adult ? '移除 R18 标签' : '添加 R18 标签';
  const help = post.adult ? '移除后，所有访客都能直接查看预览。'
    : role === 'moderator' ? '管理员添加后，只有管理员可以移除此标签。' : '添加后，作品预览默认模糊。';
  const Icon = post.adult ? Tags : Tag;
  return <>
    <button type="button" className="community-secondary" title={help} aria-busy={busy}
      disabled={disabled || busy} onClick={() => save(!post.adult)}>
      <Icon size={15} aria-hidden/>{label}
    </button>
    {role === 'moderator' && post.adult && !post.adult_locked &&
      <button type="button" className="community-secondary" title="锁定后，作者不能自行移除标签。"
        disabled={disabled || busy} onClick={() => save(true)}>
        <LockKeyhole size={15} aria-hidden/>锁定 R18 标签
      </button>}
    {busy && <span className="community-muted" role="status">正在更新…</span>}
    {error && <p className="community-error" role="alert">{error}</p>}
    {message && <span role="status" className="sr-only">{message}</span>}
  </>;
}
