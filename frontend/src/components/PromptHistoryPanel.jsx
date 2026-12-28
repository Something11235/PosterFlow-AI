import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, AudioLines, Box, Clapperboard, Sparkles, Gamepad2, Archive, Check, Download, FolderHeart, Image, ImageOff, Music2, Presentation,
  RefreshCw, Search, Star, Video, Workflow, X } from "lucide-react";
import { getLocalWorkBlob, deleteLocalWork, getLocalWorksLocation } from "../lib/localWorksStore";
import { notifyLocalWorks } from "../lib/localWorksCapture";
import { fetchImageBlob } from "../lib/client";
import { downloadWorks } from "../lib/worksDownload";
import { categories, collectWorks, downloadable, downloadCount, downloadFiles, filterWorks, headingFor, statusFor, withAccountFavorites } from "../lib/myWorks";
import useWorkFavorites from "../lib/useWorkFavorites";
import LocalWorksPanel, {sizeLabel} from "./LocalWorksPanel";
import { historyPreviews } from "./HistoryImagePreviews";
import useWorksLibrary from "./useWorksLibrary";
import WorkDetails from "./WorkDetails";
import "./myWorks.css";

const kinds = { motion:Clapperboard, agent:Sparkles, image:Image, music:Music2, video:Video, audio:AudioLines, "3d":Box, game:Gamepad2, ppt:Presentation, canvas:Workflow };
const scopes = { all:"全部", starred:"收藏", local:"本机原件", temp:"临时预览", history:"历史记录", draft:"项目草稿" };
const defaults = { query:"", scope:"all", type:"", date:"" };
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone:"Asia/Shanghai", hour12:false, hour:"2-digit", minute:"2-digit" });
const rowHeading = (row, now) => row.unavailable ? "本机暂无记录" : headingFor(row.time, now);

function Thumbnail({ owner, row }) {
  const ref = useRef(null);
  const [src, setSrc] = useState("");
  const Icon = row.expired ? ImageOff : kinds[row.type];
  const work = row.local;
  useEffect(() => {
    if (work?.kind !== "image" || work.size > 12 * 1024 * 1024 || !window.IntersectionObserver) return;
    let active = true, url;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      getLocalWorkBlob(owner, work.id).then(blob => {
        if (active && blob instanceof Blob && blob.size === work.size) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      }).catch(() => {});
    });
    observer.observe(ref.current);
    return () => { active = false; observer.disconnect(); if (url) URL.revokeObjectURL(url); };
  }, [owner, work?.id, work?.kind, work?.size]);
  return <span className="mw-thumb" data-kind={row.type} ref={ref}>
    {src ? <img alt="" src={src} decoding="async" onError={() => setSrc("")}/> : <Icon size={23} strokeWidth={1.6}/>}
  </span>;
}

function WorksRow({ owner, row, active, favorite, onStar, onPick, batch, selected, now, disabled }) {
  const state = statusFor(row, now);
  const blocked = batch && !downloadable(row, now);
  return <li className="mw-row" data-current={batch ? selected : active}>
    <button className="mw-open" aria-pressed={batch ? selected : active} disabled={disabled || blocked}
      title={blocked ? "仅可勾选本机原件或临时图片" : row.title} onClick={onPick}>
      {batch && <span className="mw-check">{selected && <Check size={15}/>}</span>}
      <Thumbnail owner={owner} row={row}/>
      <span className="mw-caption">
        <strong>{row.title}</strong>
        <span><span>{categories[row.type]}</span><span data-tone={state.tone}>{state.text}</span>
          {row.time > 0 && <time>{clock.format(row.time)}</time>}</span>
      </span>
    </button>
    {!batch && <button className="mw-star" aria-label={(favorite ? "取消收藏" : "收藏") + " · " + row.title}
      aria-pressed={favorite} onClick={onStar}><Star size={17} fill={favorite ? "currentColor" : "none"}/></button>}
  </li>;
}

