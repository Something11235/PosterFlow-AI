import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { favoriteStore } from './favoriteStore.js';
import { canRememberModel } from './modelChoices.js';

export const FavoritesContext = createContext(null);
const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
const chat = new RegExp('^' + uuid + '$', 'i');
const work = new RegExp('^(?:file:(?:image|audio|video):' + uuid + ':[1-9][0-9]*|(?:history:(?:image|music|video)|audio|3d|game|canvas|motion|agent|ppt):' + uuid + '|ppt:guest-original-' + uuid + ')$', 'i');

export function syncableId(scope, id) {
  if (typeof id !== 'string') return false;
  if (scope === 'tavern') return /^[A-Za-z0-9_-]{1,100}$/.test(id);
  if (scope === 'chat') return chat.test(id);
  if (scope === 'works') return work.test(id);
  return scope.startsWith('models-') && canRememberModel(id, scope.slice(7));
}

async function api(scope, headers, body) {
  const res = await fetch('/api/favorites/' + scope, {
    method: body ? 'POST' : 'GET', cache: 'no-store', redirect: 'error',
    headers: body ? {...headers, 'Content-Type': 'application/json'} : headers,
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(res.status === 409 ? 'limit' : 'unavailable');
  return res.json();
}

// One local journal per account and collection. A session change must never
// pair the previous account's pending changes with the new access token.
export function useAccountFavorites(owner, scope, readLocal, active = true) {
  const context = useContext(FavoritesContext);
  const headers = owner !== 'guest' && owner === context?.owner ? context?.authHeaders : null;
  const legacy = useRef(readLocal);
  legacy.current = readLocal;
  const store = useMemo(() => !owner || owner === 'guest' ? null : favoriteStore({
    key: 'posterflow.account-stars.v1:' + scope + ':' + owner,
    readLegacy: () => legacy.current(),
    accept: id => syncableId(scope, id),
    request: (auth, body) => api(scope, auth, body),
  }), [owner, scope]);
  const [snapshot, setSnapshot] = useState(null);
  const available = active && !!headers?.Authorization && !!store;
  const refresh = useCallback(() => {
    if (!available) return;
    const notify = (error) => window.dispatchEvent(new CustomEvent('pf-favorites', {
      detail: {key: store.key, error, synced: !error},
    }));
    store.sync(headers).then(() => notify(''), err => notify(err.message === 'limit'
      ? '账号收藏已达上限，请取消部分收藏后重试。' : '暂未同步收藏，联网后将自动重试。'));
  }, [store, available, headers]);
  useEffect(() => {
    if (!store || !active) return;
    function changed(event) {
      const detail = event?.detail || event;
      if (detail?.key && detail.key !== store.key) return;
      const ids = store.read();
      setSnapshot(prev => ({store, ids, ready: detail?.synced || (prev?.store === store && prev.ready),
        error: detail?.error || ''}));
    }
    changed();
    window.addEventListener('pf-favorites', changed);
    window.addEventListener('storage', changed);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    refresh();
    return () => {
      window.removeEventListener('pf-favorites', changed);
      window.removeEventListener('storage', changed);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [store, active, refresh]);

  const change = useCallback((id, saved) => {
    if (!store || !syncableId(scope, id)) return;
    store.change(id, saved);
    window.dispatchEvent(new CustomEvent('pf-favorites', {detail: {key:store.key}}));
    refresh();
  }, [store, scope, refresh]);
  const current = snapshot?.store === store ? snapshot : null;
  const initial = useMemo(() => active && store ? store.read() : new Set(), [store, active]);
  return {ids: current?.ids ?? initial, ready: !!current?.ready, error: current?.error || '', change, refresh};
}
