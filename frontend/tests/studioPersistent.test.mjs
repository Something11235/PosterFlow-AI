import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPersistentRun} from '../src/lib/persistent.js';
import {generateStudio} from '../src/lib/spatial/persistent.js';
import {blankProject} from '../src/lib/spatial/projects.js';
import {sourceProject} from '../src/lib/spatial/source.js';
import {trialObservation} from '../src/lib/spatial/trial.js';
import {bundleGame} from '../src/lib/spatial/gameFiles.js';

const pass={detail:'试跑完成'};
const billing={status:'settled',charged_credits:'0.125'};
const scene=n=>sourceProject('3d','scene.add(new THREE.Group()); // '+n);
const game=n=>({...sourceProject('game','<html><body><script src="main.js"></script></body></html>'),
  files:[{name:'main.js',content:'const x='+n+';'}]});
const success=project=>({status:'succeeded',billing,reply:JSON.stringify({title:'测试',project})});
const approved={status:'succeeded',billing,reply:JSON.stringify({approved:true})};
const interrupted={status:'failed',error_code:'AI_CHAT_TIMEOUT',checkpoint_source:'scene.add(new THREE.',billing};

function setup(t,replies,kind='3d'){
  const run=createPersistentRun({budget:1});
  const calls=[],ids=[],saved=[],following=[];
  const book={
    draft:{...blankProject(kind,true),prompt:'原目标'},
    async prepareGeneration(pending,attachments,draft,automatic){
      if(automatic)assert.equal(saved.at(-1).project,draft.project);
      ids.push(pending);
      return {...draft,pending,segments:{number:1}};
    },
    async recordCheckpoint(draft,id,checkpoint){return {...draft,checkpoint};},
    async continueGeneration(draft,pending,segments){ids.push(pending);return {...draft,pending,segments};},
    async finishGeneration(data,id,draft){
      assert.equal(draft.pending,id);
      const row={...draft,...data,id:draft.modify?draft.id:id,modify:true,pending:null,targetFile:'',checkpoint:null};
      saved.push(row);
      return row;
    }
  };
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const request=JSON.parse(body);
    calls.push(request || url);
    const answer=replies[calls.length-1];
    if(answer instanceof Error)throw answer;
    return Response.json(answer || {status:'processing'});
  });
  const options={run,book,kind,content:'原目标和附件',images:['image'],search:'answer',model:'gpt-6.3-astra',
    active:()=>true,stopped:()=>run.stopped,receiving(){},delay:async()=>{},progress(){},follow:id=>following.push(id)};
  return {run,options,calls,saved,following,ids};
}

for(const model of ['gpt-6.3-astra','claude-opus-5-6']) test(model+' uses one budget across segment recovery, a saved copy, and targeted review with the original inputs',async t=>{
  const f=setup(t,[new Error('dropped'),interrupted,success(scene(1)),success(scene(2)),approved]);
  f.options.model=model;
  f.options.book.draft.model=model;
  const trialIds=[];
  const outcome=await generateStudio(f.options,async(kind,project)=>{
    trialIds.push(project.code);
    return trialIds.length===1?{error:'ReferenceError',position:'第 7 行'}:pass;
  });
  const [post,get,resume,review,confirm]=f.calls;
  assert.ok([post,resume,review,confirm].every(c=>c.model===model));
  assert.equal(post.web_search,'answer');
  assert.equal(resume.web_search,undefined);
  assert.ok(get.endsWith(post.request_id));
  assert.deepEqual([post,resume,review,confirm].map(c=>c.request_id),f.ids);
  assert.equal(review.studio.review,undefined);
  assert.equal(confirm.studio.review,true);
  assert.deepEqual(confirm.studio.base,scene(2));
  assert.equal(confirm.persistent_budget,'0.625');
  assert.deepEqual([post,resume,review].map(c=>c.persistent_budget),['1','0.875','0.75']);
  assert.ok([post,resume,review].every(c=>c.allow_stop && c.studio.reference==='image'));
  assert.equal(resume.studio.continuation,interrupted.checkpoint_source);
  assert.equal(review.web_search,undefined);
  assert.match(review.messages[0].content,/原目标和附件[\s\S]*ReferenceError[\s\S]*第 7 行/);
  assert.deepEqual(review.studio.base,scene(1));
  assert.deepEqual(trialIds,[scene(1).code,scene(2).code]);
  assert.deepEqual(f.following,[resume.request_id,resume.request_id]);
  assert.equal(outcome.verified,true);
  assert.equal(f.run.spent,0.5);
  assert.equal(f.run.round,3);
  assert.match(outcome.info,/AI 复核通过/);
});

