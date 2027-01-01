import SectionTopbar from "./studio/SectionTopbar";
import { reviewPromptCopies } from "./reviewPromptCopies.js";
import TutorialButton from "./tutorials/TutorialButton.jsx";
import CanvasProjectDialog from "./CanvasProjectDialog";
import {forgetRecentProject,useRecentProject} from "../lib/recentCreations.js";
import AccountEntry from "./AccountEntry";
import { lazy, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, BookOpen, Check, ChevronDown, Clapperboard, Film, Folder, FolderOpen, Layers, LoaderCircle, PanelsTopLeft, Workflow, Sparkles, X } from "lucide-react";
import {
  cancelPreparingCanvasRun, claimCanvasRun, connectCanvasNodes, createCanvasProject, deleteCanvasProject, extractCanvasTailFrame, finishCanvasRun,
  getCanvasAsset, listCanvasProjects, loadCanvasProject, openOrCreateCanvasProject,
  markCanvasRunDispatched, rememberGuestCanvasForLogin, resumeGuestCanvasAfterLogin, CANVAS_LOGIN_READY,
  setLastCanvasProject, storeCanvasOutput, updateCanvasProject,
} from "../lib/creationCanvasProject";
import {
  canvasEffectiveControls, canvasGenerationQuoteDetails, canvasGenerationSettings, canvasModelCapabilities, canvasModelOptions, canvasVideoProgress, queryCanvasGeneration, submitCanvasGeneration, validateCanvasInputs,
} from "../lib/creationCanvasGeneration";
import { frameInput, framesToPrepare, saveFrame, setCanvasReference } from "../lib/creationCanvasFrames.js";
import { canvasAudioOutput, canvasInputInfo, prepareCanvasReference, readCanvasReference, readCanvasVideoDuration } from "../lib/creationCanvasMedia";
import { canvasDownloadName, canvasNodeDownloads, readCanvasDownload } from "../lib/creationCanvasDownloads";
import { canvasAudioInputs, queryCanvasAudio, submitCanvasAudio } from "../lib/creationCanvasAudio";
import { buildSeedAudioParameters, loadSeedAudioConnection, seedAudioAccess, seedAudioConnectionScope } from "../lib/seedAudio";
import { queueLocalWork } from "../lib/localWorksCapture";
import { checkedMediaBlob, readWorkMedia, workDate, workParameters } from "../lib/localWorkMedia";
import { TaskCenterContext, useTaskSource } from "../lib/taskCenter";
import { recordModelUse } from "../lib/modelChoices.js";
import { canvasTaskRows, claimCanvasPolling } from "../lib/localCenter";
import { pausedModelMessage, useModelBadges } from "../lib/modelBadges";
import CreationCanvasGraph from "./CreationCanvasGraph";
import { editReferenceOrder } from "../lib/canvasReferenceOrder.js";
import CreationCanvasAudio from "./CreationCanvasAudio";
import CreationCanvasTour from "./CreationCanvasTour";
import useCanvasGuide, { graphGuide, storyboardGuide } from "./useCanvasGuide";
import CreationCanvasExport from "./CreationCanvasExport";
const CanvasAgentReview=lazy(()=>import("./CanvasAgentReview.jsx"));
const CanvasAssistant=lazy(()=>import("./CanvasAssistant.jsx"));
import CreationCanvasStoryboard from "./CreationCanvasStoryboard";
import CanvasPromptWriter from "./CanvasPromptWriter";
import useCanvasTextAssistant from "./useCanvasTextAssistant";
import { canvasNodePrompt, canvasPromptMeter, storyboardItemSignature, storyboardPlan } from "../lib/creationCanvasStoryboard";
import { SHORT_FILM, shortFilmProject } from "../lib/canvasShortFilm.js";
import { canvasViewProject, incomingNodes, initialCanvasFields, isCanvasAudioNode, moveCanvasNode, needsFrameUpdate, newCanvasNode, placeBeside } from "./creationCanvasLayout";
import { appendFilmSources, getCanvasFilm, storyboardFilmSources } from "../lib/canvasFilm";
import { prepareFilmSource, savePreparedFilmMedia } from "../lib/canvasFilmMedia";
import "./creationCanvas.css";
import "./creationCanvasStudio.css";

const CreationCanvasFilm=lazy(()=>import("./CreationCanvasFilm"));
const CreationCanvasProjectLibrary=lazy(()=>import("./CreationCanvasProjectLibrary"));
const CreationCanvasTemplates = lazy(() => import("./CreationCanvasTemplates"));

function SwitchFrameSource({change, cancel, accept}) {
  const dialog = useRef(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className="cc-dialog cc-project-dialog" aria-labelledby="cc-switch-title"
    aria-describedby="cc-switch-body" onCancel={event => { event.preventDefault(); cancel(); }}>
    <h2 id="cc-switch-title">切换尾帧来源？</h2>
    <p id="cc-switch-body" className="cc-switch-source">此尾帧已连接「{change.previous}」。切换到「{change.name}」后，后续节点会改用新视频的尾帧。原视频会保留。</p>
    <footer><button type="button" autoFocus onClick={cancel}>取消</button>
      <button type="button" className="cc-primary" onClick={accept}>切换来源</button></footer>
  </dialog>;
}

function replaceNode(project, id, patch) {
  return { ...project, nodes: project.nodes.map(node => node.id === id ? { ...node, ...patch } : node) };
}

function localBlobUrl(value) {
  if (!value) return "";
  try { return new URL(value).protocol === "https:" ? value : ""; } catch { return ""; }
}

async function remoteBlob(url, mime) {
  if (!localBlobUrl(url)) return null;
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.size && (!blob.type || blob.type.startsWith(mime) || blob.type === "application/octet-stream") ? blob : null;
  } catch { return null; }
}

