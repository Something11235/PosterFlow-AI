import React, { useEffect, useState } from 'react';
import { estimatedVideoSeconds, videoClock, videoProgressAt, videoProgressPhase } from '../../lib/videoProgress.js';
import './video-progress.css';

const labels = {
  ready: '成片已就绪', retrieving: '等待获取成片', retrying: '进度待确认',
  settling: '等待结算', running: '预估进度',
};

// A list refresh or switching between a node and its storyboard must not
// move a running estimate backwards. Keep only the duration, never results.
const recentEstimates = new Map();

function VideoMeter({ job, phase, timings, compact, task }) {
  const [expected] = useState(() => recentEstimates.get(task) ?? estimatedVideoSeconds(job, timings));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (phase !== 'running') return;
    recentEstimates.set(task, expected);
    if (recentEstimates.size > 100) recentEstimates.delete(recentEstimates.keys().next().value);
    let timer;
    const tick = () => setNow(Date.now());
    const sync = () => {
      clearInterval(timer);
      if (!document.hidden) {
        tick();
        timer = setInterval(tick, 1000);
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [phase, task, expected]);

  const { percent, fill = percent, elapsed, remaining } = videoProgressAt(job, phase, expected, now);
  const ready = phase === 'ready';
  const active = phase === 'running';
  const label = active && percent == null ? '等待任务时间' : labels[phase];
  const eta = remaining > 0 ? '预计还需 ' + videoClock(remaining)
    : remaining === 0 ? (compact ? '已超出预估' : '已超出预估，仍在生成') : '';
  const used = (active || ready) && elapsed != null ? (ready ? '总用时 ' : '已用 ') + videoClock(elapsed) : '';
  return <div className={'video-progress' + (compact ? ' is-compact' : '') + (ready ? ' is-ready' : '')}>
    <div className="video-progress-title">
      <span>{label}{percent != null && <strong> {percent}%</strong>}</span>
      {used && <span>{used}</span>}
    </div>
    {percent != null && <div className="video-progress-track" role="progressbar" aria-label={'视频' + label}
      aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-valuetext={label + ' ' + percent + '%'}>
      <span style={{ transform: 'scaleX(' + fill / 100 + ')' }} />
    </div>}
    {eta && <div className="video-progress-foot">
      <span>{eta}</span>
      {!compact && <span>可继续提交任务或切换工作区</span>}
    </div>}
  </div>;
}

export default function VideoProgress({ job, result, timings, compact = false }) {
  const phase = videoProgressPhase(job, result);
  if (!phase) return null;
  const task = job.request_id + ':' + job.created_at;
  return <VideoMeter key={task} task={task} job={job}
    phase={phase} timings={timings} compact={compact} />;
}
