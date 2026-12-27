// The default fidelity_boost mode accepts the following literal Chinese tags.
// https://docs.volcengine.com/docs/doubao-voice/audio-emotion-tag-inline-best-practices?lang=zh
export const speechTags = [
  { title: '情绪', tags: ['开心', '兴奋', '伤心', '生气', '紧张', '害怕', '惊慌', '惊讶', '厌恶', '急切', '懊恼', '讽刺'] },
  { title: '说话方式', tags: ['结巴', '耳语', '大喊', '嘟囔', '疲惫', '哭着说', '声音发抖'] },
  { title: '人声动作', tags: ['笑声', '轻笑', '咯咯笑', '抽泣', '嗤笑', '深吸气', '倒吸气', '急呼气', '叹气', '急喘', '喘鸣声', '清嗓子', '咳嗽声', '痛哼', '吸鼻子', '喷嚏声', '打哈欠'] },
];

export function insertSpeechTag(prompt, start, tag) {
  // DOM selection indices use UTF-16 offsets, but the server counts code points.
  if (prompt.codePointAt(start - 1) > 0xffff) start++;
  const token = '[' + tag + ']';
  const text = prompt.slice(0, start) + token + prompt.slice(start);
  if (Array.from(text).length > 10000) return null;
  return { text, caret: start + token.length };
}
