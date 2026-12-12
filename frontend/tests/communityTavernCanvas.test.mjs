import assert from 'node:assert/strict';
import test from 'node:test';
import { communityBookDraft, communityCharacterDraft, importCommunityWork, prepareCommunityBook } from '../src/lib/tavernCommunity.js';
import { communityCoverScene, communityPostFromSearch, communityPostUrl } from '../src/lib/community.js';
import { communityImageParameters, restoreCommunityImage } from '../src/lib/communityImage.js';
import { IMAGE_MODEL_OPTIONS, imageRatioKeys } from '../src/lib/provider.js';
import { exportCharacter, exportLorebook, parseCharacterFile, parseLorebookFile } from '../src/lib/tavern.js';
import { normalizeTavernState } from '../src/lib/tavernStorage.js';
import { canvasCommunityDraft } from '../src/lib/creationCanvasDownloads.js';
import { restoreCommunityMusic } from '../src/lib/musicHistory.js';
import { buildMusicParameters } from '../src/lib/music.js';
import { buildVideoParameters, restoreCommunityVideo } from '../src/lib/video.js';

const id = '4a4415c7-567f-48fe-b235-21bdb18aa78a';
const state = { characters: [], sessions: [], favorites: [], lorebooks: [] };
const person = {
  name: '守塔人', creator: '改编者', sourcePage: { originalCreator: '原作者', platform: '原平台', url: 'https://example.org/keeper' },
  loreEntries: [{ id:'light', name:'灯光', keys:['夜'], content:'深夜亮起。', enabled:true, constant:false }],
  sessions: ['PRIVATE_CHAT'], boundLorebooks:[{name:'PRIVATE_BOUND_BOOK'}], apiKey:'PRIVATE_KEY',
};

test('character and embedded lore drafts exclude private state and carry original author, adapter, and source', () => {
  const card = communityCharacterDraft(person);
  assert.deepEqual(card.attribution, {original:false, author:'原作者', adapter:'改编者', platform:'原平台', url:'https://example.org/keeper'});
  assert.equal(card.payload.data.character_book.entries[0].content,'深夜亮起。');
  assert.doesNotMatch(JSON.stringify(card), /PRIVATE_/);
  assert.equal(communityBookDraft(person).payload.entries[0].content,'深夜亮起。');
});

test('imported work keeps its provenance across storage normalization and a repeat does not overwrite local edits', () => {
  for (const draft of [communityCharacterDraft(person), communityBookDraft(person)]) {
    const post = { id, kind:draft.kind, title:draft.title, content:draft.payload, attribution:draft.attribution };
    const imported = normalizeTavernState(importCommunityWork(state, post).state);
    const [item] = draft.kind === 'character' ? imported.characters : imported.lorebooks;
    assert.equal(item.communityCredit.originalCreator,'原作者');
    assert.equal(item.communityCredit.adapter,'改编者');
    assert.equal(item.communityCredit.url,'https://example.org/keeper');
    if (draft.kind === 'worldbook') {
      assert.deepEqual(item.characterIds,[]);
      assert.equal(communityBookDraft(item).attribution.author,'原作者');
    }
    item.name = '我的修改';
    const second = importCommunityWork(imported, post);
    assert.equal(second.existing,true);
    assert.equal(second.name,'我的修改');
    assert.strictEqual(second.state,imported);
  }
});

test('canvas passes only the completed server job identifier and does not share local files or provider URLs', () => {
  const node = { type:'video', title:'镜头', run:{requestId:id,status:'completed',url:'https://private.example/clip',assetId:'private'} };
  assert.deepEqual(canvasCommunityDraft(node),{kind:'video', title:'镜头', task_id:id, asset_index:0});
  for (const changed of [{type:'reference'},{type:'frame'},{run:null},{run:{...node.run,status:'pending'}},
    {run:{...node.run,billingMode:'own_key'}},{run:{...node.run,requestId:'provider-task'}}]) {
    assert.equal(canvasCommunityDraft({...node,...changed}),null);
  }
});

test('downloaded cards and lorebooks keep inert source metadata through import, re-export and the publisher', async () => {
  const credit = {originalCreator:'原作者', adapter:'改编者', platform:'示例平台', url:'https://example.org/work', originalTitle:'原作'};
  for (const draft of [communityCharacterDraft(person),communityBookDraft(person)]) {
    const raw = structuredClone(draft.payload);
    const body = raw.data || raw;
    body.extensions = {...body.extensions,posterflow_source:credit};
    const file = new Blob([JSON.stringify(raw)]);
    const {content,attribution} = await prepareCommunityBook(draft.kind,{file});
    assert.deepEqual(attribution,{original:false,author:'原作者',adapter:'改编者',platform:'示例平台',url:'https://example.org/work'});
    assert.deepEqual(content,draft.payload);
    if (draft.kind === 'character') {
      const parsed = await parseCharacterFile(file);
      assert.deepEqual(exportCharacter(parsed).data.extensions.posterflow_source,credit);
      assert.deepEqual((await parseLorebookFile(file)).communityCredit,credit);
    } else {
      const parsed = await parseLorebookFile(file);
      assert.deepEqual(exportLorebook(parsed.entries,parsed.name,parsed.communityCredit).extensions.posterflow_source,credit);
    }
  }
});

