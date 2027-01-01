import React, {useEffect, useRef, useState} from 'react';
import { Check, FileUp, Send } from 'lucide-react';
import { COMMUNITY_KINDS, communityDate, communityPostUrl, communityRequest, isCommunityBook, isCommunityMedia, isCommunityProject } from '../../lib/community.js';
import { AccessControls, BookPreview, CommunityDialog, PromptParameters } from './CommunityParts';
import { CommunityAdultChoice } from './CommunityAdultControls';
import GalleryImagePreview from '../GalleryImagePreview';
import WorkflowPreview from './WorkflowPreview';
import './community.css';

async function prepareBook(kind, {value, file}) {
  const {prepareCommunityBook} = await import('../../lib/tavernCommunity.js');
  return prepareCommunityBook(kind, {value, file});
}

function PublicationForm({kind, draft, headers, onPublished, busy, setBusy}) {
  const media = isCommunityMedia(kind), book = isCommunityBook(kind), project = isCommunityProject(kind);
  const [title, setTitle] = useState(draft.title || '');
  const [description, setDescription] = useState(draft.description || '');
  const [adult, setAdult] = useState(draft.adult === true);
  const [prompt, setPrompt] = useState(draft.prompt || (typeof draft.content === 'string' ? draft.content : ''));
  const [sharePrompt, setSharePrompt] = useState(false);
  const initialId = draft.task_id || draft.source_id || '';
  const [sourceId, setSourceId] = useState(initialId);
  const [sources, setSources] = useState(null);
  const [videoDetail, setVideoDetail] = useState(null);
  const [assetIndex, setAssetIndex] = useState(draft.asset_index || 0);
  const [sourceError, setSourceError] = useState('');
  const [revision, setRevision] = useState(0);
  const [content, setContent] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const attr = draft.attribution || {};
  const [provenance, setProvenance] = useState(attr.original === true ? 'original' : attr.original === false || (attr.url || draft.source_url) ? 'shared' : '');
  const [author, setAuthor] = useState(attr.author || draft.author || '');
  const [platform, setPlatform] = useState(attr.platform || draft.source_platform || '');
  const [url, setUrl] = useState(attr.url || draft.source_url || '');
  const [adapter, setAdapter] = useState(attr.adapter || draft.adapter || '');
  const [permission, setPermission] = useState(false);
  const [error, setError] = useState('');
  const uploadRevision = useRef(0);
  const attempt = useRef({});
  const lock = useRef(false);
  const listed = sources?.find(item => item.id === sourceId);
  const loadVideoDetail = kind === 'video' && !initialId && Boolean(sourceId);
  const selected = loadVideoDetail ? (videoDetail?.id === sourceId ? videoDetail : null) : listed;
  const previewName = selected?.preview_filenames?.[assetIndex];

  useEffect(() => {
    if (!media) return;
    const controller = new AbortController();
    const query = new URLSearchParams({kind});
    if (initialId) query.set('source_id', initialId);
    setSourceError(''); setSources(null);
    communityRequest('sources?' + query, headers, {signal: controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      setSources(result.sources);
      if (initialId) {
        const restored = result.sources.find(item => item.id === initialId);
        if (restored) setTitle(previous => previous || restored.title);
      }
    }).catch(cause => {if (!controller.signal.aborted) setSourceError(cause.message);});
    return () => controller.abort();
  }, [kind, initialId, headers, media, revision]);

  useEffect(() => {
    if (!loadVideoDetail) return;
    const controller = new AbortController();
    const query = new URLSearchParams({kind:'video', source_id:sourceId});
    setSourceError(''); setVideoDetail(null);
    communityRequest('sources?' + query, headers, {signal:controller.signal}).then(result => {
      if (controller.signal.aborted) return;
      if (result.sources[0]) setVideoDetail(result.sources[0]);
      else setSourceError('该任务的原视频已不可用，请选择其他作品。');
    }).catch(cause => { if (!controller.signal.aborted) setSourceError(cause.message); });
    return () => controller.abort();
  }, [loadVideoDetail, sourceId, headers, revision]);

  const seedContent = draft.payload || (typeof draft.content === 'object' ? draft.content : null);
  useEffect(() => {
    if (!book || !seedContent) return;
    const token = ++uploadRevision.current;
    setPreparing(true);
    prepareBook(kind, {value:seedContent}).then(({content:prepared}) => {
      if (token === uploadRevision.current) setContent(prepared);
    }).catch(cause => {if (token === uploadRevision.current) setError(cause.message);})
      .finally(() => {if (token === uploadRevision.current) setPreparing(false);});
    return () => {if (uploadRevision.current === token) uploadRevision.current = token + 1;};
  }, [kind, book, seedContent]);

  async function readFile(file) {
    if (!file) return;
    const token = ++uploadRevision.current;
    setError(''); setContent(null); setPreparing(true); setPermission(false);
    setProvenance(''); setAuthor(''); setPlatform(''); setUrl(''); setAdapter('');
    try {
      const {content:value, attribution:credit} = await prepareBook(kind, {file});
      if (token !== uploadRevision.current) return;
      setContent(value);
      setTitle(previous => previous || value.data?.name || value.name || '');
      setProvenance(credit.original === false ? 'shared' : '');
      setAuthor(credit.author || ''); setPlatform(credit.platform || ''); setUrl(credit.url || ''); setAdapter(credit.adapter || '');
    } catch (cause) {if (token === uploadRevision.current) setError(cause.message);}
    finally {if (token === uploadRevision.current) setPreparing(false);}
  }
  function selectSource(id) {
    const next = sources?.find(item => item.id === id);
    if (!title || title === listed?.title) setTitle(next?.title || '');
    setSourceError(''); setSourceId(id); setAssetIndex(0);
  }
  async function submit(event) {
    event.preventDefault();
    if (lock.current) return;
    setError('');
    const body = {kind,title:title.trim(),description:description.trim(),adult};
    if (draft.fromAgent && !permission) {setError('请先核对素材授权和公开范围。');return;}
    if (!body.title) {setError('请填写作品名称。');return;}
    if (media) {
      if (!selected || assetIndex >= selected.asset_count) {setError('请选择要公开的创作结果。');return;}
      Object.assign(body,{source_id:sourceId,asset_index:assetIndex});
    } else if (kind === 'workflow') {
      if (!draft.content || !permission) {setError('请核对工作流预览后确认分享。');return;}
      body.content=draft.content;
    } else if (project) {
      if (!draft.content || !draft.cover) {setError('请从创作工作台选择作品。');return;}
      if (sharePrompt && !prompt.trim()) {setError('请填写公开提示词，或取消勾选。');return;}
      if (sharePrompt && prompt.trim().length > 32000) {setError('请把公开提示词精简到 32000 字以内。');return;}
      Object.assign(body,{content:draft.content,cover:draft.cover,remix_of:draft.remix_of});
      if (sharePrompt) body.public_prompt=prompt.trim();
    } else if (book) {
      if (!content || !permission) {setError('请先选择文件并确认公开使用条件。');return;}
      Object.assign(body,{content, attribution:{original:provenance === 'original',author:author.trim(),platform:platform.trim(),url:url.trim(),adapter:adapter.trim(),permission_confirmed:permission}});
    } else {
      if (!prompt.trim()) {setError('请填写要分享的提示词。');return;}
      Object.assign(body,{content:prompt.trim(),prompt:prompt.trim(),model:draft.model || '',parameters:draft.parameters || {}});
    }
    if (book && new Blob([JSON.stringify(content)]).size > 256 * 1024) {setError('公开内容超过 256 KB，请先精简角色设定或条目。');return;}
    const signature = JSON.stringify(body);
    if (attempt.current.signature !== signature) attempt.current = {signature, id:crypto.randomUUID()};
    lock.current = true;setBusy(true);
    try {
      const result = await communityRequest('posts',headers,{method:'POST',body:{...body,request_id:attempt.current.id}});
      onPublished(result.post);
    } catch (cause) {setError(cause.message);}
    finally {lock.current = false; setBusy(false);}
  }
  if (kind === 'workflow' && !draft.content) return <div className="community-gate">
    <p>在画布项目中打开「批量导出 → 分享工作流」，选择公开内容。</p>
    <a className="community-secondary" href="/?area=canvas">前往画布</a>
  </div>;
  if (project && !draft.content) return <div className="community-gate">
    <p>在创作页打开项目，点击「分享到社区」即可发布可复刻的作品。</p>
    <a className="community-secondary" href={'/?area='+kind}>前往{kind==='3d'?'3D 创作':'游戏创作'}</a>
  </div>;
  return <form className="community-form" onSubmit={submit}>
    <fieldset disabled={busy}>
    {kind==='workflow'&&<>
      <WorkflowPreview value={draft.content}/>
      <label className="community-checkbox"><input type="checkbox" required checked={permission} onChange={e=>setPermission(e.target.checked)}/>已核对预览，确认可公开分享以上内容</label>
    </>}
    {draft.fromAgent && kind!=='workflow' && <label className="community-checkbox"><input type="checkbox" required checked={permission}
      onChange={e=>setPermission(e.target.checked)}/>已核对公开范围、署名与授权，确认作品及包含的素材可以公开</label>}
    {project && <figure className="community-project-card">
      <img alt="即将发布的工程封面" src={draft.cover}/>
      <figcaption>将公开封面和可编辑的完整工程{['html','three'].includes(draft.content.mode)?'（含全部源码，请检查是否有私人信息）':kind==='3d'?'（含隐藏部件）':''}，其他人可{kind==='game'?'在线试玩和':''}一键复刻。{draft.fromAgent?'工程内嵌的图片、文字和数据也会公开，请逐项核对。':'参考附件和本地记录不会上传。'}</figcaption>
      {draft.remix_of && <a href={communityPostUrl(draft.remix_of)} target="_blank" rel="noopener noreferrer">保留原作署名 · 查看原作 ↗</a>}
    </figure>}
    {media && <>
      <label>选择自己的创作结果<select required value={listed ? sourceId : ''} disabled={!sources?.length} onChange={event => selectSource(event.target.value)}>
        <option value="">{sources ? '请选择已完成的作品' : '正在读取已完成的作品…'}</option>
        {sources?.map(item => <option key={item.id} value={item.id}>{item.title} · {communityDate(item.created_at)}{kind !== 'video' && ' · ' + item.asset_count + ' 个结果'}</option>)}
      </select></label>
      {loadVideoDetail && !selected && !sourceError && <p className="community-muted" role="status">正在读取该任务的视频结果…</p>}
      {sourceError && <p role="alert" className="community-error">{sourceError} <button type="button" onClick={() => setRevision(n => n + 1)}>重试</button></p>}
      {sources?.length === 0 && <p className="community-muted">{initialId ? '此任务没有可公开的结果，请核对当前账号和任务状态。' : '还没有可发布的' + COMMUNITY_KINDS[kind] + '，完成创作后就能在这里选择。'}</p>}
      {selected && (selected.asset_count > 1 || assetIndex >= selected.asset_count) && <label>发布哪一个结果<select required value={assetIndex < selected.asset_count ? assetIndex : ''} onChange={event => setAssetIndex(Number(event.target.value))}>
        {assetIndex >= selected.asset_count && <option value="" disabled>原选结果已不可用，请重新选择</option>}
        {Array.from({length:selected.asset_count},(_,n) => <option key={n} value={n}>第 {n + 1} 个结果</option>)}</select></label>}
      {kind === 'image' && selected && assetIndex < selected.asset_count && <figure className="m-0">
        <figcaption className="mb-2 text-sm">待发布图片 · 第 {assetIndex + 1} 张，共 {selected.asset_count} 张</figcaption>
        {previewName || selected.demo ? <div className="relative h-52 overflow-hidden rounded-lg bg-black/30 [&_img]:object-contain">
          {selected.demo
            ? <img src="/api/community/sources/demo-image" alt="待发布的本地示例图" className="h-full w-full"/>
            : <GalleryImagePreview key={selected.id + ':' + assetIndex} filename={previewName} index={assetIndex} authenticated authHeaders={headers}/>}
        </div> : <p className="community-muted" role="status">此结果没有可读取的图片预览，请重新选择。</p>}
      </figure>}
    </>}
    {book && <><label className="community-file"><FileUp size={18}/>{content ? '重新选择文件' : '选择' + COMMUNITY_KINDS[kind] + '文件'}<input type="file" accept=".json,.png" aria-label={'选择' + COMMUNITY_KINDS[kind] + '文件'} onChange={event => readFile(event.target.files?.[0])}/></label>
      {preparing && <span role="status">正在读取内容…</span>}
      {content && <details className="community-disclosure"><summary><Check size={15}/>预览即将公开的{COMMUNITY_KINDS[kind]}</summary><BookPreview kind={kind} content={content}/></details>}</>}
    <label>作品名称<input required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="给作品起个名字"/></label>
    <label>作品简介 <small>选填</small><textarea maxLength={1600} rows={2} value={description} onChange={event => setDescription(event.target.value)} placeholder="说说你的创作想法…"/></label>
    {project && <>
      <label className="community-checkbox"><input type="checkbox" checked={sharePrompt} onChange={event=>setSharePrompt(event.target.checked)}/>
        公开提示词，复刻时自动填入</label>
      {sharePrompt && <label>公开提示词 <small>请先移除个人信息</small>
        <textarea required rows={5} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="填写希望与作品一起公开的提示词"/>
      </label>}
    </>}
    {kind === 'prompt' && <label>公开的提示词<textarea required maxLength={32000} rows={5} value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="写下可供他人使用的提示词…"/></label>}
    {book && <section className="community-attribution-fields"><h3>署名与使用条件</h3>
      <label>作品来源<select required value={provenance} onChange={event => {setProvenance(event.target.value);setPermission(false);}}>
        <option value="">请选择</option><option value="original">我创作的作品</option><option value="shared">获准转载或改编的作品</option></select></label>
      <div className="community-field-pair"><label>原作者<input required maxLength={100} value={author} onChange={event => setAuthor(event.target.value)}/></label>
        <label>改编者 <small>如适用</small><input maxLength={100} value={adapter} onChange={event => setAdapter(event.target.value)}/></label></div>
      <label>来源平台{provenance !== 'shared' && <small>选填</small>}<input required={provenance === 'shared'} maxLength={100} value={platform} onChange={event => setPlatform(event.target.value)}/></label>
      <label>原作品页{provenance !== 'shared' && <small>选填</small>}<input required={provenance === 'shared'} type="url" pattern="https?://.+" maxLength={2048} placeholder="https://" value={url} onChange={event => setUrl(event.target.value)}/></label>
      <label className="community-checkbox"><input type="checkbox" required checked={permission} onChange={event => setPermission(event.target.checked)}/>我确认拥有或已取得在本站公开提供此作品、供其他用户导入使用的权利。</label></section>}
    {media && selected && <details className="community-disclosure" open><summary>即将公开的提示词与参数</summary>
      {kind === 'music' && !selected.prompt && <p className="community-muted">这首音乐的原始提示词未保留。站内提示词历史保存 7 天，仍可发布音频和下方已有的参数。</p>}
      <PromptParameters {...selected}/></details>}
    {kind === 'prompt' && (draft.model || Object.keys(draft.parameters || {}).length > 0) && <details className="community-disclosure" open><summary>即将公开的参数</summary><PromptParameters model={draft.model} parameters={draft.parameters}/></details>}
    <CommunityAdultChoice checked={adult} onChange={setAdult}/>
    </fieldset>
    {error && <p className="community-error" role="alert">{error}</p>}
    <footer className="community-form-footer"><span>{adult ? "作品将公开发布，并显示 R18 标签。" : "发布后，访客可以查看此作品。"}</span>
      <button className="community-primary" disabled={busy || preparing || (media && !selected) || (book && !content) || (draft.fromAgent && !permission)} type="submit"><Send size={15}/>{busy ? '发布中…' : '确认发布'}</button></footer>
  </form>;
}

