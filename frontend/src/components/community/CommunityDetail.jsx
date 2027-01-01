import React, {lazy, Suspense, useEffect, useRef, useState} from 'react';
import { moonMarketPrompt, moonMarketReference, sharedProjectPrompt } from '../../lib/spatial/sharedPrompts.js';
import { Bookmark, Copy, Download, ExternalLink, EyeOff, Heart, MessageCircle, Send, Trash2, WandSparkles } from 'lucide-react';
import { COMMUNITY_KINDS, communityDate, communityRequest, communityPostUrl, isCommunityBook, isCommunityMedia, isCommunityProject } from '../../lib/community.js';
import { CommunityVeil, HidePreview } from './CommunityVeil';
import { CommunityAdultAction } from './CommunityAdultControls';
import {WorkCuration} from "./Discovery";
import { AccessControls, Attribution, BookPreview, CommunityDialog, PromptParameters, WorkCover } from './CommunityParts';

const ProjectPreview=lazy(()=>import('../spatial/ProjectPreview'));

import WorkflowPreview from './WorkflowPreview';

function PublicFileLink({post}) {
  if (isCommunityProject(post.kind)) return null;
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

export default function CommunityDetail({id, adultFeed, onTagChange, revealed, onReveal, headers, access, onAuthor, onUpdated, reactions, summary, summaryVersion, onLogin, onClose, onChange, onDelete, onModerate, moderationRevision}) {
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
  const {readVersion} = reactions;
  useEffect(() => {
    const controller = new AbortController();
    const fetchedAt = readVersion();
    setData(null); setError('');
    communityRequest(path, headers, {signal: controller.signal}).then(result => {
      if (!controller.signal.aborted) {
        setData({...result, fetchedAt});
        onChange(result.post);
      }
    }).catch(cause => {if (!controller.signal.aborted) setError(cause.message);});
    return () => controller.abort();
  }, [path, headers, revision, moderationRevision, readVersion, onChange]);

  async function act(action) {
    if (!access.viewer) {setGate(true); return;}
    if (lock.current || !data) return;
    lock.current = true; setBusy(action); setError('');
    try {
      if (action === 'delete') {
        await communityRequest(path, headers, {method:'DELETE'});
        onDelete(id);
      } else {
        const fetchedAt = readVersion();
        const result = await communityRequest(path + '/comments', headers, {method:'POST', body:{text:comment.trim()}});
        setData({...result, fetchedAt});
        setComment('');
        onChange(result.post);
      }
    } catch (cause) {setError(cause.message); if (cause.status === 401) access.refresh();}
    finally {lock.current = false; setBusy('');}
  }
  async function remix() {
    if (data.post.kind === 'workflow') {
      if(lock.current)return;
      lock.current=true;setBusy('copy');setError('');
      try{
        const [{restoreWorkflow},{createCanvasProject}]=await Promise.all([import('../../lib/canvasWorkflow.js'),import('../../lib/creationCanvasProject.js')]);
        const current=await communityRequest(path,headers);
        const copy=await createCanvasProject(access.owner,restoreWorkflow(current.post.content,current.post.title+' · 副本'));
        window.dispatchEvent(new CustomEvent('posterflow:remix',{detail:{kind:'workflow',id:copy.id,owner:access.owner}}));
        onClose();
      }catch(e){
        setError(e.status===404?'作者已撤销分享，或作品已下架。':e.message);
        if(e.status===404){setData(null);onUpdated();}
      }finally{lock.current=false;setBusy('');}
      return;
    }
    window.dispatchEvent(new CustomEvent('posterflow:remix', {detail:data.post}));
    onClose();
  }
  // A cached list summary can predate a moderator adding the label.
  // Wait for the current detail response before mounting any content.
  const visible = data && (!data.post.adult || adultFeed || revealed);
  const projectPrompt = visible && isCommunityProject(data.post.kind) ? sharedProjectPrompt(data.post) : '';
  const snapshot = data?.post || (!error && summary);
  const fetchedAt = data?.fetchedAt ?? summaryVersion;
  const post = snapshot && (access.viewer ? reactions.apply(snapshot, fetchedAt) : {...snapshot, liked:false, saved:false, is_mine:false});
  const reactionState = reactions.updates.get(id);
  function react(action) {
    if (!access.viewer) {setGate(true); return;}
    reactions.toggle(post, action);
  }
  async function copyPrompt() {
    try {await navigator.clipboard.writeText(post.content); setCopyStatus('提示词已复制。');}
    catch {setCopyStatus('浏览器未能访问剪贴板，请选中上方提示词后复制。');}
  }
  return <CommunityDialog wide title={post ? COMMUNITY_KINDS[post.kind] + '详情' : '作品详情'} onClose={onClose} busy={Boolean(busy)}>
    <div className="community-dialog-body">
      {!post && !error && <p role="status" className="community-muted">正在打开作品…</p>}
      {error && <div className="community-error" role="alert">{error} {!data && <button type="button" onClick={() => setRevision(n => n + 1)}>重试</button>}</div>}
      {post && <article className={'community-detail-content community-detail-' + post.kind}>
        {post.adult && !visible && <CommunityVeil post={post} detail onShow={data ? () => onReveal(true) : undefined}/>}
        {visible && isCommunityMedia(post.kind) && <WorkCover key={post.id} post={post} detail/>}
        {visible && isCommunityProject(post.kind) && <Suspense fallback={<WorkCover post={post} detail/>}>
          <ProjectPreview key={post.id} post={post}/>
        </Suspense>}
        <div className="community-detail-notes">
        <div className="community-detail-heading"><h3>{post.adult && adultFeed && <span className="cq-r18-tag">R18</span>}{post.title}</h3><p><button type="button" className="cq-author-link" onClick={()=>onAuthor(post.id)}>{post.author_name} · 作者主页</button> · <time dateTime={post.created_at}>{communityDate(post.created_at)}</time></p></div>
        {visible && post.adult && !adultFeed && <HidePreview onHide={() => {onReveal(false); setCopyStatus('');}}/>}
        {!data && <p role="status" className="community-muted">正在加载作品详情和评论…</p>}
        {visible && <>
        {post.description && <p className="community-prose">{post.description}</p>}
        <Attribution value={post.attribution}/>
        {projectPrompt === moonMarketPrompt && <a className="community-project-credit" href={moonMarketReference.href} target="_blank" rel="noopener noreferrer">
          {moonMarketReference.label} ↗</a>}
        {projectPrompt && <details className="community-disclosure">
          <summary>查看公开提示词</summary>
          <PromptParameters prompt={projectPrompt}/>
        </details>}
        {isCommunityProject(post.kind)
          ? post.remix && <a className="community-project-credit" href={communityPostUrl(post.remix.id)} target="_blank" rel="noopener noreferrer">
            复刻自 {post.remix.author_name} 的《{post.remix.title}》 ↗</a>
          : post.kind==='workflow'? <WorkflowPreview value={post.content} guide/>
          : isCommunityBook(post.kind)
          ? <section className="community-detail-section"><h4>{COMMUNITY_KINDS[post.kind]}内容</h4><BookPreview kind={post.kind} content={post.content}/></section>
          : <section className="community-detail-section"><h4>{post.kind === 'prompt' ? '提示词内容' : '公开提示词与参数'}</h4>
            <PromptParameters prompt={post.kind === 'prompt' ? post.content : post.prompt} model={post.model} parameters={post.parameters}/></section>}
        </>}
        {data&&<WorkCuration post={post} headers={headers} access={access} onRemoved={()=>onDelete(id)} onUpdated={onUpdated}/>}
        <div className="community-detail-actions">
          {visible && <><button type="button" className="community-primary" disabled={!!busy} onClick={remix}><WandSparkles size={16}/>{post.kind==='workflow'?(busy==='copy'?'正在复制…':'复制为独立画布'):isCommunityProject(post.kind) ? '一键复刻' : post.kind === 'character' ? '导入角色卡' : post.kind === 'worldbook' ? '导入世界书' : '做同款'}</button>
          {post.kind === 'prompt' ? <button type="button" className="community-secondary" onClick={copyPrompt}><Copy size={15}/>复制提示词</button>
            : <PublicFileLink post={post}/>}</>}
          <button type="button" className="community-secondary community-like" aria-pressed={post.liked} aria-busy={!!reactionState?.like?.pending}
            aria-disabled={!!reactionState?.like?.pending} disabled={access.loading || busy === 'delete'} onClick={() => react('like')}><Heart size={15}/>点赞 {post.like_count}</button>
          <button type="button" className="community-secondary community-save" aria-pressed={post.saved} aria-busy={!!reactionState?.save?.pending}
            aria-disabled={!!reactionState?.save?.pending} disabled={access.loading || busy === 'delete'} onClick={() => react('save')}><Bookmark size={15}/>收藏 {post.save_count}</button>
          {data && <CommunityAdultAction post={post} access={access} headers={headers} disabled={Boolean(busy)}
            onUpdated={next => {
              onReveal(false);
              setData(current => current && {...current,post:{...current.post,adult:next.adult,adult_locked:next.adult_locked}});
              onTagChange(next);
            }}/>}
          {data && access.canModerate && <button type="button" className="community-secondary" disabled={Boolean(busy)} onClick={() => onModerate({kind:'post', id:post.id, title:post.title, hidden:true})}><EyeOff size={15}/>隐藏作品</button>}
          {data && post.is_mine && <button type="button" className="community-icon community-remove" aria-label="撤下作品" title="撤下作品" disabled={Boolean(busy)} onClick={() => setConfirm(value => !value)}><Trash2 size={16}/></button>}
        </div>
        {Object.entries(reactionState || {}).map(([action, entry]) => entry.error && entry.version > fetchedAt &&
          <p key={action} className="community-error" role="alert">{action === 'like' ? '点赞' : '收藏'}未确认。{entry.error}</p>)}
        {copyStatus && <p className="community-muted" role="status">{copyStatus}</p>}
        {confirm && <div className="community-confirm"><p>撤下《{post.title}》？作品和评论会从广场移除。</p>
          <button type="button" className="community-secondary" disabled={Boolean(busy)} onClick={() => setConfirm(false)}>保留作品</button>
          <button type="button" className="community-danger" disabled={Boolean(busy)} onClick={() => act('delete')}>确认撤下</button></div>}
        {gate && !access.viewer && <div className="community-gate"><p>登录后可以点赞、收藏和评论。</p>
          <AccessControls access={access} onLogin={() => {onClose(); onLogin();}}/></div>}
        {visible && <section className="community-comments"><h4><MessageCircle size={17}/>评论 <span>{post.comment_count}</span></h4>
          {data.comments?.length ? <ul>{data.comments.map(item => <li key={item.id}><div><strong>{item.author_name}</strong><time dateTime={item.created_at}>{communityDate(item.created_at)}</time>
            {access.canModerate && <button type="button" className="community-comment-mod" disabled={Boolean(busy)}
              onClick={() => onModerate({kind:'comment', id:item.id, title:item.text, hidden:true})}><EyeOff size={14}/>隐藏评论</button>}</div><p>{item.text}</p></li>)}</ul>
            : <p className="community-muted">还没有评论。</p>}
          <form onSubmit={event => {event.preventDefault(); if (comment.trim()) act('comments');}}>
            <label><span>发表评论</span><textarea placeholder="和创作者聊聊这件作品…" value={comment} maxLength={1000} rows={2} onChange={event => setComment(event.target.value)} /></label>
            <button type="submit" className="community-secondary" disabled={Boolean(busy) || !comment.trim()}><Send size={14}/>{busy === 'comments' ? '发送中…' : '发送评论'}</button>
          </form>
        </section>}
        </div>
      </article>}
    </div>
  </CommunityDialog>;
}
