// Only the provider's synthesis codes are shared with the server. The
// independent Seed Audio dubbing workflow uses a different set of codes.
import catalog from '../../../backend/seed_tts_languages.json' with { type: 'json' };

export const speechLanguageGroups = Object.keys(catalog);
const common = ['auto', 'zh', 'yue', 'en', 'en-GB', 'ja', 'ko', 'fr', 'de', 'es', 'pt-BR', 'zh-CN-x-sichuan'];
const order = id => common.includes(id) ? common.indexOf(id) : common.length;

function language(id, label, group) {
  const [languageName, region] = label.replace('）', '').split('（');
  const dialect = id.startsWith('zh-CN-x-');
  const name = id === 'zh' ? '普通话' : dialect ? region : languageName;
  const detail = dialect ? '' : region;
  const displayName = ['en', 'en-GB', 'es', 'es-MX', 'pt', 'pt-BR'].includes(id) ? label : name;
  return { id, name, detail, group, displayName, searchText: (name + ' ' + label + ' ' + id).toLowerCase() };
}

export const speechLanguages = [
  language('auto', '自动识别', ''),
  ...Object.entries(catalog).flatMap(([group, items]) =>
    Object.entries(items).map(([id, label]) => language(id, label, group))),
].sort((a, b) => order(a.id) - order(b.id));
const codes = new Set(speechLanguages.map(({ id }) => id));
export const isSpeechLanguage = id => codes.has(id);
