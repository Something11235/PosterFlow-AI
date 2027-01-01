import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import { AudioLines, Box, Gamepad2, BookOpen, Bookmark, Heart, Image, Layers3, MessageCircle, Quote, Users, Video, X } from 'lucide-react';
import { CommunityVeil, HidePreview } from './CommunityVeil';
import { CommunityArtwork } from './CommunityArtwork';
import { COMMUNITY_KINDS, communityDate, communitySourceUrl, isCommunityProject } from '../../lib/community.js';

const KIND_ICONS = {workflow:Layers3,'3d':Box,game:Gamepad2,image: Image, music: AudioLines, video: Video, character: Users, worldbook: BookOpen, prompt: Quote};

export function KindIcon({kind, ...props}) {
  const Icon = KIND_ICONS[kind] || Layers3;
  return <Icon {...props}/>;
}

export function CommunityDialog({title, children, onClose, busy = false, wide = false}) {
  const id = useId();
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current;
    element.showModal();
    // Close while the dialog is still mounted so the browser can return focus to its opener.
    return () => element.close();
  }, []);
  return <dialog ref={ref} aria-labelledby={id} className={'community-dialog' + (wide ? ' community-dialog-wide' : '')}
    onCancel={event => {event.preventDefault(); if (!busy) onClose();}}
    onClick={event => {if (!busy && event.target === ref.current) {
      const box = ref.current.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
    }}}>
    <header className="community-dialog-head"><h2 id={id}>{title}</h2>
      <button className="community-icon" type="button" aria-label="关闭" onClick={onClose} disabled={busy}><X size={20}/></button>
    </header>{children}
  </dialog>;
}

export function AccessControls({access, onLogin}) {
  if (access.loading) return <p className="community-muted" role="status">正在读取广场账户…</p>;
  return <div className="community-access">
    {access.error && <div role="alert">{access.error} <button type="button" onClick={access.refresh}>重试</button></div>}
    {!access.viewer && !access.error && <button className="community-primary" type="button" onClick={onLogin}>登录 / 注册</button>}
  </div>;
}

export function WorkCover({post, detail = false, onHide}) {
  const Icon = KIND_ICONS[post.kind] || Quote;
  const [failed, setFailed] = useState(false);
  const [dimensions, setDimensions] = useState(null);
  const url = post.media_url;
  let media;
  if (!failed && url) {
    if (post.kind === 'image' || isCommunityProject(post.kind)) media = <img src={url} alt={detail ? post.title : ''} loading={detail ? 'eager' : 'lazy'} decoding="async"
      onLoad={detail ? event => {
        const {naturalWidth, naturalHeight} = event.currentTarget;
        setDimensions({width: naturalWidth, height: naturalHeight});
      } : undefined} onError={() => setFailed(true)}/>;
    if (post.kind === 'video' && detail) media = <video src={url} aria-label={post.title} controls playsInline preload="none" onError={() => setFailed(true)}/>;
  }
  const excerpt = post.description || post.prompt || (typeof post.content === 'string' ? post.content : '');
  const showExcerpt = excerpt && !excerpt.trim().startsWith(post.title.trim());
  return <div className={'community-cover community-cover-' + post.kind + (detail ? ' is-detail' : '')}>
    {!media && <CommunityArtwork id={post.id}/>}
    {!media && !detail && <div className="community-caption" aria-hidden="true">
      <strong>{post.title}</strong>
      {showExcerpt && <span>{excerpt}</span>}
    </div>}
    {media}
    {onHide && <HidePreview onHide={onHide}/>}
    {detail && media && dimensions && <small className="community-image-size">原图 {dimensions.width} × {dimensions.height} px</small>}
    {!detail&&post.rank>0&&<span className="cq-rank">第 {post.rank} 名 · {post.score} 分</span>}
    {!detail && <span className="community-kind"><Icon size={13}/>{post.kind==='game'?'游戏 · 在线试玩':COMMUNITY_KINDS[post.kind]}</span>}
    {detail && post.kind === 'music' && url && !failed && <audio aria-label={post.title} controls preload="none" src={url} onError={() => setFailed(true)}/>}
    {detail && failed && <div className="community-media-error" role="status">
      媒体暂时无法播放或加载<button type="button" onClick={() => setFailed(false)}>重新加载</button>
    </div>}
  </div>;
}

