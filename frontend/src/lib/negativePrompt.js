import { customImageModelId, savedImageModelFields, isMidjourney } from './provider.js';

// Built-in protocols declare support separately from the custom endpoint opt-in.
export function canConfigureNegativePrompt(config) {
  if (!customImageModelId(config?.model)) return false;
  try {
    const url = new URL(config.endpoint);
    return url.protocol === 'https:' && !url.username && !url.password
      && !['api.apimart.ai', 'api.buytoken.work', 'api.openai.com', 'openrouter.ai'].includes(url.hostname.replace(/\.$/, ''));
  } catch {
    return false;
  }
}

export function supportsNegativePrompt(model, billingMode, providerConfig) {
  if (isMidjourney(model)) return true;
  return billingMode === 'own_key' && model === providerConfig?.model && canConfigureNegativePrompt(providerConfig)
    && savedImageModelFields(providerConfig).supportsNegativePrompt;
}

export function negativePromptFields(model, billingMode, value, providerConfig) {
  const prompt = typeof value === 'string' ? value.trim() : '';
  return prompt && supportsNegativePrompt(model, billingMode, providerConfig) ? {negative_prompt: prompt} : {};
}
