import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, Smile } from 'lucide-react';
import { insertSpeechTag, speechTags } from '../../lib/seedTtsTags.js';

const total = speechTags.reduce((sum, group) => sum + group.tags.length, 0);

export default function SeedSpeechTags({ inputRef, prompt, onChange }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(null);
  const nextCaret = useRef(null);

  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    const input = inputRef.current;
    input.focus({ preventScroll: true });
    input.setSelectionRange(nextCaret.current, nextCaret.current);
    nextCaret.current = null;
  }, [inputRef, prompt]);

  function insert(tag) {
    const result = insertSpeechTag(prompt, inputRef.current.selectionStart, tag);
    setOverflow(result ? null : prompt);
    if (!result) return;
    nextCaret.current = result.caret;
    onChange(result.text);
  }

  function chip(tag) {
    return <button key={tag} type="button" className="seed-tag" aria-label={'插入' + tag}
      onClick={() => insert(tag)}>{tag}</button>;
  }

  return <div className="seed-tags">
    <div className="seed-tag-line">
      <button type="button" className="seed-tag-toggle" aria-expanded={expanded}
        aria-controls={id} onClick={() => setExpanded(!expanded)}>
        <Smile size={16} />情感与人声 · {total} 种<ChevronDown size={14} />
      </button>
      {!expanded && ['开心', '笑声', '叹气'].map(chip)}
    </div>
    <div id={id} className="seed-tag-panel" hidden={!expanded}>
      <p>点击插入光标处。情绪和说话方式放在台词前，人声动作在标记处发声。</p>
      {speechTags.map(group => <div key={group.title} role="group" aria-label={group.title}>
        <strong>{group.title}</strong>
        <div className="seed-tag-line">{group.tags.map(chip)}</div>
      </div>)}
      <p>也可手写中英文标签，请使用半角方括号，如 [开心] 或 [笑声]。
        <a href="https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh"
          target="_blank" rel="noopener noreferrer">官方用法 <ExternalLink size={12} /></a>
      </p>
    </div>
    {overflow === prompt && <p role="alert">插入后将超出 10000 字符，请先缩短文本。</p>}
  </div>;
}
