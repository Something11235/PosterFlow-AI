import {inLauncher} from "../../lib/launcher.js";
import RecentCreations from "./RecentCreations";
import {visitArea} from "../../lib/recentCreations.js";
import HomeWorkbench from "./HomeWorkbench";
import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { AudioLines, ArrowUpRight, BrainCircuit, ChevronRight, FileText, Image, Layers3, Music2, Search, Video } from "lucide-react";
import StudioPromo from "./StudioPromo";
import StudioArt from "./StudioArt";
import "./studio-home.css";
import harborCover from "../../lib/spatial/covers/beacon.webp";
import valleyCover from "../../lib/spatial/covers/valley.webp";
import { useActiveSource, usePendingStudio } from "../../lib/taskCenter";
import WorkspaceTopbar from "./WorkspaceTopbar";
import AgentFeature from "./AgentFeature";
import CreationCanvasFeature from "./CreationCanvasFeature";
import communityPrint from "./community-print.svg";
import LauncherNoticeButton from "../LauncherNoticeButton.jsx";
import { PwaFullscreenButton } from "../PwaInstallDialog";
import "./home-feature-entries.css";
import ModelBadge from "../ModelBadge";
import CreativeMaterials from "./CreativeMaterials";
import VideoWorkspace from "./VideoWorkspace";
import { useVideoConfig } from "./useVideoConfig";
import { readProfile } from "../../lib/serviceProfiles";
import { initialVideoValues, restoreCommunityVideo } from "../../lib/video";
import MusicWorkspace from "./MusicWorkspace";
import { defaultSuno, musicFromProfile } from "../../lib/music";
import { restoreCommunityMusic } from "../../lib/musicHistory";
import { useModelBadges } from "../../lib/modelBadges";
import { orderModels } from "../../lib/modelOrder";
import { MODEL_CATALOG, STUDIO_AREAS } from "../../lib/studioCatalog";
import { requestPpt } from "../../lib/pptProject";

const ICONS = { image: Image, video: Video, music: Music2, audio: AudioLines };
const MODEL_FILTERS = [{ id: "all", short: "全部" }, ...STUDIO_AREAS, { id: "llm", short: "LLM" }];
const LLM_RATE_LABELS = { input: "普通输入", output: "输出", cache_read: "缓存读取", cache_write: "缓存写入", cache_write_1h: "1 小时缓存写入" };

function HomeFeatureEntry({ area, onOpen, title, description, illustration, back, children }) {
  const id = `studio-${area}-entry`;
  return <button type="button" className={`studio-feature-entry ${id}`} onClick={() => onOpen(area)}
    aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}>
    <span className="studio-feature-copy">
      <strong id={`${id}-title`}>{title}</strong>
      <span className="studio-feature-description" id={`${id}-description`}>{description}</span>
    </span>
    <span className="studio-feature-deck" aria-hidden="true">
      {illustration ?? <>
        <span className="studio-feature-sheet studio-feature-back">{back}</span>
        <span className="studio-feature-sheet studio-feature-front">{children}</span>
      </>}
    </span>
    <span className="studio-feature-arrow" aria-hidden="true"><ArrowUpRight size={19}/></span>
  </button>;
}

