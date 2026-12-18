import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Activity, AudioLines, Bell, ChevronDown, CircleCheck, CircleHelp, CirclePause, CirclePlay, Image, Loader2, MessageSquare, Music, RefreshCw, Search, TriangleAlert, Video } from 'lucide-react';
import { MODEL_BADGE_GROUPS } from '../lib/modelBadgeCatalog.js';
import { publishModelStatus } from '../lib/modelBadges.js';
import {
  createHealthStore, filterHealthRows, HEALTH_STATUSES, HEALTH_WINDOWS,
  healthDuration, healthModelName, healthRate, rateStatus, SLOT_MINUTES, summarizeHealth, timeRanges,
} from '../lib/adminModelHealth.js';
import './AdminModelHealth.css';

const failureTypes = {
  upstream:'上游故障', network:'网络中断', content:'内容审核', invalid:'参数或素材错误',
  platform:'平台 Key 权限或余额', custom:'自定义服务错误', unknown:'原因待查',
};
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
});
const timeText = value => Number.isFinite(Date.parse(value)) ? timeFormat.format(new Date(value)) : '—';
const count = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : '—';
const platformRate = row => row.source === 'platform' && row.valid > 0 ? healthRate(row.success_rate) : '—';

function StatusChanges({ alerts }) {
  const line = event => <span className="mh-change">
    <strong>{healthModelName(event.model)}</strong>
    <span>{HEALTH_STATUSES[event.previous_status] || '待观察'} → <b data-status={event.status}>{HEALTH_STATUSES[event.status]}</b></span>
    <time>{timeText(event.at)}</time>
  </span>;
  return <div className="mh-log">
    {alerts.map((event,i) => <div key={i}>{line(event)}</div>)}
    <p className="text-text-muted">只提醒状态变化。自动评级恢复后，手动暂停仍然有效。用户角标在运营概览中单独设置。</p>
  </div>;
}

function Overview({ rows, minimum, custom }) {
  const stats = summarizeHealth(rows, minimum);
  const {stable, changed, success, valid} = stats;
  const evaluated = stable + changed.length;
  const models = changed.map(healthModelName).join('、');
  return <dl className="mh-overview">
    <div>
      <dt><Activity />{custom ? '自定义调用' : '平台整体成功率'}</dt>
      <dd data-status={custom ? undefined : rateStatus(success, valid)}>
        {custom ? count(stats.calls) : valid ? healthRate(100 * success / valid) : '—'}
      </dd>
      <small>{custom ? '独立统计，不参与平台评级' : '按 ' + count(valid) + ' 次有效请求加权'}</small>
    </div>
    <div>
      <dt><CircleCheck />{custom ? '使用模型' : '时段稳定'}</dt>
      <dd>{custom ? rows.length : <>{stable}<span> / {evaluated}</span></>}</dd>
      <small>{custom ? '所选时段有记录的模型' : '有样本的每个时段均 ≥ 90%'}</small>
    </div>
    <div>
      <dt><TriangleAlert />{custom ? '未结束任务' : '出现过波动'}</dt>
      <dd data-status={!custom && changed.length ? 'unstable' : undefined}>{custom ? count(stats.pending) : changed.length}
        <span>{custom ? ' 个任务' : ' 个模型'}</span>
      </dd>
      <small title={models || undefined}>{custom ? '等待任务结束' : models || (evaluated ? '未发现低于 90% 的时段' : '有效样本不足')}</small>
    </div>
  </dl>;
}

