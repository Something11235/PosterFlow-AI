import { useSyncExternalStore } from "react";
import { ListOrdered } from "lucide-react";
import { queueSnapshot, watchQueue } from "../lib/generationQueue.js";

const labels = {tts:"语音合成", audio:"音频生成", music:"音乐创作", video:"视频创作",
  image:"图像创作", buytoken:"图像创作", legacy:"图像创作", text:"AI 文本生成"};

export default function GenerationQueue() {
  const items = useSyncExternalStore(watchQueue, queueSnapshot);
  if (!items.length) return null;
  return <aside aria-label="生成排队" className="fixed bottom-5 left-1/2 z-[1100] w-[min(390px,92vw)] -translate-x-1/2 rounded-xl border border-accent/40 bg-bg-secondary p-3 text-sm text-text-primary shadow-2xl">
    <div className="flex items-center gap-2 font-semibold"><ListOrdered size={18} className="text-accent"/>正在排队</div>
    <p className="mt-1 text-xs text-text-secondary">请保持页面打开，轮到后自动提交。等待期间不扣积分。</p>
    <ul className="mt-2 max-h-[28vh] overflow-y-auto">
      {items.map(({ticket,lane,ahead,cancel,reconnecting},i) => <li key={ticket} className="flex items-center justify-between gap-2 border-t border-border-subtle py-1">
        <span>{labels[lane] || "生成任务"}{items.length > 1 && " #" + (i + 1)}</span>
        <span role="status" className="text-xs text-accent">{reconnecting ? "重新连接中" : ahead ? "前方等待 " + ahead + " 个" : "下一位"}</span>
        <button type="button" className="min-h-10 rounded-lg px-2 text-xs text-text-secondary hover:bg-bg-elevated hover:text-text-primary" onClick={cancel}>取消排队</button>
      </li>)}
    </ul>
  </aside>;
}