function LlmModelCard({ model }) {
  const rates = Object.entries(LLM_RATE_LABELS).filter(([key]) => Number.isFinite(model.credits_per_million?.[key]));
  return <article className="studio-model-card">
    <div><span className="studio-model-icon text-accent"><BrainCircuit size={21} /></span><small>LLM</small></div>
    <h2>{model.name}</h2><code>{model.id}</code>
    <footer><div className="w-full">
      {rates.length ? <><strong className="text-xs font-medium text-text-secondary">每百万 Token 所需积分</strong>
        <dl className="mt-2 grid gap-1 text-xs">{rates.map(([key, label]) => <div key={key} className="flex items-baseline justify-between gap-3">
          <dt>{key === "cache_write" && model.credits_per_million.cache_write_1h != null ? "5 分钟缓存写入" : label}</dt><dd className="tabular-nums text-text-primary">{model.credits_per_million[key]}</dd>
        </div>)}</dl></> : <span>暂无公开费率</span>}
    </div></footer>
  </article>;
}
const SeedAudioWorkspace = lazy(() => import("./SeedAudioWorkspace"));
const TavernWorkspace = lazy(() => import("../tavern/TavernWorkspace"));
const CreationCanvasWorkspace = lazy(() => import("../CreationCanvasWorkspace"));
const SceneStudio = lazy(() => import("../spatial/Studio"));
const GameStudio = lazy(() => import("../spatial/GameStudio"));
const AgentReturn = lazy(() => import("../agent/AgentReturn.jsx"));
const AgentWorkspace = lazy(() => import("../agent/AgentWorkspace.jsx"));
const ChatWorkspace = lazy(() => import("../ChatWorkspace"));
const PptWorkspace = lazy(() => import("../ppt/PptWorkspace"));
const CommunitySquare = lazy(() => import("../community/CommunitySquare"));
const openUsageNotice = () => window.open("/legal/", "_blank", "noopener,noreferrer");
const PAGE_TITLES = { agent:"PosterFlow Agent", chat: "AI 对话", home: "创作总览", community: "作品广场", canvas: "AI 创作画布", ppt: "一键 PPT", video: "视频创作", music: "音乐创作", audio: "音频创作", materials: "创作素材", models: "模型一览", tavern: "AI 酒馆" };
const PAGE_GROUPS = { community: "社区中心", materials: "资料与工具", models: "资料与工具" };
export default function StudioWorkspace({ area, onAreaChange, topbarPreference, onStartImage, backgroundImport, onBackgroundImportHandled, username, identity, authHeaders, canvasGenerationContext, authReady, onGuideResourcesChange, session, account, accountLoading, onLogin, onAccountRefresh, musicHistoryRestore, videoHistoryRestore, onMediaDraft, presetLibrary, onImportCompanion, communityAccess, communityPublished, onCommunityPublishedShown, communityImport, onCommunityImportHandled, incoming, onImported, onSpatialLogin }) {
  const [runningStudios,setRunningStudios]=useState({});
  function reportRunning(kind,active) {
    setRunningStudios(current=>({...current,[kind]:active?identity:null}));
  }
  const keepPpt = useActiveSource("ppt");
  const keepCanvas = useActiveSource("canvas");
  const pendingGame=usePendingStudio('game');
  const pendingScene=usePendingStudio('3d');
  const [bgmIntent,setBgmIntent]=useState(null);
  const [bgmImport,setBgmImport]=useState(null);
  const [idea, setIdea] = useState("");
  const [chatVisited, setChatVisited] = useState(area === "chat");
  useEffect(() => { if (area === "chat") setChatVisited(true); }, [area]);
  const [tavernVisited, setTavernVisited] = useState(area === "tavern");
  useEffect(() => { if (area === "tavern") setTavernVisited(true); }, [area]);
  const [ideaArea, setIdeaArea] = useState("image");
  const [music, setMusic] = useState(() => musicFromProfile(readProfile(identity, 'music')));
  const [video, setVideo] = useState(() => initialVideoValues(readProfile(identity, 'video')));
  const [audioDraft, setAudioDraft] = useState(null);
  const [audioVisited, setAudioVisited] = useState(area === "audio");
  useEffect(() => { if (area === "audio") setAudioVisited(true); }, [area]);
  const [videoConnection, setVideoConnection] = useState(null);
  const videoPricing = useVideoConfig(area === "video" || area === "canvas" || keepCanvas);
  useEffect(() => {
    if (videoHistoryRestore?.identity === identity) setVideo(videoHistoryRestore.community ? restoreCommunityVideo(videoHistoryRestore.entry) : videoHistoryRestore.values);
  }, [videoHistoryRestore, identity]);
  useEffect(() => {
    if (musicHistoryRestore?.identity === identity) setMusic(musicHistoryRestore.community ? restoreCommunityMusic(musicHistoryRestore.entry) : musicHistoryRestore.values);
  }, [musicHistoryRestore, identity]);
  const [modelFilter, setModelFilter] = useState("all");
  const [modelSearch, setModelSearch] = useState("");
  const [pptModels, setPptModels] = useState(null);
  const [pptRateError, setPptRateError] = useState(false);
  const [pptRateRetry, setPptRateRetry] = useState(0);
  useEffect(() => {
    if (area !== "models") return;
    const controller = new AbortController();
    setPptRateError(false);
    requestPpt("config", undefined, undefined, undefined, controller.signal).then(config => {
      if (!Array.isArray(config.models)) throw new Error("Invalid PPT model catalog");
      if (!controller.signal.aborted) setPptModels(config.models.map(({ id, label, credits_per_million }) => ({
        id, name: label, area: "llm", credits_per_million,
      })));
    }).catch(() => {
      if (!controller.signal.aborted) { setPptModels(null); setPptRateError(true); }
    });
    return () => controller.abort();
  }, [area, pptRateRetry]);
  const scrollRef = useRef(null);
  const navigate = next => onAreaChange(next);
  useEffect(()=>{if(authReady)visitArea(identity,area);},[identity,area,authReady]);
  const {order} = useModelBadges();
  const models = orderModels([...MODEL_CATALOG, ...(pptModels || [])], order);
  const filteredModels = models.filter(model => (modelFilter === "all" || model.area === modelFilter) && `${model.name} ${model.id} ${model.maker || ""} ${model.area}`.toLowerCase().includes(modelSearch.trim().toLowerCase()));
  const showPptStatus = (modelFilter === "all" || modelFilter === "llm") && pptModels === null;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
    if (window.matchMedia("(max-width: 1023px)").matches) window.scrollTo({ top: 0, behavior: "instant" });
  }, [area]);

  function startTavernMusic({prompt,sessionId}) {
    setMusic(previous=>({...previous,prompt,operation:'generate',custom:false,instrumental:true,lyrics:'',sound_prompt:'',title:''}));
    setBgmIntent({id:crypto.randomUUID(),identity,sessionId,prompt});
    onAreaChange('music');
  }
  function useTavernBgm(track) {
    setBgmImport({id:crypto.randomUUID(),identity,sessionId:bgmIntent?.identity===identity?bgmIntent.sessionId:null,track});
    onAreaChange('tavern');
  }
  function startVideoSound(video, name) {
    setAudioDraft({ identity, id: crypto.randomUUID(), mode: "reference", references: [{kind: "video", url: video.url, name}] });
    onAreaChange("audio");
  }
  function start(kind, text) {
    if (kind === "audio" && text.trim()) setAudioDraft({identity, id: crypto.randomUUID(), mode: "text", prompt: text});
    if (kind === "image") { onStartImage(text); return; }
    if (kind === "video" && text) setVideo({ ...initialVideoValues(readProfile(identity, 'video')), prompt: text });
    if (kind === "music" && text) setMusic({ ...defaultSuno(), prompt: text });
    onAreaChange(kind);
  }
  const editing=authReady&&area!=="agent"&&new URLSearchParams(location.search).get("refine");
  return <div className="studio-workspace" data-studio-area={area}>
    {editing&&<Suspense fallback={null}><AgentReturn key={identity+editing} owner={identity} area={area} token={editing}/></Suspense>}
    {area !== "agent" && area !== "3d" && area !== "game" && area !== "chat" && area !== "tavern" && area !== "canvas" && area !== "community" && <WorkspaceTopbar preference={topbarPreference}><header className={`studio-topbar${area === "home" ? " has-github-support" : ""}`}>
      {area !== "home" ? <div><span className="studio-breadcrumb">{PAGE_GROUPS[area] || "工作空间"}</span><ChevronRight size={13} /><strong>{PAGE_TITLES[area]}</strong></div>
        : <div className="studio-source">
          <a className="studio-github-support" href="https://github.com/Something11235/PosterFlow-AI" target="_blank" rel="noopener noreferrer"
            aria-label="在 GitHub 查看 PosterFlow AI 开源项目" title="在 GitHub 查看 PosterFlow AI 开源项目">
            <span className="studio-source-full">PosterFlow AI 已完全开源至GitHub，如果帮到了你，请点一颗小小的Star，这对我们意义重大</span>
            <span className="studio-source-compact"><span className="studio-source-name">PosterFlow AI 已在 </span>GitHub<span className="studio-source-name"> 开源</span><span className="studio-source-star">，欢迎点个 Star</span></span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>}
      <div>
        {area === "home" && !inLauncher() && <LauncherNoticeButton className="studio-top-drafts studio-desktop-install"/>}
        {area === "home" && <PwaFullscreenButton className="studio-top-drafts studio-desktop-fullscreen" />}
        {area === "home"
          ? <button type="button" className="studio-top-drafts studio-notice" title="在新窗口查看使用声明" onClick={openUsageNotice}><FileText size={15} aria-hidden="true" />使用声明</button>
          : <button type="button" className="studio-top-drafts" onClick={() => navigate("materials")}><Layers3 size={15} />创作素材</button>}
      </div>
    </header></WorkspaceTopbar>}
    <div ref={scrollRef} className="studio-scroll">
      {area === "home" && <div className="studio-page studio-home">
        <section className="studio-intro studio-intro-with-canvas">
          <div>
            <p className="studio-eyebrow">YOUR NEXT IDEA STARTS HERE <span>↗</span></p>
            <h1>让想象，<span>拥有更多表达。</span></h1>
            <p className="studio-intro-copy">{username ? `${username}，欢迎回来。` : "欢迎来到你的创作空间。"}从一段文字出发，探索图像、音乐、视频、音频与角色故事。</p>
          </div>
          <StudioPromo />
          <div className="studio-start-pair">
            <AgentFeature onOpen={() => navigate("agent")} />
            <CreationCanvasFeature onOpen={() => navigate("canvas")} />
          </div>
        </section>
        {authReady&&<RecentCreations key={identity} owner={identity} navigate={navigate}/>}
        <section className="studio-media-grid studio-creation-grid" aria-label="选择创作类型">
          {STUDIO_AREAS.map(({id, en, label, description}, index) => {
            const Icon = ICONS[id];
            return <button type="button" key={id} className={`studio-media-card studio-tone-${id}`} aria-label={label} onClick={() => start(id, "")}>
              <div className="studio-card-top">0{index + 1} / {en}</div>
              <div className="studio-card-art">
                <StudioArt kind={id} className="studio-card-visual" />
                <span className="studio-art-caption">CONCEPT ART / 示意设计</span>
              </div>
              <div className="studio-card-bottom">
                <div><h2><Icon size={18} strokeWidth={1.7} />{label}</h2><p>{description}</p></div>
                <span className="studio-card-arrow"><ArrowUpRight size={20}/></span>
              </div>
            </button>;
          })}
        </section>
        <section className="studio-interactive-pair" aria-label="三维与互动创作">
          <HomeFeatureEntry area="3d" onOpen={navigate}
            title={<><span className="studio-feature-latin">3D</span> <span className="studio-feature-accent">创作</span></>}
            description={<>搭建场景，制作动画。<br/>导入 Blender 精修。</>}
            illustration={<img src={harborCover} alt="" loading="lazy" decoding="async" />} />
          <HomeFeatureEntry area="game" onOpen={navigate}
            title={<>游戏<span className="studio-feature-accent">创作</span></>}
            description={<>绘制关卡，边改边玩。<br/>导出网页或 Godot 工程。</>}
            illustration={<img src={valleyCover} alt="" loading="lazy" decoding="async" />} />
        </section>
        <HomeFeatureEntry area="chat" onOpen={navigate}
          title={<><span className="studio-feature-latin">AI</span> <span className="studio-feature-accent">对话</span></>}
          description={<>从一个问题或一份资料开始。<br />梳理要点，撰写文稿，导出文件。</>}
          illustration={<><span className="studio-feature-sheet studio-feature-back">Aa</span>
            <span className="studio-feature-sheet studio-feature-front"><i /><i /><i /></span></>} />
        <HomeFeatureEntry area="tavern" onOpen={navigate}
          title={<><span className="studio-feature-latin">AI</span> <span className="studio-feature-accent">酒馆</span></>}
          description={<>选择喜欢的角色，开始一段对话。<br />导入角色卡与世界书，续写你的故事。</>}
          illustration={<>
            <img className="studio-feature-sheet studio-feature-front" src="/ai-companions/claude-01.jpg" loading="lazy" decoding="async" alt="" />
            <img className="studio-feature-sheet studio-feature-back" src="/ai-companions/gemini-01.jpg" loading="lazy" decoding="async" alt="" />
            <img className="studio-feature-sheet studio-tavern-lead" src="/ai-companions/deepseek-01-clean.png" loading="lazy" decoding="async" alt="" />
          </>} />
        <HomeFeatureEntry area="ppt" onOpen={navigate} title={<><span>一键</span><span className="studio-feature-accent studio-feature-latin">PPT</span></>}
          description={<>从主题、模板或参考资料生成演示稿。<br />逐页修改，导出 PPTX。</>}
          back={<span className="studio-ppt-bars"><i /><i /><i /><i /><i /></span>}>
          <img src="/assets/ppt-paper-study.webp" width="768" height="432" loading="lazy" decoding="async" alt="" />
          <span className="studio-ppt-cover-title">Paper<br /><em>Studies.</em></span>
        </HomeFeatureEntry>
        <HomeFeatureEntry area="community" onOpen={navigate} title={<>作品<span className="studio-feature-accent">广场</span></>}
          description={<>发现大家分享的作品和提示词。<br/>收藏喜欢的作品，或带回工作台做同款。</>}
          back={<span className="studio-community-proofs"><i /><i /><i /><i /></span>}>
          <img src={communityPrint} width="384" height="216" alt="" loading="lazy" decoding="async" />
        </HomeFeatureEntry>
        <HomeWorkbench idea={idea} setIdea={setIdea} ideaArea={ideaArea} setIdeaArea={setIdeaArea} onStart={start} onNavigate={navigate} />
        <footer className="studio-footer"><span>POSTERFLOW — A SPACE FOR YOUR IDEAS.</span><span>图像 · 音乐 · 视频 · 音频 · AI 酒馆</span></footer>
      </div>}

      {["3d","game"].map(kind=>{
        const visible=area===kind;
        if(!visible && runningStudios[kind]!==identity && !(kind==='game'?pendingGame:pendingScene))return null;
        const InteractiveStudio=kind==="game"?GameStudio:SceneStudio;
        if(!authReady)return visible && <div key={kind} className="studio-page" role="status">正在读取账户…</div>;
        return <Suspense key={identity+kind} fallback={visible && <div className="studio-page" role="status">正在打开{kind==="game"?"游戏":" 3D "}创作…</div>}>
          <InteractiveStudio kind={kind} owner={identity} visible={visible} onRunningChange={reportRunning}
            incoming={visible?incoming:null} onImported={onImported} admin={account?.is_admin} authHeaders={authHeaders}
            onLogin={onSpatialLogin} onAccountRefresh={onAccountRefresh}/>
        </Suspense>;
      })}
      {area==="agent"&&authReady&&<Suspense fallback={<div className="studio-page" role="status">正在读取任务…</div>}>
        <AgentWorkspace onNavigate={navigate} key={identity} admin={account?.is_admin} owner={identity} session={session} authHeaders={authHeaders}
          context={{...canvasGenerationContext,videoPricing,videoConnection}} onAccountRefresh={onAccountRefresh} onLogin={onLogin}/>
      </Suspense>}
      {(area === "chat" || chatVisited) && authReady && <div hidden={area !== "chat"}>
        <Suspense fallback={<div className="studio-page" role="status">正在打开 AI 对话…</div>}>
          <ChatWorkspace admin={account?.is_admin} key={identity} owner={identity} signedIn={Boolean(session?.user?.id)} authHeaders={authHeaders}
            onLogin={onLogin} onAccountRefresh={onAccountRefresh} />
        </Suspense>
      </div>}
      {(area === "ppt" || keepPpt) && (authReady ? <Suspense fallback={<div className="studio-page" role="status">正在打开 PPT 工作区…</div>}>
        <PptWorkspace active={area === "ppt"} key={identity} owner={identity} signedIn={Boolean(session?.user?.id)} authHeaders={authHeaders} onLogin={onLogin} onAccountRefresh={onAccountRefresh} />
      </Suspense> : <div className="studio-page" role="status">正在读取账户…</div>)}
      {(area === "canvas" || keepCanvas) && (authReady ? <Suspense fallback={<div className="studio-page" role="status">正在打开画布…</div>}>
        <CreationCanvasWorkspace active={area === "canvas"} key={identity} ownerId={identity} user={session?.user} generationContext={{ ...canvasGenerationContext, videoConnection, videoPricing }} onOpenAccount={onLogin} onBalanceChange={onAccountRefresh} />
      </Suspense> : <div className="studio-page" role="status">正在读取账户…</div>)}
      <MusicWorkspace onMediaDraft={onMediaDraft} remixId={musicHistoryRestore?.identity === identity ? musicHistoryRestore.id : undefined} bgmIntent={bgmIntent} onUseTavernBgm={useTavernBgm} active={area === "music"} identity={identity} authHeaders={authHeaders} session={session} account={account} accountLoading={accountLoading} onLogin={onLogin} onAccountRefresh={onAccountRefresh} values={music} onChange={setMusic} />

      {(area === "audio" || audioVisited) && <div hidden={area !== "audio"}>
        <Suspense fallback={<div className="studio-page" role="status">正在打开音频工作台…</div>}>
          <SeedAudioWorkspace active={area === "audio"} initialDraft={audioDraft} identity={identity} authHeaders={authHeaders}
            session={session} account={account} onLogin={onLogin} onAccountRefresh={onAccountRefresh} />
        </Suspense>
      </div>}
      <VideoWorkspace videoPricing={videoPricing} onMediaDraft={onMediaDraft} onScoreVideo={startVideoSound} remixId={videoHistoryRestore?.identity === identity ? videoHistoryRestore.id : undefined} active={area === "video"} identity={identity} authHeaders={authHeaders} session={session} account={account} onLogin={onLogin} onAccountRefresh={onAccountRefresh} values={video} onChange={setVideo} onConnectionChange={setVideoConnection} />

      {(area === "tavern" || tavernVisited || backgroundImport) && <Suspense fallback={<div className="studio-page" role="status">正在打开 AI 酒馆…</div>}>
        <TavernWorkspace communityImport={communityImport} onCommunityImportHandled={onCommunityImportHandled} key={identity} active={area === "tavern"} identity={identity} authHeaders={authHeaders}
          authReady={authReady} onGuideResourcesChange={onGuideResourcesChange} onStartMusic={startTavernMusic} bgmImport={bgmImport}
          onStartImage={onStartImage} backgroundImport={backgroundImport} onBackgroundImportHandled={onBackgroundImportHandled}
          session={session} account={account} accountLoading={accountLoading} onLogin={onLogin} onAccountRefresh={onAccountRefresh} />
      </Suspense>}

      {area === "materials" && <CreativeMaterials key={identity} identity={identity} presetLibrary={presetLibrary} onImportCompanion={onImportCompanion} onUseStylePrompt={onStartImage} />}
      {area === "community" && <Suspense fallback={<div className="studio-page" role="status">正在打开作品广场…</div>}>
        <CommunitySquare access={communityAccess} authHeaders={authHeaders} onLogin={onLogin} published={communityPublished} onPublishedShown={onCommunityPublishedShown}/>
      </Suspense>}

      {area === "models" && <div className="studio-page">
        <div className="studio-page-title"><div><p className="studio-eyebrow">A CURATED STARTING POINT</p><h1>选对工具，让灵感更进一步。</h1><p>按创作类型查看图像、音乐、视频、音频与 LLM 模型及定价。</p></div><span className="studio-outline-badge">{models.length} 个模型 · 分阶段接入</span></div>
        <div className="studio-model-toolbar"><div className="studio-model-filters">{MODEL_FILTERS.map(item => <button type="button" key={item.id} aria-pressed={modelFilter === item.id} onClick={() => setModelFilter(item.id)}>{item.short}</button>)}</div><label className="studio-model-search"><Search size={16} /><input aria-label="搜索候选模型" placeholder="搜索模型名称" value={modelSearch} onChange={event => setModelSearch(event.target.value)} /></label></div>
        <div className="studio-model-grid">{filteredModels.map(model => {
          if (model.area === "llm") return <LlmModelCard key={model.id} model={model} />;
          const Icon = ICONS[model.area];
          return <article className={`studio-model-card studio-tone-${model.area}`} key={model.id}>
            <div><span className="studio-model-icon"><Icon size={21} /></span><small>{STUDIO_AREAS.find(item => item.id === model.area).short} / {model.maker}</small></div><h2>{model.name}<ModelBadge model={model.id === "nano-banana-2.1" ? "gemini-nano-banana-2.1" : model.id}/></h2><p>{model.summary}</p><footer><span>{model.area === "image" ? <>{model.capability}<span className="mt-1 block leading-relaxed">{model.pricing}</span></> : model.area === "audio" ? model.pricing || "按实际费用结算 · 0.5 积分为一档" : model.area === "music" ? "音乐创作 · 2 积分 / 次" : model.available ? "按实际费用结算 · 0.5 积分为档 · 提交先预留" : "模型预览 · 规划接入"}</span></footer>
          </article>;
        })}</div>
        {showPptStatus && <div className="studio-help" role="status">{pptRateError ? <>LLM 模型定价暂时无法读取。 <button type="button" className="studio-text-button" onClick={() => setPptRateRetry(value => value + 1)}>重试</button></> : "正在读取 LLM 模型定价…"}</div>}
        {!filteredModels.length && !showPptStatus && <div className="studio-empty-state"><Search size={28} /><h2>没有找到匹配的模型</h2><p>试试其他名称，或选择全部创作类型。</p><button type="button" className="studio-secondary" onClick={() => { setModelSearch(""); setModelFilter("all"); }}>清除筛选</button></div>}
        <p className="studio-help">现有图像工作区继续使用原图片服务配置。模型预览不会替换已配置模型。</p>
      </div>}

    </div>
  </div>;
}
