const inFlight = new Map();
const memory = new Map();

// A separate cache prevents a previously synced list from being re-imported
// as local edits after another device removes a favorite.
export function favoriteStore({key, accept, readLegacy, clearLegacy, request}) {
  function load() {
    let record = memory.get(key);
    if (!record) {
      try { record = JSON.parse(localStorage.getItem(key)); } catch { /* No cache. */ }
    }
    if (!Array.isArray(record?.ids)) {
      const ids = new Set([...readLegacy()].filter(id => accept(id)));
      return {ids, edits: new Map([...ids].map(id => [id, true]))};
    }
    const ids = new Set(record.ids.filter(id => accept(id)));
    const edits = new Map();
    if (Array.isArray(record.edits)) {
      for (const item of record.edits) {
        if (Array.isArray(item) && accept(item[0]) && typeof item[1] === 'boolean') edits.set(item[0], item[1]);
      }
    }
    return {ids, edits};
  }

  function save(ids, edits) {
    for (const [id, saved] of edits) {
      if (saved) ids.add(id);
      else ids.delete(id);
    }
    const record = {ids: [...ids], edits: [...edits]};
    try {
      localStorage.setItem(key, JSON.stringify(record));
      memory.delete(key);
      clearLegacy?.();
    } catch {
      // Cloud updates still work with storage blocked. Never cache credentials.
      memory.set(key, record);
    }
    return ids;
  }

  function change(id, saved) {
    if (!accept(id)) throw new Error('收藏项目不可用');
    const {ids, edits} = load();
    edits.set(id, saved);
    return save(ids, edits);
  }

  async function exchange(authHeaders) {
    if (!new Headers(authHeaders).get('Authorization')) throw new Error('请重新登录');
    let pending = load().edits;
    do {
      const batch = [...pending].slice(0, 300);
      const body = pending.size ? {add: [], remove: []} : undefined;
      for (const [id, saved] of batch) body[saved ? 'add' : 'remove'].push(id);
      const result = await request(authHeaders, body);
      if (!result.success || !Array.isArray(result.ids)) throw new Error('无效的收藏列表');
      // A previous GET or POST must not undo edits made while it was in flight.
      const {edits} = load();
      for (const [id, saved] of batch) {
        if (edits.get(id) === saved) edits.delete(id);
      }
      save(new Set(result.ids.filter(id => accept(id))), edits);
      pending = edits;
    } while (pending.size);
  }

  function sync(authHeaders) {
    if (!inFlight.has(key)) {
      const run = () => exchange(authHeaders);
      const locks = globalThis.navigator?.locks;
      const request = locks ? locks.request(key, run) : run();
      inFlight.set(key, request.finally(() => inFlight.delete(key)));
    }
    return inFlight.get(key);
  }

  return {key, read: () => load().ids, hasEdits: () => load().edits.size > 0, change, sync};
}
