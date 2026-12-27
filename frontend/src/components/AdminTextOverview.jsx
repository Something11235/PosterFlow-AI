import React from 'react';
import { displayCredits } from '../lib/credits';
import { textBalanceMessage } from '../lib/textBilling';
import { TEXT_MODEL_NAMES } from '../lib/modelBadgeCatalog';
import { chatDiagnostic, terminalSuccessRate } from '../lib/adminUsage';

const PPT_KINDS = { generate: '整稿生成（旧版）', outline: '生成大纲', page: '生成单页', edit: '局部修改', chat: 'AI 对话' };
const MODES = { free: '自由创作', demo: '灵感 Demo' };
const JOB_MODE = { '3d_free': 'free', '3d_demo': 'demo', game_free: 'free', game_demo: 'demo', blender: 'blender' };
const REPORTS = {
  '3d': {
    title: '3D 创作', modes: { ...MODES, blender: 'Blender AI 助手' },
    description: '仅统计平台 AI 建模请求和 Blender AI 助手对话，浏览示例、预览及本地编辑不计入。',
  },
  game: {
    title: '游戏创作', modes: MODES,
    description: '仅统计平台 AI 创作请求，浏览示例、本地编辑及试玩不计入。',
  },
  ai_chat: {
    title: 'AI 对话',
    description: '仅统计平台普通对话，每轮请求计一次。3D 创作、游戏创作和 AI 酒馆分别统计。',
  },
  ppt: { title: '一键 PPT', description: '每次生成大纲或单页各计一次请求。' },
};
const STATUS = { succeeded: '已完成', failed: '失败', processing: '进行中' };
const BASE_METRICS = { requests: '总请求', users: '使用用户', input_tokens: '输入 Token', output_tokens: '输出 Token', credits: '实际扣分' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const cell = 'px-3 py-2.5';

function count(value) {
  return /^\d+$/.test(String(value)) ? BigInt(value).toLocaleString('zh-CN') : '—';
}

function Records({ jobs, kind, chat }) {
  const { title, modes } = REPORTS[kind];
  const showTask = kind !== 'ai_chat';
  return <section className="mt-5" aria-label={title + " 使用记录"}>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-medium text-text-primary">使用记录</h4>
      <span className="text-xs text-text-muted">最近 100 条 · 北京时间</span>
    </div>
    {!jobs.length ? <p className="py-4 text-sm text-text-muted">所选条件下暂无{title}使用记录。</p> :
      <div className="max-h-[420px] overflow-auto rounded-md border border-border-subtle bg-bg-primary/40">
        <table className="w-full min-w-[950px] text-left text-xs">
          <caption className="sr-only">{title}请求与结算记录</caption>
          <thead className="sticky top-0 bg-bg-tertiary text-text-muted"><tr>
            {['时间', '用户', showTask ? '任务与模型' : '模型', '状态', '输入 Token', '输出 Token', '预留积分', '实扣积分'].map(title =>
              <th key={title} scope="col" className={cell + ' whitespace-nowrap font-medium'}>{title}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-border-subtle text-text-secondary">{jobs.map(job => {
            const timestamp = Date.parse(job.created_at);
            const task = modes ? modes[JOB_MODE[job.kind]] : PPT_KINDS[job.kind];
            const reason = job.error_code && (chat ? chatDiagnostic(job.error_code) : textBalanceMessage(job.error_code));
            return <tr key={job.user_id + ':' + job.request_id}>
              <td className={cell + ' whitespace-nowrap tabular-nums'}>{Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '—'}</td>
              <td className={cell}><strong className="font-medium text-text-primary">{job.username || '未命名用户'}</strong><p className="mt-1 break-all text-text-muted">{job.email || job.user_id}</p></td>
              <td className={cell}>
                {showTask && <strong className="font-medium">{task || job.kind}</strong>}
                <p className="mt-1 whitespace-nowrap">{TEXT_MODEL_NAMES[job.model] || job.model}</p>
                <details className="mt-1 text-text-muted"><summary className="cursor-pointer">{chat ? '请求详情' : '请求编号'}</summary>
                  <p className="mt-1 break-all">{job.request_id}</p>
                  {chat && <p className="mt-1">缓存读取 {count(job.cache_read_tokens)} · 写入 {count(job.cache_write_tokens)} Token
                    {job.cache_write_1h_tokens != null && `（其中 1 小时写入 ${count(job.cache_write_1h_tokens)}）`}</p>}
                </details>
              </td>
              <td className={cell}>
                <span className={job.status === 'succeeded' ? 'text-mint' : job.status === 'failed' ? 'text-gold' : 'text-accent'}>{STATUS[job.status] || '待确认'}</span>
                {reason && <p className="mt-1 text-text-secondary">{reason}</p>}
                {job.error_code && <p className="mt-1 break-all text-text-muted">{job.error_code}</p>}
                {job.diagnostic && <p className="mt-1 text-text-secondary">{job.diagnostic}</p>}
              </td>
              <td className={cell + ' tabular-nums'}>{count(job.input_tokens)}</td>
              <td className={cell + ' tabular-nums'}>{count(job.output_tokens)}</td>
              <td className={cell + ' tabular-nums'}>{displayCredits(job.reserved_credits)}</td>
              <td className={cell + ' font-medium tabular-nums text-text-primary'}>{displayCredits(job.charged_credits, job.status === 'processing' ? '待结算' : '—')}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>}
  </section>;
}

export default function AdminTextOverview({ kind, data, error, loading }) {
  const chat = kind !== 'ppt';
  const { title, modes, description } = REPORTS[kind];
  if (loading) return <p role="status" className="mt-3 text-xs text-text-muted">正在读取{title}运营数据…</p>;
  if (error || !data?.metrics) return <p role="alert" className="mt-3 text-xs text-gold">{error || title + '数据暂未加载，请点击上方「查询」重试。'}</p>;
  const { metrics, models = [], jobs = [], failures = [] } = data;
  const labels = chat ? {...BASE_METRICS, success_rate: '终态成功率'} : BASE_METRICS;
  const detail = chat ? { unbilled: '完成未扣费', cache_read_tokens: '缓存读取', cache_write_tokens: '缓存写入' } : PPT_KINDS;
  return <div aria-label={title + " 运营"}>
    <p className="mt-2 text-xs leading-5 text-text-muted">{description}Token 汇总仅计已确认用量。{chat && '缓存读写已包含在输入中，成功率按已结束请求计算。'}</p>
    <dl className={`mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 ${chat ? 'xl:grid-cols-6' : 'xl:grid-cols-5'}`}>
      {Object.entries(labels).map(([key, label]) => <div key={key} className="rounded-md border border-border-subtle bg-bg-primary/60 p-3">
        <dt className="text-xs text-text-muted">{label}</dt>
        <dd className="mt-2 break-all text-xl font-semibold tabular-nums text-text-primary">{key === 'credits' ? displayCredits(metrics[key]) : key === 'success_rate' ? terminalSuccessRate(metrics) : count(metrics[key])}</dd>
      </div>)}
    </dl>
    <div className="mt-3 rounded-md border border-border-subtle bg-bg-primary/40 p-3 text-xs">
      {modes && <dl className="mb-2 flex flex-wrap gap-x-5 gap-y-2 border-b border-border-subtle pb-2" aria-label="按创作方式统计">
        {Object.entries(modes).map(([key, label]) => <div key={key} className="flex gap-1.5">
          <dt className="text-text-secondary">{label}</dt><dd className="font-medium tabular-nums text-text-primary">{count(metrics[key])} 次</dd>
        </div>)}
      </dl>}
      <dl className="flex flex-wrap gap-x-5 gap-y-2">
        {Object.entries({ completed: '已完成', failed: '失败', pending: '进行中', ...detail }).map(([key, label]) =>
          <div key={key} className="flex gap-1.5"><dt className="text-text-muted">{label}</dt><dd className="tabular-nums text-text-secondary">{count(metrics[key])}</dd></div>)}
        {chat && <div className="flex gap-1.5"><dt className="text-text-muted">未结算预留</dt><dd className="tabular-nums text-text-secondary">{displayCredits(metrics.reserved)} 积分</dd></div>}
      </dl>
    </div>
    {models.length > 0 && <section className="mt-5" aria-label={title + " 模型用量"}>
      <h4 className="mb-2 text-sm font-medium text-text-primary">模型用量</h4>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{models.map(model => <div key={model.model} className="rounded-md border border-border-subtle bg-bg-primary/40 p-3 text-xs">
        <p className="flex flex-wrap items-baseline justify-between gap-2"><strong className="font-medium text-text-primary">{TEXT_MODEL_NAMES[model.model] || model.model}</strong><span className="text-text-muted">{count(model.requests)} 次{chat && model.failed > 0 && <span className="ml-2 text-gold">失败 {count(model.failed)}</span>}</span></p>
        <p className="mt-2 text-text-secondary">输入 {count(model.input_tokens)} · 输出 {count(model.output_tokens)} Token</p>
        <p className="mt-1 text-text-muted">实扣 {displayCredits(model.credits)} 积分</p>
      </div>)}</div>
    </section>}
    {chat && failures.length > 0 && <details className="mt-4 rounded-md border border-border-subtle bg-bg-primary/40 p-3 text-xs">
      <summary className="cursor-pointer font-medium text-text-secondary">失败原因分布 · {count(metrics.failed)} 次</summary>
      <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-text-muted">{failures.map(row =>
        <li key={row.error_code || 'unknown'} title={row.error_code}>{chatDiagnostic(row.error_code)} <strong className="text-gold">{count(row.requests)}</strong></li>)}</ul>
    </details>}
    <Records key={kind} jobs={jobs} kind={kind} chat={chat}/>
  </div>;
}
