import {createContext} from 'react';
import {MODEL_BADGE_OPTIONS} from './modelBadgeCatalog.js';

export const ModelOwnerContext = createContext('guest');
const catalog = new Set(MODEL_BADGE_OPTIONS.map(item => item.value));
const clean = values => Array.isArray(values) ? [...new Set(values.filter(id => catalog.has(id)))] : [];
const keyFor = (owner, mode) => 'posterflow.models.v1:' + mode + ':' + (owner || 'guest');
const empty = () => ({stars: [], recent: []});

// Never persist arbitrary relay model names, search terms or request details.
export const canRememberModel = (id, mode) => (mode === 'platform' || mode === 'own_key') && catalog.has(id);

export function readModelChoices(owner, mode, storage) {
  if (mode === 'preview') return empty();
  try {
    const saved = JSON.parse((storage ?? window.localStorage).getItem(keyFor(owner, mode)));
    return {stars: clean(saved?.stars), recent: clean(saved?.recent)};
  } catch { return empty(); }
}

function change(owner, mode, id, star, storage) {
  if (!canRememberModel(id, mode)) return null;
  const prefs = readModelChoices(owner, mode, storage);
  if (star) {
    prefs.stars = prefs.stars.includes(id) ? prefs.stars.filter(value => value !== id) : [id, ...prefs.stars];
  } else {
    if (prefs.recent[0] === id) return prefs;
    prefs.recent = [id, ...prefs.recent.filter(value => value !== id)];
  }
  try {
    (storage ?? window.localStorage).setItem(keyFor(owner, mode), JSON.stringify(prefs));
    return prefs;
  } catch { return null; }
}

export const toggleModelStar = (owner, mode, id, storage) => change(owner, mode, id, true, storage);
export const recordModelUse = (owner, mode, id, storage) => change(owner, mode, id, false, storage);

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\s._·()/-]+/g, '');
export function modelMatches(options, scope, query, prefs) {
  const ids = scope === 'all' ? null : prefs[scope];
  const terms = query.trim().split(/\s+/).map(normalize);
  const rows = options.filter(item => {
    if (ids && !ids.includes(item.value)) return false;
    const text = normalize([item.label, item.value,
      item.value.includes('banana') ? '香蕉' : ''].join(' '));
    return terms.every(term => text.includes(term));
  });
  if (ids) rows.sort((a, b) => ids.indexOf(a.value) - ids.indexOf(b.value));
  return rows;
}
