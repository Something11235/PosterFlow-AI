import { attachDeskVision } from "./lib/deskVision.js";
import { reviewPromptCopies } from "./components/reviewPromptCopies.js";
import { imagePromptFields, reviewFields, promptMeasure } from "./lib/promptDelivery.js";
import { acceptPauseResponse, pausedModelMessage } from "./lib/modelBadges";
import { ImageToolboxContext, SavedImageModelContext } from "./lib/imageToolboxContext";
import { midjourneyFields, midjourneyActions, midjourneyFollowUpFields } from "./lib/midjourney";
import {numberProblem} from "./lib/namedReferences.js";
import { negativePromptFields, supportsNegativePrompt } from "./lib/negativePrompt";
import { PromptAssistSession } from "./lib/promptAssistSession";
import { activateLocalWorksOwner } from "./lib/localWorksCapture.js";
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  Copy,
  Download,
  Layers3,
  PanelsTopLeft,
  PanelRightOpen,
  ServerCog,
  WandSparkles,
} from "lucide-react";
import Gallery from "./components/Gallery";
import "./components/imageStudio/workspace.css";
import { canvasEditCapability } from "./lib/canvasImageEditing";
import TaskCenter from "./components/TaskCenter";
import { ModelOwnerContext, recordModelUse } from "./lib/modelChoices";
import { openCreativeProject } from "./lib/creativeProjects.js";
import { GuideAccount } from "./components/useCanvasGuide.js";
import { FavoritesContext } from "./lib/accountFavorites";
import { createTaskCenter, TaskCenterContext } from "./lib/taskCenter";
import { canvasOwnsTask } from "./lib/localCenter";
import ImageTaskQueue from "./components/ImageTaskQueue";
import ImageTasksPanel from "./components/ImageTasksPanel";
import { createImageTaskStore, getCompletedImageTask, getRefundedImageTask, IMAGE_TASK_LIMIT, imageReceiptLabel, referenceCapability, syncImageTaskSelection } from "./lib/imageTasks";
import { canAutoQueryImageTask, startImageTaskRecovery } from "./lib/imageTaskRecovery";
import { closedImageFailure, imageClientFailure, imageQueryFailureMessage, readImageGenerationResult } from "./lib/imageGenerationError";
import { accountAfterImageRefund, imageRefundError } from './lib/imageRefund';
import { imageGenerationFetch, imageTaskPendingState, readImageTask, readLegacyImageTask, listImageTasks, usesBuyToken } from "./lib/apimartImages";
import ImageModal from "./components/ImageModal";
import AuthModal from "./components/AuthModal";
import { confirmGuestCanvasLogin, forgetGuestCanvasLogin } from "./lib/creationCanvasLogin";
import AccountPanel from "./components/AccountPanel";
import { AccountContext, useAccountAvatar } from "./lib/accountAvatar";
import AnnouncementBanner from "./components/AnnouncementBanner";
import PopupAnnouncements from "./components/PopupAnnouncements";
import AdminMetricsPanel from "./components/AdminMetricsPanel";
import RechargePanel from "./components/RechargePanel";
import CommunityQrModal from "./components/CommunityQrModal";
import { useCommunityAccess } from "./lib/communityAccess";
import { communityImageParameters, restoreCommunityImage } from "./lib/communityImage";
import { imageWorkDraft, musicWorkDraft, videoWorkDraft } from "./lib/workRecreation";
import { rememberGuestPrompt } from "./lib/promptHistory";
import ParameterPanel from "./components/ParameterPanel";
import PromptEditor from "./components/PromptEditor";
import PresetLibrary from "./components/PresetLibrary";
import { companionFile } from "./lib/aiCompanions";
import { useProfile } from "./components/useServiceProfile";
import { clearProfile, needsProfileRestore, patchProfile, prepareProfiles, readProfile, watchProfiles, writeProfile } from "./lib/serviceProfiles";
import ProviderSettings from "./components/ProviderSettings";
import Sidebar from "./components/Sidebar";
import StudioNavigation from "./components/studio/StudioNavigation";
import WorkspaceTopbar from "./components/studio/WorkspaceTopbar";
import useWorkspaceTopbar from "./components/studio/useWorkspaceTopbar";
import "./components/studio/studio.css";
import "./components/studio/aurora.css";
import "./components/studio/auroraPanels.css";
import "./components/canvasGrid.css";
import {
  buildProviderHeaders,
  buildImageTaskProviderHeaders,
  apimartImageModel,
  imagePriceTier,
  imageSubmitPrice,
  midjourneyModeLabel,
  MIDJOURNEY_V9,
  imageResolutionSpec,
  imageRatioKeys,
  NANO_BANANA_3,
  providerOrigin,
  DEFAULT_PLATFORM_MODEL,
  PROVIDER_STORAGE_KEY,
  getProviderDisplayName,
  isProviderConfigComplete,
  loadProviderConfig,
} from "./lib/provider";
import { CLIENT_HEADERS, clearImageUrlCache, downloadImage, recoverGeneration } from "./lib/client";
import { captureImageTask, workParameters } from "./lib/localWorkMedia";
import { createImageArchive } from "./lib/batchDownload";
import { saveBrowserFile } from "./lib/browserSave";
import { DEFAULT_PRESET } from "./lib/presets";
import { cleanupReferencePaths, uploadReferenceFiles } from "./lib/referenceUpload";
import { appendReferenceFiles, prepareReferenceBatch, referenceBatchFeedback, removeReferenceMentions } from "./lib/referenceSelection";
import { imageReferenceLimits } from "./lib/referenceImage";
import { supabase, supabaseConfigured } from "./lib/supabase";
import { invitationFromSearch } from "./lib/referrals";

const PromptHistoryPanel = lazy(() => import("./components/PromptHistoryPanel"));
const Inspiration = lazy(() => import("./components/imageStudio/Inspiration"));
const CreativeRecipes=lazy(()=>import("./components/CreativeRecipes"));
const ImageComparison = lazy(() => import("./components/ImageComparison"));
const ImageToolbox = lazy(() => import("./components/ImageToolbox"));
const CanvasWorkspace = lazy(() => import("./components/FabricCanvasWorkspace"));
const StudioWorkspace = lazy(() => import("./components/studio/StudioWorkspace"));
const ReferralRewardsPanel = lazy(() => import("./components/ReferralRewardsPanel"));
const CommunityPublisher = lazy(() => import("./components/community/CommunityPublisher"));

function CommunityLoginLayer({active, children}) {
  const ref = useRef(null);
  useEffect(() => {
    if (!active) return;
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, [active]);
  return active
    ? <dialog ref={ref} className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0 text-text-primary" aria-label="登录广场账户" onCancel={event => event.preventDefault()}>{children}</dialog>
    : children;
}

const API_BASE = "/api";

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
const DEFAULT_ERROR = {
  message: "本次生成未完成",
  code: "GENERATE_FAILED",
  detail: "",
  recovery: [],
};
const TECHNICAL_ERROR_PATTERNS = [
  /HTTPSConnectionPool/i,
  /NewConnectionError/i,
  /WinError/i,
  /urllib3/i,
  /requests\./i,
  /Traceback/i,
];

function normalizeApiError(data, fallback = DEFAULT_ERROR) {
  const rawMessage = typeof data?.error === "string" ? data.error : typeof data?.message === "string" ? data.message : "";
  const recovery = Array.isArray(data?.recovery) ? data.recovery.filter(item => typeof item === "string") : fallback.recovery;
  const looksTechnical = TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(rawMessage));

  if (looksTechnical) {
    return {
      message: "图片服务请求未完成",
      code: data?.code || "PROVIDER_REQUEST_FAILED",
      submission_unknown: Boolean(data?.submission_unknown),
      upstream_error: data?.upstream_error,
      detail: "图片服务请求返回了技术错误，可保留任务编号供管理员排查。",
      recovery,
    };
  }

  return {
    message: rawMessage || fallback.message,
    code: data?.code || fallback.code,
    submission_unknown: Boolean(data?.submission_unknown),
    diagnostic: data?.diagnostic,
    diagnostic_phase: data?.diagnostic_phase,
    detail: typeof data?.detail === "string" ? data.detail : fallback.detail,
    recovery,
    upstream_error: data?.upstream_error,
  };
}
const FALLBACK_STYLE_DATA = {
  styles: {
    "商务科技":
      "国际商务科技风，主色为深海蓝、科技银灰和冷白高光。构图理性克制，几何线条与低饱和科技元素交织，现代无衬线字体排版，适合企业招商海报。",
    "极简高级":
      "极简主义设计，大量留白，深色背景配金色或白色点缀。几何构图精准，字体纤细现代，画面干净克制，突出主体。",
    "霓虹都市":
      "赛博朋克都市夜景，霓虹灯光渲染，深紫与青色为主调。科技感数据流、全息投影元素，未来主义风格。",
    "自然生态":
      "自然光摄影风格，柔和色调，绿色植被与蓝天。画面清新通透，适合环保、ESG主题海报。",
    "工业制造":
      "工业纪实风格，金属质感与机械结构特写。深灰与橙色搭配，展现制造实力与精密工艺。",
    "金融财经":
      "金融商务风格，深蓝与金色搭配。数据图表、世界地图、货币符号等元素，稳健专业的视觉调性。",
    "医疗健康":
      "医疗科技风格，白色与浅蓝为主。洁净明亮，DNA双螺旋、分子结构等生命科学元素，专业可信。",
    "智慧城市":
      "智慧城市俯瞰图，5G网络、IoT设备、智能交通。蓝色数据流连接城市建筑，科技与人文融合。",
  },
  sizes: {
    square_1_1: { label: "正方形 1:1", width: 1024, height: 1024 },
    landscape_16_9: { label: "横版 16:9", width: 1792, height: 1008 },
    portrait_9_16: { label: "竖版 9:16", width: 1008, height: 1792 },
    landscape_4_3: { label: "横版 4:3", width: 1360, height: 1024 },
    portrait_3_4: { label: "竖版 3:4", width: 1024, height: 1360 },
    wide_21_9: { label: "超宽 21:9", width: 2016, height: 864 },
  },
};

const MODE_META = {
  create: {
    label: "AI创作",
    eyebrow: "文字 + 素材",
    description: "像 GPT 图片一样，用提示词和可选参考素材共同创作",
    icon: WandSparkles,
  },
  iterative: {
    label: "局部重绘",
    eyebrow: "参考上一轮",
    description: "自动参考上一轮结果，只根据本次追加要求重绘",
    icon: Layers3,
  },
  canvas: {
    label: "无限画布",
    eyebrow: "本机项目",
    description: "自由排版、标注、导入图片并导出完整视觉画布",
    icon: PanelsTopLeft,
  },
};

function readStudioArea() {
  const area = new URLSearchParams(window.location.search).get("area");
  return ["canvas", "3d", "game", "agent", "chat", "ppt", "image", "music", "video", "audio", "tavern", "materials", "models", "community"].includes(area) ? area : "home";
}

