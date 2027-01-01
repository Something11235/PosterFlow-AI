import SectionTopbar from "../studio/SectionTopbar";
import FeatureGuide from "../FeatureGuide.jsx";
import AccountEntry from "../AccountEntry";
import React, {useCallback, useEffect, useState} from 'react';
import { ArrowLeft, ArrowRight, GalleryHorizontalEnd, Plus, Search, ShieldCheck, X } from 'lucide-react';
import { COMMUNITY_KINDS, communityPostFromSearch, communityRequest, publishCommunityWork } from '../../lib/community.js';
import { AccessControls, KindIcon, WorkCard } from './CommunityParts';
import Discovery from "./Discovery";
import CommunityDetail from './CommunityDetail';
import CommunityModeration, { ModerationAction } from './CommunityModeration';
import useCommunityReactions from './useCommunityReactions';
import './community.css';
import './community-reactions.css';

const PAGE_SIZE = 24;
const SCOPES = {all:'发现作品', saved:'我的收藏', mine:'我的发布'};

export default function CommunitySquare(props) {
  return <CommunityBrowser key={props.access.viewer?.id || props.access.owner || 'guest'} {...props}/>;
}

function CommunityBrowser({authHeaders, access, onLogin, published, onPublishedShown}) {
  const [scope, setScope] = useState('all');
  const [kind, setKind] = useState('');
  const [view,setView]=useState(null);
  function choose(next){
    setResult(null);setView(next);setScope("all");setOffset(0);setSort("latest");
    setQuery("");setSearch("");setKind("");
  }
  const [sort, setSort] = useState('latest');
  // Only an explicit selection in this view can skip the preview veil.
  const adultFeed = !view && sort === 'adult' && scope === 'all';
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState(() => communityPostFromSearch(window.location.search));
  const [revealed, setRevealed] = useState(null);
  function selectPost(id) {
    setRevealed(current => current === id ? id : null);
    setSelected(id);
    const url = new URL(window.location.href);
    if (url.searchParams.get('area') !== 'community') return;
    if (id) url.searchParams.set('post', id);
    else url.searchParams.delete('post');
    window.history.replaceState(window.history.state, '', url);
  }
  useEffect(() => {
    const restore = () => {
      setRevealed(null);
      setSelected(communityPostFromSearch(window.location.search));
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const [manageOpen, setManageOpen] = useState(false);
  const [moderationTarget, setModerationTarget] = useState(null);
  const [moderationRevision, setModerationRevision] = useState(0);
  const viewer = access.viewer?.id;
  const reactions = useCommunityReactions(authHeaders, access.refresh);
  const {readVersion} = reactions;
  const restricted = (scope !== "all"||["notices","private","following"].includes(view?.feed)) && !viewer;
  const simple = ["notices","private"].includes(view?.feed);
  useEffect(() => {setManageOpen(false); setModerationTarget(null);}, [viewer, access.canModerate]);
  useEffect(() => {
    if (!published) return;
    setResult(null);setView(null);selectPost(published.id); setScope('all'); setKind(''); setQuery(''); setSearch(''); setOffset(0); setSort('latest');
    setRevision(n => n + 1);
    onPublishedShown(null);
  }, [published, onPublishedShown]);
  useEffect(() => {
    setResult(null); setRevealed(null); setError('');
    if (restricted) return;
    const controller = new AbortController();
    const fetchedAt = readVersion();
    const params = new URLSearchParams({sort, scope, offset: String(offset), limit: String(PAGE_SIZE)});
    if (kind) params.set('kind', kind);
    if (query) params.set('q', query);
    if(view)for(const k of ["feed","days","post"])if(view[k])params.set(k,view[k]);
    communityRequest((view?"discover?":"posts?") + params, authHeaders, {signal: controller.signal}).then(value => {
      if (!controller.signal.aborted) {
        if (!value.posts.length && offset) setOffset(Math.max(0,offset-PAGE_SIZE));
        else setResult({...value, fetchedAt});
      }
    }).catch(cause => {if (!controller.signal.aborted) setError(cause.message);});
    return () => controller.abort();
  }, [scope, kind, sort, offset, query, revision, authHeaders, restricted, readVersion, view]);
  function searchFor(value) {setSearch(value); setQuery(value.trim()); setOffset(0);}
  const update = useCallback(post => {
    // Do not copy the detail body, comments or private fields into feed cards.
    setResult(current => current && ({...current,posts:current.posts.map(p => p.id === post.id
      ? {...p,comment_count:post.comment_count,adult:post.adult,adult_locked:post.adult_locked} : p)}));
  }, []);
  function reactOnCard(post, action, button) {
    if (!viewer) {onLogin(); return;}
    if (scope === 'saved' && action === 'save' && post.saved && button.matches(':focus-visible')) {
      // The focused card will leave this list as soon as the optimistic update is applied.
      const card = button.closest('.community-card');
      const neighbor = card.nextElementSibling || card.previousElementSibling;
      const nextFocus = neighbor?.querySelector('.community-save') || card.closest('.community-page').querySelector('.community-scopes [aria-pressed=true]');
      nextFocus?.focus();
    }
    reactions.toggle(post, action);
  }
  const visiblePosts = result?.posts.filter(post => !adultFeed || post.adult === true)
    .map(post => viewer ? reactions.apply(post, result.fetchedAt) : {...post, liked:false, saved:false, is_mine:false})
    .filter(post => scope !== 'saved' || post.saved);
  function completeModeration(target) {
    setModerationTarget(null);
    if (target.hidden && target.kind === 'post' && selected === target.id) selectPost(null);
    setModerationRevision(n => n + 1);
    setRevision(n => n + 1);
  }
  return <div className="studio-page community-page">
    <svg className="community-sky" viewBox="0 0 1330 240" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth=".75">
      {Array.from({length: 43}, (_, i) => <path key={i}
        d={`M253 ${-60+i*2} C630 ${194+i*2},680 ${130-i*6},953 ${35-i*2} S1160 ${152+i*2},1450 ${22+i*3}`}/>)}
    </svg>
    <SectionTopbar area="community" className="community-heading">
      <div><h1>作品广场<FeatureGuide name="community" title="作品广场" compact/></h1><p>发现好作品，收藏灵感，试着做同款。</p></div>
      <button type="button" className="community-primary community-publish" onClick={() => publishCommunityWork(kind ? {kind} : {})}>
        <Plus size={17} aria-hidden="true"/>发布作品
      </button>
      {access.canModerate && <button type="button" className="community-secondary community-manage" onClick={() => setManageOpen(true)}>
        <ShieldCheck size={16} aria-hidden="true"/>广场管理
      </button>}
      <AccountEntry compact/>
    </SectionTopbar>
    <div className="community-browse">
      <nav className="community-scopes" aria-label="作品范围">{Object.entries(SCOPES).map(([key,label]) =>
        <button type="button" key={key} aria-pressed={scope === key} onClick={() => {
          if (!view && !adultFeed && key === scope && !offset) return;
          if (adultFeed) setSort('latest');
          setResult(null); setView(null); setScope(key); setOffset(0);
        }}>{label}</button>)}</nav>
      <form className="community-search" onSubmit={event => {event.preventDefault();searchFor(search);}} role="search">
        <input type="search" disabled={simple} aria-label="搜索广场作品" placeholder="搜索作品" maxLength={120} value={search} onChange={event => {const value=event.target.value;setSearch(value);if (!value) searchFor('');}}/>
        <button type="submit" disabled={simple} title="搜索" aria-label="搜索"><Search size={17}/></button>
      </form>
      <select className="community-sort" aria-label="作品排序" value={view?.feed==="rank"?"rank"+view.days:view?.feed||sort} onChange={event => {
        const val=event.target.value;
        if(val === "adult"){
          setResult(null);setView(null);setSort(val);setScope("all");setOffset(0);
          return;
        }
        if(["latest","popular"].includes(val)){setResult(null);setView(null);setSort(val);setOffset(0);return;}
        choose(val.startsWith("rank")?{feed:"rank",days:Number(val.slice(4))}:{feed:val});
      }}>
        <option value="latest">最新发布</option><option value="popular">最受欢迎</option>
        <option value="featured">编辑精选</option>
        <option value="rank7">近 7 天榜单</option><option value="rank30">近 30 天榜单</option>
        <option value="following">我关注的作者</option><option value="notices">互动通知</option><option value="private">私密作品</option>
        <option value="adult">R18 分区</option>
        {view?.feed==="author"&&<option disabled value="author">作者主页</option>}
      </select>
      <div className="community-filters" role="group" aria-label="作品类型">
        {[['','全部'],...Object.entries(COMMUNITY_KINDS)].map(([key,label]) =>
          <button key={key} type="button" disabled={simple} aria-pressed={key === kind} onClick={() => {setKind(key);setOffset(0);}}><KindIcon kind={key} size={14}/>{label}</button>)}
      </div>
    </div>
    {query && <div className="community-query">搜索“{query}”<button type="button" aria-label="清除搜索" onClick={() => searchFor('')}><X size={14}/></button></div>}
    {view&&result&&!restricted&&<Discovery key={view.feed} view={view} data={result} headers={authHeaders} access={access} choose={choose} onLogin={onLogin} select={selectPost} refresh={()=>setRevision(n=>n+1)}/>}
    {restricted && access.loading ? <div className="community-empty" role="status">正在读取广场…</div>
      : restricted ? <div className="community-empty"><GalleryHorizontalEnd/><h2>登录后查看{view?"个人动态":SCOPES[scope]}</h2><AccessControls access={access} onLogin={onLogin}/></div>
      : error ? <div className="community-empty" role="alert"><h2>作品暂时无法加载</h2><p>{error}</p><button className="community-secondary" type="button" onClick={() => setRevision(n => n+1)}>重新加载</button></div>
      : !result ? <div className="community-empty" role="status">正在加载作品…</div>
      : simple ? null : visiblePosts.length ? <div className="community-grid">{visiblePosts.map(post =>
        <WorkCard key={post.id} post={post} adultFeed={adultFeed} revealed={revealed === post.id}
          onReveal={show => setRevealed(show ? post.id : null)} onOpen={() => selectPost(post.id)} onReact={reactOnCard}
          reactionState={reactions.updates.get(post.id)} loading={access.loading} fetchedAt={result.fetchedAt}/>)}</div>
      : <div className="community-empty"><GalleryHorizontalEnd size={34} strokeWidth={1.25}/><h2>{query ? '没有找到相关作品' : scope === 'saved' ? '还没有收藏的作品' : scope === 'mine' ? '还没有发布的作品' : adultFeed ? '当前筛选下还没有 R18 作品' : '这里还没有' + (COMMUNITY_KINDS[kind] || '') + '作品'}</h2>
        <p>{query ? '换个关键词，或查看其他类型。' : scope === 'saved' ? '在作品卡片或详情中点收藏，就能在这里找到它。' : '从工作台选一件创作，或分享一段提示词。'}</p></div>}
    {!error && !restricted && visiblePosts?.length > 0 && !result.has_more && <p className="community-end">已看完全部作品</p>}
    {result && (offset > 0 || result.has_more) && <div className="community-pages">
      <button type="button" className="community-secondary" disabled={!offset} onClick={() => setOffset(n => n - PAGE_SIZE)}><ArrowLeft size={15}/>上一页</button>
      <span>第 {1 + Math.floor(offset / PAGE_SIZE)} 页</span>
      <button type="button" className="community-secondary" disabled={!result.has_more} onClick={() => setOffset(n => n + PAGE_SIZE)}>下一页<ArrowRight size={15}/></button>
    </div>}
    {selected && <CommunityDetail key={selected} id={selected} adultFeed={adultFeed} revealed={revealed === selected}
      onReveal={show => setRevealed(show ? selected : null)} headers={authHeaders} access={access} reactions={reactions}
      onAuthor={post=>{selectPost(null);choose({feed:"author",post});}} onUpdated={()=>setRevision(n=>n+1)}
      summary={result?.posts.find(post => post.id === selected)} summaryVersion={result?.fetchedAt} onLogin={onLogin} onClose={() => selectPost(null)}
      onTagChange={next => {update(next);if (adultFeed && !next.adult) setRevision(n => n+1);}}
      onModerate={setModerationTarget} moderationRevision={moderationRevision} onChange={update} onDelete={() => {selectPost(null);setRevision(n => n + 1);}}/>}
    {access.canModerate && manageOpen && <CommunityModeration headers={authHeaders} revision={moderationRevision}
      onRestore={setModerationTarget} onClose={() => setManageOpen(false)} onDenied={access.refresh}/>}
    {access.canModerate && moderationTarget && <ModerationAction key={moderationTarget.kind + moderationTarget.id} target={moderationTarget}
      headers={authHeaders} onClose={() => setModerationTarget(null)} onComplete={completeModeration} onDenied={access.refresh}/>}
  </div>;
}
