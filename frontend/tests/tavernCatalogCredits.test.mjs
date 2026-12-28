import assert from 'node:assert/strict';
import test from 'node:test';
import { BUILTIN_CHARACTERS } from '../src/lib/tavern.js';
import { communityCharacterDraft } from '../src/lib/tavernCommunity.js';

// Public catalog only. Private imports and saved sessions do not require public credits.
// This checks metadata and transfer, not authorship or permission to redistribute.
function checkCredits(card) {
  const source = card.sourcePage;
  const author = source?.originalCreator || card.creator;
  assert.ok(author?.trim(), card.id + ': missing author');
  if (!source && card.creator === '本站原创') return;
  assert.ok(source?.platform?.trim(), card.id + ': missing source platform');
  if (source.platform === '本站原创' && !source.url && !source.originalCreator && !source.adapter) return;

  const url = new URL(source.url);
  assert.ok(url.protocol === 'https:' && !url.username && !url.password, card.id + ': invalid work URL');
  if (source.adapter) assert.ok(source.originalCreator?.trim(), card.id + ': missing original author');
  const {attribution} = communityCharacterDraft(card);
  assert.equal(attribution.author, author);
  assert.equal(attribution.platform, source.platform);
  assert.equal(attribution.url, source.url);
  if (source.originalCreator && (source.adapter || card.creator !== source.originalCreator)) {
    assert.ok(attribution.adapter?.trim(), card.id + ': missing adapter');
    assert.equal(attribution.adapter, source.adapter || card.creator);
  }
}

test('public tavern presets carry author and work credits into the community draft', () => {
  for (const card of BUILTIN_CHARACTERS) {
    // Preserve the single pre-existing uncredited preset. Do not infer its origin.
    if (card.id === 'tavern-lanxing' && card.name === '深深' && !card.sourcePage && !card.creator) continue;
    checkCredits(card);
  }
});

test('an additional preset needs explicit credits and adaptations must identify the original author', () => {
  const card = {...BUILTIN_CHARACTERS[0], id:'new-card', creator:'adapter', sourcePage:undefined};
  assert.throws(() => checkCredits(card), /missing source platform/);
  assert.doesNotThrow(() => checkCredits({...card, creator:'本站原创'}));
  const sourcePage = {platform:'example', adapter:'adapter', url:'https://example.org/cards/42'};
  assert.throws(() => checkCredits({...card,sourcePage}), /missing original author/);
  assert.throws(() => checkCredits({...card,sourcePage:{...sourcePage,url:'javascript:void(0)'}}), /invalid work URL/);
});
