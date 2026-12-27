import { CLAUDE_OPUS, TEXT_MODEL_NAMES } from './textModels.js';
import { tavernClaudeLimit } from './tavernContext.js';
import { DEFAULT_TAVERN_SETTINGS, OWN_KEY_DEFAULT_TOKENS, tavernOutputLimit } from './tavernClient.js';

const defaultModel = DEFAULT_TAVERN_SETTINGS.model;
const storageKey = owner => 'posterflow.tavern.platform-model.v1:' + (owner || 'guest');

// The only persistent preference here is the public model ID. Custom connections
// (including their own model IDs) stay in the account's service profile.
export function readTavernModel(owner) {
  try {
    const id = localStorage.getItem(storageKey(owner));
    if (Object.hasOwn(TEXT_MODEL_NAMES, id)) return id;
  } catch { /* Storage can be disabled. */ }
  return defaultModel;
}

export function rememberTavernModel(owner, id) {
  if (!Object.hasOwn(TEXT_MODEL_NAMES, id)) return;
  try { localStorage.setItem(storageKey(owner), id); } catch { /* Keep this page's selection. */ }
}

export function tavernModelOptions(service) {
  if (!service || service.loadFailed) return [];
  // A previous server exposes only the original DeepSeek rate card.
  const rows = Array.isArray(service.models) ? service.models
    : [{ id: defaultModel, output_limit: service.output_limit, pricing: service.pricing }];
  // The server can put the default first. Keep the display order independent.
  return Object.keys(TEXT_MODEL_NAMES).map(id => rows.find(row => row?.id === id)).filter(Boolean).map(row => ({
    value: row.id, label: typeof row.label === 'string' && row.label.trim() || TEXT_MODEL_NAMES[row.id],
    outputLimit: tavernOutputLimit(row.id, row.output_limit),
    ...(row.id === CLAUDE_OPUS && {inputTokenLimit:tavernClaudeLimit(row.input_token_limit)}),
    supportsTemperature: row.supports_temperature ?? (row.id === defaultModel),
    pricing: row.pricing?.model && row.pricing.model !== row.id ? null : row.pricing,
    disabled: row.pricing?.billing_enabled === false || row.platform_configured === false,
  }));
}

export function tavernModelUnavailable(service, selected) {
  return Boolean(service && !service.loadFailed && (service.platform_configured === false || !selected || selected.disabled));
}

export function tavernSettings(profile, platformModel, selected) {
  const own = profile.mode === 'own_key';
  // Legacy profiles used maxTokens and temperature for whichever mode was active.
  const legacyPlatform = !own && profile.platformMaxTokens == null;
  const platformMaxTokens = profile.platformMaxTokens ?? (legacyPlatform ? profile.maxTokens : null) ?? DEFAULT_TAVERN_SETTINGS.maxTokens;
  const platformTemperature = profile.platformTemperature ?? (legacyPlatform ? profile.temperature : null) ?? DEFAULT_TAVERN_SETTINGS.temperature;
  const ownMaxTokens = (!legacyPlatform ? profile.maxTokens : null) ?? OWN_KEY_DEFAULT_TOKENS;
  const ownTemperature = (!legacyPlatform ? profile.temperature : null) ?? DEFAULT_TAVERN_SETTINGS.temperature;
  const outputLimit = selected?.outputLimit ?? tavernOutputLimit(platformModel);
  return {
    billingMode: profile.mode, remember: profile.remember, apiKey: profile.apiKey || '',
    ownEndpoint: profile.endpoint || '', ownModel: profile.model || '', ownMaxTokens, ownTemperature,
    platformModel, platformMaxTokens, platformTemperature,
    model: own ? profile.model || '' : platformModel,
    endpoint: own ? profile.endpoint || '' : DEFAULT_TAVERN_SETTINGS.endpoint,
    ...(!own && platformModel === CLAUDE_OPUS && {inputTokenLimit:tavernClaudeLimit(selected?.inputTokenLimit)}),
    outputLimit, supportsTemperature: own || (selected?.supportsTemperature ?? (platformModel === defaultModel)),
    maxTokens: own ? ownMaxTokens : Math.min(platformMaxTokens, outputLimit),
    temperature: own ? ownTemperature : platformTemperature,
  };
}

export function tavernServiceProfile(settings, changes) {
  const own = changes.billingMode === 'own_key';
  return {
    mode: changes.billingMode,
    ...(own ? changes : { model: settings.ownModel, endpoint: settings.ownEndpoint, apiKey: settings.apiKey,
      remember: settings.remember, maxTokens: settings.ownMaxTokens, temperature: settings.ownTemperature }),
    platformMaxTokens: own ? settings.platformMaxTokens : changes.maxTokens,
    platformTemperature: own ? settings.platformTemperature : changes.temperature,
  };
}
