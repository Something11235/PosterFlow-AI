import { savedImageModelFields } from './provider.js';

// Only connection fields belong here. Never serialize a workspace, auth headers or creative inputs.
const fields = {
  image: ['preset', 'apiKey', 'endpoint', 'authType', 'model'],
  music: ['key', 'endpoint', 'queryTemplate', 'authType', 'model', 'version', 'custom_model', 'custom_version', 'parameter_format'],
  video: ['key', 'endpoint', 'queryTemplate', 'model'],
  audio: ['key', 'endpoint', 'queryTemplate', 'authType', 'legacy', 'model'],
  chat: ['apiKey', 'endpoint', 'model'],
  codeVideo: ['apiKey', 'endpoint', 'model'],
  tavern: ['apiKey', 'endpoint', 'model', 'temperature', 'maxTokens', 'platformTemperature', 'platformMaxTokens'],
};
const cache = new Map();
const listeners = new Set();
const empty = Object.freeze({mode:'platform', remember:false});
const scope = (owner, area) => 'posterflow.service.v1.' + encodeURIComponent(owner || 'guest') + '.' + area;
const encoder = new TextEncoder();
export function subscribeProfiles(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function publish(id, entry) {
  cache.set(id, entry);
  for (const fn of listeners) fn();
}
function pick(area, input, remember) {
  const profile = {mode:input.mode === 'own_key' ? 'own_key' : 'platform', remember};
  for (const key of fields[area]) {
    const value = input[key];
    if (key === 'legacy') profile[key] = value === true;
    else if (['temperature', 'maxTokens', 'platformTemperature', 'platformMaxTokens'].includes(key)) {
      if (Number.isFinite(value)) profile[key] = value;
    } else if (typeof value === 'string') profile[key] = value;
  }
  if (area === 'image') Object.assign(profile, savedImageModelFields(input));
  return profile;
}

// Keep the non-exportable browser key separate from the encrypted profiles.
// This protects stored strings, not against code running with this origin's privileges.
let keyPromise;
async function openKey() {
  const candidate = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('posterflow-service-keys', 1);
    const timer = setTimeout(() => reject(new Error('Browser key timed out')), 3000);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = open.onblocked = () => { clearTimeout(timer); reject(new Error('Browser key unavailable')); };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', 'readwrite');
      const store = tx.objectStore('keys');
      const read = store.get('device');
      read.onsuccess = () => { if (!read.result) store.add(candidate, 'device'); };
      tx.oncomplete = () => { clearTimeout(timer); resolve(read.result || candidate); };
      tx.onabort = () => { clearTimeout(timer); reject(tx.error); };
      db.close();
    };
  });
}
function browserKey() {
  return keyPromise ??= openKey().catch(error => { keyPromise = null; throw error; });
}
function algorithm(id, iv) {
  return {name:'AES-GCM', iv, additionalData:encoder.encode(id)};
}
async function encrypt(id, profile) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(algorithm(id, iv), await browserKey(), encoder.encode(JSON.stringify(profile)));
  return JSON.stringify({iv:Array.from(iv), data:Array.from(new Uint8Array(bytes))});
}
async function decrypt(id, raw) {
  const {iv, data} = JSON.parse(raw);
  const bytes = await crypto.subtle.decrypt(algorithm(id, new Uint8Array(iv)), await browserKey(), new Uint8Array(data));
  return JSON.parse(new TextDecoder().decode(bytes));
}
function warn(owner, message) {
  window.dispatchEvent(new CustomEvent('posterflow:service-warning',{detail:{owner,message}}));
}
function temporary(id, area) {
  try {
    const data = JSON.parse(sessionStorage.getItem(id));
    if (data) return pick(area, data, false);
  } catch { /* Storage may be disabled. */ }
  return empty;
}
export function readProfile(owner, area) {
  const id = scope(owner, area);
  if (!cache.has(id)) cache.set(id, {profile:temporary(id, area)});
  return cache.get(id).profile;
}
export function needsProfileRestore(owner) {
  try {
    return Boolean(sessionStorage.getItem('posterflow.music.v1.' + owner + '.mode')) ||
      Object.keys(fields).some(area => localStorage.getItem(scope(owner, area)));
  }
  catch { return false; }
}

