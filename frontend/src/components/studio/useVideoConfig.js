import { useCallback, useEffect, useRef, useState } from 'react';
import { videoApi } from '../../lib/video';

const REFRESH_MS = 15 * 60 * 1000;

// One public price snapshot for video creation and canvas. Requests on focus,
// visibility change and submission all share the same in-flight refresh.
export function useVideoConfig(active) {
  const [snapshot, setSnapshot] = useState({config: null, error: '', expires: 0});
  const latest = useRef(snapshot);
  const pending = useRef(null);
  const currentRates = useCallback(() => {
    if (pending.current) return pending.current.promise;
    if (Date.now() < latest.current.expires) return latest.current.config?.video_rates;
    const controller = new AbortController();
    const promise = videoApi('/config', {signal:controller.signal}).then(config => {
      if (!controller.signal.aborted) {
        latest.current = {config, error:'', expires:Date.now() + REFRESH_MS};
        setSnapshot(latest.current);
      }
      return config.video_rates;
    }).catch(error => {
      if (!controller.signal.aborted) {
        latest.current = {...latest.current, error:'视频报价暂时无法刷新，请稍后重试。', expires:0};
        setSnapshot(latest.current);
      }
      throw error;
    }).finally(() => {
      if (pending.current?.controller === controller) pending.current = null;
    });
    pending.current = {controller, promise};
    return promise;
  }, []);

  useEffect(() => {
    if (!active) return;
    const check = () => {
      if (!document.hidden) Promise.resolve(currentRates()).catch(() => {});
    };
    const delay = snapshot.error ? REFRESH_MS : Math.max(0, snapshot.expires - Date.now() + 50);
    const timer = setTimeout(check, delay);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [active, snapshot, currentRates]);

  useEffect(() => () => {
    pending.current?.controller.abort();
    pending.current = null;
  }, []);
  return {...snapshot, currentRates};
}
