// A request boundary, never a draft or storage limit.
export const IMAGE_SEND_LIMIT = 6000;

// The API counts Unicode code points after trimming. Never use these copies
// as editor state or as implicit permission to send a shortened request.
export function promptMeasure(value, limit = IMAGE_SEND_LIMIT) {
  const text = String(value ?? "").trim();
  // Count surrogate pairs once without building an array for every keystroke.
  let count = text.length;
  for (const char of text) if (char.length === 2) count--;
  return { count, limit, extra: Math.max(0, count - limit) };
}

export function deliveryNotice(extra) {
  return extra > 0 ? `超出单次发送长度 ${extra} 个字符。生成前可选择发送哪一段，原稿保留。` : "";
}

export function promptExcerpt(value, limit = IMAGE_SEND_LIMIT, mode = "start") {
  const original = String(value ?? "").trim();
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("请核对本次发送长度");
  const chars = Array.from(original);
  if (chars.length <= limit) return original;
  if (mode === "end") return chars.slice(-limit).join("").trim();
  if (mode === "both" && limit >= 5) {
    const left = Math.ceil((limit - 3) / 2);
    return chars.slice(0, left).join("").trimEnd() + "\n…\n" + chars.slice(left + 3 - limit).join("").trimStart();
  }
  return chars.slice(0, limit).join("").trim();
}

export function reviewFields(fields) {
  return fields.flatMap(({ key, label, value, limit }) => {
    const measure = promptMeasure(value, limit);
    return measure.extra ? [{ key, label, original: value.trim(), ...measure }] : [];
  });
}

export function imagePromptFields(prompt, negativePrompt) {
  return [
    { key: "prompt", label: "图片提示词", value: prompt },
    { key: "negativePrompt", label: "负面提示词", value: negativePrompt },
  ];
}
