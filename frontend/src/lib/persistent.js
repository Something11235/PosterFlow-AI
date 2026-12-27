import { CREDIT_SCALE, creditUnits, displayCredits } from './credits.js';

export const defaultPlan = Object.freeze({budget: 5});

// The model decides when its goal has been met. Independent fail-safes for
// oscillation and runaway traffic also cover free receipts and external keys.
export const requestCeiling = custom => custom ? 15 : 30;

export function repeatedOutput() {
  const seen = new Set();
  return value => {
    const key = value.trim();
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };
}

// A run lives only in this tab. Recovery reads the original request and never
// recreates permission to spend. Segments, searches and reviews share one cap.
export function createPersistentRun(plan, {custom = false} = {}) {
  if (!plan) return null;
  const limit = custom ? null : creditUnits(plan.budget);
  if (!custom && (limit < 100 || limit > 100 * CREDIT_SCALE)) {
    throw new Error('持续模式设置无效，请重新选择。');
  }

  const sent = new Map(), settled = new Set();
  let pending = null, spent = 0;
  const capped = '已达到本次持续模式的积分上限。';
  const run = {
    round: 1, stopped: false, reason: '',
    get spent() { return spent / CREDIT_SCALE; },
    stop() {
      run.stopped = true;
      run.reason = '已停止持续模式。';
    },
    next() {
      if (pending || run.reason) return false;
      run.round++;
      return true;
    },
    async request(send, ...args) {
      const [, id, body, , connection] = args;
      if (Boolean(connection) !== custom || (!body && custom)) reject('服务已变化，持续模式已停止。');
      if (body) {
        if (run.reason) reject(run.reason);
        if (pending || !id || sent.has(id)) reject('上一请求尚未确认或已提交，请核对原任务。');
        if (!custom) args[2] = {...body, allow_stop:true, persistent_budget:displayCredits((limit - spent) / CREDIT_SCALE)};
        sent.set(id, Boolean(body.studio));
        pending = id;
      }
      const result = await send(...args);
      if (result?.request_id && result.request_id !== id) throw new Error('回执与原任务不一致，请查询原任务。');
      if (!sent.has(id) || settled.has(id) || !['succeeded','failed'].includes(result?.status)) return result;
      if (!custom && result.billing?.status === 'held') return {...result,status:'processing'};
      settled.add(id);
      if (id === pending) pending = null;
      if (!custom) {
        try {
          const units = creditUnits(result.billing?.charged_credits);
          if (units < 0 || (result.billing.status && !['settled','refunded'].includes(result.billing.status))) throw new Error();
          spent += units;
          if (result.budget_exhausted || spent >= limit) run.reason ||= capped;
          else if (limit - spent < 100) run.reason ||= '本次剩余预算不足 0.01 积分，已停止。';
        } catch {
          run.reason ||= '无法确认本次消耗，持续模式已暂停。';
        }
      }
      if (result.balance_exhausted || result.billing?.balance_capped || result.error_code === 'AI_CHAT_BALANCE_EXHAUSTED') {
        run.reason ||= '本次预算或账户余额不足，持续模式已停止。';
      }
      const checkpoint = sent.get(id) && result.checkpoint_source &&
        ['settled','refunded'].includes(result.billing?.status) &&
        ['AI_CHAT_TIMEOUT','AI_CHAT_RESPONSE_INTERRUPTED','AI_CHAT_OUTPUT_LIMIT'].includes(result.error_code);
      if (result.stop_requested || (!checkpoint && (result.status === 'failed' || result.error_code))) {
        run.reason ||= '本次请求已结束，持续模式已停止。';
      }
      if (sent.size >= requestCeiling(custom)) run.reason ||= '已达到单次任务的请求保护上限。';
      return result;
    },
  };
  function reject(message) {
    run.reason ||= message;
    throw Object.assign(new Error(run.reason), {code:'PERSISTENT_STOPPED', rejected:true});
  }
  return run;
}
