import ImageToolButton from "./ImageToolButton";
import React, { useEffect, useRef, useState } from "react";
import LauncherNoticeButton from "./LauncherNoticeButton.jsx";
import { Archive, ChevronDown, Download, FileAudio, FileImage, FileVideo, FolderOpen, HardDrive, RefreshCw, Share2, Trash2, Upload } from "lucide-react";
import { saveBrowserFile } from "../lib/browserSave";
import { canChooseLocalWorksDirectory, chooseLocalWorksDirectory, deleteLocalWork, getAutoSave, getLocalWorkBlob, getLocalWorksLocation, listLocalWorks, reconnectLocalWorksDirectory, setAutoSave, useBrowserLocalWorks } from "../lib/localWorksStore";
import { getCaptureStatus, isInstalledApp, notifyLocalWorks, retryLocalWork, subscribeLocalWorks } from "../lib/localWorksCapture";
import { prepareOfflineLibrary } from "../lib/offlineLibrary";
import "./local-works.css";

const kinds = { image: ["图片", FileImage], audio: ["音乐", FileAudio], video: ["视频", FileVideo] };
const fieldNames = { size: "尺寸", resolution: "分辨率", duration: "时长", ratio: "比例", aspect_ratio: "画幅", generation_type: "图片用途", seed: "随机种子", style: "风格", generate_audio: "生成声音", version: "模型版本" };

function backupFilename() {
  return `PosterFlow-作品备份-${new Date().toISOString().slice(0, 10)}.zip`;
}

function supportsZipShare() {
  try {
    return Boolean(navigator.share && navigator.canShare?.({ files: [new File(["PK"], "作品备份.zip", { type: "application/zip" })] }));
  } catch { return false; }
}

const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function InstallForAutoSave({ onInstall, busy }) {
  const [installed, setInstalled] = useState(() => document.documentElement.dataset.pwaInstalled === "true");
  useEffect(() => {
    const done = () => setInstalled(true);
    window.addEventListener("appinstalled", done);
    return () => window.removeEventListener("appinstalled", done);
  }, []);
  const mobile = appleMobile || /Android|Mobile/i.test(navigator.userAgent);
  if(!mobile&&!installed)return <>
    <div><h3>自动保存新作品</h3><p>桌面启动器即将上线。现在可以先手动保存或备份作品。</p></div>
    <LauncherNoticeButton className="works-install" disabled={busy}/>
  </>;
  return <>
    <div>
      <h3>自动保存新作品</h3>
      <p role="status">{installed ? "已安装。" : mobile ? "添加后，" : "安装后，"}从{mobile ? "主屏幕" : "桌面"}打开 PosterFlow，再到「保存与备份」开启自动保存。</p>
    </div>
    {!installed && <button type="button" className="works-install" onClick={onInstall} disabled={busy}>
      <Download size={16} aria-hidden="true"/>添加到手机桌面
    </button>}
  </>;
}

function SaveLocation({ location, supported, chooseFirst, busy, onChoose, onReconnect, onBrowser, onCancel }) {
  const chooseButton = useRef(null);
  useEffect(() => {
    if (chooseFirst) chooseButton.current?.focus();
  }, [chooseFirst]);
  const folder = location?.kind === "directory";
  const locked = folder && location.permission !== "granted";
  const desktopFirefox = /Firefox\//.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
  return <div className="works-location">
    <div className="works-setting-row"><span className="works-setting-icon" aria-hidden="true"><FolderOpen size={22}/></span>
      <div><h3>保存位置</h3><strong>{location ? folder ? location.name : "浏览器存储" : "正在读取…"}</strong></div>
    </div>
    {supported || folder ? <>
      <p>{locked ? "文件夹需要重新授权，才能读取和保存作品。" : folder
        ? "新作品的原文件与生成资料将写入此文件夹。原位置的作品可切换回去查看。"
        : "可指定电脑上的文件夹，直接保存新作品的原文件和生成资料。"}</p>
      {chooseFirst && <p className="works-choose-prompt" role="status">请选择自动保存的位置</p>}
      <div className="works-actions">
        {locked && <button type="button" className="works-primary" disabled={busy} onClick={onReconnect}>重新授权</button>}
        {supported && <button ref={chooseButton} type="button" className={locked ? undefined : "works-primary"} disabled={busy || !location} onClick={onChoose}><FolderOpen size={15}/>{folder ? "更换文件夹" : "选择文件夹"}</button>}
        {(folder || chooseFirst) && <button type="button" disabled={busy} onClick={onBrowser}>使用浏览器存储</button>}
        {chooseFirst && <button type="button" disabled={busy} onClick={onCancel}>取消</button>}
      </div>
    </> : <p>此浏览器会将新作品保存在浏览器存储。{appleMobile
      ? "想保存在指定文件夹，可导出备份，然后到「文件」的「下载项」长按 ZIP，选择「移动」。"
      : desktopFirefox ? "可在 Firefox「设置」的下载选项中开启「总是询问保存位置」，再导出备份。"
      : "可导出 ZIP 备份，在系统文件管理器的「下载」中将它移动到目标文件夹。"}</p>}
  </div>;
}

