import WebReference from '../WebReference';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Languages, Mic2, Sparkles, Star, Undo2, X } from 'lucide-react';
import { accountVoiceFavorites, readVoiceFavorites, setVoiceFavorite, voiceFavoriteKey } from '../../lib/seedVoiceFavorites.js';
import { speechLanguages, speechLanguageGroups } from '../../lib/seedTtsLanguages.js';
import SeedSpeechTags from './SeedSpeechTags.jsx';
import { useVoicePreview } from './useVoicePreview.js';
import { VoicePreviewButton } from './SeedVoicePreview.jsx';
import './seed-audio.css';
import './seed-tts.css';
import './seed-speech.css';

const example = '[开心]早上好！去看海吗？\n一开窗，我就闻到了海风的味道。[笑声]连小猫都比我先出门了。';
const voiceGroups = [['', '全部'], ['_female_', '女声'], ['_male_', '男声'], ['favorites', '收藏']];
const languageGroups = [['', '全部'], ...speechLanguageGroups.map(name => [name, name])];

function SpeechPicker({ identity, authHeaders, onClone, language = false, options, value, onSelect, disabled }) {
  const dialog = useRef(null);
  const preview = useVoicePreview(dialog, disabled);
  const search = useRef(null);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [favorites, setFavorites] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const account = useMemo(() => language ? null : accountVoiceFavorites(identity, options), [identity, language, options]);
  const read = useCallback(() => account ? account.read() : readVoiceFavorites(identity), [account, identity]);
  const sync = useCallback(async () => {
    if (!account || !dialog.current?.open || document.hidden) return;
    setSyncing(true);
    setSaveError('');
    try {
      await account.sync(authHeaders);
      if (dialog.current?.open) setFavorites(read());
    } catch {
      if (dialog.current?.open) setSaveError('收藏未同步，重新打开时重试。');
    } finally {
      setSyncing(false);
    }
  }, [account, authHeaders, read]);
  const showingFavorites = !language && group === 'favorites';
  const savedCount = favorites?.size ? options.filter(item => favorites.has(item.id)).length : 0;
  const tracking = favorites !== null;
  useEffect(() => {
    // A returning user's older device may hold the only copy of their favorites.
    if (account?.hasEdits()) account.sync(authHeaders).catch(() => {}); // Retry on open.
  }, [account, authHeaders]);
  useEffect(() => {
    if (!tracking) return;
    const changed = event => {
      if (event.key === null || event.key === (account?.key ?? voiceFavoriteKey(identity))) setFavorites(read());
    };
    window.addEventListener('storage', changed);
    if (account) {
      sync();
      window.addEventListener('online', sync);
      document.addEventListener('visibilitychange', sync);
    }
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [account, identity, read, sync, tracking]);
  const { playing, stop } = preview;
  useEffect(() => {
    if (showingFavorites && playing && !favorites?.has(playing)) stop();
  }, [showingFavorites, playing, favorites, stop]);
  const label = language ? '朗读语言' : '系统音色';
  const noun = language ? '语言' : '音色';
  const groups = language ? languageGroups : voiceGroups;
  const Icon = language ? Languages : Mic2;
  const selected = options.find(option => option.id === value);
  const term = query.trim().toLowerCase();
  const matches = options.filter(option => {
    if (language) return (!group || option.group === group) && option.searchText.includes(term);
    const inGroup = showingFavorites ? favorites?.has(option.id) : option.id.includes(group);
    return inGroup && (option.name.toLowerCase().includes(term) || option.id.toLowerCase().includes(term));
  });
  if (term && language) matches.sort((a, b) =>
    Number(b.id.toLowerCase() === term) - Number(a.id.toLowerCase() === term));
  function choose(id) {
    dialog.current.close();
    onSelect(id);
  }
  function open() {
    preview.stop();
    if (!language) setFavorites(read());
    dialog.current.showModal();
    dialog.current.querySelector('.seed-tts-choice[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    if (window.matchMedia('(pointer: fine)').matches) search.current.focus();
  }
  function favorite(id, saved, button) {
    try {
      const next = account ? account.change(id, saved) : setVoiceFavorite(identity, id, saved);
      setFavorites(next);
      setSaveError('');
      if (account) sync();
      if (showingFavorites && !saved) {
        const row = button.parentElement;
        const sibling = row.nextElementSibling || row.previousElementSibling;
        (sibling?.querySelector('.seed-voice-star') || dialog.current.querySelector('.seed-tabs [aria-pressed="true"]'))?.focus();
      }
    } catch {
      setSaveError('收藏未保存，请检查浏览器存储设置或剩余空间。');
    }
  }
  return <div className="seed-tts-voice">
    <div className="seed-voice-label">
      <span id={titleId}>{label}</span>
      {!language && selected && <VoicePreviewButton voice={selected} preview={preview} />}
      {onClone && <button type="button" className="seed-clone-open" onClick={onClone}>自定义音色</button>}
    </div>
    <button type="button" className="seed-tts-toggle" aria-haspopup="dialog" aria-labelledby={titleId + ' ' + titleId + '-value'}
      disabled={disabled || !options.length} onClick={open} title={selected?.displayName || selected?.name}>
      <Icon size={16} aria-hidden="true" />
      <span id={titleId + '-value'}>{selected?.displayName || selected?.name || (options.length ? '选择' + noun : '暂无可用' + noun)}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    {preview.error && <p className="seed-voice-error" role="status">{preview.error}</p>}
    <dialog ref={dialog} className={language ? 'seed-tts-dialog seed-tts-languages' : 'seed-tts-dialog seed-voice-dialog'} aria-label={label}
      onClose={() => {preview.stop(); setQuery(''); setGroup(''); setFavorites(null); setSaveError('');}}>
      <header><strong>选择{noun}</strong>
        {!language && <span className="seed-voice-hint" role="status">{saveError || preview.error ||
          (syncing ? '正在同步收藏…' : showingFavorites ? (account ? '收藏已同步到账号' : '收藏保存在当前浏览器') : '官方样音 · 试听不扣积分')}</span>}
        <button type="button" aria-label={'关闭' + noun + '选择'} onClick={() => dialog.current.close()}><X size={18} /></button>
      </header>
      <input ref={search} aria-label={'搜索' + noun} type="search"
        placeholder={language ? '搜索语言、地区或代码' : '搜索音色名称'} autoComplete="off"
        value={query} onChange={event => {preview.stop(); setQuery(event.target.value);}}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (matches.length) choose(matches[0].id);
          }
        }} />
      <div className="seed-tabs" role="group" aria-label={'筛选' + noun}>
        {groups.map(([key, name]) => <button type="button" key={key} aria-pressed={key === group}
          onClick={() => {preview.stop(); setGroup(key);}}>{name}{key === 'favorites' && savedCount > 0 && ' ' + savedCount}</button>)}
      </div>
      <div className="seed-tts-options" key={group + term}>
        {matches.map(option => {
          const choice = <button type="button" key={option.id} className="seed-tts-choice" aria-pressed={option.id === value}
            onClick={() => choose(option.id)}>
            <span>{option.name}{option.detail && <small>{option.detail}</small>}</span>
            {option.id === value && <Check size={16} aria-hidden="true" />}
          </button>;
          if (language) return choice;
          const saved = favorites?.has(option.id) || false;
          const action = (saved ? '取消收藏音色' : '收藏音色') + option.name;
          return <div key={option.id} className="seed-voice-option">
            {choice}
            <VoicePreviewButton voice={option} preview={preview} compact />
            <button type="button" className="seed-voice-star" aria-pressed={saved} title={action} aria-label={action}
              onClick={event => favorite(option.id, !saved, event.currentTarget)}>
              <Star size={18} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          </div>;
        })}
        {!matches.length && <p role="status" className="seed-note">
          {showingFavorites && !savedCount ? (syncing ? '正在读取收藏…' : '还没有收藏音色。在「全部」中点击音色旁的星标即可收藏。')
            : '没有匹配的' + noun + '，请换个关键词。'}
        </p>}
      </div>
    </dialog>
  </div>;
}

