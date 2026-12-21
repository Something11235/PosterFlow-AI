import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectTasks, projectWorks, settledGeneration} from '../src/lib/spatial/records.js';
import {collectWorks, filterWorks, statusFor, downloadable} from '../src/lib/myWorks.js';
import {createTaskCenter} from '../src/lib/taskCenter.js';
import {mediaRow} from '../src/lib/mediaCenter.js';
import {recentAudio,audioWorks} from '../src/lib/audioLibrary.js';
import {DEFAULT_AUDIO_MODEL, SEED_TTS_MODEL} from '../src/lib/audioModels.js';

const now=Date.now();
const project={id:'mine',title:'归航',prompt:'红白灯塔',updated:now,project:{mode:'three',code:'private-source'}};
const blank={id:'zero',updated:now,project:{mode:'html',html:''}};
const hubForTest=()=>createTaskCenter('local-user',{});

test('both lists omit built-in examples and empty drafts, preserving edits and prompt-only drafts',()=>{
  const inputs=[blank,{...project,id:'demo:island'}, {...project,demo:true},{...blank,id:'pending-text',prompt:'赛车'}];
  assert.deepEqual(projectWorks('3d',inputs).map(row=>row.id),['mine','pending-text']);
  const [legacy]=projectTasks(inputs);
  assert.equal(legacy.projectId,'mine');
  assert.equal(legacy.billing,undefined);
  assert.equal(legacy.model,undefined);
  assert.equal(projectTasks(inputs).length,1);
  assert.equal(projectTasks([{...blank,project:{map:['....']}}]).length,0);
  assert.equal(projectTasks([{...blank,project:{map:['..#.']}}]).length,1);
  assert.doesNotMatch(JSON.stringify(projectWorks('3d',inputs)),/private-source/);
});

test('running to uncertain to confirmed preserves the original ID, history and correct project',()=>{
  const draft={...project,pending:'r1',pendingSince:now-100};
  assert.equal(projectTasks([draft],'r1')[0].status,'running');
  const hub=hubForTest();
  hub.sync('3d',projectTasks([draft]));
  const [row]=hub.getSnapshot().rows;
  assert.equal(row.status,'unknown');
  assert.ok(hub.request('query',row));
  hub.attach('3d',(action,item)=>[action,item.projectId,item.id]);
  assert.deepEqual(hub.take(hub.getSnapshot().command)(),['query','mine','r1']);
  const done={...draft,...settledGeneration(draft,'r1','completed')};
  const again={...done,pending:'r2',pendingSince:now};
  hub.sync('3d',projectTasks([{...again,...settledGeneration(again,'r2','failed','refunded','AI_CHAT_TIMEOUT')}]));
  assert.match(hub.getSnapshot().rows[0].error,/未保存新版本/);
  assert.deepEqual(hub.getSnapshot().rows.map(item=>[item.id,item.status,item.refund]),[['r2','failed','refunded'],['r1','completed',undefined]]);
  hub.sync('3d',[]);
  assert.deepEqual(hub.getSnapshot().rows,[]);
});

test('a late read never overwrites an active editor, project commands target the correct workspace',async()=>{
  const hub=hubForTest();
  const read=hub.hydrate('game',async()=>projectTasks([project]));
  hub.attach('game',(action,row)=>[action,row.projectId]);
  hub.sync('game',[]);
  await read;
  assert.equal(hub.getSnapshot().rows.length,0);
  hub.openProject('game','game-1');
  assert.deepEqual(hub.take(hub.getSnapshot().command)(),['project','game-1']);
  hub.attach('audio',(action,row)=>[action,row.id,row.billing]);
  hub.openProject('audio','audio-1','custom');
  assert.deepEqual(hub.take(hub.getSnapshot().command)(),['open','audio-1','custom']);
});

test('audio list only reads same-service task metadata, separates music and never resubmits',async t=>{
  const calls=[];
  const sample={request_id:'tts',model:SEED_TTS_MODEL,status:'completed',characters:24,created_at:new Date(now).toISOString(),billing_mode:'platform'};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push([url,options.method]);
    return Response.json({jobs:[sample,{...sample,billing_mode:'own_key',request_id:'foreign'},
      {...sample,request_id:'voice',model:DEFAULT_AUDIO_MODEL,task_type:'dubbing'},
      {...sample,request_id:'bad',status:'failed'},{...sample,request_id:'running',status:'processing'}]});
  });
  assert.deepEqual(await recentAudio('guest',{}),[]);
  const tasks=await recentAudio('u',{});
  assert.deepEqual(calls,[['/api/seed-audio/tasks','GET']]);
  assert.deepEqual(tasks.map(item=>item.status),['completed','completed','failed','running']);
  assert.match(tasks[0].title,/语音合成/);
  assert.equal(mediaRow('video',{status:'processing'},{}).status,'unknown');
  const works=collectWorks({entries:[],files:[{kind:'audio',id:'song',title:'音乐'}],
    drafts:projectWorks('3d',[project]),audio:audioWorks(tasks)});
  assert.equal(works.length,4);
  const find=(scope,type,query)=>filterWorks(works,{scope,type,query},new Set(['audio:voice']),now);
  assert.equal(find('all','3d','灯塔')[0].id,'3d:mine');
  assert.equal(find('history','audio','Seed TTS')[0].id,'audio:tts');
  const [voice]=find('starred','audio','视频翻配');
  assert.equal(statusFor(voice,now).text,'已完成');
  assert.equal(downloadable(voice,now),false);
  assert.equal(find('all','music','').length,1);
});
