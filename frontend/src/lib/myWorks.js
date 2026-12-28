import { HISTORY_PREVIEW_WINDOW_MS } from "./promptHistory.js";

export const categories = { motion:"分镜工程", agent:"Agent", image:"图片", music:"音乐", video:"视频", audio:"音频", "3d":"3D 创作", game:"游戏创作", canvas:"创作画布", ppt:"PPT" };
const day = 86400000;
const safeTime = value => Number.isFinite(new Date(value).getTime()) ? new Date(value).getTime() : 0;
export function workDay(time) {
  return time ? new Date(time + 8 * 3600000).toISOString().slice(0,10) : "";
}

function localRow(work) {
  const type = work.kind === "audio" ? "music" : work.kind;
  return { id:"file:"+work.id, type, local:work, time:safeTime(work.createdAt),
    title:work.title || work.filename, prompt:work.prompt, parameters:work.parameters, model:work.model };
}

// A comparison knows the request ID before the server assigns its history ID.
// Match the first (and only) output's local key, even before automatic saving.
export const imageFavoriteId = request => "file:image:" + request + ":1";

// A stored file is one output. Same text or timestamps are not a reliable identity.
// Keep a multi-image history entry accessible when only some originals were archived.
export function collectWorks({ entries, files, drafts, audio = [], imageTasks = [], guest = false }, now = Date.now()) {
  const rows = files.map(localRow);
  const originals = new Map(rows.map(row => [row.local.id, row]));
  const tasks = new Map(imageTasks.filter(t => t.status === "completed").map(t => [t.id, t]));
  for (const item of entries) {
    const type = item.kind || "image";
    const request = item.request_id || item.id;
    const kind = type === "music" ? "audio" : type;
    const local = originals.get(kind + ":" + request + ":1");
    const id = "history:" + type + ":" + item.id;
    const task = type === "image" && tasks.get(request);
    const entry = task ? { ...item, model:task.model || item.model, parameters:{ ...item.parameters, ...task.parameters } } : item;
    const multiple = type === "image" && (item.preview_count > 1 || entry.parameters?.count > 1 || task?.images?.length > 1);
    if (local && local.type === type && !multiple) {
      local.history = entry;
      local.alias = id;
      if (!local.prompt) local.prompt = entry.prompt;
      if (!local.model) local.model = entry.model || entry.parameters?.model;
      local.parameters = { ...entry.parameters, ...local.parameters };
      continue;
    }
    const time = safeTime(entry.created_at);
    const expires = entry.preview_count && !guest ? Math.min(Date.parse(entry.preview_expires_at), time + HISTORY_PREVIEW_WINDOW_MS) : 0;
    // Retain the previous history key as an alias for existing stars. Groups
    // must keep a separate key from their first image, even after expiry.
    const single = type === "image" && !multiple && (item.request_id || guest || task);
    // The first archived video/track and the corresponding server history
    // row must also agree on devices that don't have an original file.
    const alias = type !== "image" && item.request_id ? "file:" + kind + ":" + request + ":1" : undefined;
    rows.push({ ...(single ? {id:imageFavoriteId(request), alias:id} : {id, alias}), type, time, history:entry, model:entry.model || entry.parameters?.model, parameters:entry.parameters,
      title:entry.parameters?.title || entry.prompt, prompt:entry.prompt, expires,
      expired:!guest && type === "image" && time + HISTORY_PREVIEW_WINDOW_MS <= now });
  }
  for (const item of audio) {
    rows.push({ id:"audio:" + item.id, type:"audio", title:item.title, model:item.model,
      time:safeTime(item.createdAt), audio:item });
  }
  for (const draft of drafts) {
    rows.push({ id:draft.type + ":" + draft.id, type:draft.type, title:draft.title || draft.name,
      time:safeTime(draft.updatedAt), prompt:draft.prompt, draft });
  }
  return rows.sort((a,b) => b.time - a.time || a.id.localeCompare(b.id));
}

