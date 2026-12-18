import { customImageModelId, savedImageModelFields } from './provider.js';

// The built-in image protocols do not document an independent negative_prompt.
// Only expose the opt-in for a custom model on a user-configured endpoint.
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
  return billingMode === 'own_key' && model === providerConfig?.model && canConfigureNegativePrompt(providerConfig)
    && savedImageModelFields(providerConfig).supportsNegativePrompt;
}

export function negativePromptFields(model, billingMode, value, providerConfig) {
  const prompt = typeof value === 'string' ? value.trim() : '';
  return prompt && supportsNegativePrompt(model, billingMode, providerConfig) ? {negative_prompt: prompt} : {};
}
