import {countTokens, inputTokenLimit, REQUEST_BODY_LIMIT} from './contextTokens.js';
import {CLAUDE_OPUS} from './textModels.js';

export const tavernClaude = settings => settings?.billingMode === 'platform' && settings.model === CLAUDE_OPUS;
export const tavernClaudeLimit = configured => inputTokenLimit({model:CLAUDE_OPUS, inputTokenLimit:configured});

// o200k_base is an estimate for Claude, not usage for billing. Short messages
// cannot exceed the byte bound, so avoid loading a tokenizer for ordinary chats.
export async function tavernContextPressure(settings, messages, body = null) {
  if (!tavernClaude(settings)) return false;
  const bytes = new TextEncoder().encode(body ?? JSON.stringify(messages)).length;
  const automatic = body === null;
  if (automatic ? bytes >= REQUEST_BODY_LIMIT * 0.8 : bytes > REQUEST_BODY_LIMIT) return true;
  const limit = tavernClaudeLimit(settings.inputTokenLimit);
  const reserve = Math.min(settings.maxTokens ?? 128000, 128000, limit);
  const budget = automatic ? (limit - reserve) * 0.8 : limit;
  const overhead = 128 + 8 * messages.length;
  if (bytes + overhead < budget) return false;
  const costs = await countTokens(settings.model, messages.map(message => message.content)).catch(() => {
    throw new Error('无法估算本次上下文，尚未提交，请稍后重试。');
  });
  const estimate = costs.reduce((sum,n) => sum + n, overhead);
  return automatic ? estimate >= budget : estimate > budget;
}
