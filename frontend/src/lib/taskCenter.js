import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore } from "react";

export const TaskCenterContext = createContext(null);
export const taskNames = { motion:"分镜工程", agent:"Agent", image: "图像", video: "视频", music: "音乐", audio: "音频", "3d": "3D 创作", game: "游戏创作", ppt: "PPT", canvas: "画布" };
const states = ["running", "unknown", "failed", "completed"];
const terminal = row => row.status === "completed" || row.status === "failed";
const validId = value => typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,160}$/.test(value);
const WEEK = 7 * 86400000;
const MAX_PER_SOURCE = 50;
const text = (value, length) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, length) : "";
const validType = name => Object.hasOwn(taskNames, name);
const keyOf = row => row.type + ":" + row.id;

// One canvas node and the underlying media job share a request ID.
// Prefer a confirmed result over a stale snapshot and a live source over an unloaded one.
export function mergeCenterRows(groups) {
  const byId = new Map();
  const rank = row => (terminal(row) ? 8 : 0) + (row.snapshot ? 0 : 4) + (row.status === "running" ? 2 : 0) + (row.source === "canvas" ? 1 : 0);
  for (const group of groups) for (const row of group) {
    const key = keyOf(row);
    const prev = byId.get(key);
    if (!prev) byId.set(key, row);
    else {
      const next = rank(prev) >= rank(row) ? prev : row;
      byId.set(key, { ...next,
        agentProject: prev.agentProject || (prev.source==="agent" ? prev.projectId : row.source==="agent" ? row.projectId : undefined),
        fromCanvas: prev.source === "canvas" || row.source === "canvas" || prev.fromCanvas,
        ...(next.status === "failed" && [prev, row].some(item => item.refund === "refunded") ? { refund: "refunded" } : {}),
      });
    }
  }
  return [...byId.values()].sort((a, b) => Number(terminal(a)) - Number(terminal(b)) || b.createdAt - a.createdAt);
}

function normalize(source, raw, now) {
  if (!validId(raw?.id) || !validType(source) || !states.includes(raw.status)) return null;
  const when = typeof raw.createdAt === "string" ? Date.parse(raw.createdAt) : raw.createdAt;
  const createdAt = Number.isFinite(when) && when > 0 && when <= now + 60000 ? when : now;
  const type = (source === "canvas" || source === "agent") && validType(raw.type) ? raw.type : source;
  return { source, type, id:raw.id, createdAt, status:raw.status,
    title:text(raw.title, 90), model:text(raw.model, 80), error:text(raw.error, 180), hint:text(raw.hint, 180),
    canRetry:raw.canRetry === true && raw.status === "failed",
    canQuery:raw.canQuery === true && !terminal(raw),
    billing:["platform", "free", "custom"].includes(raw.billing) ? raw.billing : undefined,
    refund:["refunded", "pending"].includes(raw.refund) ? raw.refund : undefined,
    projectId:validId(raw.projectId) ? raw.projectId : undefined, nodeId:validId(raw.nodeId) ? raw.nodeId : undefined,
  };
}

// Persist routing metadata only. The source workspace owns prompts, files, results and credentials.
function bookmark({ source, type, id, createdAt, status, billing, projectId, nodeId, refund, canQuery, canRetry }) {
  return { source, type, id, createdAt, status, billing, projectId, nodeId, refund, canQuery, canRetry };
}
function detach(row) {
  if (row.snapshot) return row;
  const canRetry = row.canRetry && (row.source === "ppt" || row.source === "canvas");
  return { ...row, snapshot:true, canRetry, status:terminal(row) ? row.status : "unknown",
    hint:terminal(row) ? (row.hint || "返回原工作区查看本机或服务端记录。") : "离开工作区后进度待确认，请先查原任务。" };
}

