import {useCallback, useLayoutEffect, useRef, useState} from 'react';
import {communityRequest} from '../../lib/community.js';

const FLAGS = {like: 'liked', save: 'saved'};

export default function useCommunityReactions(headers, refreshAccess) {
  const [updates, setUpdates] = useState(() => new Map());
  const requests = useRef(new Map());
  const version = useRef(0);
  const readVersion = useCallback(() => version.current, []);

  useLayoutEffect(() => {
    const active = requests.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  function record(id, action, values) {
    const entry = {...values, version: ++version.current};
    setUpdates(previous => new Map(previous).set(id, {...previous.get(id), [action]: entry}));
  }

  function apply(post, fetchedAt) {
    let current = post;
    for (const [action, entry] of Object.entries(updates.get(post.id) || {})) {
      // A read started before this write may still arrive after the server acknowledgment.
      if (entry.pending || entry.version > fetchedAt) {
        current = {...current, [FLAGS[action]]: entry.active, [action + '_count']: entry.count};
      }
    }
    return current;
  }

  async function toggle(post, action) {
    const key = post.id + '/' + action;
    if (requests.current.has(key)) return;
    const flag = FLAGS[action];
    const count = action + '_count';
    const active = !post[flag];
    const controller = new AbortController();
    requests.current.set(key, controller);
    record(post.id, action, {pending: true, active, count: Math.max(0, post[count] + (active ? 1 : -1))});
    try {
      const result = await communityRequest('posts/' + encodeURIComponent(post.id) + '/' + action, headers, {
        method: 'PUT', body: {active}, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (result.post?.id !== post.id || typeof result.post[flag] !== 'boolean' || !Number.isInteger(result.post[count])) {
        throw new Error('暂时无法核对互动结果，请重新打开作品查看。');
      }
      record(post.id, action, {active: result.post[flag], count: result.post[count]});
    } catch (error) {
      if (controller.signal.aborted) return;
      record(post.id, action, {active: post[flag], count: post[count], error: error.message});
      if (error.status === 401) refreshAccess();
    } finally {
      requests.current.delete(key);
    }
  }

  return {readVersion, apply, toggle, updates};
}