export function WorkCard({post, adultFeed, revealed, onReveal, onOpen, onReact, reactionState, loading, fetchedAt}) {
  return <article className="community-card">
    <button className="community-card-open" type="button" onClick={onOpen} aria-label={'查看' + COMMUNITY_KINDS[post.kind] + '《' + post.title + '》'}/>
    {post.adult && !adultFeed && !revealed
      ? <CommunityVeil post={post} onShow={() => onReveal(true)}/>
      : <WorkCover post={post} onHide={post.adult && !adultFeed ? () => onReveal(false) : undefined}/>}
    <div className="community-card-body">
      <h2>{post.adult && (adultFeed || revealed) && <span className="cq-r18-tag">R18</span>}{post.title}</h2>
      <div className="community-byline" title={communityDate(post.created_at)}>
        <span className="community-avatar" aria-hidden="true">{Array.from(post.author_name || '?')[0].toUpperCase()}</span>
        <span className="community-author">{post.author_name}</span>
      </div>
      <div className="community-counts">
        <button type="button" className="community-card-reaction community-like" aria-label={'点赞《' + post.title + '》'}
          aria-description={'共 ' + post.like_count + ' 个赞'} aria-pressed={post.liked} aria-busy={!!reactionState?.like?.pending}
          aria-disabled={!!reactionState?.like?.pending} disabled={loading} onClick={event => onReact(post, 'like', event.currentTarget)}>
          <Heart size={16} aria-hidden="true"/>{post.like_count}
        </button>
        <button type="button" className="community-card-reaction community-save" aria-label={'收藏《' + post.title + '》'}
          aria-description={'共 ' + post.save_count + ' 次收藏'} aria-pressed={post.saved} aria-busy={!!reactionState?.save?.pending}
          aria-disabled={!!reactionState?.save?.pending} disabled={loading} onClick={event => onReact(post, 'save', event.currentTarget)}>
          <Bookmark size={16} aria-hidden="true"/>{post.save_count}
        </button>
        <span aria-label={'评论 ' + post.comment_count}><MessageCircle size={14}/>{post.comment_count}</span>
      </div>
      {Object.entries(reactionState || {}).map(([action, entry]) => entry.error && entry.version > fetchedAt &&
        <p key={action} className="community-error" role="alert">{action === 'like' ? '点赞' : '收藏'}未确认。{entry.error}</p>)}
    </div>
  </article>;
}

const PARAM_NAMES = {
  size:'尺寸', quality:'画质', strength:'强度', resolution:'分辨率', duration:'时长', duration_seconds:'时长（秒）',
  aspect_ratio:'画幅比例', generation_type: "图片用途", ratio:'画幅比例', version:'版本', seed:'随机种子', style:'风格', instrumental:'纯音乐',
  mode:'模式', operation:'创作方式', custom:'自定义模式', output_format:'输出格式', n:'数量', width:'宽度', height:'高度',
  image_resolution:'图像分辨率', image_size:'图像尺寸', model_version:'模型版本', title:'名称', lyrics:'歌词',
  custom_width:'自定义宽度（像素）', custom_height:'自定义高度（像素）', count:'生成张数',
};
export function PromptParameters({prompt, model, parameters = {}}) {
  const fields = Object.entries(parameters || {}).filter(([,value]) => value !== null && ['number','string','boolean'].includes(typeof value));
  if (!prompt && !model && !fields.length) return <p className="community-muted">没有公开的生成参数。</p>;
  return <div className="community-recipe">
    {prompt && <p className="community-prose">{prompt}</p>}
    <dl className="community-facts">{model && <div><dt>模型</dt><dd>{model}</dd></div>}
      {fields.map(([key,value]) => <div key={key}><dt>{PARAM_NAMES[key] || key}</dt><dd>{typeof value === 'boolean' ? value ? '是' : '否' : String(value)}</dd></div>)}
    </dl>
  </div>;
}

export function Attribution({value}) {
  if (!value?.author) return null;
  const link = communitySourceUrl(value.url);
  return <div className="community-credit"><strong>作品署名</strong><span>原作者 · {value.author}</span>
    {value.adapter && <span>改编者 · {value.adapter}</span>}<span>{value.platform || (value.original ? '原创作品' : '')}</span>
    {link && <a href={link} rel="noopener noreferrer" target="_blank">原作品页 ↗</a>}
  </div>;
}

export function BookPreview({kind, content}) {
  const card = content?.data || content || {};
  const entries = Object.values(card.entries || {});
  const fields = kind === 'character'
    ? [['人物设定',card.description],['性格',card.personality],['开场白',card.first_mes || card.firstMessage]].filter(([,value]) => value)
    : entries.slice(0,3).map((entry,n) => [entry.comment || entry.name || '设定 ' + (n+1), entry.content]);
  return <div className="community-book-preview">
    {kind === 'worldbook' && <p className="community-muted">{entries.length} 条世界设定</p>}
    {fields.map(([label,value],index) => <div key={index}><h5>{label}</h5><p>{value}</p></div>)}
    <details className="community-disclosure"><summary>查看完整公开数据</summary><pre>{JSON.stringify(content,null,2)}</pre></details>
  </div>;
}