export default function CommunityPublisher({draft, headers, access, onLogin, onClose, onPublished, stayInWorkspace}) {
  const [kind, setKind] = useState(Object.hasOwn(COMMUNITY_KINDS,draft.kind) ? draft.kind : 'prompt');
  const [busy,setBusy] = useState(false);
  const [receipt,setReceipt] = useState(null);
  if (receipt) return <CommunityDialog title="作品已发布" onClose={onClose}><div className="community-dialog-body">
    <p>《{receipt.title}》已发布到作品广场。{receipt.adult && "已添加 R18 标签，预览默认模糊。"}</p>
    <div className="community-detail-actions"><button className="community-primary" type="button" onClick={onClose}>返回工作区</button>
      <a className="community-secondary" href={communityPostUrl(receipt.id)} target="_blank" rel="noopener noreferrer">在广场查看这件作品 ↗</a></div>
  </div></CommunityDialog>;
  return <CommunityDialog title="发布到作品广场" onClose={onClose} busy={busy}><div className="community-dialog-body">
    {!access.viewer ? <div className="community-gate"><p>登录后可以选择自己的作品，或发布提示词、角色卡和世界书。</p><AccessControls access={access} onLogin={onLogin}/></div> : <>
      <label className="community-kind-field">作品类型<select disabled={busy || draft.fromAgent || draft.kind==='workflow' || isCommunityProject(draft.kind)} value={kind} onChange={event => setKind(event.target.value)}>
        {Object.entries(COMMUNITY_KINDS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <PublicationForm key={kind + ':' + access.viewer.id} kind={kind} draft={kind === draft.kind ? draft : {}} headers={headers} busy={busy} setBusy={setBusy} onPublished={stayInWorkspace ? setReceipt : onPublished}/>
    </>}
  </div></CommunityDialog>;
}
