import { canvasOrderGuide, canvasVideoGuide } from "../lib/canvasInstructions.js";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { UsageNoticeReady } from "../lib/usageNotice";
import { guideBusy, ownsGuide, reserveGuide, releaseGuide } from "../lib/guideActivity.js";

export const GuideAccount = createContext(null);

const exportStep = { target: '[data-canvas-guide="export"]', title: "把成品打包带走", description: "在这里勾选项目里的参考素材、生成结果和尾帧，一次下载为 ZIP 文件。" };
const replayStep = { target: '[data-canvas-guide="help"]', title: "随时重看指引", description: "点这里重看指引。旁边的播放按钮能看当前页面的实操演示，勾选「分步看」就能做一步、看一步。" };

export const graphGuide = [
  { target: '[data-canvas-guide="storyboard"]', title: "从剧本开始做分镜", description: "打开分镜工作台，粘贴剧本或手动添加镜头。选好画面、模型和时长后，可以先看预计积分，再决定生成。" },
  { target: ".cc-toolbar .cc-add", title: "在画布上搭建流程", description: "点「添加节点」放入参考素材或提示词。提示词可以接生图，也可以接视频。把右侧输出端连到下一节点的左侧输入端。" },
  { target: ".cc-toolbar .cc-add", title: "从视频的最后一帧接着创作", description: canvasVideoGuide },
  { target: ".cc-graph", title: "指定首尾帧和图号", description: canvasOrderGuide },
  { target: '[data-canvas-guide="projects"]', title: "接着上次的项目创作", description: "这里可以新建、重命名或切换项目。每行右侧可以删除本机项目，删除前请先备份需要的素材。" },
  exportStep, replayStep,
];

export const storyboardGuide = [
  { target: ".cs-script-toggle", title: "把剧本拆成镜头", description: "展开「创作剧本」，粘贴故事，选好镜头数后点「AI 拆镜」。先预览草案，采纳后继续编辑。" },
  { target: ".cs-list-panel header", title: "逐镜编辑画面", description: "点「添加镜头」可以手动写一镜。选中列表里的镜头，就能改提示词、选择图片或视频模型、调整模型支持的参数。" },
  { target: ".cs-generate-bar button", title: "确认费用再生成", description: "勾选要生成的镜头，打开生成清单核对模型和预计积分，最后点确认提交。" },
  exportStep, replayStep,
];

const memory = new Map();
function receipt(preference, owner) {
  const key = preference + ":" + owner;
  try { return localStorage.getItem(key) || memory.get(key); }
  catch { return memory.get(key); }
}
function remember(preference, owner, value) {
  const key = preference + ":" + owner;
  memory.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* Available in memory for this visit. */ }
}

async function syncAccount(preference, owner) {
  if (!supabase || owner === "guest") return;
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session?.user?.id !== owner) return;
    const { data: updated, error } = await supabase.auth.updateUser({ data: { [preference]: true } });
    if (!error && updated.user?.id === owner && updated.user.user_metadata?.[preference] === true) remember(preference, owner, "synced");
  } catch { /* Retry pending local receipts on the next visit. */ }
}

function recordVisit(preference, owner) {
  if (owner === "guest") {
    if (!receipt(preference, owner)) remember(preference, owner, "seen");
  } else {
    // A visitor who signs in after the tour carries that first visit into one account.
    remember(preference, "guest", "claimed");
    if (receipt(preference, owner) !== "synced") {
      remember(preference, owner, "pending");
      void syncAccount(preference, owner);
    }
  }
}

export function useWorkspaceGuide(owner, user, available, preference, entry) {
  const ready = useContext(UsageNoticeReady) && available;
  const [tourOpen, setOpen] = useState(false);
  const claim = useRef(null);
  const accountSeen = user?.id === owner && user.user_metadata?.[preference] === true;
  const openTour = useCallback(() => {
    if (!ready || !reserveGuide(claim)) return;
    if (!entry && !receipt(preference, owner)) recordVisit(preference, owner);
    setOpen(true);
  }, [owner, preference, ready, entry]);
  // A lazy guide can be abandoned before its dialog is painted. Visiting a tab alone
  // must not consume its first showing.
  const markShown = useCallback(() => {
    if (ownsGuide(claim) && ready && !receipt(preference, owner)) recordVisit(preference, owner);
  }, [owner, preference, ready]);
  const closeTour = useCallback(() => {
    releaseGuide(claim);
    setOpen(false);
  }, []);
  // A workspace may stay mounted while the visitor navigates to another area.
  useEffect(() => closeTour, [owner, preference, ready, closeTour]);
  useEffect(() => {
    if (!ready) return;
    if (accountSeen) { remember(preference, owner, "synced"); remember(preference, "guest", "claimed"); return; }
    if (receipt(preference, owner) || (owner !== "guest" && receipt(preference, "guest") === "seen")) {
      if (owner !== "guest" && receipt(preference, owner) !== "synced") recordVisit(preference, owner);
      return;
    }
    let cancelled = false, timer;
    function showWhenReady() {
      if (cancelled || receipt(preference, owner)) return;
      const otherDialog = [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')]
        .some(element => element.getClientRects().length > 0 && !element.contains(entry?.current ?? null));
      if (entry && !entry.current?.getClientRects().length) return;
      if (document.hidden || otherDialog || guideBusy()) { timer = window.setTimeout(showWhenReady, 350); return; }
      openTour();
    }
    async function check() {
      if (owner !== "guest" && supabase) {
        // A session on a second device may predate the first viewing.
        try {
          const { data } = await supabase.auth.getUser();
          if (cancelled || (data.user && data.user.id !== owner)) return;
          if (data.user?.user_metadata?.[preference] === true) {
            remember(preference, owner, "synced"); remember(preference, "guest", "claimed"); return;
          }
        } catch { /* Offline visits can use the local preference. */ }
      }
      showWhenReady();
    }
    timer = window.setTimeout(check, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [owner, ready, preference, accountSeen, openTour, entry]);
  return { tourOpen: ready && tourOpen, openTour, closeTour, markShown };
}

export default function useCanvasGuide(owner, user, ready) {
  return useWorkspaceGuide(owner, user, ready, "posterflow_canvas_guide_seen");
}
