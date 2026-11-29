import React, {useEffect, useRef, useState} from 'react';
import { Bookmark, Copy, Download, ExternalLink, EyeOff, Heart, MessageCircle, Send, Trash2, WandSparkles } from 'lucide-react';
import { COMMUNITY_KINDS, communityDate, communityRequest, isCommunityBook, isCommunityMedia } from '../../lib/community.js';
import { AccessControls, Attribution, BookPreview, CommunityDialog, PromptParameters, WorkCover } from './CommunityParts';

function PublicFileLink({post}) {
  if (isCommunityBook(post.kind)) {
    const name = post.title.replace(/[<>:"/\\|?*]/g, '_').slice(0,100);
    return <a className="community-secondary" href={'/api/community/posts/' + encodeURIComponent(post.id) + '/file'} download={name + '.json'}
      referrerPolicy="same-origin"><Download size={15}/>下载{COMMUNITY_KINDS[post.kind]}</a>;
  }
  if (!post.media_url) return null;
  let url;
  try { url = new URL(post.media_url, window.location.origin); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const downloadable = post.kind !== 'image' && url.origin === window.location.origin;
  const extension = url.pathname.match(/\.(\w{2,5})$/)?.[1] || 'json';
  const name = post.title.replace(/[<>:"/\\|?*]/g, '_').slice(0,100);
  return <a className="community-secondary" href={url.href} download={downloadable ? name + '.' + extension : undefined}
    target={downloadable ? undefined : '_blank'} rel="noopener noreferrer" referrerPolicy="no-referrer">
    {downloadable ? <Download size={15}/> : <ExternalLink size={15}/>}
    {post.kind === 'image' ? '打开原图' : downloadable ? '下载' + COMMUNITY_KINDS[post.kind] : '打开原文件'}
  </a>;
}

export default function CommunityDetail({id, headers, access, onLogin, onClose, onChange, onDelete, onModerate, moderationRevision}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState('');
  const [gate, setGate] = useState(false);
  const [copyStatus,setCopyStatus] = useState('');
  const [confirm, setConfirm] = useState(false);
  const lock = useRef(false);
  const path = 'posts/' + encodeURIComponent(id);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError('');
    communityRequest(path, headers, {signal: controller.signal}).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(cause => {if (!controller.signal.aborted) setError(cause.message);});
    return () => controller.abort();
  }, [path, headers, revision, moderationRevision, access.viewer?.id]);

  async function act(action) {
    if (!access.viewer) {setGate(true); return;}
    if (lock.current || !data) return;
    lock.current = true; setBusy(action); setError('');
    try {
      const {post} = data;
      if (action === 'delete') {
        await communityRequest(path, headers, {method:'DELETE'});
        onDelete(id);
      } else {
        const result = await communityRequest(path + '/' + action, headers, action === 'comments'
          ? {method:'POST', body:{text:comment.trim()}}
          : {method:'PUT', body:{active: !(action === 'like' ? post.liked : post.saved)}});
        setData(previous => ({...previous,...result}));
        if (action === 'comments') setComment('');
        onChange(result.post);
      }
    } catch (cause) {setError(cause.message); if (cause.status === 401) access.refresh();}
    finally {lock.current = false; setBusy('');}
  }
  function remix() {
    window.dispatchEvent(new CustomEvent('posterflow:remix', {detail:data.post}));
    onClose();
  }
  const post = data?.post;
  async function copyPrompt() {
    try {await navigator.clipboard.writeText(post.content); setCopyStatus('提示词已复制。');}
    catch {setCopyStatus('浏览器未能访问剪贴板，请选中上方提示词后复制。');}
  }
  return <CommunityDialog wide title={post ? COMMUNITY_KINDS[post.kind] + '详情' : '作品详情'} onClose={onClose} busy={Boolean(busy)}>
    <div className="community-dialog-body">
      {!data && !error && <p role="status" className="community-muted">正在打开作品…</p>}
      {error && <div className="community-error" role="alert">{error} {!data && <button type="button" onClick={() => setRevision(n => n + 1)}>重试</button>}</div>}
      {post && <article className={'community-detail-content community-detail-' + post.kind}>
        {isCommunityMedia(post.kind) && <WorkCover key={post.id} post={post} detail/>}
        <div className="community-detail-notes">
        <div className="community-detail-heading"><h3>{post.title}</h3><p>{post.author_name} · <time dateTime={post.created_at}>{communityDate(post.created_at)}</time></p></div>
        {post.description && <p className="community-prose">{post.description}</p>}
        <Attribution value={post.attribution}/>
        {isCommunityBook(post.kind)
          ? <section className="community-detail-section"><h4>{COMMUNITY_KINDS[post.kind]}内容</h4><BookPreview kind={post.kind} content={post.content}/></section>
          : <section className="community-detail-section"><h4>{post.kind === 'prompt' ? '提示词内容' : '公开提示词与参数'}</h4>
            <PromptParameters prompt={post.kind === 'prompt' ? post.content : post.prompt} model={post.model} parameters={post.parameters}/></section>}
        <div className="community-detail-actions">
          <button type="button" className="community-primary" onClick={remix}><WandSparkles size={16}/>{post.kind === 'character' ? '导入角色卡' : post.kind === 'worldbook' ? '导入世界书' : '做同款'}</button>
          {post.kind === 'prompt' ? <button type="button" className="community-secondary" onClick={copyPrompt}><Copy size={15}/>复制提示词</button>
            : <PublicFileLink post={post}/>}
          <button type="button" className="community-secondary" aria-pressed={post.liked} disabled={Boolean(busy)} onClick={() => act('like')}><Heart size={15}/>点赞 {post.like_count}</button>
          <button type="button" className="community-secondary" aria-pressed={post.saved} disabled={Boolean(busy)} onClick={() => act('save')}><Bookmark size={15}/>收藏 {post.save_count}</button>
          {access.canModerate && <button type="button" className="community-secondary" disabled={Boolean(busy)} onClick={() => onModerate({kind:'post', id:post.id, title:post.title, hidden:true})}><EyeOff size={15}/>隐藏作品</button>}
          {post.is_mine && <button type="button" className="community-icon community-remove" aria-label="撤下作品" title="撤下作品" disabled={Boolean(busy)} onClick={() => setConfirm(value => !value)}><Trash2 size={16}/></button>}
        </div>
        {copyStatus && <p className="community-muted" role="status">{copyStatus}</p>}
        {confirm && <div className="community-confirm"><p>撤下《{post.title}》？作品和评论会从广场移除。</p>
          <button type="button" className="community-secondary" disabled={Boolean(busy)} onClick={() => setConfirm(false)}>保留作品</button>
          <button type="button" className="community-danger" disabled={Boolean(busy)} onClick={() => act('delete')}>确认撤下</button></div>}
        {gate && !access.viewer && <div className="community-gate"><p>登录后可以点赞、收藏和评论。</p>
          <AccessControls access={access} onLogin={() => {onClose(); onLogin();}}/></div>}
        <section className="community-comments"><h4><MessageCircle size={17}/>评论 <span>{post.comment_count}</span></h4>
          {data.comments?.length ? <ul>{data.comments.map(item => <li key={item.id}><div><strong>{item.author_name}</strong><time dateTime={item.created_at}>{communityDate(item.created_at)}</time>
            {access.canModerate && <button type="button" className="community-comment-mod" disabled={Boolean(busy)}
              onClick={() => onModerate({kind:'comment', id:item.id, title:item.text, hidden:true})}><EyeOff size={14}/>隐藏评论</button>}</div><p>{item.text}</p></li>)}</ul>
            : <p className="community-muted">还没有评论。</p>}
          <form onSubmit={event => {event.preventDefault(); if (comment.trim()) act('comments');}}>
            <label><span>发表评论</span><textarea placeholder="和创作者聊聊这件作品…" value={comment} maxLength={1000} rows={2} onChange={event => setComment(event.target.value)} /></label>
            <button type="submit" className="community-secondary" disabled={Boolean(busy) || !comment.trim()}><Send size={14}/>{busy === 'comments' ? '发送中…' : '发送评论'}</button>
          </form>
        </section>
        </div>
      </article>}
    </div>
  </CommunityDialog>;
}
