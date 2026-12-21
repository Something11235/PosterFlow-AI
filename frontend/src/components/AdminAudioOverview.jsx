import React from "react";
import { TriangleAlert } from "lucide-react";
import { getAudioModel } from "../lib/audioModels";
import { audioTaskLabel } from "../lib/mediaCenter";
import { displayCredits } from "../lib/credits";

const modeName = job => job.price_kind === "reference" ? "参考素材配声" : audioTaskLabel(job);
const taskStates = {
  submitting: "正在提交", submitted: "已受理", processing: "处理中",
  submission_unknown: "提交待确认", completed: "已完成", failed: "失败",
};
const billingStates = {
  reserved: "已预留", not_applicable: "自定义服务", awaiting_balance: "待补足积分",
  settled: "已结算", refunded: "已退款",
};
const errorNames = {
  SEED_AUDIO_SPEECH_REQUIRED: "缺少完整台词",
  SEED_AUDIO_PROVIDER_FAILED: "生成失败",
  SEED_AUDIO_CONTENT_REJECTED: "内容审核未通过",
  SEED_AUDIO_INPUT_REJECTED: "素材或参数不符合要求",
  SEED_AUDIO_PROVIDER_TIMEOUT: "处理超时",
  SEED_AUDIO_PROVIDER_REJECTED: "服务拒绝请求",
  SEED_TTS_INVALID: "朗读参数不符合要求",
  SEED_TTS_NOT_CONFIGURED: "语音合成服务未配置",
  SEED_TTS_AUTH: "火山引擎 API Key 鉴权失败",
  SEED_TTS_BALANCE: "火山引擎可用额度不足",
  SEED_TTS_ACCESS: "语音合成权限不足",
  SEED_TTS_MODEL_ACCESS: "缺少 Seed TTS 3.0 模型权限",
  SEED_TTS_VOICE_ACCESS: "缺少音色使用权限",
  SEED_TTS_VOICE: "音色不存在或无效",
  SEED_TTS_MODEL: "模型不存在或不支持",
  SEED_TTS_TEXT: "朗读文本无效",
  SEED_TTS_PARAMS: "合成参数无效",
  SEED_TTS_LIMIT: "语音请求频率或并发超限",
  SEED_TTS_UNAVAILABLE: "上游语音服务暂不可用",
  SEED_TTS_PROVIDER_REJECTED: "服务拒绝合成请求",
  SEED_TTS_PROVIDER_TIMEOUT: "语音合成超时",
  SEED_TTS_PROVIDER_FAILED: "未收到完整音频",
};
const formatCount = new Intl.NumberFormat("zh-CN");
const formatSeconds = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 });
const formatDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});
const cell = "px-3 py-2.5";
const columns = ["时间", "用户", "任务与模型", "状态", "计费用量", "预留积分", "实扣积分"];
const count = value => value == null ? "—" : formatCount.format(value);
const seconds = value => value == null ? "—" : formatSeconds.format(value / 1000) + " 秒";
const characters = value => value == null ? "—" : count(value) + " 字符";
const failureName = code => errorNames[code] || code || "原因未记录";

function AudioRecords({ jobs }) {
  return <section className="mt-5" aria-label="音频使用记录">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-medium text-text-primary">使用记录</h4>
      <span className="text-xs text-text-muted">最近 100 条 · 北京时间</span>
    </div>
    {!jobs.length ? <p className="py-4 text-sm text-text-muted">所选条件下暂无音频使用记录。</p> :
      <div className="max-h-[420px] overflow-auto rounded-md border border-border-subtle bg-bg-primary/40">
        <table className="w-full min-w-[850px] text-left text-xs">
          <caption className="sr-only">音频任务与结算记录</caption>
          <thead className="sticky top-0 bg-bg-tertiary text-text-muted"><tr>
            {columns.map(title => <th key={title} scope="col" className={cell + " whitespace-nowrap font-medium"}>{title}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-border-subtle text-text-secondary">{jobs.map(job => <tr key={job.id}>
            <td className={cell + " whitespace-nowrap tabular-nums"}>{formatDate.format(new Date(job.created_at))}</td>
            <td className={cell}>
              <strong className="font-medium text-text-primary">{job.username || (job.user_id ? "未命名用户" : "访客")}</strong>
              {job.email && <p className="mt-1 break-all text-text-muted">{job.email}</p>}
            </td>
            <td className={cell}>
              <strong className="font-medium">{modeName(job)}</strong>
              <p className="mt-1 whitespace-nowrap">{getAudioModel(job.model)?.name || job.model}</p>
              <details className="mt-1 text-text-muted">
                <summary className="cursor-pointer">任务编号</summary>
                <p className="mt-1 break-all">{job.request_id}</p>
                {job.provider_task_id && <p className="mt-1 break-all">{job.provider_task_id}</p>}
              </details>
            </td>
            <td className={cell}>
              <span className={job.status === "failed" ? "text-gold" : "text-text-primary"}>{taskStates[job.status] || job.status}</span>
              <p className="mt-1 text-text-muted">{billingStates[job.billing_status] || job.billing_status}</p>
              {job.error_code && <p className="mt-1 break-all text-gold">{failureName(job.error_code)}</p>}
            </td>
            <td className={cell + " whitespace-nowrap tabular-nums"}>{job.price_kind === "tts" ? characters(job.characters) : seconds(job.duration_ms)}</td>
            <td className={cell + " tabular-nums"}>{displayCredits(job.reserved_credits)}</td>
            <td className={cell + " font-medium tabular-nums text-text-primary"}>
              {["reserved","awaiting_balance"].includes(job.billing_status) ? "待结算" : displayCredits(job.charged_credits)}
            </td>
          </tr>)}</tbody>
        </table>
      </div>}
  </section>;
}

