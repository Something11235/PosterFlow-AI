import { useCallback, useEffect, useRef, useState } from 'react';
import { systemVoiceSample } from '../../lib/seedTtsSamples.js';

export function useVoicePreview(dialog, disabled) {
  const current = useRef(null);
  const [playing, setPlaying] = useState(null);
  const [error, setError] = useState('');

  const stop = useCallback(() => {
    const audio = current.current;
    current.current = null;
    if (audio) {
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    setPlaying(null);
    setError('');
  }, []);

  useEffect(() => stop, [stop]);
  useEffect(() => {
    if (!playing) return;
    if (disabled) {
      stop();
      return;
    }
    // Studio keeps visited workspaces mounted when navigating away.
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) stop();
    });
    observer.observe(dialog.current.parentElement);
    return () => observer.disconnect();
  }, [dialog, disabled, playing, stop]);

  function toggle(id) {
    stop();
    const url = systemVoiceSample(id);
    if (!url || playing === id) return;
    const audio = new Audio();
    current.current = audio;
    setPlaying(id);
    const fail = () => {
      if (current.current !== audio) return;
      stop();
      setError('样音暂时无法播放，请稍后重试。');
    };
    audio.onended = stop;
    audio.onerror = fail;
    audio.src = url;
    audio.play().catch(fail);
  }
  return { playing, error, toggle, stop };
}
