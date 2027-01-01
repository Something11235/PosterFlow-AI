import {useSyncExternalStore} from 'react';
import {MODEL_BADGE_OPTIONS} from './modelBadgeCatalog.js';
import {parseModelOrder} from './modelOrder.js';
import {isHappyWan} from './happywan.js';
import {MIDJOURNEY_V9, isMidjourney} from './provider.js';
import {isSeedance26} from './seedance25.js';
import {SEED_TTS_MODEL} from './audioModels.js';
import {CLAUDE_OPUS} from './textModels.js';

export const BADGE_LABELS = {
  '': '无', new: 'NEW', hot: 'HOT', healthy: '正常', down: '服务异常', unavailable: '暂不可用',
};

// Status labels are manual display choices and never affect availability.
export function visibleModelBadge(tag, billingMode = 'platform') {
  if (tag === 'hot' || tag === 'new') return tag;
  return (billingMode === 'platform' || billingMode === 'preview') &&
    typeof tag === 'string' && Object.hasOwn(BADGE_LABELS, tag) ? tag : '';
}
function defaultBadge(id) {
  if (id === CLAUDE_OPUS) return 'new';
  if (id.startsWith('gpt-image-2.6-') || id === 'seedance-2-5-flash') return 'hot';
  if (id === MIDJOURNEY_V9 || isSeedance26(id) || id === 'muse-video-2-ext' || id === 'kling-v4.5-preview' || id === 'gemini-nano-banana-3' || id === 'seed-audio-1.5' || id === SEED_TTS_MODEL || id.startsWith('seedream-') || isHappyWan(id)) return 'new';
  return '';
}
export const DEFAULT_MODEL_BADGES = Object.fromEntries(MODEL_BADGE_OPTIONS.map(({ value }) => [value, defaultBadge(value)]));
export const MODEL_WARNINGS = {
  paused: {label: '暂不可用', detail: '该模型暂时无法使用，请选择其他模型。'},
};
const supported = new Set(Object.keys(DEFAULT_MODEL_BADGES));
let snapshot = {revision: 0, badges: DEFAULT_MODEL_BADGES, order: {}, health: {}};
let changesDuringRead = null;
let pending = null, lastRead = -Infinity;
const refreshInterval = 5 * 60 * 1000;
const pausedRefreshInterval = 30 * 1000;
const hasPause = () => Object.values(snapshot.health).includes('paused');
const listeners = new Set();

export function parseModelBadges(data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0 || !data.badges || typeof data.badges !== 'object' || Array.isArray(data.badges)) throw new Error('模型角标数据无效。');
  const badges = {};
  for (const model of MODEL_BADGE_OPTIONS) {
    const stored = Object.hasOwn(data.badges, model.value) ? data.badges[model.value] : DEFAULT_MODEL_BADGES[model.value];
    // Older cached responses may contain retired tags. Preserve explicit blanks.
    const oldNew = !Object.hasOwn(data.badges, MIDJOURNEY_V9) && model.value !== MIDJOURNEY_V9 && isMidjourney(model.value) && stored === 'new';
    const value = oldNew || stored === 'unstable' || stored === 'insufficient' ? '' : stored;
    if (typeof value !== 'string' || !Object.hasOwn(BADGE_LABELS, value)) throw new Error('模型角标数据无效。');
    badges[model.value] = value;
  }
  return {revision: data.revision, badges, order: parseModelOrder(data.order)};
}

// Only an explicit pause is actionable. Ignore old public health indicators.
function parseHealth(data, overrides = {}) {
  const health = {};
  for (const model of supported) {
    const state = overrides[model] ?? data?.[model];
    if (state === 'paused') health[model] = state;
  }
  return health;
}

function update(next) {
  snapshot = {...snapshot, ...next};
  for (const listener of listeners) listener();
}

