import { exportCharacter, exportLorebook, normalizeCharacter, normalizeLorebook, normalizeSourcePage, parseCharacterFile, parseLorebookFile } from './tavern.js';
import { communityPostUrl } from './community.js';

function credits(value) {
  const page = value.sourcePage || value.communityCredit;
  if (!page) return { author: value.creator || '' };
  const sourceUrl = page.url || (value.id?.startsWith('community-') && communityPostUrl(value.id.slice(10))) || '';
  return {
    original: false, author: page.originalCreator || value.creator || '', url: sourceUrl,
    platform: !page.url && sourceUrl ? 'PosterFlow 作品广场' : page.platform || '',
    adapter: page.adapter || (page.originalCreator && page.originalCreator !== value.creator ? value.creator : '') || '',
  };
}

export function communityCharacterDraft(person) {
  return { kind: 'character', title: person.name, payload: exportCharacter(person, {includeCredit:false}), attribution: credits(person) };
}

export async function prepareCommunityBook(kind, {value, file}) {
  if (kind === 'character') {
    const card = file ? await parseCharacterFile(file) : normalizeCharacter(value);
    return {content:exportCharacter(card, {includeCredit:false}), attribution:credits(card)};
  }
  const book = file ? await parseLorebookFile(file) : normalizeLorebook(value);
  return {content:exportLorebook(book.entries, book.name), attribution:credits(book)};
}

export function communityBookDraft(value) {
  const embedded = Array.isArray(value.loreEntries);
  const name = embedded ? value.name + '的世界书' : value.name;
  const entries = embedded ? value.loreEntries : value.entries;
  return { kind: 'worldbook', title: name, payload: exportLorebook(entries, name), attribution: credits(value) };
}

export function importCommunityWork(state, post) {
  if (!['character', 'worldbook'].includes(post?.kind) || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(post.id)) {
    throw new Error('请选择广场中的角色卡或世界书。');
  }
  const id = 'community-' + post.id;
  const field = post.kind === 'character' ? 'characters' : 'lorebooks';
  const items = state[field] || [];
  const existing = items.find(item => item.id === id);
  if (existing) return { state, name: existing.name, existing: true };
  const credit = post.attribution || {};
  const communityCredit = normalizeSourcePage({ originalCreator: credit.author, adapter: credit.adapter,
    platform:credit.url ? credit.platform : 'PosterFlow 作品广场',
    url: credit.url || communityPostUrl(post.id), originalTitle: post.title });
  let item;
  if (post.kind === 'character') {
    item = { ...normalizeCharacter(post.content), id, communityCredit };
  } else {
    const book = normalizeLorebook(post.content);
    item = { id, name: book.name, entries: book.entries, characterIds: [], communityCredit };
  }
  return { state: { ...state, [field]: [...items, item] }, name: item.name, existing: false };
}
