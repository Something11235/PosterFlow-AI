import { combineSignals } from "./abortSignals.js";
import { MODEL_BADGE_OPTIONS, TEXT_MODEL_NAMES } from './modelBadgeCatalog.js';

const modelNames = new Map([
  ...MODEL_BADGE_OPTIONS.map(({value, label}) => [value, label]),
  ...Object.entries(TEXT_MODEL_NAMES),
]);
export const healthModelName = model => modelNames.get(model) || model;
export const HEALTH_WINDOWS = [1, 6, 24, 168];
export const HEALTH_STATUSES = { healthy:'正常', unstable:'波动', down:'异常', insufficient:'样本不足' };

function priority(row) {
  if (row.source === 'custom') return 5;
  if (row.paused) return 2;
  if (row.status === 'down') return 0;
  if (row.status === 'unstable' || row.failures?.platform) return 1;
  return row.status === 'healthy' ? 3 : 4;
}

export function filterHealthRows(rows, query, source) {
  const search = query.trim().toLowerCase();
  return rows.filter(row => (!source || source === row.source) &&
    (!search || (healthModelName(row.model) + ' ' + row.model).toLowerCase().includes(search)))
    .sort((a,b) => priority(a) - priority(b) || b.calls - a.calls || a.model.localeCompare(b.model));
}

export function healthChanges(alerts) {
  const latest = new Map();
  return alerts.filter(event => event && typeof event.model === 'string' &&
    Object.hasOwn(HEALTH_STATUSES, event.status) && Number.isFinite(Date.parse(event.at)))
    .sort((a,b) => Date.parse(b.at) - Date.parse(a.at))
    .filter(event => {
      if (latest.get(event.model) === event.status) return false;
      latest.set(event.model, event.status);
      return true;
    });
}

export function healthRate(successRate) {
  return Number.isFinite(successRate) && successRate >= 0 && successRate <= 100
    ? successRate.toLocaleString('zh-CN', {maximumFractionDigits:2}) + '%' : '—';
}

export function healthDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return Math.round(ms) + ' 毫秒';
  if (ms < 60000) return Number((ms / 1000).toFixed(2)) + ' 秒';
  const seconds = Math.round(ms / 1000);
  return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒';
}

export const SLOT_MINUTES = {1:5, 6:20, 24:60, 168:480};
export function rateStatus(success, valid) {
  if (!valid) return 'empty';
  return success * 10 >= valid * 9 ? 'healthy' : success * 10 >= valid * 6 ? 'unstable' : 'down';
}

// Stability describes the selected window, independently of the rolling live rating.
export function summarizeHealth(rows, minimum) {
  const summary = {success:0, valid:0, stable:0, changed:[], calls:0, pending:0};
  for (const row of rows) {
    summary.calls += row.calls;
    summary.pending += row.pending;
    if (row.source !== 'platform' || !row.valid) continue;
    summary.success += row.success;
    summary.valid += row.valid;
    if (row.valid < minimum || !row.buckets?.some(slot => slot?.valid)) continue;
    if (row.buckets.some(slot => slot?.valid && slot.success * 10 < slot.valid * 9)) {
      summary.changed.push(row.model);
    } else summary.stable++;
  }
  return summary;
}

const slotTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
export function timeRanges(periodEnd, hours) {
  const end = Date.parse(periodEnd);
  if (!Number.isFinite(end) || !SLOT_MINUTES[hours]) return [];
  const duration = SLOT_MINUTES[hours] * 60000;
  const size = hours * 60 / SLOT_MINUTES[hours];
  return Array.from({length:size}, (_, index) => {
    const start = slotTime.format(end - duration * (size-index));
    const finish = slotTime.format(end - duration * (size-index-1));
    return start + ' – ' + (start.slice(0,5) === finish.slice(0,5) ? finish.slice(-5) : finish);
  });
}

const url = '/api/admin/model-health';

// Keep this report confined to a mounted admin session. Local filters never
// trigger a request. A new time window supersedes the previous GET only.
export function createHealthStore(authHeaders, publishStatus, request = fetch) {
  const listeners = new Set();
  let active = false, pending;
  let state = { hours:24, report:null, loading:true, saving:false, error:'', note:'' };
  function publish(patch) {
    state = {...state, ...patch};
    listeners.forEach(fn => fn());
  }

  async function load(hours = state.hours, note = '') {
    if (!active || state.saving || !HEALTH_WINDOWS.includes(hours)) return;
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    publish({hours, loading:true, error:'', report:null, note});
    try {
      const response = await request(url + '?hours=' + hours, {
        headers:authHeaders, credentials:'include', cache:'no-store',
        signal:combineSignals(controller.signal, AbortSignal.timeout(30000)),
      });
      if (!response.ok) throw new Error();
      const report = await response.json();
      if (controller.signal.aborted) return;
      if (!Array.isArray(report?.rows) || !report.rows.every(row =>
        typeof row?.model === 'string' && ['platform','custom'].includes(row.source))) throw new Error();
      const alerts = healthChanges(Array.isArray(report.alerts) ? report.alerts : []);
      publish({report:{...report, alerts}});
    } catch {
      if (!controller.signal.aborted) publish({error:'暂时无法读取模型健康数据，请检查管理员权限或稍后刷新。'});
    } finally {
      if (pending === controller) {
        pending = null;
        publish({loading:false});
      }
    }
  }

  async function toggle(row) {
    if (!active || pending || !state.report?.rows.includes(row) ||
        row.source !== 'platform' || !row.can_pause || typeof row.paused !== 'boolean') return;
    const controller = new AbortController();
    pending = controller;
    const model = row.model, paused = !row.paused;
    publish({saving:true, error:'', note:''});
    try {
      const response = await request(url, {
        method:'POST', headers:{...authHeaders,'Content-Type':'application/json'}, credentials:'include',
        body:JSON.stringify({model, paused}), signal:combineSignals(controller.signal, AbortSignal.timeout(30000)),
      });
      if (!response.ok) throw new Error();
      const saved = await response.json();
      if (controller.signal.aborted) return;
      if (saved?.model !== model || saved.paused !== paused) throw new Error();
      publishStatus(model, paused ? 'paused' : 'normal');
    } catch {
      // An interrupted POST may already have committed. Require a fresh read.
      if (!controller.signal.aborted) publish({report:null, error:'未确认设置结果，请先刷新核对该模型的暂停状态。'});
      return;
    } finally {
      if (pending === controller) {
        pending = null;
        publish({saving:false});
      }
    }
    await load(state.hours, healthModelName(model) + (paused ? ' 已暂停平台新任务。' : ' 已恢复平台新任务。'));
  }

  return {
    getSnapshot:() => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    start() { active = true; return load(); },
    dispose() { active = false; pending?.abort(); pending = null; },
    load, toggle,
  };
}