export function sizeLabel(bytes) {
  for (const [label, factor] of [["GB", 1024 ** 3], ["MB", 1024 ** 2], ["KB", 1024]]) {
    if (bytes >= factor) return `${Number((bytes / factor).toFixed(1))} ${label}`;
  }
  return `${bytes || 0} B`;
}

function issue(error) {
  if (error?.name === "QuotaExceededError") return "本机存储空间不足。请释放设备空间后重试。";
  return error?.message || "操作未完成，请重试。";
}

export function WorkPreview({ owner, work, busy, onRemove, onReadError, children }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [confirmRemove, setConfirmRemove] = useState(false);
  useEffect(() => {
    let active = true, objectUrl;
    setError(""); setUrl("");
    getLocalWorkBlob(owner, work.id).then(blob => {
      if (!active) return;
      if (!(blob instanceof Blob) || blob.size !== work.size) throw new Error("原件缺失或不完整，请检查保存位置或从备份恢复。");
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
      onReadError?.(false);
    }).catch(reason => {
      if (active) { setError(issue(reason)); onReadError?.(true); }
    });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [owner, work.id, work.size, attempt, onReadError]);
  const mediaError = () => setError("此文件无法在当前浏览器预览，可下载原文件查看。");
  const parameters = Object.entries(work.parameters || {});
  return <div className="works-preview">
    {error ? <div role="status" className="works-hint">{error} <button type="button" className="works-text" onClick={() => setAttempt(n => n + 1)}>重试预览</button></div>
      : !url ? <p role="status">正在读取原文件…</p>
      : work.kind === "image" ? <img src={url} alt={work.title || work.filename} onError={mediaError} />
      : work.kind === "video" ? <video controls playsInline preload="metadata" src={url} onError={mediaError} />
      : <audio controls preload="metadata" src={url} onError={mediaError} />}
    {url && work.kind === "image" && <ImageToolButton source={{ name: work.filename, load: () => getLocalWorkBlob(owner, work.id) }} />}
    {children || <dl className="works-fields">
      <dt>文件名</dt><dd>{work.filename}</dd>
      <dt>模型</dt><dd>{work.model || "未记录"}</dd>
      <dt>提示词</dt><dd>{work.prompt || "未记录"}</dd>
      <dt>生成参数</dt><dd>{parameters.length ? <dl className="works-parameters">{parameters.map(([name, value]) =>
        <div key={name}><dt>{fieldNames[name] || name}</dt><dd>{typeof value === "object" ? JSON.stringify(value) : String(value)}</dd></div>)}</dl> : "未记录"}</dd>
    </dl>}
    {confirmRemove ? <div className="works-remove" role="group" aria-label="确认删除本机文件">
      <p>删除这份本机原文件和生成资料？有需要可先导出备份。</p>
      <div className="works-actions"><button type="button" disabled={busy} onClick={() => setConfirmRemove(false)}>取消</button>
        <button type="button" disabled={busy} onClick={onRemove}>确认删除</button></div>
    </div> : <button type="button" className="works-text works-remove-button" disabled={busy} onClick={() => setConfirmRemove(true)}><Trash2 size={14} />删除本机作品</button>}
  </div>;
}

export default function LocalWorksPanel({ owner, settingsOnly = false, onInstall }) {
  return <OwnerWorksPanel key={owner} owner={owner} settingsOnly={settingsOnly} onInstall={onInstall} />;
}

function OwnerWorksPanel({ owner, settingsOnly, onInstall }) {
  const [works, setWorks] = useState([]);
  const [listReady, setListReady] = useState(false);
  const [enabled, setEnabled] = useState(null);
  const [available, setAvailable] = useState(null);
  const [readError, setReadError] = useState("");
  const [status, setStatus] = useState(() => getCaptureStatus(owner));
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(null);
  const [limit, setLimit] = useState(20);
  const [location, setLocation] = useState(null);
  const [chooseFirst, setChooseFirst] = useState(false);
  const [shareFile, setShareFile] = useState(null);
  const [canShare] = useState(supportsZipShare);
  const input = useRef(null);
  const toggle = useRef(null);
  const active = useRef(false);
  const inFlight = useRef(false);
  const locationKey = useRef(null);
  const supported = canChooseLocalWorksDirectory();
  const folderLocked = location?.kind === "directory" && location.permission !== "granted";
  const installed = isInstalledApp();
  useEffect(() => {
    active.current = true;
    void prepareOfflineLibrary();
    return () => { active.current = false; };
  }, []);
  useEffect(() => subscribeLocalWorks(owner, () => {
    setShareFile(null);
    setStatus(getCaptureStatus(owner));
    setRevision(n => n + 1);
  }), [owner, location?.key]);
  useEffect(() => {
    let current = true;
    Promise.all([getLocalWorksLocation(owner), getAutoSave(owner)]).then(async ([place, value]) => {
      if (!current) return;
      if (locationKey.current !== place.key || place.permission !== "granted") {
        setWorks([]); setListReady(false); setExpanded(null); setLimit(20); setShareFile(null);
      }
      locationKey.current = place.key;
      setLocation(place); setEnabled(value); setReadError("");
      if (place.kind === "directory" && place.permission !== "granted") return;
      const items = await listLocalWorks(owner);
      if (current && locationKey.current === place.key) { setWorks(items); setListReady(true); }
    }).catch(reason => { if (current) { setReadError(issue(reason)); setWorks([]); setListReady(false); setExpanded(null); } });
    if (navigator.storage?.estimate) {
      navigator.storage.estimate().then(({ quota, usage }) => {
        if (current && Number.isFinite(quota) && Number.isFinite(usage)) setAvailable(Math.max(0, quota - usage));
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [owner, revision]);

  async function run(label, operation) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label); setError(""); setNotice("");
    try {
      const message = await operation();
      if (active.current && message) setNotice(message);
    } catch (reason) {
      if (active.current && reason?.name !== "AbortError") {
        setError(issue(reason));
        if (reason?.code === "LOCAL_DIRECTORY_PERMISSION") setRevision(n => n + 1);
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy("");
    }
  }

  function toggleAutoSave() {
    if (!installed || enabled === null) return;
    if (!enabled && supported && location?.kind === "browser" && !location.explicit) {
      setChooseFirst(true);
      return;
    }
    run("setting", async () => {
      if (!enabled && location?.kind === "browser") navigator.storage?.persist?.().catch(() => {});
      await setAutoSave(owner, !enabled);
      if (active.current) setEnabled(!enabled);
      notifyLocalWorks(owner);
      return enabled ? "已关闭自动保存。" : "已开启自动保存，新完成的作品将保存在此设备。";
    });
  }
  function changeLocation(action) {
    run("location", async () => {
      const place = await action(owner);
      if (!active.current) return "";
      setExpanded(null); setWorks([]); setListReady(false); setShareFile(null); setLimit(20);
      locationKey.current = place.key;
      setLocation(place); setReadError(""); setChooseFirst(false);
      if (chooseFirst && installed) {
        await setAutoSave(owner, true);
        if (active.current) setEnabled(true);
        if (place.kind === "browser") navigator.storage?.persist?.().catch(() => {});
      }
      notifyLocalWorks(owner);
      return chooseFirst && installed ? "已开启自动保存，新完成的作品将保存在此设备。" : "保存位置已更新。";
    });
  }
  function download(work) {
    const sourceKey = locationKey.current;
    run("download", async () => {
      const result = await saveBrowserFile(work.filename, async () => {
        const blob = await getLocalWorkBlob(owner, work.id);
        if (!active.current || sourceKey !== locationKey.current || !(blob instanceof Blob)) throw new Error("无法读取所选文件，请重新打开作品。");
        return blob;
      });
      return result === "cancelled" ? "" : result === "saved" ? "原文件已保存。" : "已请求下载原文件。";
    });
  }
  function exportBackup() {
    const sourceKey = locationKey.current;
    run("export", async () => {
      const result = await saveBrowserFile(backupFilename(), async () => {
        const { exportLocalWorksBackup } = await import("../lib/localWorksBackup");
        const blob = await exportLocalWorksBackup(owner);
        if (!active.current || sourceKey !== locationKey.current) throw new Error("作品库已关闭或已切换，请重新导出。");
        return blob;
      });
      return result === "cancelled" ? "" : result === "saved" ? "备份 ZIP 已保存。" : "已请求下载备份 ZIP。";
    });
  }
  function shareBackup() {
    run("share", async () => {
      if (shareFile) {
        await navigator.share({ files: [shareFile] });
        if (active.current) setShareFile(null);
        return "";
      }
      const sourceKey = locationKey.current;
      const { exportLocalWorksBackup } = await import("../lib/localWorksBackup");
      const file = new File([await exportLocalWorksBackup(owner)], backupFilename(), { type: "application/zip" });
      if (!active.current || sourceKey !== locationKey.current) return "";
      if (!navigator.canShare({ files: [file] })) return "此设备无法分享这份 ZIP，请使用「导出备份」下载。";
      setShareFile(file);
      return "";
    });
  }
  function importBackup(file) {
    if (!file) return;
    run("import", async () => {
      const { importLocalWorksBackup } = await import("../lib/localWorksBackup");
      const { added, skipped } = await importLocalWorksBackup(owner, file);
      if (active.current) setRevision(n => n + 1);
      return `已恢复 ${added} 件作品，跳过 ${skipped} 件重复作品。`;
    });
  }

  function remove(work) {
    run("remove", async () => {
      await deleteLocalWork(owner, work.id);
      if (active.current) setExpanded(null);
      notifyLocalWorks(owner);
      return "已从本机作品库删除。";
    });
  }

  return <section className="local-works" aria-label="本机作品库">
    <SaveLocation location={location} supported={supported} busy={Boolean(busy)} chooseFirst={chooseFirst}
      onChoose={() => changeLocation(chooseLocalWorksDirectory)} onReconnect={() => changeLocation(reconnectLocalWorksDirectory)}
      onBrowser={() => changeLocation(useBrowserLocalWorks)} onCancel={() => { setChooseFirst(false); toggle.current?.focus(); }} />
    <div className="works-settings">
      <div className="works-setting-row">
        <span className="works-setting-icon" aria-hidden="true"><HardDrive size={22} /></span>
        {!installed && onInstall ? <InstallForAutoSave onInstall={onInstall} busy={Boolean(busy)}/> : <>
          <div><h3>自动保存新作品</h3><p>{installed ? "图片、音乐和视频生成后，保留一份原文件。" : "从已安装的 PosterFlow 应用打开，即可开启自动保存。"}</p></div>
          <button ref={toggle} type="button" role="switch" aria-label="自动保存新作品" aria-checked={installed && enabled === true}
            disabled={!installed || enabled === null || !location || (folderLocked && !enabled) || Boolean(busy)} className="works-switch" onClick={toggleAutoSave}><span /></button>
        </>}
      </div>
      <p className="works-scope">{owner === "guest" ? "当前访客" : "当前账号"} · {location?.kind === "directory" ? "可在所选文件夹中找到原文件，也可导出整库备份。" : "作品仅保存在此设备。清理网站数据或更换设备前，请导出备份。"}</p>
    </div>

    <div className="works-list-header">
      <div><h3>已保存作品{listReady && <span> {works.length}</span>}</h3>
        {listReady && <p>文件占用 {sizeLabel(works.reduce((n, item) => n + (Number(item.size) || 0), 0))}{location?.kind === "browser" && available !== null && ` · 预计可用 ${sizeLabel(available)}`}</p>}
      </div>
      <div className="works-actions">
        <button type="button" onClick={exportBackup} disabled={!works.length || Boolean(busy)}><Archive size={15} />{busy === "export" ? "正在导出…" : "导出备份"}</button>
        {canShare && <button type="button" onClick={shareBackup} disabled={!works.length || Boolean(busy)}><Share2 size={15} />{busy === "share" ? "正在处理…" : shareFile ? "打开系统分享" : "分享备份"}</button>}
        <button type="button" onClick={() => input.current?.click()} disabled={!location || folderLocked || Boolean(busy)}><Upload size={15} />{busy === "import" ? "正在恢复…" : "导入备份"}</button>
        <input ref={input} type="file" accept=".zip,application/zip" aria-label="选择作品库备份 ZIP" hidden onChange={event => { const file = event.target.files[0]; event.target.value = ""; importBackup(file); }} />
      </div>
    </div>
    {notice && <p role="status" className="works-hint">{notice}</p>}
    {shareFile && !busy && <p role="status" className="works-hint">备份已就绪，点「打开系统分享」后选择文件 App 或保存位置。</p>}
    {error && <p role="alert" className="works-error">{error}</p>}
    {readError && <div role="alert" className="works-error">{readError} <button type="button" className="works-text" onClick={() => setRevision(n => n + 1)}>重试读取</button></div>}
    {status.pending > 0 && <p role="status" className="works-hint">正在保存 {status.pending} 件作品…</p>}
    {status.failures.map(failure => <div key={failure.id} className="works-failure">
      <div><strong>{failure.title || "作品"}保存失败</strong><p>{failure.message}</p></div>
      <button type="button" className="works-text" disabled={Boolean(busy)} onClick={() => run("retry", async () => { await retryLocalWork(owner, failure.id); })}><RefreshCw size={14} />重试</button>
    </div>)}
    {!listReady && !readError && !folderLocked && <p role="status" className="works-hint">正在读取本机作品…</p>}
    {listReady && !works.length && <div className="works-empty"><FolderOpen size={30} /><h4>还没有本机作品</h4><p>开启自动保存后，新完成的作品会出现在这里。<br />也可以导入之前导出的 ZIP 备份。</p></div>}
    {!settingsOnly && <ul className="works-list">{works.slice(0, limit).map(work => {
      const [kind, Icon] = kinds[work.kind];
      const isOpen = expanded === work.id;
      return <li key={work.id}><div className="works-item">
        <button type="button" className="works-open" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : work.id)}>
          <span className="works-type"><Icon size={20} /></span>
          <span><strong>{work.title || work.filename}</strong>
            <small>{kind} · {sizeLabel(work.size)} · <time dateTime={work.createdAt}>{new Date(work.createdAt).toLocaleDateString("zh-CN")}</time></small>
          </span>
          <ChevronDown size={16} className={isOpen ? "is-open" : ""} />
        </button>
        <button type="button" className="works-download" aria-label={`下载原文件 · ${work.title || work.filename}`} title="下载原文件" onClick={() => download(work)} disabled={Boolean(busy)}><Download size={18} /></button>
      </div>{isOpen && <WorkPreview owner={owner} work={work} busy={Boolean(busy)} onRemove={() => remove(work)} />}</li>;
    })}</ul>}
    {!settingsOnly && limit < works.length && <button type="button" className="works-more" onClick={() => setLimit(n => n + 20)}>显示更多作品</button>}
  </section>;
}