function ChartGuide({ report, hours, source }) {
  const [open, setOpen] = useState('');
  const toggle = tab => setOpen(open === tab ? '' : tab);
  const minutes = SLOT_MINUTES[hours];
  return <>
    <div className="mh-guide">
      <div className="mh-legend">
        <span className="mh-scale"><strong>{source === 'custom' ? '调用分布' : '分时成功率'}</strong>
          每格 {minutes < 60 ? minutes + ' 分钟' : minutes / 60 + ' 小时'}</span>
        {source !== 'custom' && <>
          <span><i data-band="healthy" />≥90%</span>
          <span><i data-band="unstable" />60% 至不足 90%</span>
          <span><i data-band="down" />&lt;60%</span>
        </>}
        <span><i data-band="empty" />{source === 'custom' ? '无调用' : '无有效样本'}</span>
        {source === 'custom' && <span><i data-band="custom" />有调用</span>}
      </div>
      <div className="mh-links">
        {report.alerts.length > 0 && <button type="button" aria-expanded={open === 'alerts'} onClick={() => toggle('alerts')}>
          <Bell size={15} />状态变化 <b>{report.alerts.length}</b></button>}
        <button type="button" aria-expanded={open === 'method'} onClick={() => toggle('method')}>
          <CircleHelp size={15} />统计说明</button>
        <time title={timeText(report.period_end)}>更新于 {timeText(report.period_end || report.updated_at).slice(-8)}</time>
      </div>
    </div>
    {open === 'alerts' && <StatusChanges alerts={report.alerts} />}
    {open === 'method' && <div className="mh-method">
      <p>色条从左至右由旧到新，按北京时间和任务创建时间统计。悬停、轻触或用方向键可查看每格详情。自定义服务仅用蓝色表示有调用。</p>
      <p>平台成功率 = 成功数 ÷（成功数 + 确认的上游故障数）。整体按有效请求加权。稳定和波动模型只统计所选时段内至少有 {report.min_samples} 个有效样本的平台模型，空格不参与判断。</p>
      <p>当前评级始终取近 {report.live_hours} 小时最近 20 个有效样本，不足 {report.min_samples} 个时不评级。低于 60% 为异常，60% 至不足 90% 为波动，其余为正常。仅管理员可见，用户角标由「运营概览 → 模型角标」手动设置。</p>
    </div>}
  </>;
}

function ConfirmChange({ row, cancel, confirm }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="mh-dialog" onCancel={cancel} aria-labelledby="mh-confirm-title" aria-describedby="mh-confirm-text">
    <h3 id="mh-confirm-title" className="text-base font-semibold">{row.paused ? '恢复' : '暂停'} {healthModelName(row.model)}？</h3>
    <p id="mh-confirm-text" className="my-4 text-sm leading-6 text-text-secondary">
      {row.paused
        ? '恢复后，用户可以再次通过平台提交该模型的新任务。当前自动评级为「' + HEALTH_STATUSES[row.status] + '」。'
        : '用户将看到「暂不可用」，无法通过平台提交该模型的新任务。已提交的任务和自定义服务不受影响。恢复服务需管理员再次确认。'}
    </p>
    <div className="flex justify-end gap-2">
      <button type="button" className="mh-button" onClick={cancel}>取消</button>
      <button type="button" className="mh-button" data-action={row.paused ? 'resume' : 'pause'} onClick={confirm}>
        {row.paused ? '确认恢复' : '确认暂停'}
      </button>
    </div>
  </dialog>;
}

function HealthDetail({ row, report, openConfirm }) {
  const platform = row.source === 'platform';
  const missing = row.timed == null ? null : Math.max(0, row.success - row.timed);
  return <>
    <div className="mh-decision">
      <div>
        <strong className="text-text-primary">{healthModelName(row.model)}</strong>
        <span className="ml-2 text-xs text-text-muted">{platform ? '平台' : '自定义'} · {row.model}</span>
        <p className="mt-1 text-sm text-text-secondary">{platform && '当前评级 · '}{row.reason}</p>
        <p className="mt-1 text-xs leading-5 text-text-muted">
          {row.paused && '仅管理员可恢复服务。'}
          更新于 {timeText(row.updated_at || report.updated_at)}（北京时间）
        </p>
      </div>
      {platform && row.can_pause && <button type="button" className="mh-button" data-action={row.paused ? 'resume' : 'pause'} onClick={openConfirm}>
        {row.paused ? <CirclePlay size={16} /> : <CirclePause size={16} />}{row.paused ? '恢复服务' : '暂停服务'}
      </button>}
    </div>
    <dl className="mh-timing">
      <div><dt>调用次数</dt><dd>{count(row.calls)}</dd></div>
      <div><dt>使用人数</dt><dd>{count(row.users)}</dd></div>
      <div><dt>未结束</dt><dd>{count(row.pending)}</dd></div>
      <div><dt>成功任务</dt><dd>{count(row.success)}</dd></div>
      {platform && <div><dt>有效样本</dt><dd>{count(row.valid)}</dd></div>}
      <div><dt>平均耗时</dt><dd>{healthDuration(row.avg_ms)}</dd></div>
      <div><dt>最长耗时</dt><dd>{healthDuration(row.max_ms)}</dd></div>
      <div><dt>缺少耗时</dt><dd>{count(missing)}</dd></div>
    </dl>
    <p className="text-xs text-text-muted">耗时从任务创建算至成功结束，缺少时间的任务不计入耗时统计。</p>
    <h4 className="mb-2 mt-4 text-sm font-medium">失败原因</h4>
    <dl className="mh-failures">
      {Object.entries(failureTypes).filter(([key]) => key === 'custom' ? !platform : platform).map(([key, name]) => <div key={key}>
        <dt>{name}</dt><dd className={row.failures?.[key] ? 'text-text-primary' : 'text-text-muted'}>{count(row.failures?.[key])}</dd>
      </div>)}
    </dl>
  </>;
}