export default function SeedTtsForm({ identity, authHeaders, values, onChange, voices = [], disabled = false, clone, onClone }) {
  const scriptId = useId();
  const script = useRef(null);
  const prompt = values.prompt || '';
  const length = Array.from(prompt).length;
  const update = patch => onChange({ ...values, ...patch });
  return <fieldset className="seed-form seed-tts-form" disabled={disabled}>
    <legend className="sr-only">语音合成设置</legend>
    <div className="seed-script">
      <span>
        <label htmlFor={scriptId}>朗读文本</label>
        <WebReference value={prompt} onChange={prompt=>update({prompt})} maxLength={10000} plain disabled={disabled}/>
        {(!prompt || prompt === example) &&
          <button type="button" className="seed-tts-example" onClick={() => update({ prompt: prompt ? '' : example })}>
            {prompt ? <><Undo2 size={14} />撤回示例</> : <><Sparkles size={14} />填入示例</>}
          </button>}
        <small id={scriptId + '-count'}>{length} / 10000</small>
      </span>
      <textarea ref={script} rows={5} id={scriptId} aria-describedby={scriptId + '-count'} aria-invalid={length > 10000}
        value={prompt} maxLength={20000} onChange={event => update({ prompt: event.target.value })}
        placeholder="输入要朗读的台词或旁白。例如 [开心]好久不见！[笑声]你还记得我吗？" />
      <SeedSpeechTags inputRef={script} prompt={prompt} onChange={prompt => update({ prompt })} />
    </div>
    <div className="seed-grid">
      {clone ? <div className="seed-tts-voice">
        <div className="seed-voice-label"><span>复刻音色</span></div>
        <button type="button" className="seed-tts-toggle" disabled={disabled} onClick={()=>onClone(false)}>
          <Mic2 size={16}/>切回系统音色
        </button>
      </div> : <SpeechPicker key={identity} identity={identity} authHeaders={authHeaders} onClone={onClone && (()=>onClone(true))} options={voices} value={values.voice_id || voices[0]?.id} disabled={disabled}
        onSelect={voice_id => update({ voice_id })} />}
      <SpeechPicker language options={speechLanguages} value={values.language_code || 'auto'} disabled={disabled}
        onSelect={language_code => update({ language_code })} />
    </div>
    <div className="seed-grid">
      {[['speed', '语速'], ['volume', '音量']].map(([field, name]) =>
        <label key={field} className="seed-range" htmlFor={scriptId + field}>
          <span>{name}<output htmlFor={scriptId + field}>{Number(values[field] ?? 1).toFixed(2)}×</output></span>
          <input id={scriptId + field} aria-label={name} type="range" min="0.5" max="2" step="0.05" value={values[field] ?? 1}
            onChange={event => update({ [field]: event.target.valueAsNumber })} />
        </label>)}
    </div>
  </fieldset>;
}
