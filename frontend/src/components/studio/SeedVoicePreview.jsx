import { CirclePlay, CircleStop } from 'lucide-react';
import { systemVoiceSample } from '../../lib/seedTtsSamples.js';

export function VoicePreviewButton({ voice, preview, compact = false }) {
  const playing = preview.playing === voice.id;
  const available = !!systemVoiceSample(voice.id);
  const Icon = playing ? CircleStop : CirclePlay;
  const label = available ? (playing ? '停止试听' : '试听') + voice.name : voice.name + '暂无样音';
  return <button type="button" className="seed-voice-preview" data-playing={playing}
    disabled={!available} aria-label={label} title={label} onClick={() => preview.toggle(voice.id)}>
    {available && <Icon size={compact ? 19 : 16} aria-hidden="true" />}
    {!available ? '暂无样音' : !compact && (playing ? '停止' : '试听')}
  </button>;
}