export function publishModelBadges(data, {broadcast = false} = {}) {
  const next = parseModelBadges(data);
  // A public read started before an administrator's save may finish afterward.
  if (next.revision < snapshot.revision) return;
  update(next);
  if (broadcast) broadcastChange({type: 'badges', ...next});
}

// An admin save must win over a public response that was already in flight.
// Keep tabs in sync without transmitting any dashboard metrics or polling.
function receiveStatus({model, state} = {}) {
  if (!supported.has(model) || !['paused', 'normal'].includes(state)) return;
  if (changesDuringRead) changesDuringRead[model] = state;
  const health = {...snapshot.health};
  if (state === 'normal') delete health[model];
  else health[model] = state;
  update({health});
  return true;
}

// New tabs might otherwise reuse an earlier HTTP response for five minutes.
// Persist only a cache invalidation marker, never model or account data.
const invalidationKey = 'posterflow.model-badges.invalidated-at';
function readInvalidation() {
  try { return window.localStorage.getItem(invalidationKey); } catch { return null; }
}

let channel;
function statusChannel() {
  if (!channel && typeof window !== 'undefined' && window.BroadcastChannel) {
    try {
      channel = new window.BroadcastChannel('posterflow-model-status');
      channel.onmessage = ({data}) => {
        if (data?.type === 'badges') {
          try { publishModelBadges(data); } catch { /* Ignore incompatible versions. */ }
        } else receiveStatus(data ?? {});
      };
    } catch { /* The shared store still updates within this tab. */ }
  }
  return channel;
}

function broadcastChange(data) {
  try { window.localStorage.setItem(invalidationKey, String(Date.now())); } catch { /* Storage disabled */ }
  statusChannel()?.postMessage(data);
}

export function publishModelStatus(model, state) {
  if (receiveStatus({model, state})) broadcastChange({model, state});
}

export function acceptPauseResponse(model, billingMode, error) {
  if (billingMode === 'platform' && error?.code === 'MODEL_PAUSED') publishModelStatus(model, 'paused');
}

export function pausedModelMessage(model, billingMode = 'platform', health = snapshot.health) {
  return billingMode === 'platform' && health[model] === 'paused' ? MODEL_WARNINGS.paused.detail : '';
}

export function usePlatformStatus(model, billingMode = 'platform') {
  const {health} = useModelBadges();
  return billingMode === 'platform' ? health[model] : undefined;
}

export async function refreshModelBadges() {
  if (pending) return pending;
  const marker = readInvalidation();
  changesDuringRead = {};
  pending = (async () => {
    const response = await fetch('/api/model-badges', {credentials: 'omit', ...((marker || hasPause()) && {cache: 'no-cache'})});
    if (!response.ok) throw new Error('模型角标暂时无法读取。');
    const data = await response.json();
    const badges = parseModelBadges(data);
    update({
      ...(badges.revision >= snapshot.revision ? badges : {}),
      health: parseHealth(data.health, changesDuringRead),
    });
    lastRead = Date.now();
    if (marker && marker === readInvalidation()) {
      try { window.localStorage.removeItem(invalidationKey); } catch { /* Storage disabled */ }
    }
  })().catch(error => {
    // Stale outage data must not lock a model. The server checks every new submission.
    if (Object.keys(snapshot.health).length) update({health:parseHealth(changesDuringRead)});
    throw error;
  }).finally(() => { pending = null; changesDuringRead = null; });
  return pending;
}

export function checkModelBadges() {
  if (document.visibilityState !== 'visible' || pending || Date.now() - lastRead < (hasPause() ? pausedRefreshInterval : refreshInterval)) return;
  lastRead = Date.now();
  void refreshModelBadges().catch(() => {});
}
function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    statusChannel();
    checkModelBadges();
    window.addEventListener('focus', checkModelBadges);
    document.addEventListener('visibilitychange', checkModelBadges);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('focus', checkModelBadges);
      document.removeEventListener('visibilitychange', checkModelBadges);
    }
  };
}
const getSnapshot = () => snapshot;
export function useModelBadges() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