const modelTypes = new Map(MODEL_BADGE_GROUPS.flatMap(group => group.options.map(option => [option.value, group.value])));
const modelIcons = {image:Image, music:Music, video:Video, audio:AudioLines, text:MessageSquare};

function Timeline({ row, ranges }) {
  const [index, setIndex] = useState(null);
  const last = ranges.length - 1;
  if (last < 0 || row.buckets?.length !== ranges.length) return <div className="mh-no-history">暂无分时数据</div>;
  const custom = row.source === 'custom';
  const active = index ?? last;
  const current = row.buckets[active];
  const details = current?.calls
    ? count(current.calls) + ' 次调用 · ' + (custom ? count(current.success) + ' 次成功' :
      current.valid ? count(current.success) + '/' + count(current.valid) + ' 成功 · ' + healthRate(current.success * 100 / current.valid) : '无有效样本')
    : '无调用';
  const point = event => {
    const rect = event.currentTarget.getBoundingClientRect();
    setIndex(Math.max(0,Math.min(last,Math.floor((event.clientX-rect.left)/rect.width*ranges.length))));
  };
  const handleKey = event => {
    if (event.key === 'Escape') { setIndex(null); event.stopPropagation(); return; }
    const moves = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1, Home:-last, End:last};
    if (Object.hasOwn(moves,event.key)) {
      event.preventDefault();
      setIndex(Math.min(last, Math.max(0,active + moves[event.key])));
    }
  };
  return <div className="mh-strip" role="slider" tabIndex={0} aria-label={healthModelName(row.model) + (custom ? '分时调用' : '分时成功率')}
    aria-valuemin={1} aria-valuemax={ranges.length} aria-valuenow={active+1} aria-valuetext={ranges[active] + ' ' + details}
    onPointerMove={point} onPointerDown={point} onFocus={() => setIndex(value => value ?? last)}
    onBlur={() => setIndex(null)} onPointerLeave={event => { if (event.pointerType === 'mouse') setIndex(null); }}
    onKeyDown={handleKey}>
    {row.buckets.map((slot,i) =>
      <i key={i} aria-hidden="true" data-selected={index === i}
        data-band={custom && slot?.calls ? 'custom' : rateStatus(slot?.success,slot?.valid)} />)}
    {index != null && <span className="mh-tooltip" role="tooltip">
      <strong>{ranges[active]}</strong><span>{details}</span>
    </span>}
  </div>;
}

function ModelCard({ row, report, ranges, expanded, toggle, openConfirm }) {
  const detailId = useId();
  const card = useRef(null);
  const platform = row.source === 'platform';
  const type = modelTypes.get(row.model);
  const Icon = modelIcons[type] || Activity;
  useEffect(() => {
    const item = card.current;
    const detail = document.getElementById(detailId);
    if (expanded && detail && detail.getBoundingClientRect().bottom > item.closest('.mh-panel').getBoundingClientRect().bottom) {
      item.scrollIntoView({block:'start'});
    }
  }, [expanded,detailId]);
  return <>
    <div ref={card} className="mh-card" data-open={expanded}>
      <button type="button" className="mh-row" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} onClick={toggle}>
        <span className="mh-title">
          <span className="mh-kind" data-type={type}><Icon size={15} /></span>
          <strong title={healthModelName(row.model)}>{healthModelName(row.model)}</strong>
          <span className="sr-only">{row.model}</span>
          {platform ? <b data-status={rateStatus(row.success,row.valid)}>{platformRate(row)}</b> : <span className="mh-custom">自定义</span>}
        </span>
        <span className="mh-info">
          {row.paused ? <span className="mh-paused"><CirclePause size={13} />已暂停</span> :
            platform ? <span className="mh-state" data-status={row.status}>{row.status === 'insufficient' ? '样本不足' : '当前' + HEALTH_STATUSES[row.status]}</span> : <span>不评级</span>}
          <span>{count(row.calls)} 次调用</span><ChevronDown size={14} />
        </span>
      </button>
      <Timeline row={row} ranges={ranges} />
    </div>
    {expanded && <div id={detailId} className="mh-detail"><HealthDetail row={row} report={report} openConfirm={openConfirm} /></div>}
  </>;
}

