import assert from 'node:assert/strict';
import test from 'node:test';
import {ASTRA, SOL, CLAUDE_OPUS, DEEPSEEK_FLASH, premiumTextModels} from '../src/lib/textModels.js';
import {MODEL_BADGE_GROUPS} from '../src/lib/modelBadgeCatalog.js';
import {DEFAULT_MODEL_BADGES, pausedModelMessage} from '../src/lib/modelBadges.js';
import {parseModelOrder} from '../src/lib/modelOrder.js';
import {canRememberModel} from '../src/lib/modelChoices.js';
import {chatAcceptsImages, prepareContext} from '../src/lib/aiChat.js';
import {newPptProject, PPT_MODEL_NAMES} from '../src/lib/pptProject.js';
import {canvasTextReceipt} from '../src/lib/creationCanvasText.js';
import {needsResearch} from '../src/lib/webSearch.js';
import {prepareStudioRequest, studioModel, studioModels, studioEfforts} from '../src/lib/spatial/generation.js';
import {settledGeneration, projectTasks} from '../src/lib/spatial/records.js';
import {tavernModelOptions} from '../src/lib/tavernModels.js';
import {normalizeTavernUsage, summarizeTavernUsage, tavernCacheWriteFields} from '../src/lib/tavernUsage.js';

test('Claude is available after both GPTs across catalogs, favorites, status, and receipts', () => {
  const catalog = [ASTRA,SOL,CLAUDE_OPUS,DEEPSEEK_FLASH];
  assert.deepEqual(MODEL_BADGE_GROUPS.find(group=>group.value==='text').options.map(item=>item.value), catalog);
  assert.deepEqual(premiumTextModels, catalog.slice(0,3));
  assert.deepEqual(tavernModelOptions({models:catalog.toReversed().map(id=>({id}))}).map(row=>row.value), catalog);
  assert.deepEqual(parseModelOrder({text:[ASTRA,SOL,DEEPSEEK_FLASH]}), {});
  assert.deepEqual(parseModelOrder({text:[DEEPSEEK_FLASH,ASTRA,SOL]}).text, [DEEPSEEK_FLASH,ASTRA,SOL,CLAUDE_OPUS]);
  assert.equal(canRememberModel(CLAUDE_OPUS,'platform'),true);
  assert.equal(DEFAULT_MODEL_BADGES[CLAUDE_OPUS],'new');
  assert.ok(pausedModelMessage(CLAUDE_OPUS,'platform',{[CLAUDE_OPUS]:'paused'}));
  assert.equal(pausedModelMessage(CLAUDE_OPUS,'own_key',{[CLAUDE_OPUS]:'paused'}),'');
  assert.equal(newPptProject().model,ASTRA);
  assert.equal(PPT_MODEL_NAMES[CLAUDE_OPUS],'Claude Opus 5.6');
  assert.match(canvasTextReceipt({model:CLAUDE_OPUS,requested_model:SOL}),/Claude Opus 5.6.*GPT-6.2 Sol/);
});

test('Claude keeps chat context, attached text, images and native search together', async () => {
  assert.equal(chatAcceptsImages(CLAUDE_OPUS,false),true);
  assert.equal(needsResearch(CLAUDE_OPUS,'请联网搜索'),false);
  const context=await prepareContext([{text:'之前的问题',reply:'记住的答案'}],{
    text:'查一下天气',model:CLAUDE_OPUS,images:['image'],search:'answer',files:[{name:'notes.txt',text:'天气记录'}],
  });
  assert.equal(context.messages[1].content,'记住的答案');
  assert.match(context.messages.at(-1).content,/天气记录/);
  assert.ok(context.tokens>0 && context.tokens<context.budget);
});

test('studio stores the original model per task and keeps Astra for legacy entries', async () => {
  assert.deepEqual(studioModels,[ASTRA,CLAUDE_OPUS]);
  assert.equal(studioModel({model:'unrecognized'}),ASTRA);
  for(const kind of ['3d','game']) {
    const project=kind==='3d'?{mode:'three',code:''}:{mode:'html',html:''};
    const draft={id:'demo',model:CLAUDE_OPUS,prompt:'联网查资料',project,tasks:[{id:'old',status:'completed'}]};
    for (const effort of ['auto',...studioEfforts]) {
      const {body}=await prepareStudioRequest({kind,model:studioModel(draft),images:['image'],search:'answer',content:draft.prompt},{...draft,effort});
      assert.equal(body.model,CLAUDE_OPUS);
      assert.equal(body.reasoning_effort,effort);
      assert.equal(body.studio.reference,'image');
      assert.equal(body.web_search,'answer');
    }
    const saved=settledGeneration(draft,'claude','completed');
    const history=projectTasks([{...draft,...saved,model:ASTRA,pending:'next'}]);
    assert.deepEqual(history.map(row=>row.model),['Claude Opus 5.6','GPT-6.3 Astra','GPT-6.3 Astra']);
    assert.equal(projectTasks([{...draft,pending:'active'}]).at(-1).model,'Claude Opus 5.6');
  }
});

test('one-hour writes are a subset of total writes, already included in input and total tokens', () => {
  const usage={status:'confirmed',input_tokens:250,output_tokens:20,total_tokens:270,
    cache_read_tokens:100,cache_miss_tokens:150,cache_write_tokens:130,cache_write_1h_tokens:110};
  const record={id:'rec',model:CLAUDE_OPUS,billingMode:'platform',kind:'assist',createdAt:0,outcome:'completed',usage};
  const totals=summarizeTavernUsage({usageRecords:[record]});
  assert.equal(totals.confirmedTotalTokens,270);
  assert.equal(totals.cacheWriteTokens,130);
  assert.equal(totals.cacheWrite1hTokens,110);
  assert.equal(normalizeTavernUsage({...usage,cache_write_1h_tokens:131}).status,'partial');
  assert.equal(normalizeTavernUsage({...usage,cache_write_tokens:151}).status,'partial');
  assert.deepEqual(tavernCacheWriteFields(CLAUDE_OPUS).map(([name])=>name),['cache_write_tokens','cache_write_1h_tokens']);
});