export default function PromptHistoryPanel({ userId, imageTasks, authHeaders, onClose, onUsePrompt, onOpenImageTasks, onOpenTasks, onOpenProject }) {
  const owner = userId || "guest";
  const modal = useRef(null), list = useRef(null), backup = useRef(null), pending = useRef(null);
  const { entries, drafts, audio, library, now, cursor, loading, error, warning, draftError, load, refresh } = useWorksLibrary(userId, authHeaders, Boolean(onOpenProject));
  const [filters, setFilters] = useState(defaults);
  const favorites = useWorkFavorites(owner);
  const {stars, syncedIds} = favorites;
  const [limit, setLimit] = useState(40);
  const [picked, setPicked] = useState("");
  const [screen, setScreen] = useState("list");
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const rows = useMemo(() => collectWorks({entries, files:library.files, drafts, audio, imageTasks, guest:!userId}, now),
    [entries, library.files, drafts, audio, imageTasks, userId, now]);
  const filtered = useMemo(() => {
    const list = filters.scope === "starred" && userId && !loading && !library.loading
      ? withAccountFavorites(rows, syncedIds) : rows;
    return filterWorks(list, filters, stars, now);
  }, [rows, filters, stars, syncedIds, now, userId, loading, library.loading]);
  const visible = filtered.slice(0,limit);
  const current = visible.find(row => row.id === picked) || visible[0];
  const selected = selection && filtered.filter(row => selection.has(row.id));
  const fileCount = selected?.reduce((n, row) => n + downloadCount(row), 0) || 0;
  const settings = screen === "backup";
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 740px)").matches);
  const detail = compact && screen === "detail" && current && !selection;
  const location = useRef(library.key);
  const lastPick = useRef(null);

  useLayoutEffect(() => {
    const node = modal.current;
    const mq = matchMedia("(max-width: 740px)");
    const resize = () => setCompact(mq.matches);
    mq.addEventListener("change", resize);
    node.showModal();
    node.querySelector("#mw-title").focus({ preventScroll:true });
    return () => {
      mq.removeEventListener("change", resize);
      pending.current?.abort(); pending.current = null;
      node.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (location.current !== library.key) {
      location.current = library.key;
      setSelection(null);
      setPicked("");
    }
  }, [library.key]);
  useEffect(() => {
    if (selection && (selection.size !== selected.length || selected.some(row => !downloadable(row, now)))) {
      setSelection(new Set(selected.filter(row => downloadable(row, now)).map(row => row.id)));
      setMessage({error:"部分作品已过期或被移除，请重新核对下载清单。"});
    }
  }, [now, selected, selection]);
  useLayoutEffect(() => {
    if (detail) modal.current.querySelector(".mw-back")?.focus();
  }, [detail, picked]);

  function back() {
    if (settings) {
      setScreen("list");
      requestAnimationFrame(() => backup.current?.focus());
    } else if (selection) {
      setSelection(null); setMessage(null);
    } else if (detail) {
      setScreen("list");
      requestAnimationFrame(() => lastPick.current?.focus({preventScroll:true}));
    } else onClose();
  }
  function change(next) {
    setFilters({ ...filters, ...next });
    setLimit(40); setPicked(""); setScreen("list"); setMessage(null);
    if (selection) setSelection(new Set());
    if (list.current) list.current.scrollTop = 0;
  }
  function star(row) {
    try {
      favorites.toggle(row);
      setMessage(null);
    } catch { setMessage({ error:"收藏失败，请检查浏览器存储权限和可用空间。" }); }
  }
  function pick(row, event) {
    setMessage(null);
    if (!selection) {
      lastPick.current = event.currentTarget;
      setPicked(row.id); setScreen("detail");
      return;
    }
    const next = new Set(selection);
    if (!next.delete(row.id)) {
      if (fileCount + downloadCount(row) > 100) {
        setMessage({error:"每批最多 100 个文件，请分批下载。"});
        return;
      }
      next.add(row.id);
    }
    setSelection(next);
  }
  function chooseVisible() {
    const next = new Set();
    let total = 0;
    for (const row of visible) {
      if (!downloadable(row, now)) continue;
      total += downloadCount(row);
      if (total > 100) break;
      next.add(row.id);
    }
    setMessage(total > 100 ? { text:"本批最多 100 个文件，其余文件请分批下载。" } : null);
    setSelection(next);
  }
  async function transfer(items, remove = false) {
    if (pending.current) return;
    const controller = new AbortController();
    const key = library.key;
    pending.current = controller;
    const alive = () => pending.current === controller && key === location.current;
    setBusy(true); setMessage(null);
    try {
      if (remove) {
        const place = await getLocalWorksLocation(owner);
        if (!alive() || place.key !== key) throw new Error("保存位置已切换，请刷新后重试。");
        await deleteLocalWork(owner, items[0].local.id);
        notifyLocalWorks(owner);
        if (alive()) { setScreen("list"); setPicked(""); setMessage({ text:"已删除本机作品。" }); }
        return;
      }
      if (selection && items.length !== selection.size) {
        throw new Error("所选文件已变更或过期，请重新选择。");
      }
      const files = downloadFiles(items, Date.now());
      const previews = new Map();
      const result = await downloadWorks(owner, files, alive, key, async file => {
        if (!previews.has(file.id)) {
          const { urls } = await historyPreviews(file.id, authHeaders, controller.signal);
          previews.set(file.id, urls);
        }
        const urls = previews.get(file.id);
        if (!alive() || urls.length !== file.count) throw new Error("原图缺失或已过期，请重新查看预览。");
        const filename = urls[file.index].filename;
        const blob = await fetchImageBlob(filename, { authenticated:true, headers:authHeaders });
        return { filename, blob };
      });
      if (alive() && result !== "cancelled") {
        setMessage({text: result === "saved" ? "文件已保存。" : "已请求浏览器下载，请在下载列表中查看。"});
        setSelection(null);
      }
    } catch (reason) {
      if (alive()) setMessage({ error:reason.message || "操作未完成，请重试。" });
    } finally {
      if (pending.current === controller) { pending.current = null; setBusy(false); }
    }
  }

  return <dialog ref={modal} className="mw-modal" aria-labelledby="mw-title"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); back(); }}
    onClick={event => { if (event.target === modal.current) onClose(); }}>
    <section className="mw-shell" data-settings={settings} data-detail={Boolean(detail)}>
      <header className="mw-header">
        {settings ? <button className="mw-btn" onClick={back}><ArrowLeft size={16}/>返回作品</button> : <FolderHeart size={23}/>}
        <h2 id="mw-title" tabIndex={-1}>{settings ? "保存与备份" : "我的作品"}</h2>
        {!settings && !detail && <>
          <button className="mw-btn" onClick={onOpenTasks || onOpenImageTasks}>{onOpenTasks ? "任务中心" : "生图任务"}</button>
          <button ref={backup} className="mw-btn" disabled={busy} onClick={() => {setScreen("backup");setSelection(null);setMessage(null);}}>
            <Archive size={16}/>保存与备份</button>
        </>}
        <button className="mw-icon" aria-label="关闭我的作品" onClick={onClose}><X size={20}/></button>
      </header>
      {settings ? <LocalWorksPanel owner={owner} settingsOnly
        onInstall={() => window.dispatchEvent(new Event("posterflow:install"))}/> : <>
        <div className="mw-filters">
          <label className="mw-search"><Search size={17}/><input type="search" aria-label="搜索作品" placeholder="搜索作品、提示词或模型"
            value={filters.query} onChange={e => change({query:e.target.value})} disabled={busy}/></label>
          <select aria-label="作品类别" value={filters.type} onChange={e=>change({ type:e.target.value })} disabled={busy}>
            <option value="">全部类别</option>
            {Object.entries(categories).filter(([id])=>onOpenProject || ["music","video","image"].includes(id)).map(([id, name])=><option key={id} value={id}>{name}</option>)}
          </select>
          <label className="mw-date">
            {!filters.date && <span>全部日期</span>}
            <input type="date" aria-label="作品日期（北京时间）" title="按北京时间筛选" value={filters.date} disabled={busy}
              onChange={e=>change({date:e.target.value})}/>
            {filters.date && <button aria-label="清除日期" disabled={busy} onClick={()=>change({date:""})}><X size={14}/></button>}
          </label>
          <button className="mw-icon" aria-label="刷新作品" title="刷新作品" onClick={() => {refresh();favorites.refresh();setSelection(null);setMessage(null);}} disabled={busy || loading}><RefreshCw size={16}/></button>
          <button className="mw-btn mw-batch" aria-pressed={Boolean(selection)} disabled={busy}
            onClick={() => {setSelection(selection ? null : new Set()); setMessage(null);setScreen("list");}}>
            {!selection && <Download size={16}/>}{selection ? "取消选择" : "批量下载"}</button>
        </div>
        <div className="mw-tabs">
          {Object.entries(scopes).filter(([id])=>onOpenProject || id !== "draft").map(([id,name]) =>
            <button key={id} disabled={busy} aria-pressed={filters.scope === id} onClick={()=>change({scope:id})}>
              {id === "starred" && <Star size={14}/>}{name}
            </button>)}
        </div>
        {message && <div className="mw-flash" role={message.error ? "alert" : "status"}>{message.error || message.text}
          <button aria-label="关闭提示" onClick={()=>setMessage(null)}><X size={16}/></button></div>}
        <div className="mw-content">
          <div className="mw-stack">
            <div className="mw-list" ref={list}>
              {(error || warning || draftError || library.error) && <div className="mw-problem" role="alert">
                {[error, warning, draftError, library.error].filter(Boolean).join(" ")}
                <button disabled={loading} onClick={refresh}>重试</button></div>}
              {favorites.error && <div className="mw-problem" role="alert">{favorites.error}
                <button onClick={favorites.refresh}>重试</button></div>}
              {cursor && <p className="mw-hint">筛选仅包含已加载的记录。<button className="mw-earlier" disabled={loading || busy} onClick={()=>load(cursor)}>加载更早的历史</button></p>}
              {filters.scope === "starred" && <p className="mw-hint">{userId
                ? "同一账号同步收藏标记。原件和草稿仍保存在原设备，收藏不延长保留时间。"
                : "游客收藏仅保存在本浏览器，收藏不延长保留时间。"}</p>}
              {selection && <p className="mw-hint">可选本机原件和临时图片，每批最多 100 个文件、256 MB。切换筛选会清空选择。</p>}
              <ul>
                {visible.map((row, index) => {
                  const heading = rowHeading(row, now);
                  return <React.Fragment key={row.id}>
                    {(!index || rowHeading(visible[index-1], now) !== heading) && <li className="mw-day">{heading}</li>}
                    <WorksRow owner={owner} row={row} active={!compact && row === current} selected={selection?.has(row.id)}
                      favorite={stars.has(row.id) || stars.has(row.alias)} onStar={()=>star(row)} batch={Boolean(selection)}
                      onPick={event=>pick(row,event)} now={now} disabled={busy}/>
                  </React.Fragment>;
                })}
              </ul>
              {(loading || library.loading) && <p className="mw-hint" role="status">正在读取作品…</p>}
              {filters.scope === "starred" && favorites.pending && <p className="mw-hint" role="status">正在同步收藏…</p>}
              {!visible.length && !loading && !library.loading && !(filters.scope === "starred" && favorites.pending) && <div className="mw-empty">
                <FolderHeart size={34}/><strong>{filters.scope === "starred" ? "没有符合条件的收藏" : !rows.length ? "还没有作品" : "没有符合条件的作品"}</strong>
                {rows.length ? <button className="mw-btn" onClick={()=>change(defaults)}>清除筛选</button> :
                  <p>生成后可在这里查看近 7 天的提示词，也可以从「保存与备份」导入原件。</p>}
              </div>}
              {limit < filtered.length && <button className="mw-more" onClick={()=>setLimit(n=>n+40)}>显示更多作品</button>}
              {cursor && !loading && visible.length > 6 && <button className="mw-more" onClick={()=>load(cursor)}>加载更早的历史记录</button>}
            </div>
            {selection && <div className="mw-foot"><span aria-live="polite">已选 {selection.size} 件</span>
              <button className="mw-select" disabled={busy} onClick={selection.size ? () => {setSelection(new Set());setMessage(null);} : chooseVisible}>
                {selection.size ? "清空选择" : "全选当前列表"}
              </button>
              <button className="mw-btn mw-primary" disabled={!selection.size || busy} onClick={()=>transfer(selected)}>
                <Download size={16}/>{busy ? "正在准备…" : fileCount > 1 ? "下载 ZIP" : "下载原件"}
              </button></div>}
          </div>
          {selection && !compact && <section className="mw-detail mw-picked" aria-label="下载清单">
            <div className="mw-detail-scroll">
              <h3>下载清单</h3>
              {selected.length ? <>
                <p>共 {fileCount} 个文件{fileCount > 1 && "，打包为 ZIP"}。如需保存提示词和参数，请选择「保存与备份」。</p>
                <ul>{selected.map(row => <li key={row.id}>
                  <Thumbnail owner={owner} row={row}/>
                  <div><strong>{row.title}</strong>
                    <small>{row.local ? sizeLabel(row.local.size) : downloadCount(row) + " 张临时图片"}</small>
                  </div>
                  <button className="mw-icon" aria-label={"移除 · " + row.title} disabled={busy}
                    onClick={event => pick(row,event)}><X size={16}/></button>
                </li>)}</ul>
              </> : <div className="mw-empty"><Download size={32}/><p>在左侧勾选要下载的作品</p></div>}
            </div>
          </section>}
          {current && !selection && (!compact || detail) && <WorkDetails key={current.id} row={current} now={now} owner={owner} modalRoot={modal}
            authHeaders={authHeaders} onUsePrompt={onUsePrompt} onOpenProject={onOpenProject} busy={busy}
            onRemove={()=>transfer([current],true)} onDownload={()=>transfer([current])} onBack={back}/>}
          {!current && !compact && !selection && <div className="mw-empty"><FolderHeart size={42}/><p>选择作品查看详情</p></div>}
        </div>
      </>}
    </section>
  </dialog>;
}
