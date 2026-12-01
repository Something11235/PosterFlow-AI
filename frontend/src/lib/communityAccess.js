import { useCallback, useEffect, useState } from 'react';
import { communityRequest } from './community.js';

async function readCommunitySession(headers, owner, signal) {
  const read = () => communityRequest('session', headers, {signal});
  const current = await read();
  const needsAccount = value => owner === 'guest' && value.local_enabled === true && !value.viewer;
  if (!needsAccount(current)) return current;

  // A second tab or the local admin tool may already have established a session.
  const initialize = () => communityRequest('session', headers, {
    method:'POST', body:{account:'creator', only_if_missing:true}, signal,
  });
  return navigator.locks
    ? navigator.locks.request('posterflow.community.local-session', {signal}, initialize)
    : initialize();
}

export function useCommunityAccess(active, headers, owner) {
  const [record, setRecord] = useState(null);
  const status = record?.owner === owner ? record.value : null;
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!active || typeof BroadcastChannel === 'undefined') return;
    const events = new BroadcastChannel('posterflow.community.session');
    events.onmessage = refresh;
    return () => events.close();
  }, [active, refresh]);
  useEffect(() => {
    setError('');
    if (!active) {setRecord(null); return;}
    const controller = new AbortController();
    readCommunitySession(headers, owner, controller.signal).then(result => {
      if (!controller.signal.aborted) setRecord({owner,value:result});
    }).catch(cause => {
      if (!controller.signal.aborted) {setRecord(null); setError(cause.message);}
    });
    return () => controller.abort();
  }, [active, headers, revision, owner]);

  return {owner, viewer: status?.viewer || null, canModerate: status?.can_moderate === true,
    loading: active && !status && !error, error, refresh};
}
