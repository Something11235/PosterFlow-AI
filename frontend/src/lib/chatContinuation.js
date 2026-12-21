import { clipTokens, countTokens } from "./contextTokens.js";
import { chatTextBudget, contentFor, fitAttachments, messageOverhead } from "./aiChat.js";
import { CREDIT_SCALE, creditUnits } from "./credits.js";
import { textBalanceMessage } from "./textBilling.js";
import { readSearchReply } from "./webSearch.js";

// Retain the complete response locally, only send the suffix needed by the model.
export function chatTail(text, model) {
  return clipTokens(model, text, 32768, true);
}

export async function chatBody(turn, prepared, images, assistant, continuation = "") {
  if (!prepared || (turn.imageCount || 0) !== images.length) return null;
  let messages = prepared.messages.slice();
  const reference = turn.reference || "";
  if (continuation || reference) {
    // Keep the previous lookup, never request a second paid search on continuation.
    const {model} = turn;
    const last = messages.at(-1);
    messages[messages.length - 1] = {...last, content:last.content + reference};
    if (continuation) {
      continuation = await chatTail(continuation,model);
      if (!continuation.trim()) return null;
    }
    const [tailCost, ...sizes] = await countTokens(model, [continuation,...messages.map(m=>m.content)]);
    const budget = chatTextBudget(images.length) - (continuation ? 128 + messageOverhead*2 : 0);
    const available = budget - tailCost;
    let start = messages.length - 1, cost = sizes[start] + messageOverhead;
    while (start >= 2) {
      const pair = sizes[start - 1] + sizes[start - 2] + messageOverhead*2;
      if (cost + pair > available) break;
      start -= 2;
      cost += pair;
    }
    messages = messages.slice(start);
    if (cost > available) {
      // Discard a summary before cutting documents. Always preserve the user's own prompt.
      const [referenceCost] = await countTokens(model,[reference]);
      const files = await fitAttachments(turn, available - referenceCost - messageOverhead - 2);
      const content = contentFor({...turn, files:files || prepared.files}) + reference;
      const [input] = await countTokens(model,[content]);
      const remaining = budget - input - messageOverhead;
      if (remaining < 0) return null;
      if (remaining < tailCost) {
        continuation = await clipTokens(model,continuation,remaining,true);
        if (!continuation.trim()) return null;
      }
      messages[0] = {role:"user", content};
    }
  }
  return {
    model:turn.model, messages, reasoning_effort:turn.effort, prompt_edit:prepared.promptEdit,
    auto_continue:true,
    ...(continuation ? {continuation} : turn.search ? {web_search:turn.search} : {}),
    ...(images.length ? {images} : {}),
    ...(!turn.custom && assistant ? {assistant} : {}),
  };
}

// Longest exact suffix/prefix overlap in linear time. Disregard short code
// punctuation and whitespace: two closing braces can both be intentional.
export function appendChatSegment(prefix, next) {
  if (!prefix) return next;
  if (!next.trim() || prefix.trim() === next.trim()) return prefix;
  if (next.startsWith(prefix)) return next;
  const tail = prefix.slice(-next.length);
  const pattern = next.slice(0, tail.length);
  const lengths = new Uint32Array(pattern.length);
  let n = 0;
  for (let i = 1; i < pattern.length; i++) {
    while (n && pattern[n] !== pattern[i]) n = lengths[n - 1];
    if (pattern[n] === pattern[i]) n++;
    lengths[i] = n;
  }
  n = 0;
  for (let i = 0; i < tail.length; i++) {
    while (n && pattern[n] !== tail[i]) n = lengths[n - 1];
    if (pattern[n] === tail[i]) n++;
  }
  const overlap = next.slice(0, n).trim();
  const repeated = overlap.length >= 8 || /[\u3400-\u9fff]{3}/.test(overlap) ||
    (n === next.length && overlap.length >= 3 && /[\p{L}\d]/u.test(overlap));
  return prefix + (repeated ? next.slice(n) : next);
}

export function chatCharge(previous, billing) {
  if (billing?.charged_credits == null || billing.status === "refunded") return previous;
  return (creditUnits(previous ?? 0) + creditUnits(billing.charged_credits)) / CREDIT_SCALE;
}

export function decodeChatSegment(turn, result) {
  const stopped = result.balance_exhausted === true;
  const interrupted = ["length", "timeout", "interrupted"].includes(result.continuation_reason);
  const prefix = (turn.incomplete || "").slice(0, turn.prefixLength || 0);
  const data = turn.search && !prefix
    ? readSearchReply(result.reply, turn.search === "auto" || stopped || interrupted)
    : {text:result.reply};
  const reply = appendChatSegment(prefix, data.text);
  const advanced = Boolean(reply.slice(prefix.length).trim());
  return {reply, advanced, interrupted, stopped,
    sources:data.sources || turn.sources, charge:chatCharge(turn.charge, result.billing)};
}

// The only automatic retry allowed for an uncertain request is a GET by its
// original ID. A provider using the user's own key has no such ledger.
export async function confirmChatSegment(request, body, {custom, active, checking}, delays = [800, 1800, 3500]) {
  let result;
  try {
    result = await request(body);
    if (result.status !== "processing" || !body || custom) return result;
  } catch (error) {
    if (custom || !body || (error.rejected && error.code !== "AI_CHAT_REQUEST_CONFLICT") || textBalanceMessage(error.code)) throw error;
  }
  checking(true);
  try {
    for (const delay of delays) {
      await new Promise(resolve => setTimeout(resolve, delay));
      if (!active()) break;
      try {
        result = await request(null);
        if (result.status !== "processing") return result;
      } catch (error) {
        if (error.rejected || textBalanceMessage(error.code)) break;
      }
    }
    return result || {status:"unknown"};
  } finally {
    if (active()) checking(false);
  }
}
