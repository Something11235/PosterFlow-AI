const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

function timestamp(value) {
  const ms = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

// Keys mirror backend/video_timings.py. Never apply a multiplier to an exact match.
export function estimatedVideoSeconds(job, timings) {
  const profile = timings?.[job.model];
  const resolution = String(job.resolution || '').trim().toLowerCase();
  const duration = Number(job.requested_duration);
  const length = duration > 0 ? String(duration) : 'auto';
  const sizeFactor = ({'480p': 0.8, '1080p': 1.25, fhd: 1.25, '2k': 1.5, '4k': 2})[resolution] || 1;
  const lengthFactor = duration > 0 ? clamp(Math.sqrt(duration / 5), 0.7, 2.5) : 1;
  for (const [key, factor] of [
    [resolution + ':' + length, 1], ['*:' + length, sizeFactor],
    [resolution, lengthFactor], ['*', 1],
  ]) {
    const sample = profile?.[key];
    if (Number.isFinite(sample) && sample >= 5 && sample <= 3600) {
      return clamp(Math.round(sample * factor), 5, 3600);
    }
  }
  // Cold start for any new model. This is only a display heuristic.
  return Math.round(180 * sizeFactor * lengthFactor);
}

export function videoProgressPhase(job, result) {
  if (!job || job.operation === 'asset_review' || !job.provider_task_id) return null;
  if (!['submitted', 'pending', 'processing', 'completed'].includes(job.status)) return null;
  if (['awaiting_balance', 'awaiting_provider'].includes(job.billing_status)) return 'settling';
  if (job.status === 'completed') {
    if (result?.videos?.some(v => v?.url)) return 'ready';
    return result?.queryError ? 'retrying' : 'retrieving';
  }
  if (result?.queryError) return 'retrying';
  if (result?.warning || Number(result?.progress) >= 100) return 'retrieving';
  return 'running';
}

// The job list can see completion from another tab or the canvas before
// the selected task has fetched its file. Retry that transition only once.
export function needsVideoResult(job, result) {
  if (!job?.provider_task_id) return false;
  if (!result) return true;
  return job.operation === 'generate' && job.status === 'completed'
    && ['settled', 'not_applicable'].includes(job.billing_status)
    && !result.checkedDelivery && !result.videos?.some(v => v?.url);
}

export function videoProgressAt(job, phase, expected, now) {
  const start = timestamp(job.created_at);
  const end = phase === 'ready' ? timestamp(job.settled_at) : now;
  const elapsed = !start || !end || (phase === 'ready' && end < start)
    ? null : Math.max(0, Math.floor((end - start) / 1000));
  if (phase === 'ready') return { percent: 100, elapsed };
  if (phase !== 'running' || elapsed == null) return { elapsed };
  // Providers may stay at 50 for minutes. Use wall time, including time away
  // from the page. Ease out past the median without inventing a finish time.
  const ratio = elapsed / expected;
  const value = ratio <= 1 ? 90 * (1 - (1 - ratio) ** 1.35) : 90 + 9 * (1 - Math.exp(1 - ratio));
  const fill = clamp(value, 1, 99);
  return { fill, percent: Math.round(fill), elapsed, remaining: Math.max(0, expected - elapsed) };
}

export function videoClock(seconds) {
  const pad = n => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}