test('site-original posts and previously imported local copies get a link to the originating work for reposts', t => {
  const origin = 'https://studio.example.org';
  const previous = Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{configurable:true,value:new URL(origin)});
  t.after(() => previous ? Object.defineProperty(globalThis,'location',previous) : delete globalThis.location);
  const url = communityPostUrl(id);
  assert.equal(communityPostFromSearch(new URL(url).search),id);
  assert.equal(communityPostFromSearch('?area=home&post='+id),null);
  assert.equal(communityPostFromSearch('?area=community&post=invalid'),null);
  for (const draft of [communityCharacterDraft(person),communityBookDraft(person)]) {
    const post = {id,kind:draft.kind,title:draft.title,content:draft.payload,attribution:{original:true,author:'原创作者',platform:'作者原创',url:''}};
    const imported = importCommunityWork(state,post).state;
    const item = post.kind === 'character' ? imported.characters[0] : imported.lorebooks[0];
    for (const credit of [item.communityCredit,{...item.communityCredit,url:'',platform:'作者原创'}]) {
      const local = {...item,communityCredit:credit};
      const next = post.kind === 'character' ? communityCharacterDraft(local) : communityBookDraft(local);
      assert.equal(next.attribution.author,'原创作者'); assert.equal(next.attribution.original,false);
      assert.equal(next.attribution.platform,'PosterFlow 作品广场'); assert.equal(next.attribution.url,url);
    }
  }
});

test('sharing a prompt and restoring its image form retains the chosen settings without private inputs', () => {
  for (const [model,settings] of [
    ['gemini-nano-banana-2.1',{size:'landscape_16_9',resolution:'4K',count:1}],
    ['seedream-5-5',{size:'custom',customSize:{width:'1760',height:'1536'},resolution:'2K',count:1}],
    ['gpt-image-2.6-flare',{size:'portrait_9_16',resolution:'4K',outputFormat:'png',count:3}],
  ]) {
    const spec = IMAGE_MODEL_OPTIONS.find(option => option.value === model);
    const parameters = communityImageParameters({...settings, referenceFiles:['private'],api_key:'private'},spec);
    assert.ok(!JSON.stringify(parameters).includes('private'));
    const restored = restoreCommunityImage({kind:'prompt',model,parameters});
    assert.equal(restored.model,model);
    for (const [key,value] of Object.entries(settings)) assert.deepEqual(restored[key],value);
  }
  assert.equal(restoreCommunityImage({kind:'prompt',parameters:{}}).count,1);
  assert.equal(restoreCommunityImage({kind:'prompt',parameters:{size:'custom',custom_width:1,custom_height:2,count:100}}).size,'');
});

test('3:2 and 2:3 remixes match the ratio keys offered by the active generation route', () => {
  const platform = {billingMode:'platform'};
  const ownApimart = {billingMode:'own_key',providerOrigin:'https://api.apimart.ai'};
  const ownBuytoken = {billingMode:'own_key',providerOrigin:'https://api.buytoken.work'};
  for (const [ratio,key] of [['3:2','landscape_3_2'],['2:3','portrait_2_3']]) {
    for (const [model,service,supported] of [
      ['gemini-nano-banana-2.1',platform,true], ['seedream-5-5',platform,true],
      ['grok-imagine-image-2.0',platform,true], ['grok-imagine-2.0-ext',platform,true],
      ['gpt-image-2.6-flare',platform,false], ['gpt-image-2.6-flare',ownApimart,true],
      ['gpt-image-2.6-flare',ownBuytoken,false], ['gpt-image-2.5-flare',platform,false],
    ]) {
      const spec = IMAGE_MODEL_OPTIONS.find(option => option.value === model);
      assert.equal(imageRatioKeys(model,service).includes(key),supported);
      for (const p of [{aspect_ratio:ratio},{size:key},{size:ratio}]) {
        const restored = restoreCommunityImage({kind:'image',model,parameters:p},undefined,service);
        assert.equal(restored.size,supported ? key : '');
        assert.equal(communityImageParameters(restored,spec,service).size,supported ? key : undefined);
      }
    }
  }
});

test('music remixes restore independent lyrics and generation controls while keeping the formatted display summary out of input', () => {
  for (const parameters of [
    {model:'suno',version:'v6',custom:true,instrumental:false,prompt:'lyrics',title:'title',style:'folk',duration:42,style_weight:0},
    {model:'flowmusic',version:'lyria-3.5',lyrics:'lyrics only',title:'title',length:67,bpm:'72',seed:'0'},
  ]) {
    const values = restoreCommunityMusic({prompt:'DISPLAY SUMMARY',parameters:{...parameters,api_key:'never restore'}});
    assert.deepEqual(buildMusicParameters(values),parameters);
    assert.equal(values.api_key,undefined);
    assert.doesNotMatch(JSON.stringify(values),/DISPLAY SUMMARY/);
  }
});

test('video remixes restore public web-search, duration, and zero seed without carrying private IDs or sources', () => {
  const values=restoreCommunityVideo({prompt:'birds',parameters:{model:'seedance-2.5',seed:0,duration:6,web_search:true,link_url:'private',draft_request_id:'private'}});
  assert.equal(values.model,'seedance-2.5');
  assert.equal(values.prompt,'birds');
  assert.equal(values.web_search,true);
  assert.equal(values.duration,6);
  assert.equal(values.seed,0);
  assert.equal(values.draft_request_id,'');
  assert.equal(values.link_url,undefined);
  assert.deepEqual(buildVideoParameters(values).tools,[{type:'web_search'}]);
});

test('community cover scenes stay with their posts across sorting and filtering', () => {
  const ids = Array.from({length: 6}, (_, i) => id.slice(0, -1) + i);
  const scenes = ids.map(communityCoverScene);
  assert.equal(new Set(scenes).size, 6);
  assert.deepEqual(ids.slice(1).reverse().map(communityCoverScene), scenes.slice(1).reverse());
  assert.equal(communityCoverScene('0'), 'orbit');
});