export default function AdminAudioOverview({ data, error, loading }) {
  if (loading) return <p role="status" className="mt-3 text-xs text-text-muted">正在读取音频运营数据…</p>;
  if (error || !data?.metrics) return <p role="alert" className="mt-3 text-xs text-gold">{error || "音频数据暂未加载，请点击上方「查询」重试。"}</p>;
  const { metrics, modes = [], failures = [], jobs = [] } = data;
  const finished = Number(metrics.completed) + Number(metrics.failed);
  const cards = [
    ["音频任务", count(metrics.requests)], ["完成任务", count(metrics.completed)], ["失败任务", count(metrics.failed)],
    ["终态成功率", finished ? Math.round(100 * Number(metrics.completed) / finished) + "%" : "—"],
    ["实际消耗积分", displayCredits(metrics.credits)], ["尚未结算预留", displayCredits(metrics.reserved)],
  ];
  return <div aria-label="音频运营">
    <p className="mt-2 text-xs leading-5 text-text-muted">按所选日期内创建的任务统计，用户搜索仅筛选使用记录。实扣积分和预留积分分别统计。分轨计费时长为输出音轨时长之和。语音合成按字符计费。</p>
    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{cards.map(([label, value]) =>
      <div key={label} className="rounded-md border border-border-subtle bg-bg-primary/60 p-3">
        <dt className="text-xs text-text-muted">{label}</dt>
        <dd className="mt-2 text-xl font-semibold tabular-nums text-text-primary">{value}</dd>
      </div>)}</dl>
    <p className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-text-muted">
      <span>进行中与待结算 {count(metrics.pending)}</span><span>待补足积分 {count(metrics.awaiting_balance)}</span>
      <span>平台任务 {count(metrics.platform_jobs)}</span><span>自定义服务 {count(metrics.own_key_jobs)}</span>
      <span>已完成计费时长 {seconds(metrics.duration_ms)}</span>
      {metrics.characters != null && <span>已完成语音合成 {characters(metrics.characters)}</span>}
    </p>
    {modes.length > 0 && <ul aria-label="音频模式用量" className="mt-4 grid gap-2 sm:grid-cols-2">
      {modes.map(mode => <li key={mode.price_kind} className="flex flex-wrap justify-between gap-2 rounded-md border border-border-subtle bg-bg-primary/40 p-3 text-xs">
        <strong className="font-medium text-text-secondary">{modeName(mode)}</strong>
        <span className="text-text-muted">{count(mode.requests)} 次 · 完成 {count(mode.completed)} 次 · 实扣 {displayCredits(mode.credits)} 积分</span>
      </li>)}
    </ul>}
    <details className="mt-4 rounded-md border border-border-subtle bg-bg-primary/40 p-3">
      <summary className="flex min-h-8 cursor-pointer items-center gap-2 text-xs font-medium text-text-secondary"><TriangleAlert size={15} className="text-gold"/>音频失败原因</summary>
      {failures.length ? <ul className="mt-2 space-y-2 text-xs text-text-muted">{failures.map(failure =>
        <li key={failure.error_code || "unknown"}>{failureName(failure.error_code)} · {count(failure.requests)} 次</li>)}</ul> :
        <p className="mt-2 text-xs text-text-muted">此日期区间没有失败任务。</p>}
    </details>
    <AudioRecords jobs={jobs}/>
  </div>;
}
