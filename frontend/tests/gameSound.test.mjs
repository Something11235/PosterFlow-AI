import test from 'node:test';
import assert from 'node:assert/strict';
import {gameIdeas} from '../src/lib/spatial/ideas.js';
import {gameIdeaProject,gameProject,checkGame} from '../src/lib/spatial/game.js';
import {gameAudio,renderGameAudio,GAME_SAMPLE_RATE} from '../src/lib/spatial/score.js';
import {createGameSound} from '../src/lib/spatial/sound.js';
import {newProject,exportFile,importFile} from '../src/lib/spatial/projects.js';
import {createRun,advanceRun} from '../src/lib/spatial/play.js';

const melody=[60,64,67,0,69,67,64,0,62,65,69,0,71,69,65,62];
const audio={style:'adventure',bpm:120,effects:'soft',melody};

test('demo tracks match their prompts and include music and gameplay cues',()=>{
  const melodies=new Set();
  const levels=gameIdeas.filter(idea=>idea.mode!=='html');
  assert.deepEqual(levels.map(item=>item.mode),['platform','maze','breaker']);
  for(const demo of levels){
    const {mode,audio,prompt}=demo;
    const level=checkGame(gameIdeaProject(demo));
    assert.deepEqual(level.audio,audio);
    assert.equal(level.hero,{platform:'bunny',maze:'robot',breaker:'fox'}[mode]);
    assert.ok(prompt.includes(audio.bpm+' BPM'));
    assert.ok(audio.melody.some(n=>n>0));
    melodies.add(audio.melody.join(','));
    const clips=renderGameAudio(demo);
    const cues=mode==='breaker'?['launch','bounce']:mode==='maze'?['ouch']:['jump'];
    for(const name of ['music','coin',...cues])
      assert.ok(clips[name].some(n=>Math.abs(n)>.05),demo.title+' '+name);
  }
  assert.equal(melodies.size,levels.length);
});

test('legacy games have defaults, and authored notes survive round trips',()=>{
  for(const mode of ['platform','maze','breaker']){
    const game=gameProject(mode);
    assert.ok(gameAudio(checkGame(game)).bpm>0);
    const project={...game,audio};
    const text=exportFile('game',newProject('game','旋律',project));
    assert.deepEqual(importFile('game',text).project,project);
  }
});

test('the game audio schema accepts only bounded musical data',()=>{
  const withAudio=value=>checkGame({...gameProject(),audio:value});
  for(const invalid of [null,false,{},'off',{...audio,url:'source.wav'},{...audio,bpm:59},{...audio,bpm:181},
    {...audio,bpm:80.5},{...audio,effects:'__proto__'},{...audio,style:'other'},{...audio,melody:[]},
    {...audio,melody:Array(31).fill(72)},...[true,1,47,48.4,85,'74',null].map(key=>({...audio,melody:Array(16).fill(key)}))]){
    assert.throws(()=>withAudio(invalid));
  }
  withAudio({...audio,melody:[...melody,...melody],bpm:180});
  withAudio({style:'off',bpm:60,effects:'off'});
});

test('loop timing, effect level and silence settings are deterministic',()=>{
  const render=patch=>renderGameAudio({audio:{...audio,...patch}});
  const original=render({});
  assert.equal(original.music.length,GAME_SAMPLE_RATE*16);
  assert.deepEqual(render({}),original);
  assert.notDeepEqual(render({melody:[...melody].reverse()}).music,original.music);
  assert.notDeepEqual(render({effects:'retro'}).coin,original.coin);
  for(const name of ['jump','launch','coin','bounce','ouch','lost','won','music']){
    const clip=original[name];
    assert.ok(clip.every(n=>Math.abs(n)<1));
    assert.ok(clip.some(n=>Math.abs(n)>.05));
    assert.ok(Math.abs(clip[0])+Math.abs(clip.at(-1))<.001);
  }
  for(const [style,bpm] of [['dream',60],['arcade',180],['pulse',145]]){
    const result=render({style,bpm,effects:'off'});
    assert.deepEqual(Object.keys(result),['music']);
    assert.equal(result.music.length,Math.round(GAME_SAMPLE_RATE*60*32/bpm));
  }
  assert.ok(!render({style:'off'}).music);
  assert.deepEqual(render({style:'off',effects:'off'}),{});
});

test('launch, bounce, brick and end cues follow game state without retriggering',()=>{
  const game=gameProject('breaker');
  const r=createRun(game);
  const step=(action=false)=>advanceRun(r,game,1/120,{x:0,y:0,action});
  r.phase='playing';
  assert.equal(step(true),'launch');
  assert.equal(step(),'');
  r.bx=.2;r.vx=-1;
  assert.equal(step(),'bounce');
  r.bx=4.5;r.by=1.5;
  assert.equal(step(),'coin');
  r.remaining=0;r.elapsed=game.seconds;
  assert.equal(step(),'lost');
  assert.equal(step(),'');
});

test('no Web Audio support still permits a complete game lifecycle',()=>{
  const sound=createGameSound(gameProject());
  assert.equal(sound.start(),false);
  sound.cue('jump');
  sound.pause();
  sound.reset();
  sound.destroy();
});
