import { favoriteStore } from './favoriteStore.js';
import { seedAudioApi } from './seedAudio.js';

export const voiceFavoriteKey = owner => 'posterflow.tts.favorites.v1.' + encodeURIComponent(owner || 'guest');

// Keep only system voice IDs. Different voices can share the same display name.
export function readVoiceFavorites(owner) {
  try {
    const ids = JSON.parse(localStorage.getItem(voiceFavoriteKey(owner)) || '[]');
    if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === 'string' && id));
  } catch { /* The picker still works if browser storage is unavailable. */ }
  return new Set();
}

export function setVoiceFavorite(owner, id, saved) {
  // Re-read before editing so an older picker does not replace another tab's choices.
  const ids = readVoiceFavorites(owner);
  if (saved) ids.add(id);
  else ids.delete(id);
  const key = voiceFavoriteKey(owner);
  if (ids.size) localStorage.setItem(key, JSON.stringify([...ids]));
  else localStorage.removeItem(key);
  return ids;
}

export function accountVoiceFavorites(owner, voices) {
  if (!owner || owner === 'guest' || !voices?.length) return null;
  const key = 'posterflow.tts.favorites.v2.' + encodeURIComponent(owner);
  const allowed = new Set(voices.map(voice => voice.id));
  return favoriteStore({
    key, accept: id => allowed.has(id),
    readLegacy: () => readVoiceFavorites(owner),
    clearLegacy: () => localStorage.removeItem(voiceFavoriteKey(owner)),
    async request(authHeaders, body) {
      const result = await seedAudioApi('/voice-favorites', {authHeaders, body, signal: AbortSignal.timeout(12000)});
      return {success: result.success, ids: result.voice_ids};
    },
  });
}
