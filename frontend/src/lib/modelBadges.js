import {useSyncExternalStore} from 'react';
import {MODEL_BADGE_OPTIONS} from './modelBadgeCatalog.js';
import {isHappyWan} from './happywan.js';

export const BADGE_LABELS = {'': '无', new: 'NEW', hot: 'HOT'};
function defaultBadge(id) {
  if (id.startsWith('gpt-image-2.6-') || id === 'seedance-2-5-flash') return 'hot';
  if (id === 'kling-v4.5-preview' || id === 'gemini-nano-banana-3' || id === 'seed-audio-1.5' || id.startsWith('seedream-') || isHappyWan(id)) return 'new';
  return '';
}
export const DEFAULT_MODEL_BADGES = Object.fromEntries(MODEL_BADGE_OPTIONS.map(({ value }) => [value, defaultBadge(value)]));
let snapshot = {revision: 0, badges: DEFAULT_MODEL_BADGES};
let pending = null, lastRead = -Infinity;
const refreshInterval = 5 * 60 * 1000;
const listeners = new Set();

export function parseModelBadges(data) {
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0 || !data.badges || typeof data.badges !== 'object' || Array.isArray(data.badges)) throw new Error('模型角标数据无效。');
  const badges = {};
  for (const model of MODEL_BADGE_OPTIONS) {
    const value = Object.hasOwn(data.badges, model.value) ? data.badges[model.value] : DEFAULT_MODEL_BADGES[model.value];
    if (typeof value !== 'string' || !Object.hasOwn(BADGE_LABELS, value)) throw new Error('模型角标数据无效。');
    badges[model.value] = value;
  }
  return {revision: data.revision, badges};
}

export function publishModelBadges(data) {
  const next = parseModelBadges(data);
  // A public read started before an administrator's save may finish afterward.
  if (next.revision < snapshot.revision) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export async function refreshModelBadges() {
  if (pending) return pending;
  pending = (async () => {
    const response = await fetch('/api/model-badges', {credentials: 'omit'});
    if (!response.ok) throw new Error('模型角标暂时无法读取。');
    publishModelBadges(await response.json());
    lastRead = Date.now();
  })().finally(() => { pending = null; });
  return pending;
}

function check() {
  if (document.visibilityState !== 'visible' || pending || Date.now() - lastRead < refreshInterval) return;
  lastRead = Date.now();
  void refreshModelBadges().catch(() => {});
}
function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    }
  };
}
const getSnapshot = () => snapshot;
export function useModelBadges() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