// Do not let a tab that was left open re-save a deleted credential on a later model change.
export function watchProfiles(owner) {
  function changed(event) {
    for (const area of Object.keys(fields)) {
      const id = scope(owner, area);
      if (event.key !== id && event.key !== null) continue;
      const current = cache.get(id);
      if (!current?.raw || current.raw === event.newValue) continue;
      publish(id, {profile:{mode:'own_key', remember:false, invalidated:true}});
      if (area === 'audio') window.dispatchEvent(new CustomEvent('posterflow:seed-audio-connection',{detail:{identity:owner}}));
      warn(owner, '另一标签页已更改服务配置，旧连接已停用。请刷新后确认计费方式。');
    }
  }
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

function migrateMusic(owner) {
  const prefix = 'posterflow.music.v1.' + owner + '.';
  const names = ['mode', 'key', 'endpoint', 'queryTemplate', 'authType'];
  try {
    const old = Object.fromEntries(names.map(name => [name, sessionStorage.getItem(prefix + name)]));
    if (!old.key && !old.mode) return;
    if (readProfile(owner, 'music') === empty && !localStorage.getItem(scope(owner, 'music'))) {
      writeProfile(owner, 'music', old);
    }
    for (const name of names) sessionStorage.removeItem(prefix + name);
  } catch { /* Legacy session unavailable. */ }
}

export async function prepareProfiles(owner) {
  migrateMusic(owner);
  await Promise.all(Object.keys(fields).map(async area => {
    const id = scope(owner, area);
    const before = cache.get(id);
    let raw;
    try { raw = localStorage.getItem(id); } catch { return; }
    if (!raw) {
      if (before?.raw) publish(id, {profile:temporary(id, area)});
      return;
    }
    if (before?.raw === raw) return;
    let profile;
    try {
      profile = pick(area, await decrypt(id, raw), true);
    } catch {
      // A lost key or damaged profile must not silently switch the user to paid generation.
      profile = {mode:'own_key', remember:false, unreadable:true};
      warn(owner, '本机保存的服务配置无法读取，请重新填写或清除配置。');
    }
    if (cache.get(id) === before) {
      try {
        if (localStorage.getItem(id) !== raw) profile = {mode:'own_key', remember:false, invalidated:true};
      } catch { profile = {mode:'own_key', remember:false, unreadable:true}; }
      publish(id, {profile, raw});
    }
  }));
}
export function writeProfile(owner, area, value) {
  const id = scope(owner, area);
  const before = cache.get(id);
  const profile = pick(area, value, Boolean(value.remember));
  const entry = {profile, raw:before?.raw};
  publish(id, entry);
  // A later clear or replacement always wins, including during asynchronous encryption.
  async function save() {
    try {
      if (profile.remember) {
        const raw = await encrypt(id, profile);
        if (cache.get(id) !== entry) return;
        if (before?.raw && before.raw !== localStorage.getItem(id)) {
          publish(id, {profile:{mode:'own_key', remember:false, invalidated:true}});
          warn(owner, '本机配置已更改，请刷新后重新确认。');
          return;
        }
        localStorage.setItem(id, raw);
        entry.raw = raw;
        try { sessionStorage.removeItem(id); } catch { /* Session storage disabled. */ }
      } else {
        if (before?.raw) localStorage.removeItem(id);
        entry.raw = null;
        sessionStorage.setItem(id, JSON.stringify(profile));
      }
    } catch {
      if (cache.get(id) !== entry) return;
      const fallback = {...profile, remember:false};
      publish(id, {profile:fallback});
      try {
        if (before?.raw) localStorage.removeItem(id);
        sessionStorage.setItem(id, JSON.stringify(fallback));
        warn(owner, '本机无法长期保存配置，已改为仅当前标签页有效。');
      } catch {
        warn(owner, '浏览器存储不可用，无法确认已保存或清除，请检查网站存储权限。');
      }
    }
  }
  return save();
}
export function patchProfile(owner, area, changes) {
  const current = readProfile(owner, area);
  if (Object.entries(changes).every(([key, value]) => current[key] === value)) return;
  return writeProfile(owner, area, {...current, ...changes});
}
export function clearProfile(owner, area) {
  const id = scope(owner, area);
  let failed = false;
  try { localStorage.removeItem(id); } catch { failed = true; }
  try { sessionStorage.removeItem(id); } catch { failed = true; }
  publish(id, {profile:{mode:readProfile(owner, area).mode, remember:false}});
  if (failed) queueMicrotask(() => warn(owner, '未能清除浏览器中的全部配置，请检查网站存储权限。'));
}