// Only the affected service is retried. A stalled config read is not a
// negative capability response and must never trigger a generation or reload.
function useImageServiceConfig(path, field = "platform_configured") {
  const [read, setRead] = useState(0);
  const [state, setState] = useState({ phase: "loading" });
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    fetch(path, { headers: CLIENT_HEADERS, signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("读取图片服务配置失败"); return response.json(); })
      .then(data => {
        if (typeof data?.[field] !== "boolean") throw new Error("图片服务配置无效");
        if (active) setState({ phase: "ready", platformConfigured: data[field], configured: Boolean(data.server_provider_configured) });
      })
      .catch(() => { if (active) setState({ phase: "error" }); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [path, field, read]);
  return { ...state, retry() { setState({ phase: "loading" }); setRead(n => n + 1); } };
}

export default function App() {
  const topbarPreference = useWorkspaceTopbar();
  const [classicWorkspace] = useState(() => new URLSearchParams(window.location.search).get("workspace") === "classic");
  const [studioArea, updateStudioArea] = useState(readStudioArea);
  const [guideResourcesOpen, setGuideResourcesOpen] = useState(false);
  const setStudioArea = useCallback(next => {
    if (readStudioArea() !== next) {
      const url = new URL(window.location.href);
      url.searchParams.delete("works");
      if (next !== "community") url.searchParams.delete("post");
      if (next !== "video") url.searchParams.delete("motion");
      if (next !== "agent") url.searchParams.delete("task");
      url.searchParams.delete("refine");
      if (next === "home") url.searchParams.delete("area");
      else url.searchParams.set("area", next);
      window.history.pushState(window.history.state, "", url.pathname + url.search + url.hash);
    }
    updateStudioArea(next);
  }, []);
  useEffect(() => {
    const restoreArea = () => updateStudioArea(readStudioArea());
    window.addEventListener("popstate", restoreArea);
    return () => window.removeEventListener("popstate", restoreArea);
  }, []);
  const [tavernBackgroundTarget, setTavernBackgroundTarget] = useState(null);
  const [tavernBackgroundImports, setTavernBackgroundImports] = useState([]);
  const [mode, setMode] = useState("create");
  const [prompt, setPrompt] = useState(DEFAULT_PRESET?.prompt || "");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [toolbox, setToolbox] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [activePreset, setActivePreset] = useState(DEFAULT_PRESET);
  const [size, setSize] = useState("");
  const [platformModel, setPlatformModel] = useState(DEFAULT_PLATFORM_MODEL);
  const [mjSettings, setMjSettings] = useState({});
  const [imageResolution, setImageResolution] = useState("1K");
  const [imageOutputFormat, setImageOutputFormat] = useState("png");
  const apimartService = useImageServiceConfig("/api/apimart-images/config");
  const buytokenService = useImageServiceConfig("/api/buytoken-images/config");
  const [customSize, setCustomSize] = useState({ width: "1024", height: "1024" });
  const [count, setCount] = useState(1);
  const [referenceFiles, setReferenceFiles] = useState([]);
  const referenceFilesRef = useRef([]);
  const captureRecipes=useRef(new Map());
  const pendingReferenceBatch = useRef(null);
  const [preparingReferences, setPreparingReferences] = useState(false);
  const [referenceFeedback, setReferenceFeedback] = useState(null);
  const [referenceUploads, setReferenceUploads] = useState([]);

  const [images, setImages] = useState([]);
  const [currentPrompt, setCurrentPrompt] = useState("");
  const selectedTaskRef = useRef("");
  const imageGalleryRef = useRef(null);
  const imagePromptRef = useRef(null);
  const [imageSubmitBar, setImageSubmitBar] = useState(null);
  const [exampleUndo, setExampleUndo] = useState(null);
  const [imageTaskFocus, setImageTaskFocus] = useState(0);
  const mediaDrafts = useRef({});
  const recordMediaDraft = useCallback((area, dirty) => { mediaDrafts.current[area] = dirty; }, []);
  const [videoHistoryRestore, setVideoHistoryRestore] = useState(null);
  const [musicHistoryRestore, setMusicHistoryRestore] = useState(null);
  const [spatialImport, setSpatialImport] = useState(null);
  const guestSpatial = useRef(null);
  const finishSpatialImport = useCallback(id => setSpatialImport(prev => prev?.id === id ? null : prev), []);
  const [communityImport, setCommunityImport] = useState(null);
  const finishCommunityImport = useCallback(id => setCommunityImport(current => current?.id === id ? null : current), []);
  const [isExporting, setIsExporting] = useState(false);
  const [downloadError, setDownloadError] = useState(null);
  const [downloadingImages, setDownloadingImages] = useState(new Set());
  const downloadingImagesRef = useRef(new Set());
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");

  const [showProviderSettings, setShowProviderSettings] = useState(false);
  const [previewImage, setPreviewImage] = useState(null);
  const [selectedImages, setSelectedImages] = useState(new Set());
  const [stylesData, setStylesData] = useState(FALLBACK_STYLE_DATA);
  const serverProvider = useImageServiceConfig("/api/health", "platform_provider_configured");
  const [pendingCanvasImport, setPendingCanvasImport] = useState(null);
  const [session, setSession] = useState(null);
  const [account, setAccount] = useState(null);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState("");
  const sessionRef = useRef(null);
  const owner = session?.user?.id || 'guest';
  const taskCenter = useMemo(() => classicWorkspace ? null : createTaskCenter(owner), [classicWorkspace, owner]);
  useEffect(()=>{
    function openCanvas({detail}){
      if(!taskCenter||detail?.owner!==owner||!detail?.id)return;
      taskCenter.openProject("canvas",detail.id);
      setStudioArea("canvas");
    }
    window.addEventListener("posterflow:canvas-project",openCanvas);
    return ()=>window.removeEventListener("posterflow:canvas-project",openCanvas);
  },[owner,taskCenter,setStudioArea]);
  const openToolbox = useCallback(source => setToolbox({ owner, source }), [owner]);
  const imageProfile = useProfile(owner, 'image');
  const providerConfig = useMemo(() => loadProviderConfig(imageProfile), [imageProfile]);
  const billingMode = imageProfile.mode;
  const [readyOwner, setReadyOwner] = useState(null);
  const imageService = useMemo(() => ({billingMode, providerOrigin:providerOrigin(providerConfig.endpoint)}),[billingMode,providerConfig.endpoint]);
  const remixModel = useRef(null);
  const handleImageModelChange = useCallback((model) => {
    const from = billingMode === "platform" ? platformModel : providerConfig.model;
    if (model !== from && [from, model].includes(MIDJOURNEY_V9)) setMjSettings({});
    if (billingMode === "platform") {
      setPlatformModel(model);
      return;
    }
    patchProfile(owner, 'image', {model});
  }, [billingMode, owner, platformModel, providerConfig.model]);
  useEffect(() => {
    function remix({detail: post}) {
      if (!post?.id) return;
      const identity = sessionRef.current?.user?.id || 'guest';
      const id = createRequestId();
      if (post.kind === 'workflow') {
        if (identity!==post.owner) return;
        taskCenter?.openProject('canvas',post.id);
        setStudioArea('canvas');
        return;
      }
      if (post.kind === '3d' || post.kind === 'game') {
        setSpatialImport({id, identity, kind:post.kind, post});
        setStudioArea(post.kind);
        return;
      }
      if (post.kind === 'character' || post.kind === 'worldbook') {
        setCommunityImport({id, identity, post});
        setStudioArea('tavern');
        return;
      }
      const params = post.parameters || {};
      const text = post.prompt || (typeof post.content === 'string' ? post.content : '');
      if (post.kind === 'music' || post.kind === 'video') {
        const parameters = {...params, model:post.model};
        const restore = post.kind === 'music' ? setMusicHistoryRestore : setVideoHistoryRestore;
        restore({id, identity, community:true, entry:{prompt:text, parameters}});
        setStudioArea(post.kind);
      } else if (post.kind === 'image' || post.kind === 'prompt') {
        const settings = restoreCommunityImage(post, billingMode === 'own_key' ? providerConfig.model : DEFAULT_PLATFORM_MODEL, imageService);
        const currentModel = billingMode === 'platform' ? platformModel : providerConfig.model;
        remixModel.current = settings.model !== currentModel ? settings.model : null;
        pendingReferenceBatch.current?.abort();
        pendingReferenceBatch.current = null;
        referenceFilesRef.current = [];
        setPreparingReferences(false); setReferenceFiles([]); setReferenceFeedback(null);
        setTavernBackgroundTarget(null); setNegativePrompt(""); setPrompt(text); setActivePreset(null);
        if (settings.model !== currentModel) handleImageModelChange(settings.model);
        setMjSettings(settings.mjSettings || {});
        setImageResolution(settings.resolution);
        setImageOutputFormat(settings.outputFormat); setCount(settings.count); setSize(settings.size);
        if (settings.customSize) setCustomSize(settings.customSize);
        setMode('create'); setStudioArea('image');
      } else return;
      setNotice('已填入同款创作设置，请确认后生成。');
    }
    window.addEventListener('posterflow:remix', remix);
    return () => window.removeEventListener('posterflow:remix', remix);
  }, [setStudioArea, billingMode, providerConfig.model, platformModel, handleImageModelChange, imageService, taskCenter]);
  const imageTaskStore = useMemo(() => createImageTaskStore(IMAGE_TASK_LIMIT, session?.user?.id || "guest"), [session?.user?.id]);
  const imageTaskStoreRef = useRef(imageTaskStore);
  imageTaskStoreRef.current = imageTaskStore;
  const imageTasks = useSyncExternalStore(imageTaskStore.subscribe, imageTaskStore.getSnapshot);
  const imageActiveCount = imageTasks.filter(task => task.active).length;
  const selectedImageTask = imageTasks.find(task => task.id === selectedTaskRef.current);
  const isGenerating = Boolean(selectedImageTask?.active);
  const imageDraftOwner = useRef(owner);
  useEffect(() => {
    selectedTaskRef.current = "";
    setToolbox(null);
    setComparison(null);
    setPreviewImage(null);
    setPendingCanvasImport(null);
    setVideoHistoryRestore(null);
    setMusicHistoryRestore(null);
    // Guest drafts can follow sign-in. A signed-in user's drafts must never follow sign-out.
    if (imageDraftOwner.current !== "guest" && imageDraftOwner.current !== owner) {
      pendingReferenceBatch.current?.abort();
      pendingReferenceBatch.current = null;
      referenceFilesRef.current = [];
      setReferenceFiles([]); setPreparingReferences(false); setReferenceFeedback(null);
      setPrompt(""); setNegativePrompt(""); setActivePreset(null); setExampleUndo(null);
    }
    imageDraftOwner.current = owner;
    captureRecipes.current.clear();
    setReferenceUploads([]);
    setImages([]); setCurrentPrompt(""); setError(null); setSelectedImages(new Set());
    setTavernBackgroundTarget(null); setTavernBackgroundImports([]);
    setAccountError("");
  }, [imageTaskStore, owner]);

  const accountRequestRef = useRef(0);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState("signIn");
  const [authReady, setAuthReady] = useState(!supabaseConfigured);
  useEffect(() => {
    if (!authReady) return;
    // The former image key had no owner, so never adopt it into a signed-in profile.
    try { sessionStorage.removeItem(PROVIDER_STORAGE_KEY); } catch { /* unavailable */ }
    let live = true;
    const warn = ({detail}) => { if (detail.owner === owner) setNotice(detail.message); };
    window.addEventListener('posterflow:service-warning', warn);
    const stopWatching = watchProfiles(owner);
    prepareProfiles(owner).then(() => { if (live) setReadyOwner(owner); });
    return () => { live = false; stopWatching(); window.removeEventListener('posterflow:service-warning', warn); };
  }, [owner, authReady]);
  useEffect(() => {
    if (authReady) activateLocalWorksOwner(session?.user?.id || "guest");
  }, [authReady, session?.user?.id]);
  const [invitationCode, setInvitationCode] = useState(() => invitationFromSearch(window.location.search));
  const invitationOpened = useRef(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const [rechargeOpen, setRechargeOpen] = useState(false);
  const [referralsOpen, setReferralsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(() => new URLSearchParams(window.location.search).get("works") === "1");
  useEffect(() => {
    if (historyOpen) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("works")) {
      url.searchParams.delete("works");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, [historyOpen]);
  const [imageTasksOpen, setImageTasksOpen] = useState(false);
  const [imageTasksLoading, setImageTasksLoading] = useState(false);
  const [imageTasksWarning, setImageTasksWarning] = useState('');
  const imageQueries = useRef(new Set());
  const imageTaskSync = useRef(null);
  const imageTaskSyncAt = useRef(null);
  const imageTasksVisible = useRef(false);
  imageTasksVisible.current = imageTasksOpen;
  const imageRecoveryAuthBlocked = useRef(false);
  const [imageRecoveryPaused,setImageRecoveryPaused] = useState(false);
  const closeImageTasks = useCallback(()=>setImageTasksOpen(false),[]);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [communityDraft, setCommunityDraft] = useState(null);
  const [communityPublished, setCommunityPublished] = useState(null);
  useEffect(() => {
    function openPublisher(event) {
      setCommunityDraft({owner:sessionRef.current?.user?.id || null, value:event.detail || {}});
    }
    window.addEventListener('posterflow:publish', openPublisher);
    return () => window.removeEventListener('posterflow:publish', openPublisher);
  }, []);
  useEffect(() => {
    if (communityDraft?.owner && communityDraft.owner !== session?.user?.id) setCommunityDraft(null);
  }, [communityDraft,session?.user?.id]);

  useEffect(() => {
    if (!authReady || invitationOpened.current || !invitationCode) return;
    invitationOpened.current = true;
    if (!session) { setAuthMode("signUp"); setAuthOpen(true); }
  }, [authReady, session, invitationCode]);

  function clearInvitation() {
    setInvitationCode("");
    const url = new URL(window.location.href);
    if (url.searchParams.has("invite")) {
      url.searchParams.delete("invite");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }

  useEffect(() => {
    let alive = true;

    fetch(`${API_BASE}/styles`, { headers: CLIENT_HEADERS })
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        if (data?.styles && data?.sizes) {
          setStylesData({
            styles: { ...FALLBACK_STYLE_DATA.styles, ...data.styles },
            sizes: { ...FALLBACK_STYLE_DATA.sizes, ...data.sizes },
          });
        }
      })
      .catch(() => {
        if (!alive) return;
        setStylesData(FALLBACK_STYLE_DATA);
      });

    return () => {
      alive = false;
    };
  }, []);

  const accessToken = session?.access_token;
  const authHeaders = useMemo(
    () => ({ ...CLIENT_HEADERS, ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) }),
    [accessToken],
  );

  const favoriteAccount = useMemo(() => ({owner, authHeaders}), [owner, authHeaders]);
  const avatar = useAccountAvatar(session?.user?.id, authHeaders);
  function openAccount() {
    if (!session) { setAuthOpen(true); return; }
    setAccountOpen(true);
    if (!accountLoading) void refreshAccount();
  }

  useEffect(() => { clearImageUrlCache(); }, [session?.user?.id]);
  const communityAccess = useCommunityAccess(authReady && (studioArea === 'community' || Boolean(communityDraft)), authHeaders, session?.user?.id || 'guest');

  const refreshAccount = useCallback(async (activeSession) => {
    const targetSession = activeSession || sessionRef.current;
    const requestNumber = ++accountRequestRef.current;
    if (!targetSession?.access_token) {
      setAccount(null);
      setAccountLoading(false);
      setAccountError("");
      return null;
    }
    const live = () => requestNumber === accountRequestRef.current
      && targetSession.user?.id === sessionRef.current?.user?.id;
    setAccountLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${API_BASE}/account`, {
        signal: controller.signal,
        headers: { ...CLIENT_HEADERS, Authorization: `Bearer ${targetSession.access_token}` },
        credentials: "include",
      });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.detail || data.error || "账户信息加载失败");
      if (live()) { setAccount(data); setAccountError(""); }
      return data;
    } catch {
      if (live()) {
        // Account synchronization is independent of a finished image request.
        // Keep its images and task outcome visible, rather than suggesting a new generation.
        setAccountError("账户与积分暂时未同步，已有生成结果仍可查看。");
      }
      return null;
    } finally {
      clearTimeout(timer);
      if (live()) setAccountLoading(false);
    }
  }, []);

  useEffect(() => attachDeskVision({ owner, authHeaders, refreshAccount }), [owner, authHeaders, refreshAccount]);

  const syncBackendSession = useCallback(async (nextSession) => {
    if (!nextSession?.access_token) return;
    try {
      await fetch(`${API_BASE}/auth/session`, {
        method: "POST",
        headers: { ...CLIENT_HEADERS, Authorization: `Bearer ${nextSession.access_token}` },
        credentials: "include",
      });
    } catch {
      // Protected requests still carry the bearer token; the cookie is a convenience for asset requests.
    }
  }, []);

  useEffect(() => {
    if (!supabaseConfigured || !supabase) return undefined;
    let alive = true, observedAuthEvent = false;
    function applySession(event, nextSession) {
      if (!alive) return;
      const previous = sessionRef.current;
      sessionRef.current = nextSession;
      if (previous?.user?.id !== nextSession?.user?.id) {
        setAccountOpen(false);
        setAccount(null);
      }
      setSession(nextSession);
      setAuthReady(true);
      if (nextSession) {
        if (previous?.access_token !== nextSession.access_token) syncBackendSession(nextSession);
        if (previous?.user?.id !== nextSession.user.id || event === "USER_UPDATED") refreshAccount(nextSession);
      } else {
        accountRequestRef.current += 1;
        setAccount(null);
        setAccountLoading(false);
      }
    }
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      observedAuthEvent = true;
      applySession(event, nextSession);
    });
    supabase.auth.getSession().then(({ data }) => {
      if (!observedAuthEvent) applySession("INITIAL_SESSION", data.session);
    }).catch(() => { if (alive) setAuthReady(true); });
    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, [refreshAccount, syncBackendSession]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const modeMeta = MODE_META[mode];
  const showInspiration = (classicWorkspace || studioArea === "image") && mode !== "canvas" && !images.length && !isGenerating && !error;
  const applyExample = (next, undo = false) => {
    setExampleUndo(undo ? null : {owner, mode, before:prompt, after:next});
    setPrompt(next);
    const input = imagePromptRef.current;
    input?.focus({preventScroll:true});
    input?.scrollIntoView({block:"center", behavior:"instant"});
    requestAnimationFrame(() => {
      if (input?.value === next) input.setSelectionRange(next.length, next.length);
    });
  };
  const selectedCount = selectedImages.size;
  const hasBrowserProvider = isProviderConfigComplete(providerConfig);
  const activeImageModel = billingMode === "platform" ? platformModel : providerConfig.model;
  const canvasAllowed = canvasEditCapability(activeImageModel).kind !== "disabled";
  const canvasAllowedRef = useRef(canvasAllowed);
  canvasAllowedRef.current = canvasAllowed;
  const apimartSpec = imageResolutionSpec(activeImageModel);
  const availableRatios = useMemo(() => imageRatioKeys(activeImageModel,imageService,{mj_hd:mjSettings.mj_hd}),[activeImageModel,imageService,mjSettings.mj_hd]);
  useEffect(() => {
    setSize(previous => !previous || previous === 'custom' || availableRatios.includes(previous) ? previous : '');
  }, [availableRatios]);
  const routedImageSpec = apimartImageModel(activeImageModel);
  const imagePriceResolution = imagePriceTier(activeImageModel, imageResolution, size, customSize.width, customSize.height);
  const editingPrevious = mode === "iterative" && images.length > 0;
  const imageReferenceCount = editingPrevious ? 1 : referenceFiles.length;
  const singleEdit = editingPrevious && activeImageModel === "grok-imagine-image-2.0";
  const imageOutputCount = singleEdit ? 1 : count;
  const editPrice = mode === "iterative" && billingMode === "platform" &&
    imageSubmitPrice(activeImageModel, 1, imagePriceResolution, "png", activeImageModel === NANO_BANANA_3 ? count : 1, mjSettings);
  const activeService = !routedImageSpec ? serverProvider :
    activeImageModel?.startsWith("gpt-image-2.6-") ? buytokenService : apimartService;
  const svgMode = apimartSpec?.outputFormats?.includes("svg") && imageOutputFormat === "svg";
  const gifMode = apimartSpec?.outputFormats?.includes("gif") && imageOutputFormat === "gif";
  const referenceSpec = { ...referenceCapability(gifMode && !apimartSpec.gifReferences ? {...apimartSpec, maxReferences: 0} : apimartSpec), ...imageReferenceLimits(activeImageModel) };
  const materialReferenceSpec = useRef(referenceSpec);
  materialReferenceSpec.current = referenceSpec;
  const platformReady = Boolean(activeService.platformConfigured && session);
  const providerConfigured = billingMode === "platform" ? platformReady : hasBrowserProvider;
  useEffect(() => {
    if (!apimartSpec?.outputFormats?.includes(imageOutputFormat) || mode === "iterative") setImageOutputFormat("png");
    if (svgMode) {
      setCount(1);
      setImageResolution(previous => previous === "4K" ? "2K" : previous);
    }
    if (gifMode) setSize("");
  }, [apimartSpec, gifMode, svgMode, imageOutputFormat, mode]);
  useEffect(() => {
    if (!apimartSpec) return;
    const restored = remixModel.current === apimartSpec.value;
    remixModel.current = null;
    setCount(previous => !restored && apimartSpec.value.startsWith('gpt-image-2.6-') ? 1 : Math.min(previous, apimartSpec.maxCount));
    if (apimartSpec.value === "seedream-5-0-lite" || apimartSpec.customSize === false) setSize(previous => previous === "custom" ? "" : previous);
    if (!apimartSpec.automaticResolution && !restored) setImageResolution(apimartSpec.resolutions[0]);
  }, [apimartSpec]);
  // 平台积分模式不向用户暴露实际中转站/服务商域名；自带 Key 模式仍显示用户自己的配置。
  const providerName = billingMode === "platform" ? "平台图片服务" : getProviderDisplayName(providerConfig, "");
  const visibleServerProviderHost = billingMode === "platform" ? "平台图片服务" : "服务器图片服务";
  const providerHeaders = useMemo(
    () => ({
      ...authHeaders,
      "X-Billing-Mode": billingMode,
      ...(billingMode === "own_key" ? buildProviderHeaders(providerConfig) : {}),
    }),
    [authHeaders, billingMode, providerConfig],
  );
  const referenceUploadHeaders = useMemo(
    () => ({ ...authHeaders, "X-Billing-Mode": billingMode }),
    [authHeaders, billingMode],
  );
  const canvasGenerationContext = useMemo(() => ({
    authHeaders, providerHeaders, referenceUploadHeaders, billingMode,
    imageModel: activeImageModel, authenticated: Boolean(session),
  }), [authHeaders, providerHeaders, referenceUploadHeaders, billingMode, activeImageModel, session]);

  const requireGenerationAccess = useCallback(() => {
    const pause = pausedModelMessage(activeImageModel, billingMode);
    if (pause) { setNotice(pause); return false; }
    if (billingMode === "platform" && !session) {
      setAuthOpen(true);
      setNotice("请先登录，完成邮箱验证后即可领取注册赠送积分");
      return false;
    }
    if (billingMode === "platform" && activeService.phase !== "ready") {
      setNotice(activeService.phase === "error" ? "图片服务配置未加载，请先重试读取。" : "正在读取图片服务配置，请稍候。");
      return false;
    }
    if (billingMode === "platform" && !activeService.platformConfigured) {
      setShowProviderSettings(true);
      setError({
        message: "平台积分服务尚未配置",
        code: "PLATFORM_PROVIDER_NOT_CONFIGURED",
        detail: "管理员还没有配置平台侧图片服务，请切换到自带 API Key 模式，或稍后再试。",
        recovery: ["切换到自带 API Key 模式", "联系管理员配置平台服务"],
      });
      return false;
    }
    if (billingMode === "own_key" && !hasBrowserProvider && !serverProvider.configured) {
      setShowProviderSettings(true);
      setError({
        message: "请先配置图片服务",
        code: "PROVIDER_KEY_MISSING",
        detail: "自带 Key 模式需要填写 API Key、接口地址和模型标识。",
        recovery: ["打开图片服务配置", "选择中转站并填写 Key"],
      });
      return false;
    }
    return true;
  }, [activeImageModel, activeService.phase, activeService.platformConfigured, billingMode, hasBrowserProvider, serverProvider.configured, session]);

  const handleAddToCanvas = useCallback((filenames) => {
    if (!canvasAllowedRef.current) { setNotice("当前模型未开放无限画布，请先切换模型。"); return; }
    const uniqueFilenames = [...new Set(filenames.filter(Boolean))];
    if (!uniqueFilenames.length) return;
    setPendingCanvasImport({
      id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`,
      filenames: uniqueFilenames,
    });
    setSelectedImages(new Set());
    setStudioArea("image");
    setMode("canvas");
    setNotice(`正在送入画布：${uniqueFilenames.length} 张图片`);
  }, [setStudioArea]);

  const captureCompletedImage = useCallback((task, historical = false) => {
    const current = sessionRef.current;
    if ((current?.user?.id || "guest") !== imageTaskStore.identity || imageTaskStoreRef.current !== imageTaskStore) return;
    const headers = { ...CLIENT_HEADERS, ...(current?.access_token && { Authorization:`Bearer ${current.access_token}` }) };
    captureImageTask(imageTaskStore.identity, task, { authenticated: imageTaskStore.identity !== "guest", headers }, historical);
  }, [imageTaskStore]);

  const handleCanvasGenerated = useCallback(({ image, images: canvasImages = [image], prompt: generatedPrompt, requestId, model, billingMode: resultBillingMode, parameters, createdAt }) => {
    if (imageTaskStoreRef.current !== imageTaskStore) return;
    const resultTask = {id:requestId, status:"completed", images:canvasImages, prompt:generatedPrompt, model, billingMode:resultBillingMode, parameters, createdAt};
    imageTaskStore.importJobs([resultTask]);
    captureCompletedImage(resultTask);
    selectedTaskRef.current = requestId;
    setImages(canvasImages);
    setCurrentPrompt(generatedPrompt);
    setError(null); setSelectedImages(new Set());
  }, [captureCompletedImage, imageTaskStore]);

  const handleReferenceAdd = useCallback(async (files) => {
    if (!files.length || materialReferenceSpec.current.disabled || pendingReferenceBatch.current) return;
    const batchController = new AbortController();
    pendingReferenceBatch.current = batchController;
    setPreparingReferences(true);
    setReferenceFeedback({ text: "正在读取参考图，HEIC/HEIF 照片将自动转换…", warning: false });
    const selectionSpec = materialReferenceSpec.current;
    const batch = await prepareReferenceBatch(referenceFilesRef.current, files, selectionSpec.limit, batchController.signal, selectionSpec);
    if (batchController.signal.aborted) return;
    pendingReferenceBatch.current = null;
    setPreparingReferences(false);
    const spec = materialReferenceSpec.current;
    const result = appendReferenceFiles(referenceFilesRef.current, batch.files, spec.limit, spec);
    for (const count of ["duplicates", "oversized", "unsupported", "overflow", "totalOverflow"]) result[count] += batch[count];
    referenceFilesRef.current = result.files;
    setReferenceFiles(result.files);
    setReferenceFeedback(referenceBatchFeedback({...result, unreadable:batch.unreadable}, {
      limit:spec.limit, maxBytes:Math.min(selectionSpec.maxBytes,spec.maxBytes),
      maxTotalBytes:Math.min(selectionSpec.maxTotalBytes,spec.maxTotalBytes),
    }));
    return result.added > 0;
  }, []);

  const handleReferenceRemove = useCallback((index) => {
    const current = referenceFilesRef.current;
    if (!Number.isInteger(index) || index < 0 || index >= current.length) return;
    const remaining = current.filter((_file, position) => position !== index);
    referenceFilesRef.current = remaining;
    setReferenceFiles(remaining);
    setPrompt(value => removeReferenceMentions(value, index, current.length));
    setReferenceFeedback({ text: `已删除图${index + 1}，剩余图片已重新编号，相关 @图 引用已同步更新。`, warning: false });
  }, []);

  const handleReferenceClear = useCallback(() => {
    pendingReferenceBatch.current?.abort();
    pendingReferenceBatch.current = null;
    setPreparingReferences(false);
    const previousCount = referenceFilesRef.current.length;
    referenceFilesRef.current = [];
    setReferenceFiles([]);
    setPrompt(value => removeReferenceMentions(value, null, previousCount));
    setReferenceFeedback({ text: "已清空全部参考图及对应的 @图 引用。", warning: false });
  }, []);

  const handleApplyPreset = useCallback((preset) => {
    setTavernBackgroundTarget(null);
    setActivePreset(preset);
    setPrompt(preset.prompt); setNegativePrompt("");
    setNotice(`已载入预设：${preset.name}`);
  }, []);

  const queueTavernBackgrounds = useCallback((filenames, name = 'AI 生成背景', requestId = crypto.randomUUID(), identity = sessionRef.current?.user?.id || 'guest') => {
    if (identity !== (sessionRef.current?.user?.id || 'guest')) return;
    const cleanName = Array.from(name).filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join('') || 'AI 生成背景';
    const items = filenames.filter(filename => typeof filename === 'string' && /^[a-zA-Z0-9_.-]{1,200}$/.test(filename))
      .map((filename, index) => ({ id: `${requestId}:${filename}`, identity, filename, name: `${cleanName}${filenames.length > 1 ? ` ${index + 1}` : ''}`.slice(0,80) }));
    setTavernBackgroundImports(previous => [...previous, ...items.filter(item => !previous.some(existing => existing.id === item.id))]);
  }, []);
  const handleBackgroundImportHandled = useCallback((id, result) => {
    setTavernBackgroundImports(previous => previous.filter(item => item.id !== id));
    setNotice(result.ok ? '图片已存入酒馆背景库，可返回酒馆切换使用。' : `背景入库未完成：${result.error} 可在画廊下载原图，再到酒馆「背景库」选择「导入本地图片」。`);
  }, []);
  const handleStartImage = useCallback((text, context) => {
    const identity = sessionRef.current?.user?.id || 'guest';
    const background = context?.target === 'tavern-background' && context.identity === identity;
    const tavernImage = context?.target === 'tavern-image' && context.identity === identity;
    setTavernBackgroundTarget(background ? { identity, name: context.name || 'AI 生成背景' } : null);
    if (text?.trim()) { setPrompt(text); setNegativePrompt(""); setActivePreset(null); setMode('create'); }
    if (background || tavernImage) {
      pendingReferenceBatch.current?.abort();
      pendingReferenceBatch.current = null; setPreparingReferences(false);
      referenceFilesRef.current = []; setReferenceFiles([]); setReferenceFeedback(null);
      setSize(tavernImage && context.size === 'portrait_3_4' ? 'portrait_3_4' : 'landscape_16_9'); setCount(1); setImageOutputFormat('png');
      setNotice(background ? '已填入剧情背景提示词；确认模型与价格后生成，成功图片自动存入酒馆背景库。' : '中文画面提示词已填入；确认模型、参考图与价格后再生成。');
    }
    setStudioArea('image');
  }, [setStudioArea]);

  const importCompanion = useCallback(async (id, target) => {
    const owner = sessionRef.current?.user?.id || "guest";
    const file = typeof id === "string" ? await companionFile(id) : id;
    if (!(file instanceof File)) throw new Error("请选择有效的图片素材。");
    if (owner !== (sessionRef.current?.user?.id || "guest")) throw new Error("账户已切换，请重新选择素材。");
    setTavernBackgroundTarget(null);
    if (target === "reference") {
      const spec = materialReferenceSpec.current;
      if (spec.disabled) throw new Error("当前图片模型不支持参考图，请先到图像创作切换支持参考图的模型。");
      const result = appendReferenceFiles(referenceFilesRef.current, [file], spec.limit, spec);
      if (result.totalOverflow) throw new Error(`参考图合计最多 ${spec.maxTotalBytes / 1024 / 1024} MB，请先移除部分图片。`);
      if (result.overflow) throw new Error(`当前模型最多支持 ${spec.limit} 张参考图，请先移除部分图片。`);
      if (!result.added && !result.duplicates) throw new Error("素材未能加入参考图，请重试。");
      referenceFilesRef.current = result.files;setReferenceFiles(result.files);
      setReferenceFeedback({ text: result.duplicates ? "这张 AI娘图片已在参考图列表中。" : "已加入 AI娘参考图，可在提示词中使用 @图 引用。", warning: false });
      setMode("create");setStudioArea("image");setNotice("AI娘图片已加入参考图。");
    } else if (target === "canvas") {
      if (!canvasAllowedRef.current) throw new Error("当前模型未开放无限画布，请先切换模型。");
      setPendingCanvasImport({ id: crypto.randomUUID(), files: [file] });
      setStudioArea("image");setMode("canvas");setNotice("正在把 AI娘图片加入无限画布…");
    } else throw new Error("请选择参考图或无限画布。");
  }, [setStudioArea]);

  function leaveToolbox() {
    setToolbox(null);
    setTavernBackgroundTarget(null);
    setHistoryOpen(false);
    setImageTasksOpen(false);
    setStudioArea("image");
  }

  function applyToolDraft({ file, prompt: text, model, ratio }) {
    if (toolbox.owner !== (sessionRef.current?.user?.id || "guest")) throw new Error("账户已切换，请重新选择图片。");
    if (pendingReferenceBatch.current) throw new Error("正在读取参考图，请稍后再试。");
    if (billingMode === "own_key" && model !== activeImageModel) throw new Error("图片模型已更改，请重新打开工具箱。");
    const spec = { ...referenceCapability(imageResolutionSpec(model)), ...imageReferenceLimits(model) };
    const result = appendReferenceFiles([], [file], spec.limit, spec);
    if (!result.added || spec.disabled) throw new Error("图片不符合当前模型的参考图要求，请更换模型或原图。");
    if (model !== activeImageModel) handleImageModelChange(model);
    referenceFilesRef.current = result.files;
    setReferenceFiles(result.files);
    setReferenceFeedback(null);
    setActivePreset(null);
    setPrompt(text);
    setNegativePrompt("");
    setSize(ratio);
    setMjSettings({mj_action:"edits"});
    setCount(1);
    setImageOutputFormat("png");
    setMode("create");
    leaveToolbox();
    setNotice("已填入参考图和提示词，请核对后生成。");
    requestAnimationFrame(() => document.getElementById("prompt")?.scrollIntoView({ block: "center" }));
  }

  function applyAnalyzedPrompt(next, { ratio, reference } = {}) {
    if (toolbox.owner !== (sessionRef.current?.user?.id || "guest")) return;
    if (ratio && (gifMode || !availableRatios.includes(ratio))) throw new Error("当前模型不支持这个比例，请取消勾选后再填入。");
    if (reference) {
      if (pendingReferenceBatch.current) throw new Error("正在读取参考图，请稍后再试。");
      const batch = appendReferenceFiles(referenceFilesRef.current, [reference], referenceSpec.limit, referenceSpec);
      if (referenceSpec.disabled || !batch.added || (toolbox.source.analysis && editingPrevious)) {
        throw new Error("当前无法追加这张参考图，请取消勾选后再填入。");
      }
      referenceFilesRef.current = batch.files;
      setReferenceFiles(batch.files);
      setReferenceFeedback(null);
    }
    if (ratio) setSize(ratio);
    setPrompt(next);
    setActivePreset(null);
    // Only apply explicit additions. Preserve existing references, negative prompt and model.
    if (!toolbox.source.analysis) {
      leaveToolbox();
      setMode("create");
    } else setToolbox(null);
    requestAnimationFrame(() => {
      const editor = document.getElementById("prompt");
      editor?.focus({ preventScroll: true });
      editor?.scrollIntoView({ block: "center" });
    });
  }

  function sendToolImages(files, { columns, redraw } = {}) {
    if (toolbox.owner !== (sessionRef.current?.user?.id || "guest")) throw new Error("账户已切换，请重新选择图片。");
    if (!canvasAllowedRef.current) throw new Error("当前模型未开放无限画布，请先在图像创作切换模型。");
    setPendingCanvasImport({ id: createRequestId(), files, columns, redraw });
    setMode("canvas");
    leaveToolbox();
  }

  // Compare jobs use the same authenticated submission, task store, recovery and
  // settlement as a single image. Their results never replace the main gallery.
  // Object identity changes with the credentials, but the comparison never
  // retains the key or a complete service URL in its draft.
  const compareService = useMemo(() => ({
    ...imageService, owner, hasKey:Boolean(providerConfig.apiKey?.trim()),
    authType:providerConfig.authType || "bearer",
    generationPath:providerConfig.endpoint?.trim().replace(/\/$/, "") === imageService.providerOrigin + "/v1/images/generations",
    customModel:imageService.billingMode === "own_key" ? providerConfig.customModel : "",
    customNegativePrompt:providerConfig.customNegativePrompt,
  }), [imageService, owner, providerConfig.apiKey, providerConfig.authType, providerConfig.endpoint,
    providerConfig.customModel, providerConfig.customNegativePrompt]);
  const compareServiceRef = useRef(compareService);
  compareServiceRef.current = compareService;
  const submitImageTask = useCallback(async ({ body, model, files, backgroundTarget, comparison }) => {
    const { request_id:requestId, prompt:taskPrompt, previous_image:previousImage } = body;
    const store = imageTaskStore;
    const routed = apimartImageModel(model);
    const headers = comparison && billingMode === "own_key"
      ? { ...providerHeaders, ...buildProviderHeaders({ ...providerConfig, model }) } : providerHeaders;
    if (!store.start(requestId, { prompt: taskPrompt.trim(), model, billingMode,
      parameters: {...workParameters(body), reference_count:previousImage ? 1 : files.length},
      route:routed ? usesBuyToken(model,headers)?'buytoken':'apimart' : 'legacy',
      backgroundName:backgroundTarget?.name })) {
      if (!comparison) setNotice("已有 3 个生图任务正在运行，完成一个后可继续提交。");
      return false;
    }
    if (!comparison) {
      selectedTaskRef.current = requestId;
      setError(null);
      setReferenceUploads(items => items.filter(item => !item.failed));
      setNotice(files.length ? "正在准备参考图，上传完成后自动提交生图。" : "任务已开始，可修改提示词继续提交，或切换到音乐创作。");
      setImages([]); setSelectedImages(new Set()); setCurrentPrompt(taskPrompt.trim());
    }
    const live = () => imageTaskStoreRef.current === store && (sessionRef.current?.user?.id || 'guest') === store.identity;
    const selected = () => live() && selectedTaskRef.current === requestId;
    const showFailure = failure => {
      if (!selected()) return;
      const completed = getCompletedImageTask(store, requestId);
      if (completed) { setImages(completed.images); setCurrentPrompt(completed.prompt); setError(null); }
      else setError(getRefundedImageTask(store, requestId)?.error || failure);
    };
    const show = data => {
      store.finish(requestId, { images: data.images || [], prompt: data.prompt || taskPrompt, job:data.job });
      const refunded = getRefundedImageTask(store, requestId);
      if (refunded) { if (selected()) {setImages([]);setError(refunded.error);} return; }
      if (live()) captureCompletedImage(getCompletedImageTask(store, requestId));
      if (selected()) { setImages(data.images || []); setCurrentPrompt(data.prompt || taskPrompt); setError(null); }
      if (live() && backgroundTarget && data.images?.length) queueTavernBackgrounds(data.images.map(image => image.filename), backgroundTarget.name, requestId, backgroundTarget.identity);
    };
    let paths = [], started = false, uploadingReferences = false, lastUpload = null;
    const updateUpload = progress => {
      if (comparison) return;
      lastUpload = { ...progress, requestId, identity: store.identity };
      const snapshot = lastUpload;
      if (live()) setReferenceUploads(items => items.some(item => item.requestId === requestId)
        ? items.map(item => item.requestId === requestId ? snapshot : item) : [...items, snapshot]);
    };
    const clearUpload = () => {
      if (!comparison && live()) setReferenceUploads(items => items.filter(item => item.requestId !== requestId));
    };
    try {
      if (files.length) {
        uploadingReferences = true;
        paths = await uploadReferenceFiles(files, { model, headers: referenceUploadHeaders, onUploadProgress: updateUpload });
        uploadingReferences = false;
        clearUpload();
        if (selected()) setNotice("参考图已上传，正在提交生图。");
        body.reference_storage_paths = paths;
      }
      // A removed file/config change affects only the next task; this closure
      // retains this submission's complete parameters and credential headers.
      if (!live()) { store.finish(requestId, { error: { message: "登录身份已变化，尚未提交生成。" } }); return; }
      if (comparison && (compareServiceRef.current !== comparison || pausedModelMessage(model, billingMode))) {
        store.finish(requestId, { error: { message: "图片服务已变更或暂停，本项未提交。" } });
        return;
      }
      if (!session?.user?.id) rememberGuestPrompt(body.prompt, requestId);
      recordModelUse(store.identity, billingMode, model);
      started = true;
      const response = await imageGenerationFetch(`${API_BASE}/${previousImage ? "modify" : "generate"}`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Request-Id": requestId, ...headers },
        body: JSON.stringify(body),
      });
      const data = await readImageGenerationResult(response);
      if (!response.ok || data.error) {
        acceptPauseResponse(model, billingMode, data);
        const refunded = imageRefundError(data, billingMode);
        const confirmedUnsubmitted = data.generation_submitted === false && data.submission_unknown === false;
        const pending = !refunded && !confirmedUnsubmitted && !['failed','completed'].includes(data.job?.status) && Boolean(
          ["REQUEST_ALREADY_PROCESSED", "IMAGE_TASK_PENDING"].includes(data.code) || data.submission_unknown ||
          (routed && /UNKNOWN|PENDING|QUERY|UNCERTAIN|TIMEOUT|CONNECTION_FAILED/.test(data.code || "")));
        const failure = refunded ? {...refunded, upstream_error:data.upstream_error, cause:typeof data.job?.failure_reason === 'string' ? data.job.failure_reason : data.error} :
          { ...normalizeApiError(data), billing_mode: billingMode, submission_unknown:Boolean(data.submission_unknown), recovery_confirmed:data.recovery_confirmed===true };
        if (live() && refunded) setAccount(current => accountAfterImageRefund(current, data, billingMode));
        store.finish(requestId, { error: failure, pending, job:data.job });
        showFailure(failure);
      } else show(data);
    } catch (reason) {
      // Existing synchronous models have their original GET-only recovery.
      const recovered = started && billingMode === "platform" && !routed
        ? await recoverGeneration(requestId, { headers: authHeaders, includeTerminal:true }).catch(() => null) : null;
      if (recovered?.images?.length) show(recovered);
      else if (recovered) {
        const failure = imageRefundError(recovered, billingMode) || closedImageFailure(recovered, billingMode);
        store.finish(requestId, { error: failure });
        showFailure(failure);
      }
      else {
        const failure = imageClientFailure(reason, { started, uploadingReferences, billingMode });
        if (uploadingReferences && lastUpload) {
          const where = `第 ${lastUpload.current} / ${lastUpload.total} 张（${lastUpload.filename}）`;
          const advice = failure.detail || "请重新选择这张图片后重试。";
          failure.detail = `${where} · ${lastUpload.label}时遇到问题。${advice}`;
          updateUpload({ ...lastUpload, label: lastUpload.label.replace(/^正在/, "") + "时遇到问题", advice, failed: true });
          if (selected()) setNotice(`第 ${lastUpload.current} 张参考图未上传成功，本次生图请求尚未提交。`);
        }
        store.finish(requestId, { error: failure, pending: started });
        showFailure(failure);
      }
    } finally {
      if (live()) await refreshAccount();
      await cleanupReferencePaths(paths, referenceUploadHeaders);
    }
  }, [authHeaders, billingMode, captureCompletedImage, imageTaskStore, providerConfig, providerHeaders,
    queueTavernBackgrounds, referenceUploadHeaders, refreshAccount, session?.user?.id]);

  const runImageTask = useCallback(async (taskPrompt, previousImage = null, taskNegative = "") => {
    if (pendingReferenceBatch.current) { setNotice("参考图仍在读取，请稍候。"); return; }
    if (!previousImage) {
      const problem=numberProblem(taskPrompt,referenceSpec.disabled?0:referenceFiles.length);
      if(problem){setNotice(problem);return;}
    }
    if (!taskPrompt.trim() && !(svgMode && referenceFiles.length && !previousImage)) {
      setError({ message: "请填写提示词。", code: "PROMPT_INVALID" }); return;
    }
    if (promptMeasure(taskPrompt).extra || promptMeasure(taskNegative).extra) {
      setError({ message: "本次发送内容过长，请重新确认节选。", code: "PROMPT_INVALID" }); return;
    }
    if (!requireGenerationAccess()) return;
    if (!providerConfigured) { setShowProviderSettings(true); return; }
    if (gifMode && !apimartSpec?.gifReferences && referenceFiles.length) { setNotice("当前模型的 GIF 不支持参考图，请移除参考图或切回 PNG。"); return; }
    if (gifMode && previousImage) { setNotice("局部重绘请使用 PNG 输出格式。"); return; }
    if (previousImage && !canvasAllowedRef.current) { setNotice("当前模型未开放局部重绘，请使用参考图创作或切换模型。"); return; }
    if (previousImage && referenceSpec.disabled) {
      setNotice("当前模型仅支持文生图，请切换到 AI 创作或选择支持参考图的模型。"); return;
    }
    if (!referenceSpec.disabled && !previousImage && referenceFiles.length > referenceSpec.limit) {
      setNotice(`当前模型最多支持 ${referenceSpec.limit} 张参考图，请先移除多余素材。`); return;
    }
    const requestId = createRequestId(), store = imageTaskStore;
    const backgroundTarget = !previousImage && tavernBackgroundTarget?.identity === store.identity ? tavernBackgroundTarget : null;
    const body = { prompt: taskPrompt.trim(), request_id: requestId,
      ...(!previousImage && mode === "create" ? negativePromptFields(activeImageModel, billingMode, taskNegative, providerConfig) : {}),
      ...(previousImage ? { previous_image: previousImage, ...(activeImageModel === NANO_BANANA_3 || apimartSpec?.value.startsWith('gpt-image-2.6-') ? {count} : {}) } : { count }),
      ...(size ? { size } : {}),
      ...(size === "custom" ? { custom_width: customSize.width, custom_height: customSize.height } : {}),
      ...midjourneyFields(activeImageModel, previousImage ? {...mjSettings, mj_action:"edits"} : mjSettings, previousImage ? 1 : referenceFiles.length),
      quality: "auto", ...(previousImage ? { canvas_workflow: "iterative" } : {}), ...(billingMode === "platform" ? { platform_model: platformModel } : {}),
      ...(apimartSpec && !apimartSpec.automaticResolution ? { resolution: imageResolution } : {}),
      ...(apimartSpec?.outputFormats ? {output_format: imageOutputFormat} : {}) };
    return submitImageTask({body, model:activeImageModel, backgroundTarget,
      files: previousImage || referenceSpec.disabled ? [] : referenceFiles});
  }, [activeImageModel, apimartSpec, billingMode, count, customSize.height, customSize.width,
    imageResolution, imageOutputFormat, gifMode, svgMode, mode, mjSettings, providerConfig, imageTaskStore, platformModel,
    providerConfigured, referenceFiles, referenceSpec.disabled, referenceSpec.limit, requireGenerationAccess,
    size, tavernBackgroundTarget, submitImageTask]);

  const mjActions = midjourneyActions(selectedImageTask);
  function runMidjourneyAction(action, index) {
    const task = selectedImageTask;
    if (!task || task.billingMode !== billingMode || task.model !== activeImageModel) {
      setNotice("请切回原任务的模型和计费方式，再进行操作。"); return;
    }
    if (!requireGenerationAccess()) return;
    if (!providerConfigured) { setShowProviderSettings(true); return; }
    const charge = billingMode === "platform" ? "最多使用 " + action.credits + " 积分" : "使用自带 Key，不扣平台积分";
    const source = action.id === "reroll" ? "整组" : "第 " + index + " 张";
    if (!window.confirm(source + " · " + action.label + "，沿用原任务 " + midjourneyModeLabel(task.model, task.parameters) +
      " 模式，生成 " + action.count + " 张，" + charge + "。确认提交？")) return;
    return submitImageTask({model:task.model, files:[], body:{
      request_id:createRequestId(), prompt:task.prompt || action.label, count:action.count,
      ...(billingMode === "platform" ? {platform_model:task.model} : {}),
      ...midjourneyFollowUpFields(task, action, index),
    }});
  }

  const recipeForm={model:activeImageModel,prompt,negativePrompt,size,count,customSize,mjSettings,resolution:imageResolution,
    outputFormat:imageOutputFormat,billingMode,referenceFiles,source:compareService,
    negativeModel:supportsNegativePrompt(activeImageModel,billingMode,providerConfig)?activeImageModel:""};
  const handleGenerate=useCallback(async () => {
    const negative = mode === "create" && supportsNegativePrompt(activeImageModel, billingMode, providerConfig) ? negativePrompt : "";
    const fields = imagePromptFields(prompt, negative);
    const copies = reviewFields(fields).length ? await reviewPromptCopies(fields) : {};
    if (!copies || compareServiceRef.current !== compareService || imageTaskStoreRef.current !== imageTaskStore) return;
    const sent = {prompt, negativePrompt:negative, ...copies};
    const before=selectedTaskRef.current;
    const pending=runImageTask(sent.prompt, mode==="iterative"&&images.length?images[0].filename:null, sent.negativePrompt);
    const requestId=selectedTaskRef.current;
    if(mode==="create" && requestId && requestId!==before) {
      const ownerMap=captureRecipes.current;
      void import("./lib/creativeRecipe.js").then(({recipeData})=>{
        if(compareServiceRef.current!==compareService)return;
        ownerMap.set(requestId,recipeData({model:activeImageModel,...sent,size,count,customSize,mjSettings,resolution:imageResolution,outputFormat:imageOutputFormat,billingMode,referenceFiles},"本次创作"));
        if(ownerMap.size>40)ownerMap.delete(ownerMap.keys().next().value);
      }).catch(()=>{});
    }
    return pending;
  },[runImageTask,mode,prompt,images,compareService,imageTaskStore,providerConfig,activeImageModel,negativePrompt,size,count,customSize,mjSettings,imageResolution,imageOutputFormat,billingMode,referenceFiles]);
  async function saveResultRecipe(){
    const title=window.prompt("保存本次结果的创作配方。历史作品缺失的参考图需重新选择。","我的创作");
    if(!title?.trim())return;
    try{
      const {recipeFromResult,recipeData,saveRecipe}=await import("./lib/creativeRecipe.js");
      const recipe=recipeFromResult(selectedImageTask,captureRecipes.current.get(selectedImageTask.id));
      await saveRecipe(owner,recipeData(recipe,title));
      setNotice("已保存。可从图像创作的「创作配方」预览套用。");
    }catch(error){setNotice(error.message);}
  }
  const recipes=<Suspense fallback={null}><CreativeRecipes key={owner} owner={owner} form={recipeForm} disabled={preparingReferences}
    onApply={next=>{
      if(pendingReferenceBatch.current||compareServiceRef.current!==compareService)throw new Error("服务或素材已变化，请重试。");
      fillImageDraft(next.prompt,next); setNegativePrompt(next.negativePrompt);applyNamedReferences(next);
      setMode("create");setStudioArea("image");
    }}/></Suspense>;
  const handleModify = useCallback(async (text, previousImage) => {
    const copies = await reviewPromptCopies([{key:"prompt", label:"图像迭代修改要求", value:text}]);
    if (!copies || compareServiceRef.current !== compareService || imageTaskStoreRef.current !== imageTaskStore) return false;
    void runImageTask(copies.prompt ?? text, previousImage);
    return true;
  }, [compareService, imageTaskStore, runImageTask]);
  function fillImageDraft(text, settings) {
    if (settings) {
      remixModel.current = settings.model !== activeImageModel ? settings.model : null;
      if (settings.model !== activeImageModel) handleImageModelChange(settings.model);
      setMjSettings(settings.mjSettings || {});
      setImageResolution(settings.resolution); setImageOutputFormat(settings.outputFormat);
      setCount(settings.count); setSize(settings.size);
      if (settings.customSize) setCustomSize(settings.customSize);
    }
    referenceFilesRef.current = [];
    setReferenceFiles([]); setReferenceFeedback(null); setTavernBackgroundTarget(null);
    setActivePreset(null); setPrompt(text); setNegativePrompt("");
    setMode("create");
    requestAnimationFrame(() => document.getElementById("prompt")?.focus());
  }

  function handleUseWork(text = "", item = {}) {
    if (owner !== (sessionRef.current?.user?.id || "guest")) return;
    const area = item.kind === "audio" ? "music" : item.kind || "image";
    if (area === "video" || area === "music") {
      if (classicWorkspace) return;
      if (mediaDrafts.current[area] && !window.confirm("再次创作会替换当前" + (area === "music" ? "音乐" : "视频") + "草稿并清空参考素材。继续吗？")) return;
      const prepare = area === "music" ? musicWorkDraft : videoWorkDraft;
      const restore = area === "music" ? setMusicHistoryRestore : setVideoHistoryRestore;
      const { values, notice } = prepare({ ...item, prompt: text }, readProfile(owner, area));
      restore({ id: createRequestId(), identity: owner, values });
      setStudioArea(area);
      setNotice(notice);
    } else {
      if ((referenceFilesRef.current.length || pendingReferenceBatch.current || negativePrompt.trim() || (prompt.trim() && prompt.trim() !== text.trim()))
        && !window.confirm("再次创作会替换当前提示词、清空参考图并载入可用参数。继续吗？")) return;
      pendingReferenceBatch.current?.abort();
      pendingReferenceBatch.current = null;
      setPreparingReferences(false);
      const { settings, notice } = imageWorkDraft(item, activeImageModel, imageService);
      fillImageDraft(text, settings);
      setStudioArea("image");
      setNotice(notice);
    }
    setHistoryOpen(false);
  }

  function restoreFailedImage(task) {
    if (task.billingMode !== billingMode || (billingMode === "own_key" && task.model !== activeImageModel)) {
      setShowProviderSettings(true);
      return "请先切回原任务的计费方式和模型，确认后再恢复。";
    }
    const settings = restoreCommunityImage({ ...task, kind:"prompt" }, activeImageModel, imageService);
    if (settings.model !== task.model) return "原模型暂不可用，请查看任务后手动选择模型。";
    if (pendingReferenceBatch.current) return "参考图仍在读取，请稍后再恢复。";
    if ((referenceFilesRef.current.length || negativePrompt.trim() || (prompt.trim() && prompt.trim() !== task.prompt.trim()))
      && !window.confirm("恢复这项任务会替换当前提示词、参考图和参数。需要在编辑器里确认后才会生成。继续恢复吗？")) return;
    fillImageDraft(task.prompt, settings);
    return task.parameters?.reference_count ? "已恢复提示词和参数，请重新添加原参考图并确认后生成。" : "已恢复提示词和参数，请核对素材、模型与费用后生成。";
  }

  const viewImageTask = useCallback(task => {
    captureCompletedImage(task, true);
    selectedTaskRef.current = task.id;
    setImages(task.images || []); setCurrentPrompt(task.prompt); setError(task.error || null);
    setSelectedImages(new Set()); setMode('create'); setStudioArea("image"); setImageTasksOpen(false);
    setImageTaskFocus(value=>value+1);
  }, [setStudioArea, captureCompletedImage]);

  useEffect(()=>{
    if(!imageTaskFocus)return;
    // Wait until the dialog has unmounted and restored its previous focus.
    const frame=requestAnimationFrame(()=>{
      const gallery=imageGalleryRef.current;
      gallery?.focus({preventScroll:true});
      gallery?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    });
    return()=>cancelAnimationFrame(frame);
  },[imageTaskFocus]);

  const syncImageTasks = useCallback(signal => {
    const store=imageTaskStore;
    if(!session?.user?.id){setImageTasksWarning('登录后可同步本人平台任务；当前仅显示本机记录。');return;}
    const running = imageTaskSync.current;
    if (running?.store === store && !running.signal?.aborted) return running.promise;
    const request = {store, signal};
    imageTaskSync.current=request;
    const live=()=>imageTaskSync.current===request && !signal?.aborted && imageTaskStoreRef.current===store && (sessionRef.current?.user?.id||'guest')===store.identity;
    request.promise = (async () => {
      setImageTasksLoading(true);setImageTasksWarning('');
      try {
        // A tab returning to the foreground can still hold the previous access token.
        const {data, error} = await supabase.auth.getSession();
        if (!live()) return;
        if (error || !data?.session?.access_token || data.session.user?.id !== store.identity) {
          setImageTasksWarning(error ? '登录状态暂时无法确认，请先刷新网页。' : '当前没有可用的登录状态。请刷新网页，如果仍显示未登录，请登录后同步任务。');
          return;
        }
        const headers = {...CLIENT_HEADERS, Authorization:`Bearer ${data.session.access_token}`, 'X-Billing-Mode':'platform'};
        const result = await listImageTasks(headers, signal);
        if (!live()) return;
        if (!result.unavailable) imageTaskSyncAt.current = { store, time: Date.now() };
        const waitingIds = store.getSnapshot().filter(task => task.status === "pending").map(task => task.id);
        const selected = syncImageTaskSelection(store, result.jobs, {
          currentStore: imageTaskStoreRef.current,
          currentOwner: sessionRef.current?.user?.id || 'guest',
          selectedId: selectedTaskRef.current,
        });
        for (const id of waitingIds) captureCompletedImage(getCompletedImageTask(store, id));
        setImageTasksWarning(result.warning);
        if (selected) {
          setImages(selected.images);
          setCurrentPrompt(selected.prompt);
          setError(selected.error || null);
          await refreshAccount();
        }
      } catch { if(live())setImageTasksWarning('任务暂时无法同步，已有记录仍可查看。请稍后刷新。'); }
      finally {
        if(live())setImageTasksLoading(false);
        if(imageTaskSync.current===request)imageTaskSync.current=null;
      }
    })();
    return request.promise;
  },[imageTaskStore,session?.user?.id,refreshAccount,captureCompletedImage]);

  useEffect(()=>{
    const controller=new AbortController();
    let timer=null, lastAttempt=Date.now();
    setImageTasksLoading(false);setImageTasksWarning('');
    void syncImageTasks(controller.signal);
    const needsSync = () => imageTasksVisible.current ||
      imageTaskStore.getSnapshot().some(task => task.status === "pending" && !task.active);
    const scheduleSync=()=>{
      if(document.visibilityState!=='visible' || timer!==null || !needsSync())return;
      timer=setTimeout(()=>{
        timer=null;
        if(!controller.signal.aborted && document.visibilityState==='visible' && needsSync()) {
          lastAttempt=Date.now();
          void syncImageTasks(controller.signal);
        }
      },Math.max(200,15000-(Date.now()-lastAttempt)));
    };
    window.addEventListener('posterflow:image-tasks',scheduleSync);
    window.addEventListener('online',scheduleSync);
    document.addEventListener('visibilitychange',scheduleSync);
    return()=>{
      controller.abort();clearTimeout(timer);
      window.removeEventListener('posterflow:image-tasks',scheduleSync);
      window.removeEventListener('online',scheduleSync);
      document.removeEventListener('visibilitychange',scheduleSync);
    };
  },[imageTaskStore,syncImageTasks]);
  useEffect(() => {
    if (!imageTasksOpen) return;
    const last = imageTaskSyncAt.current;
    if (last?.store !== imageTaskStore || Date.now() - last.time >= 15000) void syncImageTasks();
  }, [imageTasksOpen, imageTaskStore, syncImageTasks]);

  useEffect(()=>{imageRecoveryAuthBlocked.current=false;setImageRecoveryPaused(false);},[authHeaders,imageTaskStore]);

  const queryImageTask = useCallback(async (task, { silent = false, source } = {}) => {
    const store=imageTaskStore, key=store.identity+':'+task.id;
    if(task.active || imageQueries.current.has(key))return;
    const live=()=>imageTaskStoreRef.current===store && (sessionRef.current?.user?.id||'guest')===store.identity;
    let headers={...authHeaders,'X-Billing-Mode':'platform'};
    if(task.billingMode==='own_key'){
      const config = source === compareServiceRef.current ? {...providerConfig, model:task.model} : providerConfig;
      const taskHeaders=buildImageTaskProviderHeaders(config,task.model);
      if(billingMode!=='own_key' || !taskHeaders){setNotice('请先在图片服务配置中填写原任务使用的服务地址和 API Key，再查询原任务。');setImageTasksOpen(false);setShowProviderSettings(true);return;}
      headers={...providerHeaders,...taskHeaders};
    }
    const currentAuthorization=()=>task.billingMode!=='platform' || headers.Authorization===`Bearer ${sessionRef.current?.access_token}`;
    imageQueries.current.add(key);
    const announce=message=>{if (!silent) {setNotice(message);setImageTasksWarning(message);}};
    let terminal = false;
    try {
      const data=task.route==='legacy' ? await readLegacyImageTask(task.id,headers)
        : await readImageTask(task.id,headers,undefined,task.model,task.route);
      if(!live())return;
      if(task.billingMode==='platform' && currentAuthorization()){imageRecoveryAuthBlocked.current=false;setImageRecoveryPaused(false);}
      // A list refresh may already have confirmed the refund while this GET
      // was in flight. Do not revive its stale pending/successful view.
      const alreadyRefunded=getRefundedImageTask(store,task.id);
      if(alreadyRefunded){
        if(selectedTaskRef.current===task.id){setImages([]);setError(alreadyRefunded.error);}
        return;
      }
      const alreadyCompleted=getCompletedImageTask(store,task.id);
      if(alreadyCompleted){
        captureCompletedImage(alreadyCompleted, true);
        if(selectedTaskRef.current===task.id){setImages(alreadyCompleted.images);setError(null);}
        return;
      }
      if((data?.job?.status==='completed' || data?.status==='succeeded') && data?.images?.length){
        terminal = true;
        store.finish(task.id,{images:data.images,prompt:task.prompt,job:data.job});
        captureCompletedImage(getCompletedImageTask(store,task.id));
        if(selectedTaskRef.current===task.id){setImages(data.images);setError(null);}
        if(task.backgroundName)queueTavernBackgrounds(data.images.map(image=>image.filename),task.backgroundName,task.id,store.identity);
        announce('已找回原任务图片，可点击“查看结果”并下载；没有重新生图。');
      }else if(data?.job?.status==='failed' || ['failed','refunded'].includes(data?.status)){
        terminal = true;
        const refunded=imageRefundError(data,task.billingMode);
        const failure=refunded || closedImageFailure(data,task.billingMode);
        if (refunded) setAccount(current => accountAfterImageRefund(current,data,task.billingMode));
        store.finish(task.id,{error:failure});
        const completed = getCompletedImageTask(store, task.id);
        if(selectedTaskRef.current===task.id){
          if(completed){setImages(completed.images);setError(null);}
          else setError(failure);
        }
        announce(failure.message);
      }else {
        const nextState = imageTaskPendingState(data?.job, task.route);
        if (nextState) {
          // A successful GET can resolve an earlier query/connection error.
          // Continue querying the same durable task, including an uncertain
          // submission. Recovery never sends another generation request.
          const pending = {...nextState,billing_mode:task.billingMode};
          store.finish(task.id,{error:pending,pending:true,job:data.job});
          if(selectedTaskRef.current===task.id && !getCompletedImageTask(store,task.id))setError(pending);
        }
        announce(data?.job?.status==='submission_unknown'?task.billingMode==='platform' && task.route==='buytoken'?'原请求尚无图片结果，系统正在确认状态；超时未交付会自动退回预留积分，请勿重复生成。':task.billingMode==='platform'?'原请求尚无图片返回，请查询原任务状态，勿重复生成。':'原请求尚无图片返回，请核对服务商记录；自带 Key 不扣平台积分，请勿重复生成。':'原任务暂未完成，可稍后查询；不会重新生图。');
      }
      if (!silent || terminal) await refreshAccount();
    }catch(reason){
      if(live()){
        if(task.billingMode==='platform' && currentAuthorization() && [401,403].includes(reason?.status)){
          imageRecoveryAuthBlocked.current=true;
          setImageRecoveryPaused(true);
          const message=reason.status === 403 ? '当前请求没有查看原任务的权限，已暂停自动查询。请先刷新页面，如果仍无法查看，请确认使用的是提交任务的账号。' :
            imageQueryFailureMessage(reason);
          setNotice(message);setImageTasksWarning(message);
        }else if (currentAuthorization()) announce(imageQueryFailureMessage(reason));
      }
    }
    finally{imageQueries.current.delete(key);}
  },[imageTaskStore,authHeaders,billingMode,providerConfig,providerHeaders,queueTavernBackgrounds,refreshAccount,captureCompletedImage]);

  // Track IDs rather than whole snapshots: status refreshes must not reset the
  // 15-second timer, but a newly restored task must wake an expired scheduler.
  const recoverableImageTaskIds = session?.user?.id && !imageRecoveryPaused
    ? imageTasks.filter(task=>canAutoQueryImageTask(task)).map(task=>task.id).sort().join(',') : '';
  useEffect(() => {
    if (!recoverableImageTaskIds) return;
    const store = imageTaskStore, lastQueried = new Map();
    const nextTask = () => {
      if(imageRecoveryAuthBlocked.current || store!==imageTaskStoreRef.current || store.identity!==(sessionRef.current?.user?.id||'guest'))return null;
      const pending=store.getSnapshot().filter(task=>canAutoQueryImageTask(task));
      const selected=pending.find(task=>task.id===selectedTaskRef.current);
      const latest=pending.filter(task=>task!==selected).sort((a,b)=>b.createdAt-a.createdAt);
      return [...(selected?[selected]:[]),...latest].slice(0,IMAGE_TASK_LIMIT)
        .sort((a,b)=>(lastQueried.get(a.id)||0)-(lastQueried.get(b.id)||0))[0] || null;
    };
    return startImageTaskRecovery({
      readTask: nextTask,
      query: async task => {
        if (canvasOwnsTask(store.identity, task.id)) return;
        lastQueried.set(task.id,Date.now());
        await queryImageTask(task,{silent:true});
      },
    });
  }, [recoverableImageTaskIds, imageTaskStore, queryImageTask]);

  const handleSaveProvider = useCallback((nextConfig) => {
    if ((sessionRef.current?.user?.id || 'guest') !== owner) return;
    writeProfile(owner, 'image', {...nextConfig, mode:'own_key'});
    setShowProviderSettings(false);
    setError(null);
    setNotice(nextConfig.remember ? "已应用图片服务配置，将在此浏览器记住" : "图片服务配置仅在当前标签页有效");
  }, [owner]);

  const handleClearProvider = useCallback(() => {
    clearProfile(owner, 'image');
    setError(null);
    setNotice("图片服务配置已清除");
  }, [owner]);

  const handleCopyPrompt = useCallback(async (text = currentPrompt || prompt) => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setNotice("提示词已复制");
  }, [currentPrompt, prompt]);

  const handleSelectImage = useCallback((filename) => {
    setSelectedImages((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  }, []);

  const handleDownloadImage = useCallback(async (filename) => {
    if (downloadingImagesRef.current.has(filename)) return;
    downloadingImagesRef.current.add(filename);
    setDownloadingImages(new Set(downloadingImagesRef.current));
    setDownloadError(null);
    setNotice("正在读取原图，请稍候…");
    try {
      const result = await downloadImage(filename, { authenticated: Boolean(session), headers: authHeaders });
      setNotice(result === "cancelled" ? "已取消保存" : result === "saved" ? "原图已保存" : "已请求浏览器下载原图；若被迅雷接管，请关闭接管后重试。");
    } catch (reason) {
      setDownloadError({ message: "原图下载未完成", detail: reason?.message || "浏览器没有完成原图读取。", filenames: [filename], kind: "image" });
      setNotice("原图下载未完成，可点击图片下方或预览顶部的“备用下载”。");
    } finally {
      downloadingImagesRef.current.delete(filename);
      setDownloadingImages(new Set(downloadingImagesRef.current));
    }
  }, [authHeaders, session]);

  const handleDownloadBatch = useCallback(async () => {
    if (selectedImages.size === 0 || isExporting) return;
    const filenames = [...selectedImages];
    setIsExporting(true);
    setDownloadError(null);
    try {
      setNotice("正在读取原图，完成后将打包下载");
      const result = await saveBrowserFile("ai-poster-export.zip", () => createImageArchive(filenames, {
        authenticated: Boolean(session),
        headers: authHeaders,
        onProgress: (done, total) => setNotice(`已读取 ${done} / ${total} 张图片${done < total ? "，正在读取下一张…" : "，正在打包…"}`),
      }));
      setNotice(result === "cancelled" ? "已取消保存" : result === "saved" ? "ZIP 已保存" : "已请求浏览器下载 ZIP；若被迅雷接管，请关闭接管后重试。");
    } catch (reason) {
      setDownloadError({
        message: "批量下载未完成",
        detail: reason?.message || "浏览器没有完成图片读取或打包，请稍后重试。",
        filenames,
        kind: "batch",
      });
      setNotice("批量下载未完成，图片仍保留在画廊，可使用每张图片下的“备用下载”。");
    } finally {
      setIsExporting(false);
    }
  }, [authHeaders, isExporting, selectedImages, session]);

  const handleSignOut = useCallback(async () => {
    await supabase?.auth.signOut({ scope: "local" });
    await fetch(API_BASE + "/auth/session", { method: "DELETE", headers: CLIENT_HEADERS, credentials: "include" });
    sessionRef.current = null; accountRequestRef.current += 1;
    setSession(null); setAccount(null); setAccountLoading(false); setAccountOpen(false); setNotice("已退出登录");
  }, []);

  const handleDeleteAccount = useCallback(async () => {
    const response = await fetch(API_BASE + "/account", { method: "DELETE", headers: authHeaders, credentials: "include" });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.detail || data.error || "删除账号失败");
    for (const area of ['image','music','video','audio','tavern']) clearProfile(owner, area);
    await supabase?.auth.signOut({ scope: "local" }); sessionRef.current = null; accountRequestRef.current += 1;
    setSession(null); setAccount(null); setAccountLoading(false); setAccountOpen(false); setNotice("账号已删除");
  }, [authHeaders, owner]);

  useEffect(() => {
    const handler = (e) => {
      if (!comparison?.open && !toolbox && !historyOpen && (classicWorkspace || studioArea === "image") && mode !== "canvas" && (e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        handleGenerate();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleGenerate, mode, classicWorkspace, studioArea, toolbox, historyOpen, comparison?.open]);

  const promptAssistantSession = useMemo(() => ({
    owner: session?.user?.id, authHeaders, refresh: refreshAccount, login: () => setAuthOpen(true),
  }), [session?.user?.id, authHeaders, refreshAccount]);
  function applyNamedReferences(next) {
    if(pendingReferenceBatch.current || compareServiceRef.current!==compareService)throw new Error("请等素材读取完毕再操作。");
    referenceFilesRef.current=next.referenceFiles;
    setReferenceFiles(next.referenceFiles);setReferenceFeedback(null);setPrompt(next.prompt);
  }

  function openCompare() {
    setComparison({owner, open:true});
  }

  function reuseComparison(model, draft) {
    if (draft.source !== compareServiceRef.current || imageTaskStoreRef.current !== imageTaskStore) return;
    if ((prompt.trim() && prompt.trim() !== draft.prompt.trim() || referenceFiles !== draft.referenceFiles || negativePrompt !== draft.negativePrompt)
      && !window.confirm("将对比时的提示词和素材填回图像创作，替换当前输入？")) return;
    if (model !== activeImageModel) {
      remixModel.current = model;
      handleImageModelChange(model);
    }
    setMode("create"); setTavernBackgroundTarget(null); setActivePreset(null);
    setSize(draft.size); setCustomSize(draft.customSize);
    setMjSettings(draft.mjSettings || {});
    setImageResolution(draft.resolution); setImageOutputFormat(draft.outputFormat); setCount(1);
    setPrompt(draft.prompt); setNegativePrompt(draft.negativePrompt);
    referenceFilesRef.current = draft.referenceFiles;
    setReferenceFiles(draft.referenceFiles); setReferenceFeedback(null);
    setComparison({owner, open:false});
    setNotice("已填入模型和创作参数，请核对后生成。");
    requestAnimationFrame(() => document.getElementById("prompt")?.focus());
  }

  if (readyOwner !== owner && needsProfileRestore(owner)) return <div role="status" className="p-6 text-text-muted">正在打开创作空间…</div>;
  return (
    <ModelOwnerContext.Provider value={owner}>
    <GuideAccount.Provider value={{owner,user:session?.user,ready:authReady}}>
    <FavoritesContext.Provider value={favoriteAccount}>
    <AccountContext.Provider value={{ account, loading: accountLoading, signedIn: Boolean(session), name: account?.profile?.username || session?.user?.email, avatar, open: openAccount }}>
    <TaskCenterContext.Provider value={taskCenter}>
    {taskCenter && <TaskCenter key={owner} owner={owner} authHeaders={authHeaders} area={studioArea} navigate={setStudioArea} onNotice={setNotice}
      tasks={imageTasks} onView={viewImageTask} onQuery={queryImageTask} onRetry={restoreFailedImage}
      onHistory={() => setHistoryOpen(true)} onImages={() => setImageTasksOpen(true)} />}
    <PromptAssistSession.Provider value={promptAssistantSession}>
    <SavedImageModelContext.Provider value={billingMode === "own_key" ? providerConfig.customModel || "" : ""}>
    <ImageToolboxContext.Provider value={openToolbox}>
    {comparison?.owner === owner && <Suspense fallback={<div role="status" className="fixed inset-0 z-[300] grid place-items-center bg-black/50 text-white">正在打开多模型对比…</div>}>
      <ImageComparison limit={IMAGE_TASK_LIMIT} key={owner} open={comparison.open} owner={owner} authHeaders={authHeaders}
        form={{prompt,negativePrompt,size,customSize,mjSettings,resolution:imageResolution,outputFormat:imageOutputFormat,
          referenceFiles,billingMode,source:compareService,model:activeImageModel,
          imageService:compareService, customModel:compareService.customModel,
          negativeModel:supportsNegativePrompt(activeImageModel, billingMode, providerConfig) ? activeImageModel : ""}}
        configured={hasBrowserProvider} balance={account?.credits?.balance}
        services={{legacy:serverProvider,buytoken:buytokenService,apimart:apimartService}}
        tasks={imageTasks} createId={createRequestId} onSubmit={submitImageTask} onQuery={queryImageTask}
        onUse={reuseComparison} onView={viewImageTask}
        onSetup={() => { setComparison(null); if (!session && billingMode === "platform") setAuthOpen(true); else setShowProviderSettings(true); }}
        onClose={keep => setComparison(keep ? {owner, open:false} : null)} />
    </Suspense>}
    {toolbox?.owner === owner && <Suspense fallback={<div role="status" className="fixed inset-0 z-[300] grid place-items-center bg-black/50 text-white">正在打开工具箱…</div>}>
      <ImageToolbox source={toolbox.source} authHeaders={authHeaders} authenticated={Boolean(session)}
        currentModel={activeImageModel} resolution={imageResolution} imageService={imageService}
        currentPrompt={prompt} onUsePrompt={applyAnalyzedPrompt}
        analysisSettings={{ ratios: gifMode ? [] : availableRatios, files: referenceFiles,
          spec: toolbox.source.analysis && editingPrevious ? null : referenceSpec }}
        onApply={applyToolDraft} onSendToCanvas={sendToolImages} onClose={() => setToolbox(null)} />
    </Suspense>}
    <div data-studio-page={classicWorkspace?undefined:studioArea} className={`min-h-dvh bg-bg-primary text-text-primary lg:h-dvh lg:overflow-hidden ${classicWorkspace ? "subtle-grid" : "studio-app"}`}>
      <div className="flex min-h-dvh flex-col lg:h-dvh lg:flex-row">
        {classicWorkspace ? <Sidebar
          mode={mode}
          modes={MODE_META}
          onModeChange={(value) => { if (value === "create" || canvasAllowed) setMode(value); else setNotice("当前模型未开放局部重绘与无限画布。"); }}
          disabledModes={canvasAllowed ? [] : ["canvas", "iterative"]}
          providerConfigured={providerConfigured}
          providerName={providerName}
          onOpenProvider={() => setShowProviderSettings(true)}
          session={session}
          isAdmin={Boolean(account?.is_admin)}
          onOpenRecharge={() => setRechargeOpen(true)}
          onOpenReferrals={() => setReferralsOpen(true)}
          onOpenMetrics={() => setMetricsOpen(true)}
          onOpenHistory={() => setHistoryOpen(true)}
          onOpenImageTasks={() => setImageTasksOpen(true)}
          onOpenCommunity={() => setCommunityOpen(true)}
        /> : <StudioNavigation
          area={studioArea}
          guideResourcesOpen={studioArea === "tavern" && guideResourcesOpen}
          onAreaChange={setStudioArea}
          session={session}
          account={account}
          accountLoading={accountLoading}
          onOpenAuth={() => setAuthOpen(true)}
          onOpenAccount={openAccount}
          onOpenRecharge={() => setRechargeOpen(true)}
          onOpenReferrals={() => setReferralsOpen(true)}
          onOpenMetrics={() => setMetricsOpen(true)}
          onOpenHistory={() => setHistoryOpen(true)}
          onOpenCommunity={() => setCommunityOpen(true)}
          onOpenProvider={() => setShowProviderSettings(true)}
        />}

        <main className="flex min-w-0 flex-1 flex-col">
          <AnnouncementBanner />
          {authReady && <PopupAnnouncements key={session?.user?.id || "guest"} userId={session?.user?.id} authHeaders={authHeaders} />}
          {accountError && <div role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gold/25 bg-gold/5 px-4 py-2 text-xs text-text-secondary"><span>{accountError}</span><button type="button" disabled={accountLoading} onClick={() => void refreshAccount()} className="min-h-10 rounded-md border border-border-default px-3 text-accent disabled:opacity-50">{accountLoading ? "正在同步账户…" : "重试同步账户"}</button></div>}
          {classicWorkspace && imageActiveCount > 0 && <button type="button"
            className="flex shrink-0 items-center gap-2 border-b border-accent/20 bg-accent/8 px-4 py-2 text-xs text-accent"
            onClick={() => setImageTasksOpen(true)}><Activity size={14}/>生图任务进行中 · {imageActiveCount}</button>}
          <div className={`studio-image-workspace ${classicWorkspace || studioArea === "image" ? "" : "studio-is-hidden"}`}>
          {billingMode === "platform" && activeService.phase === "error" &&
            <div role="status" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-gold/25 bg-gold/5 px-4 text-sm text-text-secondary">
              <span>暂时无法读取图片服务配置，仍可编辑提示词和素材。</span>
              <button type="button" className="min-h-11 text-accent" onClick={activeService.retry}>重试读取</button>
            </div>}
          <WorkspaceTopbar preference={topbarPreference}>
          <header className="iw-topbar border-b border-border-subtle bg-bg-primary/92 px-4 py-3 backdrop-blur lg:px-6">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/12 text-accent">
                  <modeMeta.icon size={20} strokeWidth={1.8} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h1 className="truncate text-base font-semibold text-text-primary">
                      {mode === "canvas" ? "视觉无限画布" : "AI图片工坊"}
                    </h1>
                    {classicWorkspace && <span className="rounded-md border border-mint/25 bg-mint/10 px-2 py-0.5 text-[11px] font-medium text-mint">多服务商在线工作台</span>}
                  </div>
                  <p className="iw-subtitle truncate text-sm text-text-muted" title={modeMeta.description}>
                    {mode === "create" ? "文字与参考图创作" : modeMeta.description}
                  </p>
                </div>
              </div>

              <div role="group" aria-label="图像工作区操作" className="image-workspace-actions grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center xl:shrink-0">
                {!classicWorkspace && Object.entries(MODE_META).map(([key, item]) => (
                  <button
                    type="button"
                    key={key}
                    disabled={key !== "create" && !canvasAllowed}
                    title={key !== "create" && !canvasAllowed ? "当前模型未开放局部重绘与无限画布" : undefined}
                    onClick={() => setMode(key)}
                    aria-pressed={mode === key}
                    className={`flex min-h-11 min-w-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-3 text-sm transition ${
                      mode === key
                        ? "border-accent bg-accent text-white hover:bg-accent-hover"
                        : "border-border-default bg-bg-secondary text-text-secondary hover:bg-bg-elevated"
                    }`}
                  >
                    <item.icon size={16} />{item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowProviderSettings(true)}
                  aria-label="图片服务配置"
                  title="图片服务配置"
                  className={`flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border px-3 text-sm transition ${
                    providerConfigured
                      ? "border-mint/30 bg-mint/10 text-mint hover:bg-mint/15"
                      : "border-gold/35 bg-gold/10 text-gold hover:bg-gold/15"
                  }`}
                >
                  <ServerCog size={16} />
                  <span className="max-w-36 truncate">{providerName}</span>
                </button>
              </div>
            </div>
          </header>
          </WorkspaceTopbar>

          {mode === "canvas" && (
            <>
              <div className="h-[680px] flex-none lg:h-auto lg:min-h-0 lg:flex-1">
              <Suspense
                fallback={
                  <div className="flex h-full min-h-[680px] items-center justify-center gap-3 bg-bg-primary text-sm text-text-muted lg:min-h-0">
                    <Activity size={17} className="animate-spin-soft text-accent" />
                    正在加载画布
                  </div>
                }
              >
                <CanvasWorkspace owner={owner}
                  galleryImages={images}
                  pendingImport={pendingCanvasImport}
                  onImportHandled={(id) =>
                    setPendingCanvasImport((current) => (current?.id === id ? null : current))
                  }
                  onNotice={setNotice}
                  providerConfigured={providerConfigured}
                  providerName={providerName}
                  authHeaders={authHeaders}
                  providerHeaders={providerHeaders}
                  referenceUploadHeaders={referenceUploadHeaders}
                  billingMode={billingMode}
                  platformModel={platformModel}
                  imageModel={activeImageModel}
                  onImageModelChange={handleImageModelChange}
                  imageResolution={imageResolution}
                  onImageResolutionChange={setImageResolution}
                  authenticated={Boolean(session)}
                  onAuthRequired={() => { setAuthOpen(true); setNotice("请先登录，验证邮箱后即可使用免费积分"); }}
                  onAccountRefresh={refreshAccount}
                  onOpenProvider={() => setShowProviderSettings(true)}
                  onCanvasGenerated={handleCanvasGenerated}
                  onOpenRecharge={() => setRechargeOpen(true)}
                />
              </Suspense>
            </div>
            </>
          )}

          <div
            className={
              mode === "canvas"
                ? "hidden"
                : "iw-board grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[minmax(360px,430px)_minmax(0,1fr)] lg:overflow-hidden lg:p-6"
            }
          >
            <section className="iw-rail flex min-h-0 min-w-0 flex-col">
             <div className="iw-compose flex min-h-0 flex-col gap-4 lg:overflow-y-auto lg:pr-1">
              {tavernBackgroundTarget && <div className="rounded-lg border border-accent/35 bg-accent/5 p-4" role="region" aria-label="酒馆背景创作"><p className="text-sm font-semibold text-text-primary">为故事生成一处风景</p><p className="mt-2 text-xs leading-6 text-text-secondary">已带入当前剧情。可修改提示词、模型和参数，生成按当前生图价格收费。生成的图片会自动存入你的酒馆背景库。</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => setStudioArea('tavern')} className="min-h-11 rounded-md border border-accent/40 px-3 text-xs text-accent">返回 AI 酒馆</button><button type="button" onClick={() => setTavernBackgroundTarget(null)} className="min-h-11 rounded-md px-3 text-xs text-text-muted">结束背景创作</button></div></div>}
              {classicWorkspace && <PresetLibrary activePresetId={activePreset?.id} onApplyPreset={handleApplyPreset} />}
              <PromptEditor owner={classicWorkspace||studioArea==="image"?owner:null} onReferencesChange={applyNamedReferences} recipes={mode==="create"&&(classicWorkspace||studioArea==="image")?recipes:null}
                editorRef={imagePromptRef}
                submitBar={imageSubmitBar}
                onBrowseExamples={showInspiration ? () => setImageTaskFocus(value=>value+1) : null}
                undoExample={!preparingReferences && exampleUndo?.owner === owner && exampleUndo.mode === mode && exampleUndo.after === prompt
                  ? () => applyExample(exampleUndo.before, true) : null}
                onCompare={mode === "create" && !tavernBackgroundTarget && !preparingReferences ? openCompare : undefined}
                allowBlankPrompt={svgMode && referenceFiles.length > 0}
                imageModel={activeImageModel}
                imageResolution={imagePriceResolution}
                imageOutputFormat={imageOutputFormat}
                mjSettings={mjSettings}
                onMjSettingsChange={setMjSettings}
                shareParameters={communityImageParameters({size,customSize,mjSettings,resolution:imagePriceResolution,outputFormat:imageOutputFormat,count}, apimartSpec, imageService)}
                imageReferenceCount={imageReferenceCount}
                imageCount={imageOutputCount}
                onImageModelChange={handleImageModelChange}
                billingMode={billingMode}
                prompt={prompt}
                onPromptChange={setPrompt}
                negativePrompt={negativePrompt}
                onNegativePromptChange={setNegativePrompt}
                negativeSupported={supportsNegativePrompt(activeImageModel, billingMode, providerConfig)}
                onGenerate={handleGenerate}
                onOpenProvider={() => setShowProviderSettings(true)}
                isGenerating={false}
                generationLimitReached={imageActiveCount >= IMAGE_TASK_LIMIT}
                activeTaskCount={imageActiveCount}
                referenceLimit={referenceSpec.limit}
                maxReferenceBytes={referenceSpec.maxBytes}
                maxTotalReferenceBytes={referenceSpec.maxTotalBytes}
                currentPrompt={currentPrompt}
                referenceFiles={referenceFiles}
                onReferenceAdd={handleReferenceAdd}
                onReferenceRemove={handleReferenceRemove}
                onReferenceClear={handleReferenceClear}
                referenceFeedback={referenceFeedback}
                preparingReferences={preparingReferences}
                referenceUploads={referenceUploads.filter(item => item.identity === imageTaskStore.identity && (!item.failed || item.requestId === selectedTaskRef.current))}
                mode={mode}
                onCopyPrompt={() => handleCopyPrompt(prompt || currentPrompt)}
                providerConfigured={providerConfigured}
                presetName={activePreset?.name}
                presetCategory={activePreset?.category}
                authenticated={Boolean(session)}
                authHeaders={authHeaders}
                hasPreviousImage={images.length > 0}
              />
              <ParameterPanel
                billingMode={billingMode}
                availableRatios={availableRatios}
                apimartSpec={apimartSpec}
                mjSettings={mjSettings}
                resolution={imageResolution}
                outputFormat={imageOutputFormat}
                referenceCount={imageReferenceCount}
                onOutputFormatChange={setImageOutputFormat}
                onResolutionChange={setImageResolution}
                size={size}
                onSizeChange={setSize}
                customSize={customSize}
                onCustomSizeChange={setCustomSize}
                count={apimartSpec?.fixedCount || imageOutputCount}
                singleEdit={singleEdit}
                onCountChange={setCount}
                sizes={stylesData.sizes}
                mode={mode}
              />
             </div>
             <div className="iw-submit" ref={setImageSubmitBar}/>
            </section>

            <section ref={imageGalleryRef} tabIndex={-1} aria-label="当前生图结果与状态" className="iw-results flex min-h-[620px] min-w-0 scroll-mt-4 flex-col gap-3 outline-none lg:min-h-0">
              {comparison?.owner === owner && !comparison.open && <button type="button" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-lg border border-border-default bg-bg-secondary px-4 text-sm text-text-secondary hover:text-accent" onClick={openCompare}>
                <Layers3 size={16}/>查看本轮对比
              </button>}
              <Gallery onSaveRecipe={selectedImageTask?.status==="completed"?saveResultRecipe:null}
                mjActions={mjActions}
                onMjAction={runMidjourneyAction}
                billingMode={selectedImageTask?.billingMode ?? billingMode}
                receipt={imageReceiptLabel(selectedImageTask)}
                images={images}
                isGenerating={isGenerating}
                error={error}
                autoRecovery={Boolean(session?.user?.id) && !imageRecoveryAuthBlocked.current && canAutoQueryImageTask(selectedImageTask)}
                requestId={selectedImageTask?.id}
                currentPrompt={currentPrompt}
                inspiration={showInspiration && <Suspense fallback={<div className="iw-wait" role="status">正在打开灵感示例…</div>}>
                  <Inspiration mode={mode} prompt={prompt} apply={applyExample} preparing={preparingReferences}/>
                </Suspense>}
                selectedCount={selectedCount}
                onPreview={setPreviewImage}
                onModify={mode === "iterative" ? handleModify : null}
                editPrice={editPrice}
                selectedImages={selectedImages}
                onSelectImage={handleSelectImage}
                onSelectAll={() => setSelectedImages(new Set(images.map((img) => img.filename)))}
                onClearSelection={() => setSelectedImages(new Set())}
                onDownloadBatch={handleDownloadBatch}
                onDownloadImage={handleDownloadImage}
                isExporting={isExporting}
                downloadingImages={downloadingImages}
                downloadError={downloadError}
                onDismissDownloadError={() => setDownloadError(null)}
                onAddToCanvas={handleAddToCanvas}
                onCopyPrompt={() => handleCopyPrompt()}
                onRetry={handleGenerate}
                onQueryTask={() => {const task=imageTasks.find(item=>item.id===selectedTaskRef.current);if(task)return queryImageTask(task);setImageTasksOpen(true);}}
                providerModel={selectedImageTask?.model || (hasBrowserProvider ? providerConfig.model : "服务器默认模型")}
                authenticated={Boolean(session)}
                authHeaders={authHeaders}
              />
              <ImageTaskQueue key={imageTaskStore.identity} tasks={imageTasks} onView={viewImageTask} onQuery={queryImageTask} />
            </section>
          </div>
          </div>
          {!classicWorkspace && <div className={`studio-workspace-host ${studioArea === "image" ? "studio-is-hidden" : ""}`}>
            <Suspense fallback={<div className="flex flex-1 items-center justify-center p-16 text-text-muted">正在打开创作空间…</div>}>
              <StudioWorkspace key={session?.user?.id || "guest"} area={studioArea} onAreaChange={setStudioArea} topbarPreference={topbarPreference}
                incoming={spatialImport} onImported={finishSpatialImport} onSpatialLogin={guest => {
                  guestSpatial.current = {kind:studioArea,guest};
                  setAuthOpen(true);
                }}
                communityImport={communityImport} onCommunityImportHandled={finishCommunityImport}
                canvasGenerationContext={canvasGenerationContext} authReady={authReady}
                onGuideResourcesChange={setGuideResourcesOpen}
                communityAccess={communityAccess} communityPublished={communityPublished} onCommunityPublishedShown={setCommunityPublished}
                username={account?.profile?.username} identity={session?.user?.id || "guest"} authHeaders={authHeaders} session={session} account={account} accountLoading={accountLoading} onLogin={() => setAuthOpen(true)} onAccountRefresh={refreshAccount} musicHistoryRestore={musicHistoryRestore} videoHistoryRestore={videoHistoryRestore} onMediaDraft={recordMediaDraft} onImportCompanion={importCompanion} presetLibrary={<>{recipes}<PresetLibrary activePresetId={activePreset?.id} onApplyPreset={preset => { handleApplyPreset(preset); setMode("create"); setStudioArea("image"); }} /></>} onStartImage={handleStartImage} backgroundImport={tavernBackgroundImports[0]} onBackgroundImportHandled={handleBackgroundImportHandled} />
            </Suspense>
          </div>}
        </main>

      </div>

      {previewImage && (
        <ImageModal
          key={previewImage}
          onDownloadImage={handleDownloadImage}
          filename={previewImage}
          isDownloading={downloadingImages.has(previewImage)}
          onClose={() => setPreviewImage(null)}
          onModify={mode === "iterative" ? handleModify : null}
          editPrice={editPrice}
          authenticated={Boolean(session)}
          authHeaders={authHeaders}
        />
      )}

      <ProviderSettings key={owner}
        open={showProviderSettings}
        config={providerConfig}
        serverProviderConfigured={Boolean(serverProvider.configured)}
        serverProviderHost={visibleServerProviderHost}
        onSave={handleSaveProvider}
        onClear={handleClearProvider}
        billingMode={billingMode}
        onBillingModeChange={mode => patchProfile(owner, 'image', {mode})}
        platformModel={platformModel}
        onPlatformModelChange={setPlatformModel}
        platformReady={platformReady}
        session={session}
        account={account}
        onClose={() => setShowProviderSettings(false)}
      />

      <CommunityLoginLayer active={authOpen && Boolean(communityDraft)}><AuthModal open={authOpen} initialMode={authMode} initialInvitationCode={invitationCode} onRegistered={clearInvitation} onClose={signedInOwner => {
        if (signedInOwner && guestSpatial.current) {
          setSpatialImport({...guestSpatial.current,identity:signedInOwner,id:createRequestId()});
        }
        guestSpatial.current = null;
        if (signedInOwner) confirmGuestCanvasLogin(signedInOwner);
        else forgetGuestCanvasLogin();
        setAuthOpen(false);
        setAuthMode("signIn");
      }} onNotice={setNotice} /></CommunityLoginLayer>
      <CommunityQrModal open={communityOpen} onClose={() => setCommunityOpen(false)} />
      {communityDraft && !authOpen && <Suspense fallback={null}><CommunityPublisher draft={communityDraft.value} access={communityAccess} headers={authHeaders} stayInWorkspace={classicWorkspace || studioArea !== 'community'}
        onLogin={() => setAuthOpen(true)} onClose={() => setCommunityDraft(null)} onPublished={post => {
          setCommunityDraft(null);
          setNotice('作品已发布到广场');
          if (!classicWorkspace) { setCommunityPublished(post); setStudioArea('community'); }
        }} /></Suspense>}
      <AccountPanel key={"account:" + owner} open={accountOpen && Boolean(session)} account={account} loading={accountLoading} error={accountError} onRefresh={refreshAccount} onClose={() => setAccountOpen(false)} onSignOut={handleSignOut} onDelete={handleDeleteAccount} onOpenRecharge={() => { setAccountOpen(false); setRechargeOpen(true); }} onOpenReferrals={() => { setAccountOpen(false); setReferralsOpen(true); }} />
      <AdminMetricsPanel open={metricsOpen} authHeaders={authHeaders} onClose={() => setMetricsOpen(false)} />
      <RechargePanel key={`recharge:${session?.user?.id || "guest"}`} open={rechargeOpen} onClose={() => setRechargeOpen(false)} session={session} account={account} authHeaders={authHeaders} onLogin={() => {setRechargeOpen(false);setAuthOpen(true);}} onAccountRefresh={refreshAccount} />
      {referralsOpen && <Suspense fallback={<div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70"><div role="status" className="rounded-lg border border-border-default bg-bg-secondary p-5 text-sm text-text-secondary">正在打开邀请奖励…<button type="button" onClick={() => setReferralsOpen(false)} className="ml-4 min-h-11 text-accent">取消</button></div></div>}><ReferralRewardsPanel key={`referrals:${session?.user?.id || "guest"}`} session={session} authHeaders={authHeaders} onClose={() => setReferralsOpen(false)} onLogin={() => { setReferralsOpen(false); setAuthOpen(true); }} /></Suspense>}
      {historyOpen && authReady && <Suspense fallback={<button className="pf-task-toast" onClick={() => setHistoryOpen(false)}>正在打开我的作品，点击取消</button>}>
        <PromptHistoryPanel key={owner} imageTasks={imageTasks} onOpenTasks={taskCenter ? () => {setHistoryOpen(false);taskCenter.open();} : undefined}
          onOpenProject={taskCenter ? (source, projectId, billing) => {
          if(openCreativeProject(source,projectId)){setHistoryOpen(false);return;}
          taskCenter.openProject(source, projectId, billing);
          setStudioArea(source);
          setHistoryOpen(false);
        } : undefined} onOpenImageTasks={() => {setHistoryOpen(false);setImageTasksOpen(true);}} userId={session?.user?.id} authHeaders={authHeaders} onClose={() => setHistoryOpen(false)} onUsePrompt={handleUseWork} />
      </Suspense>}

      <ImageTasksPanel key={`image-tasks:${imageTaskStore.identity}`} open={imageTasksOpen} tasks={imageTasks} loading={imageTasksLoading} warning={imageTasksWarning} onClose={closeImageTasks} onRefresh={() => void syncImageTasks()} onView={viewImageTask} onQuery={queryImageTask} />

      {(notice || selectedCount > 0) && (
        <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border-default bg-bg-secondary px-4 py-3 text-sm text-text-secondary shadow-2xl">
          {notice ? (
            <>
              <Activity size={16} className="text-mint" />
              {notice}
            </>
          ) : (
            <>
              <PanelRightOpen size={16} className="text-accent" />
              已选择 {selectedCount} 张
            </>
          )}
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={handleDownloadBatch}
              className="ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-white transition hover:bg-accent-hover"
            >
              <Download size={14} />
              导出
            </button>
          )}
          {(currentPrompt || prompt) && (
            <button
              type="button"
              onClick={() => handleCopyPrompt()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border-subtle px-3 text-xs text-text-secondary transition hover:bg-bg-elevated hover:text-text-primary"
            >
              <Copy size={14} />
              复制
            </button>
          )}
        </div>
      )}
    </div>
    </ImageToolboxContext.Provider>
    </SavedImageModelContext.Provider>
    </PromptAssistSession.Provider>
    </TaskCenterContext.Provider>
    </AccountContext.Provider>
    </FavoritesContext.Provider>
    </GuideAccount.Provider>
    </ModelOwnerContext.Provider>
  );
}