export function createTaskCenter(owner, env = globalThis) {
  const cacheKey = "posterflow.task-center.v1:" + owner;
  const prefKey = "posterflow.task-center.notify.v1:" + owner;
  const seenKey = "posterflow.task-center.seen.v1:" + owner;
  const listeners = new Set(), groups = new Map(), handlers = new Map();
  const now = Date.now();
  let enabled = true, unseen = true;
  try { unseen = env.localStorage.getItem(seenKey) !== "1"; } catch { /* Session only. */ }
  try { enabled = env.localStorage.getItem(prefKey) !== "off"; } catch { /* Session only. */ }
  try {
    const json = env.sessionStorage.getItem(cacheKey);
    const saved = json && json.length < 180000 && JSON.parse(json);
    if (Array.isArray(saved)) for (const item of saved.slice(0, MAX_PER_SOURCE * Object.keys(taskNames).length)) {
      if (!validType(item?.source) || item.source === "image" || !Number.isFinite(item.createdAt) || item.createdAt < now - WEEK) continue;
      const row = normalize(item.source, bookmark(item), now);
      if (!row) continue;
      const group = groups.get(item.source) || [];
      if (group.length < MAX_PER_SOURCE) group.push(detach(row));
      groups.set(item.source, group);
    }
  } catch { /* Storage is optional. */ }
  let state = { rows:mergeCenterRows(groups.values()), open:false, enabled, unseen, notice:null, command:null, unread:[] };
  const publish = fields => {
    state = { ...state, ...fields };
    for (const fn of listeners) fn();
  };
  function update(source, group) {
    const previous = new Map(state.rows.map(row => [keyOf(row), row]));
    groups.set(source, group);
    const rows = mergeCenterRows(groups.values());
    let notice = state.notice;
    let unread=state.unread.filter(key=>rows.some(row=>keyOf(row)===key && terminal(row)));
    if (state.enabled && !state.open) {
      const finished = rows.filter(row => {
        const before = previous.get(keyOf(row));
        return terminal(row) && before && !terminal(before);
      });
      if (finished.length) {
        notice = { row:finished[0], count:finished.length + (notice?.count || 0) };
        unread=[...new Set([...unread,...finished.map(keyOf)])];
      }
    }
    if (source !== "image") {
      try {
        const saved = [...groups.values()].flat().filter(item => item.source !== "image").map(bookmark);
        env.sessionStorage.setItem(cacheKey, JSON.stringify(saved));
      } catch { /* An unavailable cache must never block generation. */ }
    }
    publish({rows, notice, unread});
  }

  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    getSnapshot: () => state,
    active: source => groups.get(source)?.some(item => item.status === "running") || false,
    open() {
      if (state.unseen) {
        try { env.localStorage.setItem(seenKey, "1"); } catch { /* Session only. */ }
      }
      publish({open:true, unseen:false, notice:null, unread:[]});
    },
    close: () => publish({open:false}),
    dismiss: () => publish({notice:null}),
    toggle() {
      const enabled = !state.enabled;
      try { env.localStorage.setItem(prefKey, enabled ? "on" : "off"); } catch { /* Session only. */ }
      publish({ enabled, notice:null, unread:[] });
    },
    attach(source, callback) {
      handlers.set(source, callback);
      if (state.command?.row.source === source) publish({});
      return () => {
        if (handlers.get(source) !== callback) return;
        handlers.delete(source);
        const old = groups.get(source);
        if (old?.length) update(source, old.map(detach));
      };
    },
    async hydrate(source, read) {
      if (handlers.has(source)) return;
      const baseline = groups.get(source);
      const rows = await read();
      if (rows && !handlers.has(source) && groups.get(source) === baseline) this.sync(source, rows);
    },
    sync(source, rows) {
      const time = Date.now(), old = groups.get(source) || [];
      const previous = new Map(old.map(row => [row.id, row]));
      const next = rows.map(row => normalize(source, row, previous.get(row?.id)?.createdAt || time)).filter(Boolean);
      if (!["image", "3d", "game", "motion", "agent"].includes(source)) {
        const ids = new Set(next.map(keyOf));
        for (const item of old) if (!ids.has(keyOf(item)) && item.createdAt > time - WEEK) next.push(detach(item));
      }
      const group = next.sort((a,b) => Number(terminal(a)) - Number(terminal(b)) || b.createdAt - a.createdAt).slice(0, MAX_PER_SOURCE);
      if (JSON.stringify(old) !== JSON.stringify(group)) update(source, group);
    },
    forgetCanvasProject(projectId) {
      if (!projectId) return;
      const matches = row => row?.source === "canvas" && row.projectId === projectId;
      const existing = groups.get("canvas") || [];
      if (existing.some(matches)) update("canvas", existing.filter(row => !matches(row)));
      if (matches(state.notice?.row)) publish({notice:null});
      if (matches(state.command?.row)) publish({command:null});
    },
    openProject(source, projectId, billing) {
      if (source === "audio" && projectId) {
        publish({open:false, notice:null, command:{action:"open", row:{source, id:projectId, billing}}});
        return;
      }
      if (!["canvas", "ppt", "3d", "game"].includes(source) || !projectId) return;
      publish({ open:false, notice:null, command:{ action:"project", row:{source, projectId} } });
    },
    request(action, row) {
      const current = state.rows.find(item => keyOf(item) === keyOf(row));
      if (!current || (action === "retry" && !current.canRetry) || (action === "query" && !current.canQuery)) return false;
      publish({ open:false, notice:null, command:{ action, row:current } });
      return true;
    },
    // Only dispatch after the requested workspace has mounted and loaded the owner's project.
    take(command) {
      if (!command || state.command !== command) return;
      const handle = handlers.get(command.row.source);
      if (!handle) return;
      publish({command:null});
      return () => handle(command.action, command.row);
    },
    cancel(command) { if (state.command === command) publish({command:null}); },
  };
}

export function useTaskSource(source, rows, handle, ready = true) {
  const hub = useContext(TaskCenterContext);
  const latest = useRef(handle);
  useLayoutEffect(() => { latest.current = handle; });
  useLayoutEffect(() => {
    if (hub && ready) return hub.attach(source, (...args) => latest.current(...args));
  }, [hub, ready, source]);
  useLayoutEffect(() => {
    if (hub && ready) hub.sync(source, rows);
  }, [hub, ready, rows, source]);
}

const empty = () => false;
export function useActiveSource(source) {
  const hub = useContext(TaskCenterContext);
  return useSyncExternalStore(hub?.subscribe || empty, () => hub?.active(source) || false);
}

// Session bookmarks and the drawer's local project scan can both discover
// detached requests. Keep only the corresponding workspace alive for recovery.
export function usePendingStudio(source) {
  const hub=useContext(TaskCenterContext);
  return useSyncExternalStore(hub?.subscribe || empty,()=>hub?.getSnapshot().rows.some(
    row=>row.source===source && row.projectId && !terminal(row)) || false);
}
