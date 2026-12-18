import { cleanVideoHistory } from "./video.js";
import { cleanMusicHistoryParameters } from "./musicHistory.js";

export const GUEST_HISTORY_KEY = "posterflow.prompt-history.guest.v1";
export const HISTORY_WINDOW_MS = 7 * 86400000;
export const HISTORY_PREVIEW_WINDOW_MS = 12 * 3600000;
const MAX_STORAGE_CHARS = 1000000;
let memory = [];
let memoryOnly = false;

function storage() { try { return globalThis.localStorage; } catch { return undefined; } }

export function cleanPromptHistory(entries, now = Date.now()) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  return entries.filter(item => {
    if (!item || typeof item.id !== "string" || item.id.length > 100 || typeof item.prompt !== "string" || !item.prompt.trim() || Array.from(item.prompt).length > (item.kind === "music" ? 14000 : item.kind === "video" ? 32000 : 6000)) return false;
    const time = Date.parse(item.created_at);
    if (!Number.isFinite(time) || time <= now - HISTORY_WINDOW_MS || time > now || seen.has(item.id)) return false;
    seen.add(item.id); return true;
  }).map(({ id, prompt, created_at, kind, parameters, preview_count, preview_expires_at, request_id, model }) => {
    const expires = Date.parse(preview_expires_at);
    const preview = !["music","video"].includes(kind) && Number.isInteger(preview_count) && preview_count > 0 && preview_count <= 4
      && Number.isFinite(expires) && expires > now && expires <= Date.parse(created_at) + HISTORY_PREVIEW_WINDOW_MS
      ? { preview_count, preview_expires_at } : {};
    const controls = Object.fromEntries(Object.entries(parameters || {}).filter(([k, v]) =>
      (["size", "quality", "resolution", "output_format"].includes(k) && typeof v === "string" && /^[a-zA-Z0-9_.:-]{1,40}$/.test(v)) ||
      (["custom_width", "custom_height", "count"].includes(k) && Number.isInteger(v) && v > 0 && v <= 65535)));
    const image = { ...preview,
      ...(typeof model === "string" && /^[a-zA-Z0-9_.:-]{1,100}$/.test(model) ? { model } : {}),
      ...(Object.keys(controls).length ? { parameters:controls } : {}) };
    return { id, prompt, created_at,
      ...(typeof request_id === "string" && /^[a-f0-9-]{36}$/i.test(request_id) ? { request_id } : {}),
      ...(kind === "music" ? { kind, parameters: cleanMusicHistoryParameters(parameters) } : kind === "video" ? { kind, parameters: cleanVideoHistory(parameters) } : image) };
  }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
}

function persist(rows) {
  let text = JSON.stringify(rows);
  while (text.length > MAX_STORAGE_CHARS && rows.length) { rows.pop(); text = JSON.stringify(rows); }
  memory = rows;
  try { storage()?.setItem(GUEST_HISTORY_KEY, text); } catch { memoryOnly = true; }
  return rows;
}

export function readGuestPrompts(now = Date.now()) {
  let rows = memory;
  try {
    const text = memoryOnly ? null : storage()?.getItem(GUEST_HISTORY_KEY);
    if (text) rows = text.length <= MAX_STORAGE_CHARS ? JSON.parse(text) : [];
  } catch { /* Corrupt/unavailable storage is treated as empty or in-memory. */ }
  return persist(cleanPromptHistory(rows, now));
}

export function rememberGuestPrompt(prompt, id, now = Date.now(), details = {}) {
  return persist(cleanPromptHistory([{ ...details, id, prompt, created_at: new Date(now).toISOString() }, ...readGuestPrompts(now)], now));
}