test('a passing game stops on approval without repeating the trial or losing the reviewed file',async t=>{
  const f=setup(t,[success(game(1)),approved],'game');
  let visits=0;
  const outcome=await generateStudio(f.options,async()=>{visits++;return pass;});
  assert.equal(visits,1);
  assert.equal(f.calls.length,2);
  assert.equal(f.calls[0].studio.review,undefined);
  assert.equal(f.calls[1].studio.review,true);
  assert.deepEqual(outcome.output.project,game(1));
  assert.equal(f.run.spent,0.25);
});

test('substantive revisions can continue past the old default until the model verifies the goal',async t=>{
  const f=setup(t,[success(scene(1)),success(scene(2)),success(scene(3)),approved]);
  const outcome=await generateStudio(f.options,async()=>pass);
  assert.equal(f.calls.length,4);
  assert.ok(f.calls.slice(1).every(request=>request.studio.review===true));
  assert.deepEqual(outcome.output.project,scene(3));
  assert.equal(outcome.verified,true);
});

test('an A-B-A cycle settles once and preserves B without rerunning A',async t=>{
  const f=setup(t,[success(scene(1)),success(scene(2)),success(scene(1))]);
  let visits=0;
  const outcome=await generateStudio(f.options,async()=>{visits++;return pass;});
  assert.equal(visits,2);
  assert.deepEqual(outcome.output.project,scene(2));
  assert.equal(f.run.spent,0.375);
  assert.match(outcome.info,/内容重复/);
});

test('game review keeps the selected file and repair mode, stopping at the first repeated failure',async t=>{
  const f=setup(t,[success(game(1)),success(game(2))],'game');
  Object.assign(f.options.book.draft,{project:game(0),modify:true,targetFile:'main.js',repair:true,repairPrompt:'修复'});
  const outcome=await generateStudio(f.options,async()=>({error:'x is not defined'}));
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.every(c=>c.studio.target_file==='main.js' && c.studio.repair));
  assert.match(outcome.info,/停止重复修改/);
  assert.equal(outcome.verified,false);
});

test('a passing first version gets a review and is protected against a regression',async t=>{
  const f=setup(t,[success(game(1)),success(game(2))],'game');
  const outcome=await generateStudio(f.options,async()=>f.run.round===1?pass:{error:'SyntaxError'});
  assert.match(f.calls[1].messages[0].content,/输入、玩法/);
  assert.equal(f.saved.length,1);
  assert.deepEqual(outcome.draft.project,game(1));
  assert.equal(outcome.result.status,'failed');
  assert.equal(f.run.spent,0.25);
});

for(const [name,answer] of [
  ['exhausted',{...success(scene(1)),billing:{...billing,charged_credits:'1'}}],
  ['unknown charge',{...success(scene(1)),billing:undefined}],
  ['account empty',{...success(scene(1)),balance_exhausted:true}],
  ['failed receipt',{...interrupted,budget_exhausted:true}],
  ['stop',success(scene(1))],
  ['timeout',success(scene(1))],
  ['stale',success(scene(1))],
  ['query',success(scene(1))],
  ['normal mode',success(scene(1))],
])test('no unwanted studio post after '+name,async t=>{
  const f=setup(t,[answer]);
  if(name==='query')f.options.book.draft.pending='original';
  if(name==='normal mode')f.options.run=null;
  if(name==='stale')f.options.book.finishGeneration=async()=>null;
  const result=await generateStudio(f.options,async()=>{
    if(name==='stop')f.run.stop();
    if(name==='timeout')return {pause:'超时'};
    return pass;
  });
  assert.equal(f.calls.length,1);
  if(name==='query')assert.ok(f.calls[0].endsWith('/original'));
  if(name==='stale')assert.equal(result.pause,'stale');
  if(name==='normal mode')assert.equal(f.calls[0].allow_stop,undefined);
  if(name==='failed receipt')assert.equal(f.ids.length,1);
});

test('diagnostics map only host-owned game filenames and separate device failures from model errors',()=>{
  const project=game(1);
  const line=bundleGame(project).html.split('\n').findIndex(row=>row.includes('const x='))+1;
  const event={event:'pf-preview-error',message:'x'.repeat(500),file:'untrusted',line,column:1};
  const observation=trialObservation(project,event);
  assert.match(observation.position,/main.js 第 1 行/);
  assert.equal(observation.error.length,240);
  assert.ok(trialObservation(project,{...event,message:'Error creating WebGL context.'}).pause);
  assert.ok(trialObservation(scene(1),{event:'pf-trial-done',canvas:true,contrast:false}).error);
  assert.equal(trialObservation(project,{event:'pf-preview-loaded'}),undefined);
});