export default function CreationCanvasWorkspace({
  active = true, ownerId = "guest", user, generationContext: connection = {}, onOpenAccount, onBalanceChange,
}) {
  const { badges, health } = useModelBadges();
  const [canvasVideoJobs, setCanvasVideoJobs] = useState({});
  const generationContext = { ...connection, modelBadges: badges, modelHealth: health, canvasVideoJobs };
  const owner = ownerId || "guest";
  const [project, setProject] = useState(null);
  useRecentProject(owner,"canvas",project?.id,project?.name,active);
  const [taskFocus, setTaskFocus] = useState(null);
  const { tourOpen, openTour, closeTour } = useCanvasGuide(owner, user, active && Boolean(project));
  const projectRef = useRef(null);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [uploads, setUploads] = useState({});
  const taskCenter = useContext(TaskCenterContext);
  const [picker, setPicker] = useState(null);
  const [sourceChange, setSourceChange] = useState(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [assistant,setAssistant]=useState("");
  const [writer, setWriter] = useState(null);
  const [audioEditor, setAudioEditor] = useState(null);
  const batchRunning = useRef(false);
  const queuedWrites = useRef(Promise.resolve());
  const activeRuns = useRef(new Set());
  const alive = useRef(true);
  const contextRef = useRef(generationContext);
  contextRef.current = generationContext;
  const balanceRef = useRef(onBalanceChange);
  balanceRef.current = onBalanceChange;

  const archiveNode = useCallback((saved, node, historical = false) => {
    if (saved.owner !== owner || !["image", "video"].includes(node?.type) || node.run?.status !== "completed" || !node.run.requestId) return;
    if (historical && !(new Date(node.run.startedAt || saved.createdAt).getTime() > 0)) return;
    const items = canvasNodeDownloads(saved, node).filter(item => item.kind === node.type);
    const run = node.run, kind = node.type;
    const scope = {owner, projectId:saved.id, imageOptions:{
      authenticated:contextRef.current.authenticated, headers:contextRef.current.authHeaders, variant:"original"
    }};
    for (const item of items) void queueLocalWork(owner, {id:`${kind}:${run.requestId}:${(item.index ?? 0) + 1}`, kind, historical, title:item.title || saved.name, prompt:run.prompt || "",
      model:run.model || node.model, parameters:workParameters(run.params), createdAt:workDate(run.startedAt || saved.createdAt),
      filename:canvasDownloadName(item), loadBlob:async () => {
        if (kind === "video") {
          const local = item.assetId && await getCanvasAsset(owner, saved.id, item.assetId);
          if (local?.size) return checkedMediaBlob(local, kind);
          return readWorkMedia(kind, [item.url, ...(run.downloadUrls || [])]);
        }
        return checkedMediaBlob(await readCanvasDownload(item, scope), kind);
      }});
  }, [owner]);

  const select = useCallback(next => {
    if (!alive.current || !next) return;
    if (projectRef.current?.id !== next.id) setCanvasVideoJobs({});
    projectRef.current = next;
    setProject(canvasViewProject(next));
  }, []);

  const receive = useCallback(next => {
    if (next && projectRef.current?.id === next.id && (next.revision ?? 0) >= (projectRef.current.revision ?? 0)) select(next);
  }, [select]);

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    let revision = 0;
    const open = async () => {
      const token = ++revision;
      try {
        const next = await resumeGuestCanvasAfterLogin(owner) || await openOrCreateCanvasProject(owner, initialCanvasFields());
        if (!cancelled && token === revision) { select(next); next.nodes.forEach(node => archiveNode(next, node, true)); }
      } catch (error) { if (!cancelled) setLoadError(error.message || "无法打开本机项目"); }
    };
    void open();
    if (owner !== "guest") window.addEventListener(CANVAS_LOGIN_READY, open);
    return () => { cancelled = true; alive.current = false; window.removeEventListener(CANVAS_LOGIN_READY, open); };
  }, [owner, retry, select, archiveNode]);

  const report = useCallback(error => {
    if (alive.current) setNotice(error?.message || String(error || "操作失败"));
  }, []);

  const edit = useCallback((mutate, blobs = [], expectedId = "") => {
    const id = projectRef.current?.id;
    if (expectedId && id !== expectedId) return Promise.reject(new Error("已切换项目，请回到原项目后重试。"));
    if (!id) return Promise.resolve();
    setSaving(current => current + 1);
    const work = queuedWrites.current.then(() => updateCanvasProject(owner, id, mutate, blobs));
    queuedWrites.current = work.catch(() => {});
    return work.then(next => { receive(next); if (alive.current) setSaveFailed(false); return next; }).catch(error => {
      if (alive.current && /空间|存储|保存|database|quota/i.test(error.message)) setSaveFailed(true);
      if (expectedId) throw error;
      report(error);
    }).finally(() => { if (alive.current) setSaving(count => Math.max(0, count - 1)); });
  }, [owner, receive, report]);

  const textAI = useCanvasTextAssistant({ owner, project, projectRef, contextRef, queuedWrites, receive, report, refresh: balanceRef,
    login: () => { if (owner === "guest" && project) rememberGuestCanvasForLogin(project.id); onOpenAccount?.(); } });

  const frameJobs = useRef(new Map());
  const [extracting, setExtracting] = useState({});
  const extractFrame = useCallback(async (nodeId, current = projectRef.current) => {
    if (!current || !alive.current || projectRef.current?.id !== current.id) return;
    let input;
    try { input = frameInput(current, nodeId); }
    catch (error) { report(error); return; }
    const key = [current.id,input.id,input.assetId,input.run?.requestId].join(":");
    const jobs = frameJobs.current;
    if (jobs.get(nodeId) === key) return;
    jobs.set(nodeId, key);
    setExtracting(prev => ({...prev,[nodeId]:true}));
    try {
      const local = input.type === "reference";
      const source = local ? input : input.run;
      const assetId = local ? null : source.lastFrameAssetId;
      const url = local ? "" : localBlobUrl(source.lastFrameUrl);
      let frame = null;
      if (!assetId) {
        if (url) frame = await remoteBlob(url, "image/");
        if (!frame) {
          let video = source.assetId && await getCanvasAsset(owner, current.id, source.assetId);
          if (!video && !local) video = await remoteBlob(source.url, "video/");
          if (video) {
            try { frame = await extractCanvasTailFrame(video); }
            catch (error) { if (!url) throw error; }
          }
        }
        if (!frame && !url) throw new Error(local ? "未找到参考视频，请重新选择视频文件。" : "视频资源未能读取，请查询原任务取回视频后再试。");
      }
      if (jobs.get(nodeId) !== key || !alive.current) return;
      await edit((p, [added]) => saveFrame(p, nodeId, input, added || assetId || null, url),
        frame ? [frame] : [], current.id);
    } catch (error) {
      if (jobs.get(nodeId) === key && projectRef.current?.id === current.id) report(error);
    } finally {
      if (jobs.get(nodeId) === key) {
        jobs.delete(nodeId);
        if (alive.current) setExtracting(prev => { const next = {...prev}; delete next[nodeId]; return next; });
      }
    }
  }, [owner, edit, report]);

  const prepareFrames = useCallback(async (saved, id, options) => {
    if (!saved) return;
    for (const frame of framesToPrepare(saved, id, options)) await extractFrame(frame.id, saved);
  }, [extractFrame]);

  const commitResult = useCallback(async (projectId, nodeId, requestId, result) => {
    const patch = { status: result.status, message: result.message || "" };
    if (result.status === "completed" && result.blob?.size) patch.blob = result.blob;
    if (result.status === "completed" && result.lastFrameBlob?.size) patch.lastFrameBlob = result.lastFrameBlob;
    if (localBlobUrl(result.url)) patch.url = result.url;
    if (result.downloadUrls?.length) patch.downloadUrls = result.downloadUrls.filter(localBlobUrl);
    if (localBlobUrl(result.lastFrameUrl)) patch.lastFrameUrl = result.lastFrameUrl;
    if (result.filename) patch.filename = result.filename;
    if (result.billingStatus) patch.billingStatus = result.billingStatus;
    if (Number.isFinite(result.chargedCredits)) patch.chargedCredits = result.chargedCredits;
    if (result.status === "completed" && result.outputs?.length) patch.outputs = result.outputs;
    if (result.status === "completed" && Number.isSafeInteger(result.duration_ms) && result.duration_ms > 0) patch.duration_ms = result.duration_ms;
    const saved = await finishCanvasRun(owner, projectId, nodeId, requestId, patch);
    receive(saved);
    const completedNode = saved.nodes.find(n => n.id === nodeId && n.run?.requestId === requestId && n.run.status === "completed");
    if (completedNode) archiveNode(saved, completedNode);
    if (completedNode?.type === "video") {
      const frames = prepareFrames(saved, nodeId, {consumersOnly:true});
      if (saved.agentDraft?.videoIds.includes(nodeId)) await frames;
    }
    if (isCanvasAudioNode(completedNode)) {
      // Commit the receipt first so a CORS or storage failure cannot discard a delivered track.
      void (async () => {
        for (const item of canvasNodeDownloads(saved, completedNode)) {
          try {
            if (item.assetId) continue;
            const blob = await readCanvasDownload(item, { owner, projectId });
            receive(await storeCanvasOutput(owner, projectId, nodeId, requestId, item.index, item.url, blob));
          } catch { /* The original download URL remains available. */ }
        }
      })();
    }
    if (result.status === "completed" && completedNode?.type === "video" && !patch.duration_ms && (result.blob || result.url)) {
      // Save the delivered result first. Reading duration is optional for playback.
      void readCanvasVideoDuration(result).then(ms => updateCanvasProject(owner, projectId, current => {
        const node = current.nodes.find(n => n.id === nodeId);
        return node?.run?.requestId === requestId ? replaceNode(current, nodeId, { run: { ...node.run, duration_ms: ms } }) : current;
      })).then(receive).catch(() => {});
    }
    if (result.status !== "pending" && alive.current && balanceRef.current) {
      Promise.resolve().then(() => balanceRef.current?.()).catch(() => {});
    }
  }, [owner, receive, archiveNode, prepareFrames]);

  // Keep provider updates out of project saves. Only VideoProgress owns the clock.
  const showVideoStatus = useCallback((projectId, requestId, snapshot) => {
    if (!alive.current || projectRef.current?.id !== projectId) return;
    setCanvasVideoJobs(previous => {
      const last = previous[requestId];
      if (last?.job.status === snapshot?.job.status && last?.result.progress === snapshot?.result.progress) return previous;
      const next = { ...previous };
      if (snapshot) next[requestId] = snapshot;
      else delete next[requestId];
      return next;
    });
  }, []);

  const recover = useCallback(async (p, node) => {
    const run = node.run;
    if (run?.status !== "pending" || run.phase === "preparing" || activeRuns.current.has(run.requestId)) return;
    activeRuns.current.add(run.requestId);
    try {
      const result = isCanvasAudioNode(node)
        ? await queryCanvasAudio(run, { ...loadSeedAudioConnection(owner), authHeaders: contextRef.current.authHeaders })
        : await queryCanvasGeneration({ ...run, kind: node.type, context: contextRef.current });
      if (node.type === "video") showVideoStatus(p.id, run.requestId, result.videoProgress);
      if (!result.connectionMismatch && (result.status !== run.status || result.message !== run.message)) {
        await commitResult(p.id, node.id, run.requestId, result);
      }
    } catch (error) { report(error); }
    finally { activeRuns.current.delete(run.requestId); }
  }, [commitResult, report, owner, showVideoStatus]);

  useEffect(() => {
    if (!project?.id) return;
    const poll = async () => {
      if (document.visibilityState === "hidden") return;
      const id = projectRef.current?.id;
      if (!id) return;
      try {
        const latest = await loadCanvasProject(owner, id);
        if (!alive.current || projectRef.current?.id !== id) return;
        if (!latest) {
          const next = await openOrCreateCanvasProject(owner, initialCanvasFields());
          if (!alive.current || projectRef.current?.id !== id) return;
          setPicker(null); setTaskFocus(null); setSaveFailed(false);
          setNotice("原项目已在其他窗口删除，已打开可用项目。");
          forgetRecentProject(owner, "canvas", id);
          taskCenter?.forgetCanvasProject(id);
          select(next);
          return;
        }
        receive(latest);
        await Promise.all(latest.nodes.filter(n => n.run?.status === "pending").map(n => recover(latest, n)));
      } catch (error) { report(error); }
    };
    void poll();
    const interval = window.setInterval(poll, 18000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
    const connectionChanged = event => { if (event.detail?.identity === owner) void poll(); };
    window.addEventListener("posterflow:seed-audio-connection", connectionChanged);
    return () => { clearInterval(interval); window.removeEventListener("focus", poll); document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("posterflow:seed-audio-connection", connectionChanged); };
  }, [owner, project?.id, receive, recover, report, select, taskCenter]);

  function nodeQuote(node, source = project, context = generationContext) {
    const options = canvasModelOptions(node.type, context);
    const pendingRun = node.run?.status === "pending" ? node.run : null;
    const chosen = pendingRun?.model || node.model;
    const billingMode = node.type === "video" ? context.videoConnection?.mode : context.billingMode;
    let result = { model: chosen, billingMode, options };
    if (pendingRun && node.type === "video") result.videoProgress = canvasVideoProgress(node, context);
    try {
      const settings = canvasGenerationSettings({ kind: node.type, context, params: node.params, ...(pendingRun || {}), model: chosen });
      const capabilities = canvasModelCapabilities(node.type, settings.model, settings.params, settings);
      const info = incomingNodes(source, node.id).filter(n => n.type !== "prompt").map(canvasInputInfo);
      const support = [[capabilities.maxImages, "张图"], [capabilities.maxVideos, "段视频"], [capabilities.maxAudios, "段音频"], [capabilities.maxDocuments, "份文档"]]
        .filter(([limit]) => limit > 0).map(([limit, unit]) => limit + " " + unit);
      result = { ...result, ...settings, controls: canvasEffectiveControls(settings, info), inputHint: support.length ? "参考素材上限 · " + support.join(" / ") : "仅支持文字输入", upload: uploads[source.id + ":" + node.id] };
      if (!pendingRun && !options.some(option => option.value === settings.model)) {
        throw new Error("当前服务配置无法使用此模型，请重新选择。");
      }
      if (!pendingRun) result.promptInfo = canvasPromptMeter(node.type, settings.model, canvasNodePrompt(source, node.id));
      const pause = !pendingRun && pausedModelMessage(settings.model, settings.billingMode, context.modelHealth);
      if (pause) throw new Error(pause);
      validateCanvasInputs({ ...settings, kind: node.type }, info);
      result.needsDuration = !pendingRun && info.some(i => ["video","audio"].includes(i.kind) && !i.duration_ms);
      if (result.needsDuration) return result;
      const generation = { ...settings, kind: node.type, context };
      return { ...result, ...canvasGenerationQuoteDetails({ ...generation, referenceInfo: info }) };
    } catch (error) { return { ...result, error: error.message }; }
  }

  function changeNodeModel(id, model) {
    return edit(current => {
      const node = current.nodes.find(item => item.id === id);
      if (!node) throw new Error("这个节点已被移除。");
      if (node.run?.status === "pending") throw new Error("请等原任务结束后再切换模型。");
      if (!canvasModelOptions(node.type, contextRef.current).some(option => option.value === model)) throw new Error("当前服务配置无法使用此模型。");
      return replaceNode(current, id, { model, params: {} });
    });
  }

  function changeNodeParam(id, model, key, value) {
    return edit(current => {
      const node = current.nodes.find(n => n.id === id);
      if (!node || node.run?.status === "pending") throw new Error("当前节点无法更改参数。");
      const settings = canvasGenerationSettings({ kind: node.type, model: node.model, params: node.params, context: contextRef.current });
      if (model !== settings.model) throw new Error("节点模型已变化，请重新查看参数。");
      const refs = incomingNodes(current, id).filter(n => n.type !== "prompt").map(canvasInputInfo);
      const control = canvasEffectiveControls(settings, refs).find(c => c.key === key);
      if (!control || control.disabled) throw new Error("当前模式不支持这项参数。");
      const next = canvasGenerationSettings({ kind: node.type, model, params: { ...settings.params, [key]: value }, context: contextRef.current });
      return replaceNode(current, id, { model, params: next.params });
    });
  }

  function connectNodes(current, from, to) {
    const next = connectCanvasNodes(current, from, to);
    const target = next.nodes.find(n => n.id === to);
    if (target.run?.status === "pending") throw new Error("请等原任务结束后再连接素材。");
    if (target.type === "image" || target.type === "video") {
      const settings = canvasGenerationSettings({ kind: target.type, model: target.model, params: target.params, context: contextRef.current });
      validateCanvasInputs({ ...settings, kind: target.type }, incomingNodes(next, to).filter(n => n.type !== "prompt").map(canvasInputInfo), { partial: true });
    }
    return next;
  }

  async function runNode(nodeId, expectedRequestId, displayed, reviewed = null, batch = null) {
    if (!batch && batchRunning.current === "agent") { setNotice("请先暂停 Agent 的后续步骤，再单独生成。"); return; }
    const source = projectRef.current;
    const marker = source.id + ":" + nodeId;
    if (activeRuns.current.has(marker)) return;
    activeRuns.current.add(marker);
    let requestId;
    try {
      await queuedWrites.current;
      const current = await loadCanvasProject(owner, source.id);
      const node = current.nodes.find(n => n.id === nodeId);
      if (!node) return;
      if (node.run?.status === "pending") { await recover(current, node); return; }
      if ((node.run?.requestId ?? null) !== expectedRequestId) { receive(current); setNotice("已读取这个节点的最新结果。"); return; }
      const context = contextRef.current;
      const settings = canvasGenerationSettings({ kind: node.type, model: node.model, params: node.params, context });
      const latestQuote = nodeQuote(node, current, context);
      if (latestQuote.error) throw new Error(latestQuote.error);
      if (displayed.inputSignature && displayed.inputSignature !== storyboardItemSignature(current, nodeId)) throw new Error("镜头的提示词或参考素材已变化，请重新核对。");
      if (displayed.model !== settings.model || displayed.billingMode !== settings.billingMode || displayed.providerOrigin !== settings.providerOrigin || JSON.stringify(displayed.params) !== JSON.stringify(settings.params) || displayed.credits !== latestQuote.credits || displayed.reservedCredits !== latestQuote.reservedCredits) {
        receive(current); setNotice("节点参数或报价已变化，请核对后再生成。"); return;
      }
      if (!canvasModelOptions(node.type, context).some(option => option.value === settings.model)) throw new Error("请先为此节点选择可用模型。");
      const original = canvasNodePrompt(current, nodeId);
      let prompt = original;
      if (latestQuote.promptInfo?.extra && !latestQuote.needsDuration) {
        const copies = reviewed ?? await reviewPromptCopies([{
          key: nodeId, label: node.title || (node.type === "video" ? "视频提示词" : "分镜图提示词"),
          value: original, limit: latestQuote.promptInfo.limit,
        }]);
        if (!copies || !alive.current || projectRef.current?.id !== current.id) return;
        prompt = copies[nodeId];
        if (!prompt || canvasPromptMeter(node.type, settings.model, prompt).extra) throw new Error("请重新核对要发送的提示词。");
      }
      if (!latestQuote.needsDuration && settings.billingMode === "platform" && !context.authenticated) {
        if (owner === "guest") rememberGuestCanvasForLogin(current.id);
        setNotice("登录后即可继续这个项目并使用平台积分。");
        onOpenAccount?.();
        return;
      }
      const inputs = incomingNodes(current, nodeId);
      const media = inputs.filter(n => n.type !== "prompt");
      if (!prompt && (node.type === "image" || !media.length && !settings.params.link_url)) throw new Error("先连接并填写提示词，再运行这个节点。");
      const references = [];
      for (const input of media) {
        if (["image", "video"].includes(input.type) && input.run?.status !== "completed") throw new Error(`「${input.title}」还没有本次生成的结果。`);
        if (needsFrameUpdate(current, input)) throw new Error("上一个视频镜头已变化，请先重新提取尾帧。");
        references.push(await readCanvasReference(owner, current.id, input, node.type, settings.model));
      }
      validateCanvasInputs({ ...settings, kind: node.type }, references);
      if (latestQuote.needsDuration) {
        const refreshed = await updateCanvasProject(owner, current.id, p => {
          if (p.revision !== current.revision) throw new Error("素材已变化，请重新读取时长。");
          return media.reduce((next, n, i) => {
            const ms = references[i].duration_ms;
            if (!ms) return next;
            if (isCanvasAudioNode(n)) {
              const index = n.run.outputs.indexOf(canvasAudioOutput(n));
              const previous = n.outputDurations?.requestId === n.run.requestId ? n.outputDurations.values : {};
              return replaceNode(next, n.id, { outputDurations: { requestId: n.run.requestId, values: { ...previous, [index]: ms } } });
            }
            return replaceNode(next, n.id, n.run ? { run: { ...n.run, duration_ms: ms } } : { duration_ms: ms });
          }, p);
        });
        receive(refreshed); setNotice("素材时长已读取，请核对报价后生成。"); return;
      }
      if(batch&&!batch.active())return;
      const claim = await claimCanvasRun(owner, current.id, node.id, expectedRequestId, {...settings, prompt,
        ...batch&&{canvasReserved:displayed.reservedCredits}}, node.model ?? null, node.params ?? {}, current.revision);
      receive(claim.project);
      if (!claim.acquired) { setNotice(claim.modelChanged ? "项目已变化，请核对节点参数和报价后再生成。" : "当前任务已保留，正在读取原任务。"); return; }
      requestId = claim.requestId;
      if(batch)batch.requestId=requestId;
      activeRuns.current.add(requestId);
      const result = await submitCanvasGeneration({ ...settings, kind: node.type, requestId, prompt, references, context, expectedCredits: displayed.credits, expectedReservedCredits: displayed.reservedCredits,
        onUploadProgress: progress => { if (alive.current) setUploads(prev => ({ ...prev, [marker]: progress.stage === "complete" ? null : progress })); },
        beforeDispatch: async () => {
          if(batch&&!batch.active())throw new Error("已暂停，未提交此节点。");
          receive(await markCanvasRunDispatched(owner, current.id, node.id, requestId, batch && (row=>batch.verify(row,claim.project.revision))));
          recordModelUse(owner, settings.billingMode, settings.model);
        },
      });
      if (node.type === "video") showVideoStatus(source.id, requestId, result.videoProgress);
      await commitResult(source.id, nodeId, requestId, result);
      return result.status;
    } catch (error) { report(error); }
    finally {
      activeRuns.current.delete(marker);
      if (requestId) activeRuns.current.delete(requestId);
      if (alive.current) setUploads(prev => {
        if (!Object.hasOwn(prev, marker)) return prev;
        const next = { ...prev };
        delete next[marker];
        return next;
      });
    }
  }

  async function generateAgentPlan(plan,signal,progress) {
    if(batchRunning.current)throw new Error("请先等待当前批次结束。");
    const projectId=project.id,draftId=project.agentDraft.id;
    const active=()=>alive.current&&!signal.aborted&&projectRef.current?.id===projectId&&projectRef.current?.agentDraft?.id===draftId;
    batchRunning.current="agent";
    try{
      const {runCanvasBatch,reviewCanvasBatch}=await import("../lib/agent/canvasRun.js");
      const fields=plan.remaining.filter(i=>i.promptInfo.extra).map(item=>({
        key:item.id,label:item.title,value:item.prompt,limit:item.promptInfo.limit,
      }));
      const copies=fields.length?await reviewPromptCopies(fields):{};
      if(!copies||!active())return;
      const read=async()=>{
        await queuedWrites.current;
        const row=await loadCanvasProject(owner,projectId);
        if(!row)throw new Error("画布项目已移除，未继续生成。");
        receive(row);
        return {project:row,context:contextRef.current};
      };
      const count=await runCanvasBatch(plan,{
        active,read,progress,
        wait:()=>new Promise(resolve=>setTimeout(resolve,1800)),
        extract:async item=>{
          const {project:source}=await read();
          if(active())await extractFrame(item.id,source);
        },
        submit:async item=>{
          const batch={active,verify(row,revision){
            if(!active()||row.revision!==revision||reviewCanvasBatch(row,contextRef.current).definition!==plan.definition)
              throw new Error("提交前发现条件有变化，已停止。请重新核对画布。");
          }};
          await runNode(item.id,item.requestId,item.quote,copies,batch);
          return batch.requestId;
        },
      });
      if(active())setNotice("已完成 "+count+" 项生成。可以进入分镜工作台，选中视频加入成片。");
    }finally{batchRunning.current=false;}
  }

  async function generateShots({ kind, shotIds, plan, purpose }) {
    if (batchRunning.current) return;
    const projectId = projectRef.current.id;
    batchRunning.current = true;
    try {
      await queuedWrites.current;
      const latest = await loadCanvasProject(owner, projectId);
      const template = latest.workflowTemplate?.id === SHORT_FILM.id;
      const checked = storyboardPlan(latest, shotIds, kind, contextRef.current);
      if (!checked.items.length || checked.signature !== plan.signature || checked.items.some(item => item.error)) {
        receive(latest); throw new Error("所选镜头或报价已变化，请重新确认。");
      }
      if (purpose && (!template || checked.items.some(item => {
        const status = latest.nodes.find(node => node.id === item.nodeId)?.run?.status;
        return purpose === "retry" ? status !== "failed" : status === "completed";
      }))) {
        receive(latest); throw new Error("镜头状态已更新，请重新核对生成清单。");
      }
      // Review every overlong shot before the first billable task. Each node
      // subsequently checks inputSignature against the same unmodified draft.
      const fields = checked.items.filter(item => item.promptInfo?.extra).map(item => ({
        key: item.nodeId, label: item.title || "镜头提示词",
        value: canvasNodePrompt(latest, item.nodeId), limit: item.promptInfo.limit,
      }));
      const copies = fields.length ? await reviewPromptCopies(fields) : {};
      if (!copies) return;
      if (fields.length) {
        const refreshed = await loadCanvasProject(owner, projectId);
        if (storyboardPlan(refreshed, shotIds, kind, contextRef.current).signature !== checked.signature) {
          receive(refreshed); throw new Error("提示词或报价已变化，请重新核对生成清单。");
        }
      }
      for (const item of checked.items) {
        if (!alive.current || projectRef.current?.id !== projectId) break;
        const state = await runNode(item.nodeId, item.requestId, item.quote, copies);
        if (!state || (state === "failed" && purpose !== "stage")) break;
      }
    } catch (error) { report(error); }
    finally { batchRunning.current = false; }
  }

  async function addReference(id, file, propagateError = false) {
    if (!file) return;
    const current = projectRef.current;
    try {
      const metadata = await prepareCanvasReference(file);
      const saved = await edit((p, [assetId]) => setCanvasReference(p, id, metadata, assetId), [file], current.id);
      if (metadata.assetKind === "video") await prepareFrames(saved, id);
    } catch (error) {
      if (propagateError) throw error;
      report(error);
    }
  }

  async function wireNodes(from, to, approved) {
    const current = projectRef.current;
    const occupied = current.nodes.some(n => n.id === to && n.type === "frame") &&
      current.edges.find(edge => edge.to === to && edge.from !== from);
    const source = current.nodes.find(n => n.id === from);
    const switchSource = (p, prior) => {
      const node = p.nodes.find(n => n.id === from);
      if (!node || !p.edges.some(e => e.id === prior.edgeId && e.to === to) ||
        p.id !== prior.projectId || node.assetId !== prior.assetId || node.run?.requestId !== prior.requestId) {
        throw new Error("视频或连线已变化，请重新连接。");
      }
      return connectNodes({...p, edges:p.edges.filter(e => e.id !== prior.edgeId)}, from, to);
    };
    if (occupied && source && !approved) {
      const old = current.nodes.find(n => n.id === occupied.from);
      const change = {from, to, edgeId:occupied.id, projectId:current.id,
        assetId:source.assetId, requestId:source.run?.requestId,
        previous:old?.filename || old?.title || "原视频", name:source.filename || source.title};
      try { switchSource(current, change); setSourceChange(change); } catch (error) { report(error); }
      return;
    }
    const saved = await edit(p => approved ? switchSource(p, approved) : connectNodes(p, from, to));
    if (!saved) return;
    const frame = saved.nodes.find(n => n.type === "frame" && (n.id === from || n.id === to));
    if (frame?.id === from && current.edges.some(e => e.to === to &&
      saved.edges.some(next => next.id === e.id && next.from === from && e.from !== from))) {
      setNotice("生图节点已改用这段视频的尾帧，原视频仍在参考素材里。");
    }
    if (frame) await prepareFrames(saved, frame.id);
  }

  async function changeReferenceOrder(id, change, file) {
    const projectId = project.id;
    const metadata = file ? await prepareCanvasReference(file) : null;
    if (metadata && metadata.assetKind !== "image") throw new Error("请上传图片。");
    const saved = await edit((p, assets) => editReferenceOrder(p, id, change, contextRef.current,
      metadata && {metadata,assetId:assets[0]}), file ? [file] : [], projectId);
    if (change.sourceId) await prepareFrames(saved, change.sourceId);
  }

  function addNextShot(node, kind) {
    return edit(p => {
      const next = placeBeside(p.nodes, node, newCanvasNode(kind, 0, node.y, kind === "image" ? "生图" : "下一镜"));
      return connectCanvasNodes({ ...p, nodes: [...p.nodes, next] }, node.id, next.id);
    });
  }

  function openVideoAudio(node) {
    const next = newCanvasNode("audio", 0, node.y, node.title + " · 配声");
    next.audioValues.prompt = "为画面中的动作和环境生成同步音效，配合镜头节奏。";
    void edit(p => {
      const source = p.nodes.find(n => n.id === node.id);
      if (source?.run?.status !== "completed" || source.run.requestId !== node.run?.requestId) throw new Error("视频任务已变化，请核对成片后再配声。");
      placeBeside(p.nodes, source, next);
      return connectCanvasNodes({ ...p, nodes: [...p.nodes, next] }, source.id, next.id);
    });
    setAudioEditor({ projectId: project.id, id: next.id });
  }

  function audioLogin() {
    if (owner === "guest" && projectRef.current) rememberGuestCanvasForLogin(projectRef.current.id);
    setAudioEditor(null);
    onOpenAccount?.();
  }

  async function runAudio(nodeId, expectedRun, displayed) {
    const projectId = projectRef.current.id, marker = projectId + ":" + nodeId;
    if (activeRuns.current.has(marker)) return;
    activeRuns.current.add(marker);
    let requestId;
    try {
      await queuedWrites.current;
      const current = await loadCanvasProject(owner, projectId);
      const node = current?.nodes.find(n => n.id === nodeId);
      if (!isCanvasAudioNode(node)) throw new Error("音频节点已被移除。");
      if (node.run?.status === "pending") { await recover(current, node); return; }
      if ((node.run?.requestId || null) !== expectedRun) { receive(current); throw new Error("音频任务已变化，请核对原结果。"); }
      const connection = { ...loadSeedAudioConnection(owner), authHeaders: contextRef.current.authHeaders };
      if (node.type === "tts" && connection.mode !== "platform") throw new Error("请先在音频服务配置中切换到平台积分。");
      const connectionScope = seedAudioConnectionScope(connection);
      if (connectionScope !== displayed.connectionScope) throw new Error("音频服务配置已变化，请重新确认。");
      if (connection.mode === "platform" && !contextRef.current.authenticated) { audioLogin(); return; }
      const access = seedAudioAccess(connection, user);
      if (access.needsEndpoint || access.needsKey) throw new Error("请先配置音频服务的接口地址和 API Key。");
      const inputs = canvasAudioInputs(current, node);
      const pause = pausedModelMessage(inputs.values.model, connection.mode);
      if (pause) throw new Error(pause);
      if (inputs.signature !== displayed.signature) { receive(current); throw new Error("音频参数或连线已变化，请核对后生成。"); }
      if (inputs.unavailable.length) throw new Error("请先为「" + inputs.unavailable.join("、") + "」准备好素材。");
      buildSeedAudioParameters(inputs.values, inputs.references);
      if (connection.mode === "platform" && !Number.isFinite(displayed.reservedCredits)) throw new Error("请先取得当前输入的预留报价。");
      const claim = await claimCanvasRun(owner, projectId, nodeId, expectedRun,
        { model: inputs.values.model, billingMode: connection.mode, connectionScope, reservedCredits: displayed.reservedCredits, prompt: inputs.values.prompt },
        undefined, undefined, current.revision);
      receive(claim.project);
      if (!claim.acquired) throw new Error("项目已变化，请核对当前任务后继续。");
      requestId = claim.requestId;
      activeRuns.current.add(requestId);
      const result = await submitCanvasAudio({ owner, project: current, node, requestId, connection, expectedCredits: displayed.reservedCredits,
        beforeDispatch: async () => {
          if (!alive.current || connectionScope !== seedAudioConnectionScope(loadSeedAudioConnection(owner))) {
            throw new Error("准备期间音频服务配置已变化，请核对后重新生成。");
          }
          receive(await markCanvasRunDispatched(owner, projectId, nodeId, requestId));
          recordModelUse(owner, connection.mode, inputs.values.model);
        } });
      await commitResult(projectId, nodeId, requestId, result);
      if (Object.keys(result.confirmedDurations || {}).length) {
        receive(await updateCanvasProject(owner, projectId, p => {
          const latest = p.nodes.find(n => n.id === nodeId);
          if (latest?.run?.requestId !== requestId) return p;
          const keys = canvasAudioInputs(p, latest).durationKeys;
          const measured = Object.fromEntries(Object.entries({ ...latest.audioMeasured, ...result.confirmedDurations }).filter(([key]) => keys.includes(key)));
          return replaceNode(p, nodeId, { audioMeasured: measured });
        }));
      }
      return result;
    } finally {
      activeRuns.current.delete(marker);
      if (requestId) activeRuns.current.delete(requestId);
    }
  }

  async function showProjects() {
    try {
      await queuedWrites.current;
      const rows = await listCanvasProjects(owner);
      if (alive.current) setPicker(rows);
    } catch (error) { report(error); }
  }

  async function switchProject(id) {
    await queuedWrites.current;
    const next = await setLastCanvasProject(owner, id);
    select(next);
    next.nodes.forEach(node => archiveNode(next, node, true));
    setPicker(null); setNotice("");
  }

  async function saveName(mode, name) {
    if (mode === "new") select(await createCanvasProject(owner, initialCanvasFields(name)));
    else await edit(p => ({ ...p, name }), [], project.id);
    setPicker(null); setNotice("");
  }

  async function removeProject(target) {
    if (batchRunning.current || (target.id === project.id && Object.values(uploads).some(Boolean))) {
      throw new Error("画布还有任务或上传正在进行，请稍后再删除。");
    }
    await queuedWrites.current;
    if (!alive.current || projectRef.current?.id !== project.id) throw new Error("项目已切换，请重新打开项目列表。");
    let next;
    try {
      next = await deleteCanvasProject(owner, target.id, target.revision, project.id, initialCanvasFields());
    } catch (error) {
      await showProjects();
      throw error;
    }
    forgetRecentProject(owner, "canvas", target.id);
    taskCenter?.forgetCanvasProject(target.id);
    if (projectRef.current?.id === target.id) {
      select(next); setSaveFailed(false); setTaskFocus(null);
    }
    setPicker(null); setNotice("已删除项目「" + target.name + "」。");
  }

  async function createTemplate(input) {
    await queuedWrites.current;
    const next = await createCanvasProject(owner, shortFilmProject(input));
    select(next);
    setTemplatesOpen(false);
    setPicker(null);
    setNotice("");
  }

  const taskRows = useMemo(() => canvasTaskRows(project, textAI.missing, activeRuns.current), [project, textAI.missing]);
  useLayoutEffect(() => claimCanvasPolling(owner, taskRows), [owner, taskRows]);

  useTaskSource("canvas", taskRows, async (action, row) => {
    if (!project || !row.projectId) return "此任务需要在原浏览器打开对应的画布项目。";
    await queuedWrites.current;
    const current = await loadCanvasProject(owner, row.projectId);
    if (!current) return "本机已找不到对应的画布项目。";
    if (!alive.current || projectRef.current?.id !== project.id) return;
    const same = project.id === current.id;
    if (action === "project") {
      if (!same) select(await setLastCanvasProject(owner, current.id));
      else receive(current);
      setPicker(null);
      setNotice("");
      return;
    }
    const node = current.nodes.find(item => item.id === row.nodeId);
    const text = row.type === "canvas";
    const task = text && (current.textRequest || current.textProposal || current.textReceipt);
    if (text ? task?.id !== row.id : node?.run?.requestId !== row.id) {
      return "原节点已移除或有了新的任务，请从「我的项目」查看当前内容。";
    }
    if (!same) select(await setLastCanvasProject(owner, current.id));
    else receive(current);
    if (!alive.current || projectRef.current?.id !== current.id) return;
    setPicker(null);
    setNotice("");
    const view = text && !node ? "storyboard" : "graph";
    if ((current.canvasView || "graph") !== view) {
      await edit(p => ({ ...p, canvasView: view }), [], current.id);
    }
    if (!alive.current || projectRef.current?.id !== current.id) return;
    if (node) setTaskFocus({ projectId: current.id, nodeId: node.id });
    if (text && (current.textProposal||current.textRequest)?.input?.scopedEdit) setAssistant(current.id);
    else if (text && node && current.textProposal) setWriter({ projectId: current.id, id: node.id });
    if (action === "query") {
      // A newly selected project already checks its pending IDs on mount.
      if (same && text && current.textRequest) await textAI.query();
      else if (same && !text && node.run.status === "pending") await recover(current, node);
    }
    if (action === "retry" && node?.run?.status === "failed") {
      if (isCanvasAudioNode(node)) setAudioEditor({ projectId: current.id, id: node.id });
      return "已定位失败节点，请核对素材、模型和报价后再生成。";
    }
  }, Boolean(project || loadError));

  if (!active) return null;
  if (!project) return <section className="cc-loading" aria-live="polite"><Workflow size={22} />{loadError || "正在打开创作画布…"}{loadError && <button onClick={() => { setLoadError(""); setRetry(n => n + 1); }}>重新打开</button>}</section>;

  const downloadScope = { owner, projectId: project.id, imageOptions: { authenticated: generationContext.authenticated, headers: generationContext.authHeaders } };
  const view = project.canvasView || "graph";
  const boardOpen = view === "storyboard";
  const switchView = view => {
    if (view !== project.canvasView) return edit(p => ({ ...p, canvasView: view }));
  };
  const editProjectMedia = (change,blobs) => edit(change,blobs,project.id);
  async function addStoryboardToFilm(ids) {
    const inUse = new Set(getCanvasFilm(project).clips.map(clip=>clip.source.shotId));
    const sources = storyboardFilmSources(project,ids).filter(source=>!inUse.has(source.shotId));
    if (!sources.length) {
      await editProjectMedia(p=>({...p,canvasView:"film"}));
      return;
    }
    const prepared=[];
    for (const source of sources) {
      try {prepared.push(await prepareFilmSource(source,downloadScope));}
      catch (error) {throw new Error("「"+source.title+"」"+error.message);}
    }
    await savePreparedFilmMedia(editProjectMedia,prepared,(p,media)=>({...appendFilmSources(p,media),canvasView:"film"}));
  }
  const writingNode = writer?.projectId === project.id ? writer.id : null;
  const audioNode = audioEditor?.projectId === project.id && project.nodes.find(node => node.id === audioEditor.id && isCanvasAudioNode(node));
  const scopedProposal=project.textProposal?.input.scopedEdit;
  const aiNode = project.textProposal?.input.nodeId;
  return <section className="cc-workspace" aria-label="AI 创作画布">
    <SectionTopbar area="canvas" className="cc-project-bar">
      <div className="cc-project-identity">
        <div className="cc-heading-icon"><Workflow size={22} /></div>
        <div className="cc-heading"><h1>AI 创作画布</h1><button onClick={showProjects} title={project.name}><Folder size={13} /><span>{project.name}</span><ChevronDown size={13} /></button></div>
      </div>
      <div className="cc-workspace-modes" role="group" aria-label="工作区视图">
        <button type="button" data-canvas-guide="graph" aria-pressed={view==="graph"} onClick={() => switchView("graph")}><Workflow size={18}/><span>节点画布</span></button>
        <button type="button" data-canvas-guide="storyboard" aria-pressed={boardOpen} onClick={() => switchView("storyboard")}><Clapperboard size={18}/><span>分镜工作台</span></button>
        <button type="button" aria-pressed={view==="film"} onClick={() => switchView("film")}><Film size={18}/><span>成片工作台</span></button>
        <button type="button" aria-pressed={view==="library"} onClick={() => switchView("library")}><Layers size={18}/><span>项目素材库</span></button>
      </div>
      <div className="cc-project-actions"><span className="cc-saved" role="status" title={saving ? "保存中" : saveFailed ? "保存失败" : "已存本机"}>{saving ? <LoaderCircle size={14} /> : saveFailed ? <X size={14}/> : <Check size={14} />}<span>{saving ? "保存中" : saveFailed ? "保存失败" : "已存本机"}</span></span>
        <button type="button" className="cc-tool-button cc-templates-trigger" aria-label="创作流程模板" title="创作流程模板" onClick={() => setTemplatesOpen(true)}><PanelsTopLeft size={16}/><span>流程模板</span></button>
        <button type="button" className="cc-tool-button cc-assistant-open" aria-label="画布助手" title="画布助手" onClick={()=>setAssistant(project.id)}><Sparkles size={17}/><span>助手</span></button>
        <button className="cc-tool-button cc-export-trigger" data-canvas-guide="export" aria-label="批量导出" title="批量导出" onClick={() => setExportOpen(true)}><Archive size={17} /><span>批量导出</span></button>
        <button className="cc-tool-button" data-canvas-guide="projects" aria-label="我的项目" title="我的项目" onClick={showProjects}><FolderOpen size={16} /><span>我的项目</span></button>
        <button className="cc-tool-button cc-tour-trigger" data-canvas-guide="help" aria-label="新手指引" title="新手指引" onClick={openTour}><BookOpen size={16}/><span>新手指引</span></button>
        <TutorialButton key={view} lesson={view} title={{graph:"节点画布",storyboard:"分镜工作台",film:"成片工作台",library:"项目素材库"}[view]}/>
        <AccountEntry compact/>
      </div>
    </SectionTopbar>
    {assistant===project.id&&<Suspense fallback={null}><CanvasAssistant key={project.id} project={project} ai={textAI} onEdit={editProjectMedia} context={generationContext} onClose={()=>setAssistant("")}/></Suspense>}
    {project.agentDraft&&view==="graph"&&<Suspense fallback={null}>
      <CanvasAgentReview key={project.agentDraft.id} project={project} context={generationContext} touring={tourOpen} saving={saving}
        run={generateAgentPlan} onBoard={()=>switchView("storyboard")} onEdit={editProjectMedia} onError={report}
        login={()=>{if(owner==="guest")rememberGuestCanvasForLogin(project.id);onOpenAccount?.();}}/>
    </Suspense>}
    {textAI.configured === false && (boardOpen || writingNode) && <div className="cc-notice" role="status"><span>AI 拆镜与助写等待开通。你可以手动添加镜头、设置模型并查看预计积分。</span></div>}
    {notice && <div className="cc-notice" role="status"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="关闭提示"><X size={15} /></button></div>}
    {project.workflowCopy && <div className="cc-notice" role="status"><span>独立工作流 · 请点击参考素材上传文件、补全提示词，选中生成节点核价。不可用的模型需重新选择。</span><button aria-label="关闭工作流提示" onClick={()=>edit(p=>({...p,workflowCopy:false}))}><X size={15}/></button></div>}
    {project.textError && <div className="cc-notice" role="alert"><span>{project.textError}</span><button aria-label="关闭 AI 提示" onClick={() => edit(p => ({ ...p, textError: "" }))}><X size={15}/></button></div>}
    {project.textRequest && <div className="cc-notice" role="status"><span>{textAI.missing ? "服务端暂未查到这项 AI 文本任务。" : "AI 文本任务处理中，刷新后会继续查询。"}</span>{textAI.missing && <button className="cc-text-action" onClick={textAI.retry}>用原编号重试</button>}</div>}
    {project.textProposal && (scopedProposal || !boardOpen || aiNode) && <div className="cc-notice"><span>AI 建议已就绪</span><button className="cc-text-action" onClick={() => scopedProposal ? setAssistant(project.id) : aiNode ? setWriter({ id: aiNode, projectId: project.id }) : switchView("storyboard")}>查看建议</button></div>}
    {writingNode && <CanvasPromptWriter key={project.id + writingNode} project={project} nodeId={writingNode} quote={nodeQuote} configured={textAI.configured} onClose={() => setWriter(null)}
      onStart={textAI.start} onDismiss={() => textAI.apply()} onApply={textAI.apply}/>}
    {exportOpen && <CreationCanvasExport key={`export-${project.id}`} project={project} scope={downloadScope} quote={nodeQuote} onClose={() => setExportOpen(false)} />}
    {templatesOpen && <Suspense fallback={<div className="cc-notice" role="status">正在打开创作流程模板…</div>}>
      <CreationCanvasTemplates onClose={() => setTemplatesOpen(false)} onCreate={createTemplate}/>
    </Suspense>}
    {audioNode && <CreationCanvasAudio key={audioNode.id} project={project} node={audioNode} scope={downloadScope} user={user} authHeaders={generationContext.authHeaders}
      onClose={() => setAudioEditor(null)}
      onCancel={() => cancelPreparingCanvasRun(owner, project.id, audioNode.id, audioNode.run.requestId).then(receive).catch(report)}
      onRefresh={async () => {
        const { run } = audioNode;
        if (audioNode.type !== "tts" || run?.status !== "completed" || run.billingMode !== "platform") return;
        const fresh = await queryCanvasAudio(run, { mode: "platform", authHeaders: contextRef.current.authHeaders });
        if (!fresh.outputs?.length || fresh.status !== "completed") throw new Error(fresh.message || "暂时无法刷新试听链接。");
        await edit(p => {
          const current = p.nodes.find(n => n.id === audioNode.id);
          if (current?.run?.requestId !== run.requestId || current.run.status !== "completed") throw new Error("任务已变化，请重新打开节点。");
          const outputs = fresh.outputs.map((item, i) => current.run.outputs?.[i]?.assetId ? current.run.outputs[i] : item);
          return replaceNode(p, audioNode.id, { run:{ ...current.run, outputs } });
        }, [], project.id);
      }}
      onPatch={patch => edit(p => {
        const node = p.nodes.find(n => n.id === audioNode.id);
        if (!isCanvasAudioNode(node) || node.run?.status === "pending") throw new Error("原任务仍在处理中，暂时无法修改音频参数。");
        return replaceNode(p, node.id, patch);
      })} onRun={displayed => runAudio(audioNode.id, audioNode.run?.requestId || null, displayed)}/>}
    {tourOpen && <CreationCanvasTour steps={boardOpen ? storyboardGuide : graphGuide} onDismiss={closeTour} />}
    {boardOpen ? <CreationCanvasStoryboard key={project.id} project={project} owner={owner} generationContext={generationContext} textConfigured={textAI.configured} onEdit={edit} onBack={() => switchView("graph")}
      onAddToFilm={addStoryboardToFilm} onShowLibrary={()=>switchView("library")}
      onFrameEdit={editProjectMedia} onFrameRun={runNode}
      onGenerate={generateShots} onTextAction={textAI.start} onApplyProposal={textAI.apply} onDismissProposal={() => textAI.apply()}/> :
    (view==="film"||view==="library") ? <Suspense fallback={<div className="cc-loading" role="status">正在打开工作台…</div>}>
      {view==="film" ? <CreationCanvasFilm key={project.id} project={project} scope={downloadScope} onEdit={editProjectMedia}
        onStoryboard={()=>switchView("storyboard")}/> :
        <CreationCanvasProjectLibrary key={project.id} project={project} scope={downloadScope} context={generationContext} onEdit={editProjectMedia}
          onStoryboard={() => switchView("storyboard")}/>}
    </Suspense> :
    <CreationCanvasGraph key={project.agentDraft?.id||project.id} taskFocus={taskFocus?.projectId === project.id ? taskFocus : null} onLibrary={() => switchView("library")}
      workspaceActions={[
        [PanelsTopLeft, "流程模板", () => setTemplatesOpen(true)],
        [Layers, "项目素材库", () => switchView("library")],
        [Clapperboard, "分镜工作台", () => switchView("storyboard")],
        [Film, "成片工作台", () => switchView("film")],
        [FolderOpen, "我的项目", showProjects],
        [Archive, "批量导出", () => setExportOpen(true)],
      ]} onTour={openTour} project={project} owner={owner} downloadScope={downloadScope} quote={nodeQuote} onRun={runNode} onUpload={addReference}
      onOpenAudio={id => setAudioEditor({ projectId: project.id, id })} onVideoAudio={openVideoAudio}
      onExtract={extractFrame} onNextShot={addNextShot} onOrderChange={changeReferenceOrder} onError={report} onEdit={edit} onModelChange={changeNodeModel} onParamChange={changeNodeParam}
      onCancel={(id,requestId) => cancelPreparingCanvasRun(owner, project.id, id, requestId).then(receive).catch(report)}
      onMove={(id, dx, dy, view) => edit(p => moveCanvasNode(p, id, dx, dy, view))}
      onText={(id, text) => edit(p => replaceNode(p, id, { text }))}
      onAssist={id => setWriter({ id, projectId: project.id })}
      onConnect={wireNodes} extracting={extracting} />}
    {sourceChange?.projectId === project.id && <SwitchFrameSource change={sourceChange} cancel={() => setSourceChange(null)}
      accept={() => { setSourceChange(null); void wireNodes(sourceChange.from, sourceChange.to, sourceChange); }}/>}
    {picker && <CanvasProjectDialog project={project} rows={picker} onClose={() => setPicker(null)}
      onTemplates={() => { setPicker(null); setTemplatesOpen(true); }} onSelect={switchProject}
      onSave={saveName} onDelete={removeProject}/>}
  </section>;
}
