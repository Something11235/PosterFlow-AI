import WebReference from '../WebReference';
import { useId, useRef, useState } from 'react';
import { Check, ChevronDown, Languages, Mic2, Sparkles, Undo2, X } from 'lucide-react';
import { speechLanguages, speechLanguageGroups } from '../../lib/seedTtsLanguages.js';
import './seed-audio.css';
import './seed-tts.css';

const example = '[happy] 早上好！去看海吗？\n一开窗，我就闻到了海风的味道。[laughs] 连小猫都比我先出门了。';
const voiceGroups = [['', '全部'], ['_female_', '女声'], ['_male_', '男声']];
const languageGroups = [['', '全部'], ...speechLanguageGroups.map(name => [name, name])];

function SpeechPicker({ language = false, options, value, onSelect, disabled }) {
  const dialog = useRef(null);
  const search = useRef(null);
  const titleId = useId();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const label = language ? '朗读语言' : '系统音色';
  const noun = language ? '语言' : '音色';
  const groups = language ? languageGroups : voiceGroups;
  const Icon = language ? Languages : Mic2;
  const selected = options.find(option => option.id === value);
  const term = query.trim().toLowerCase();
  const matches = options.filter(option => {
    if (language) return (!group || option.group === group) && option.searchText.includes(term);
    return option.id.includes(group) && (option.name.toLowerCase().includes(term) || option.id.includes(term));
  });
  if (term && language) matches.sort((a, b) =>
    Number(b.id.toLowerCase() === term) - Number(a.id.toLowerCase() === term));
  function choose(id) {
    dialog.current.close();
    onSelect(id);
  }
  function open() {
    dialog.current.showModal();
    dialog.current.querySelector('.seed-tts-options button[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    if (window.matchMedia('(pointer: fine)').matches) search.current.focus();
  }
  return <div className="seed-tts-voice">
    <span id={titleId}>{label}</span>
    <button type="button" className="seed-tts-toggle" aria-haspopup="dialog" aria-labelledby={titleId + ' ' + titleId + '-value'}
      disabled={disabled || !options.length} onClick={open} title={selected?.displayName || selected?.name}>
      <Icon size={16} aria-hidden="true" />
      <span id={titleId + '-value'}>{selected?.displayName || selected?.name || (options.length ? '选择' + noun : '暂无可用' + noun)}</span>
      <ChevronDown size={16} aria-hidden="true" />
    </button>
    <dialog ref={dialog} className={language ? 'seed-tts-dialog seed-tts-languages' : 'seed-tts-dialog'} aria-label={label}
      onClose={() => {setQuery(''); setGroup('');}}>
      <header><strong>选择{noun}</strong>
        <button type="button" aria-label={'关闭' + noun + '选择'} onClick={() => dialog.current.close()}><X size={18} /></button>
      </header>
      <input ref={search} aria-label={'搜索' + noun} type="search"
        placeholder={language ? '搜索语言、地区或代码' : '搜索音色名称'} autoComplete="off"
        value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (matches.length) choose(matches[0].id);
          }
        }} />
      <div className="seed-tabs" role="group" aria-label={'筛选' + noun}>
        {groups.map(([key, name]) => <button type="button" key={key} aria-pressed={key === group}
          onClick={() => setGroup(key)}>{name}</button>)}
      </div>
      <div className="seed-tts-options" key={group + term}>
        {matches.map(option => <button type="button" key={option.id} aria-pressed={option.id === value}
          onClick={() => choose(option.id)}>
          <span>{option.name}{option.detail && <small>{option.detail}</small>}</span>
          {option.id === value && <Check size={16} aria-hidden="true" />}
        </button>)}
        {!matches.length && <p role="status" className="seed-note">没有匹配的{noun}，请换个关键词。</p>}
      </div>
    </dialog>
  </div>;
}

export default function SeedTtsForm({ values, onChange, voices = [], disabled = false }) {
  const scriptId = useId();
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
      <textarea rows={5} id={scriptId} aria-describedby={scriptId + '-count'} aria-invalid={length > 10000}
        value={prompt} maxLength={20000} onChange={event => update({ prompt: event.target.value })}
        placeholder="输入要朗读的台词或旁白。可加入 [happy] 表达开心，或用 [laughs] 插入笑声。" />
    </div>
    <div className="seed-grid">
      <SpeechPicker options={voices} value={values.voice_id || voices[0]?.id} disabled={disabled}
        onSelect={voice_id => update({ voice_id })} />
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
