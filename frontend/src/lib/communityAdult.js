import { communityRequest } from './community.js';

export function adultTagRole(post, access) {
  if (!post?.id || !access?.viewer || access.loading) return null;
  if (access.canModerate === true) return 'moderator';
  if (post.is_mine !== true) return null;
  return post.adult_locked === true ? 'locked' : 'author';
}

export async function updateAdultTag(post, access, headers, active) {
  const role = adultTagRole(post, access);
  if (role !== 'author' && role !== 'moderator') throw new Error('没有权限修改此作品的 R18 标签。');
  if (typeof active !== 'boolean') throw new Error('请选择是否标记为 R18。');
  const result = await communityRequest('curation', headers, {
    method: 'PUT', body: {action:'adult', post:post.id, active},
  });
  // A failed or incomplete acknowledgement must not uncover the work.
  if (result.ok !== true || result.adult !== active || typeof result.adult_locked !== 'boolean'
    || (result.adult_locked && !result.adult)) {
    throw new Error('未确认 R18 标签状态，请重新打开作品核对。');
  }
  return {...post, adult:result.adult, adult_locked:result.adult_locked};
}