// Only include missing records in the account's Favorites tab. A matching
// request ID can recover a specific frame of a temporary group, never the
// whole group or another device's original. Do not persist any metadata.
export function withAccountFavorites(rows, ids) {
  const missing = new Set(ids);
  const images = new Map();
  for (const row of rows) {
    missing.delete(row.id);
    missing.delete(row.alias);
    if (row.type === "image" && row.history?.request_id && !row.local) {
      images.set(row.history.request_id, row);
    }
  }
  if (!missing.size) return rows;
  const result = [...rows];
  for (const id of missing) {
    const [prefix, kind, request, number] = id.split(":");
    const file = prefix === "file";
    const type = file && kind === "audio" ? "music" : (file || prefix === "history" ? kind : prefix);
    if (!kind || !Object.hasOwn(categories, type)) continue;
    const group = file && type === "image" && images.get(request);
    const outputIndex = Number(number) - 1;
    if (group && outputIndex >= 0 && outputIndex < group.history.preview_count) {
      result.push({ ...group, id, alias:undefined, outputIndex, title:"第 " + number + " 张 · " + group.title });
      continue;
    }
    const code = (request || kind).replace(/^guest-original-/, "").slice(0, 8);
    const title = categories[type] + " · " + code + (file ? " #" + number : "");
    result.push({ id, type, title, time:0, unavailable:true });
  }
  return result.sort((a,b) => b.time - a.time || a.id.localeCompare(b.id));
}

export function statusFor(row, now) {
  if (row.unavailable) return { text:"仅收藏标记", tone:"text" };
  if (row.local) return { text:"本机原件", tone:"saved" };
  if (row.audio) return { text:"已完成", tone:"saved" };
  if (row.draft?.output) return { text:"已交付", tone:"saved" };
  if (row.draft) return { text:"项目草稿", tone:"draft" };
  if (row.expired || (row.expires && row.expires <= now)) return { text:"预览已过期", tone:"expired" };
  if (row.expires > now) {
    const minutes = Math.ceil((row.expires - now) / 60000);
    return minutes <= 60 ? { text:"剩 " + minutes + " 分钟", tone:"urgent" } : { text:"临时预览", tone:"temp" };
  }
  return { text:"提示词记录", tone:"text" };
}

export function filterWorks(rows, { scope, type, date, query }, stars, now) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (scope === "starred" && !stars.has(row.id) && !stars.has(row.alias)) return false;
    if (scope === "local" && !row.local) return false;
    if (scope === "temp" && !(row.expires > now)) return false;
    if (scope === "draft" && !row.draft) return false;
    if (scope === "history" && !row.history && !row.audio) return false;
    if (type && row.type !== type) return false;
    if (date && date !== workDay(row.time)) return false;
    if (!words.length) return true;
    const text = [row.title, row.prompt, row.local?.filename, row.model, categories[row.type]].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function headingFor(time, now) {
  const date = workDay(time);
  if (!date) return "日期未知";
  return date === workDay(now) ? "今天" : date === workDay(now-day) ? "昨天" : date.replaceAll("-", " / ");
}

export function downloadable(row, now) {
  return Boolean(row.local || (row.expires > now && row.history?.preview_count > 0));
}

export function downloadCount(row) {
  return row.local || row.outputIndex != null ? 1 : row.history?.preview_count || 0;
}

export function downloadFiles(items, now) {
  return items.flatMap(row => {
    if (!downloadable(row, now)) throw new Error("所选文件已变更或过期，请重新选择。");
    if (row.local) return [row.local];
    const { id, preview_count:count } = row.history;
    return Array.from({ length:downloadCount(row) }, (_, index) => ({
      id, index:row.outputIndex ?? index, count, temporary:true, gif:row.parameters?.output_format === "gif",
    }));
  });
}

// Store identifiers only. A favorite does not silently extend prompt or media retention.
export const favoriteKey = owner => "posterflow.works.favorites.v1:" + owner;
export function readStars(owner) {
  try {
    const ids = JSON.parse(localStorage.getItem(favoriteKey(owner)) || "[]");
    return new Set(ids.filter(id => typeof id === "string"));
  } catch { return new Set(); }
}
export function favoriteChanges(stars, row) {
  const saved = [row.id, row.alias].filter(id => id && stars.has(id));
  return saved.length ? saved.map(id => [id, false]) : [[row.id, true]];
}

export function toggleFavorite(owner, stars, row) {
  const next = new Set(stars);
  for (const [id, save] of favoriteChanges(stars, row)) {
    if (save) next.add(id);
    else next.delete(id);
  }
  localStorage.setItem(favoriteKey(owner), JSON.stringify([...next]));
  return next;
}
