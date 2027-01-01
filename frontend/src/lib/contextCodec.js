// Never send drafts to a model for context sizing. Only the selected vocabulary
// is loaded. The worker and its temporary count cache expire together.
let deepSeek;
async function loadDeepSeek() {
  const [{Tokenizer}, {gunzipSync}] = await Promise.all([import("@huggingface/tokenizers"), import("fflate")]);
  let bytes;
  if (import.meta.url.startsWith("file:")) {
    const {readFile} = await import("node:fs/promises");
    const path = "../../../backend/token_data/deepseek-v4.1.bin";
    bytes = await readFile(new URL(path,import.meta.url));
  } else {
    // Desktop download managers may take over .bin requests before they
    // reach the worker. This module loads only for the DeepSeek tokenizer.
    const {default:encoded} = await import("virtual:posterflow-deepseek-vocabulary");
    if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(encoded);
    else {
      const data = atob(encoded);
      bytes = new Uint8Array(data.length);
      for (let i=0;i<data.length;i++) bytes[i]=data.charCodeAt(i);
    }
  }
  const data = JSON.parse(new TextDecoder().decode(gunzipSync(bytes)));
  const tokenizer = new Tokenizer(data, {clean_up_tokenization_spaces:false});
  return {encode:text=>tokenizer.encode(text,{add_special_tokens:false}).ids, decode:ids=>tokenizer.decode(ids,{clean_up_tokenization_spaces:false})};
}

const ordinary = {disallowedSpecial:new Set()};
async function codec(model) {
  if (model === "deepseek-v4.1-flash") {
    deepSeek ??= loadDeepSeek().catch(error=>{deepSeek=undefined;throw error;});
    return deepSeek;
  }
  const {encode,decode} = await import("gpt-tokenizer/encoding/o200k_base");
  return {encode:text=>encode(text,ordinary), decode};
}

// Preserve normal BPE boundaries. Bound the work on pathological single words
// (e.g. base64-like identifiers or megabytes of repeated punctuation).
function* pieces(text) {
  let start = 0;
  if (text.length < 4096) { if (text) yield text; return; }
  // Scan whole runs without lookbehind or retrying a large quantifier at every offset.
  for (const match of text.matchAll(/\S+|\s+/gu)) {
    const run = match[0];
    if (run.length < 4096 || (run.length < 8192 && [...run].length < 4096)) continue;
    if (match.index > start) yield text.slice(start, match.index);
    for (const chunk of match[0].matchAll(/.{1,2048}/gsu)) yield chunk[0];
    start = match.index + match[0].length;
  }
  if (start < text.length) yield text.slice(start);
}

const cache = new Map();
let stored = 0;
function lengthOf(model, api, text) {
  const key = model + "\0" + text;
  if (cache.has(key)) return cache.get(key);
  let count = 0;
  for (const piece of pieces(text)) count += api.encode(piece).length;
  if (key.length <= 1600000) {
    while (cache.size >= 256 || stored + key.length > 2400000) {
      const first = cache.keys().next().value;
      cache.delete(first);
      stored -= first.length;
    }
    cache.set(key,count);
    stored += key.length;
  }
  return count;
}

export async function measure({model, texts, limit, fromEnd}) {
  if (limit === 0) return "";
  const api = await codec(model);
  if (limit === undefined) return texts.map(text=>lengthOf(model,api,text));
  const [text] = texts;
  if (lengthOf(model,api,text) <= limit) return text;
  const chunks = Array.from(pieces(text));
  if (fromEnd) chunks.reverse();
  let kept = "";
  for (const chunk of chunks) {
    const ids = api.encode(chunk);
    if (ids.length <= limit) {
      kept = fromEnd ? chunk+kept : kept+chunk;
      limit -= ids.length;
      if (!limit) break;
    } else {
      // A token boundary may split a Unicode scalar. Keep only original text.
      for (let take = limit; take > 0 && take >= limit-4; take--) {
        const part = api.decode(fromEnd ? ids.slice(-take) : ids.slice(0,take));
        if (part && (fromEnd ? chunk.endsWith(part) : chunk.startsWith(part)) && api.encode(part).length <= limit) {
          kept = fromEnd ? part+kept : kept+part;
          break;
        }
      }
      break;
    }
  }
  return kept;
}
