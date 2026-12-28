export const COMMUNITY_KINDS = {
  image: '图片', music: '音乐', video: '视频', '3d': '3D 作品', game: '游戏', character: '角色卡', worldbook: '世界书', prompt: '提示词', workflow: '工作流',
};

export const isCommunityProject = kind => kind === '3d' || kind === 'game';
export const isCommunityMedia = kind => ['image', 'music', 'video'].includes(kind);
const POST_ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function communityPostUrl(id, origin = globalThis.location?.origin) {
  if (!POST_ID.test(id) || !origin) return '';
  return new URL('/?area=community&post=' + id, origin).href;
}

export function communityPostFromSearch(search) {
  const query = new URLSearchParams(search);
  const id = query.get('post');
  return query.get('area') === 'community' && POST_ID.test(id) ? id : null;
}
export const isCommunityBook = kind => kind === 'character' || kind === 'worldbook';

export async function communityRequest(path, headers, {method = 'GET', body, signal} = {}) {
  const response = await fetch('/api/community/' + path, {
    method, credentials: 'same-origin', cache: 'no-store', signal,
    headers: body === undefined ? headers : {...headers, 'Content-Type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  }).catch(error => {
    if (error.name === 'AbortError') throw error;
    throw new Error('连接作品广场失败，请检查网络后重试。');
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const message = typeof result?.error === 'string' ? result.error : '作品广场暂时无法响应，请稍后重试。';
    throw Object.assign(new Error(message), {status: response.status, code: result?.code});
  }
  return result;
}

export function communitySourceUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}

export function communityDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN', {month: 'short', day: 'numeric'});
}

export function publishCommunityWork(draft = {}) {
  window.dispatchEvent(new CustomEvent('posterflow:publish', {detail: draft}));
}

// Keep this order stable so changing the feed order never changes a work's cover.
const COVER_SCENES = ['orbit', 'coast', 'summit', 'city', 'mist', 'desert'];

export function communityCoverScene(id) {
  let hash = 0;
  for (const char of String(id)) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return COVER_SCENES[hash % COVER_SCENES.length];
}