export default function AdminModelHealth({ authHeaders }) {
  const store = useMemo(() => createHealthStore(authHeaders, publishModelStatus), [authHeaders]);
  const { report, hours, error, loading, saving, note } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [source, setSource] = useState('');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState('');
  const [change, setChange] = useState(null);
  useEffect(() => {
    void store.start();
    return () => store.dispose();
  }, [store]);
  const rows = filterHealthRows(report?.rows || [], query, source);
  const ranges = useMemo(() => timeRanges(report?.period_end, hours), [report?.period_end, hours]);
  const visible = [], idle = [];
  for (const row of rows) {
    if (query.trim() || row.calls || row.paused || row.live_valid) visible.push(row);
    else idle.push(row);
  }
  function renderCard(row) {
    const id = row.source + '/' + row.model;
    return <ModelCard key={id} row={row} report={report} ranges={ranges} expanded={expanded === id}
      toggle={() => setExpanded(expanded === id ? '' : id)} openConfirm={() => setChange(row)} />;
  }
  return <section aria-label="模型健康监控" className="mh-panel">
    <div className="mh-toolbar">
      <div role="group" aria-label="统计时段">
        {HEALTH_WINDOWS.map(value => <button key={value} type="button" aria-pressed={hours === value}
          disabled={saving} onClick={() => hours !== value && store.load(value)}>{value === 168 ? '近 7 天' : '近 ' + value + ' 小时'}</button>)}
      </div>
      <div className="mh-filter">
        <label><Search size={15} /><input type="search" aria-label="搜索模型" placeholder="模型名称或 ID" value={query}
          maxLength={150} onChange={event => setQuery(event.target.value)} /></label>
        <select aria-label="服务来源" value={source} onChange={event => setSource(event.target.value)}>
          <option value="">全部来源</option><option value="platform">平台</option><option value="custom">自定义</option>
        </select>
        <button type="button" className="mh-button" aria-label="刷新模型健康监控" title="刷新模型健康监控"
          onClick={() => store.load()} disabled={loading || saving}><RefreshCw size={16} className={loading ? 'animate-spin-soft' : ''}/></button>
      </div>
    </div>
    {error && <p role="alert" className="my-4 text-sm text-error">{error}</p>}
    <div role="status" className="text-sm">
      {note && <p className="my-3 text-mint">{note}</p>}
      {(loading || saving) && <p className="my-5 flex items-center gap-2 text-text-muted"><Loader2 className="animate-spin-soft" size={16} />{saving ? '正在更新服务状态…' : '正在读取模型健康数据…'}</p>}
    </div>
    {report && <>
      <Overview rows={rows} minimum={report.min_samples} custom={source === 'custom'} />
      <ChartGuide report={report} hours={hours} source={source} />
      {rows.length ? <>
        <div className="mh-cards">{visible.map(renderCard)}</div>
        {idle.length > 0 && <details className="mh-idle">
          <summary><ChevronDown size={15} />本时段无调用的模型（{idle.length}）</summary>
          <div className="mh-cards">{idle.map(renderCard)}</div>
        </details>}
      </> : <div className="py-10 text-center text-sm text-text-muted">
        {query || source ? <>没有匹配的模型。<button type="button" className="min-h-11 px-2 text-accent" onClick={() => {setQuery('');setSource('');}}>清除筛选</button></> : '该时段暂无模型记录。'}
      </div>}
      {change && report.rows.includes(change) && <ConfirmChange row={change} cancel={() => setChange(null)}
        confirm={() => {setChange(null); void store.toggle(change);}} />}
    </>}
  </section>;
}
