import { clipJsonText, clipTokens, countTokens, inputTokenLimit, isPlatformClaude, jsonBytes, TEXT_BODY_LIMIT } from "./contextTokens.js";
import { searchIntent } from "./webSearch.js";

// Leave room for the server's instructions and the JSON wrapper around references.
export const PPT_CONTEXT_BYTES = 4195000;
const tooLong = () => new Error("本次 PPT 内容超出当前模型的输入容量，请缩短消息或减少参考资料。");
const prefix = (text, n) => text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");

// A project may contain files imported with a different model selected.
// Only shorten the outgoing copy. Keep complete sources in IndexedDB.
export function pptReferences(sources, model) {
  const limit = isPlatformClaude({model}) ? TEXT_BODY_LIMIT : 12000;
  if (!sources?.some(item => item.text?.length > limit)) return sources;
  return sources.map(item => item.text?.length > limit ? {...item, text:prefix(item.text, limit)} : item);
}

export async function preparePptPayload(body, action) {
  const { model, history, template_source: template } = body;
  const references = pptReferences(body.references, model);
  const copy = {...body, ...(references && {references}),
    ...(template && {template_source:pptReferences([template], model)[0]})};
  if (!isPlatformClaude(body)) {
    if (copy.message?.length > 6000) throw tooLong();
    return copy;
  }
  if (copy.message?.length > TEXT_BODY_LIMIT) throw tooLong();
  const sources = [];
  function separate(item) {
    const source = {...item, text:""};
    sources.push({source, text:item.text, size:jsonBytes(item.text)});
    return source;
  }
  if (references) copy.references = references.map(separate);
  if (template) copy.template_source = separate(copy.template_source);
  if (history) copy.history = [];
  const field = {chat:"message", edit:"instruction", outline:"topic", generate:"topic"}[action];
  const search = field && searchIntent(copy[field]) === "answer";
  let room = PPT_CONTEXT_BYTES - jsonBytes(copy);
  if (room < 0) throw tooLong();
  const [base] = await countTokens(model, [JSON.stringify(copy)]);
  let tokens = inputTokenLimit(body) - base - 2048 - (search ? 49152 : 0);
  if (tokens < 0) throw tooLong();

  // Share the byte and token budgets across files. Short files give their spare
  // capacity back to larger ones. Page requests use keyword excerpts server-side.
  sources.sort((a,b) => a.size - b.size);
  for (const [i, item] of sources.entries()) {
    const count = sources.length - i;
    const allowance = Math.floor(room / count);
    let text = item.size > allowance ? clipJsonText(item.text, allowance) : item.text;
    if (action !== "page") {
      const [cost] = await countTokens(model, [JSON.stringify(text)]);
      const share = Math.floor(tokens / count);
      if (cost > share) {
        // Escaped JSON can be much longer than the corresponding raw text.
        const [raw] = await countTokens(model, [text]);
        text = await clipTokens(model, text, share * raw / cost);
        const [actual] = await countTokens(model, [JSON.stringify(text)]);
        tokens -= actual;
      } else tokens -= cost;
    }
    if (!text.trim() || tokens < 0) throw tooLong();
    item.source.text = text;
    room -= jsonBytes(text);
  }
  if (history?.length) {
    const sizes = await countTokens(model, history.map(m => m.content));
    let start = history.length;
    while (start >= 2) {
      tokens -= sizes[start-1] + sizes[start-2] + 16;
      room -= jsonBytes(history[start-1]) + jsonBytes(history[start-2]) + 2;
      if (tokens < 0 || room < 0) break;
      start -= 2;
    }
    copy.history = history.slice(start);
  }
  return copy;
}
