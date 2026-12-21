import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {zipSync,strToU8} from 'fflate';
import {checkProject,exportFile,importFile,newProject} from '../src/lib/spatial/projects.js';
import {maxGameFiles,sourceLimit,sourceProject} from '../src/lib/spatial/source.js';
import {bundleGame,changeGameFile,gameSize,splitGame,writeGameFile} from '../src/lib/spatial/gameFiles.js';
import {gameArchive,importGameSources} from '../src/lib/spatial/gameArchive.js';
import {advanceCheckpoint,checkpointOf,studioInputBytes,studioOptions} from '../src/lib/spatial/generation.js';
import {offlinePage,previewPage,restoreProject} from '../src/lib/spatial/previewPage.js';

const entry='<!doctype html><html><head><title>潮汐</title><link rel="stylesheet" href="./style.css"></head>\r\n<body>\n'+
  '<!-- <script src="ignored.js"></script> --><script src="./levels.js"></script><script src="main.js"></script>'+
  '<script>const after="main.js"</script></body></html>';
const game={...sourceProject('game',entry),files:[
  {name:'main.js',content:'// main.js\r\nstart(levels[0]);'},
  {name:'levels.js',content:'const levels=[42];'},
  {name:'style.css',content:'body{color:teal}'}
]};
const draft={...newProject('game','潮汐',game),modify:true,prompt:'改关卡',pending:'rid',targetFile:'levels.js'};
const first='<<<FILE index.html>>>\n'+entry+'\n<<<FILE levels.js>>>\nconst levels = ';

test('source references follow the entry order and errors map to original files and columns',async()=>{
  const {html,locate}=bundleGame(game);
  assert.ok(html.indexOf('const levels')<html.indexOf('start(levels'));
  assert.ok(html.includes('<style>\nbody{color:teal}\n</style>'));
  assert.ok(html.includes('<script src="ignored.js"></script>'));
  const where=(text,fragment)=>{
    const parts=text.slice(0,text.indexOf(fragment)).split(/\r?\n/);
    return [parts.length,parts.at(-1).length+1];
  };
  assert.deepEqual(locate(...where(html,'start(levels')),{file:'main.js',line:2,column:1});
  const [line,column]=where(entry,'const after');
  assert.deepEqual(locate(...where(html,'const after')),{file:'index.html',line,column});
  for(const bad of [0,-1,null,1.2,1e10])assert.equal(locate(bad,1),null);
  const page=await previewPage(game);
  assert.ok(page.includes('start(levels[0])'));
  assert.ok(!page.includes('src="main.js"'));
  assert.match(page,/connect-src 'none'/);
});

test('site demo splits without editing the original and file operations only update real references',()=>{
  const old=sourceProject('game',readFileSync(new URL('../src/lib/spatial/tide-defense.html',import.meta.url),'utf8'));
  const split=splitGame(old);
  assert.deepEqual(split.files.map(x=>x.name),['style.css','levels.js','world.js','audio.js','rules.js','render.js','main.js']);
  assert.match(split.files[1].content,/const waves=/);
  const simple=splitGame(sourceProject('game','<html><body><style>body{margin:0}</style><script>play()</script></body></html>'));
  assert.deepEqual(simple.files.map(x=>x.name),['style.css','main.js']);
  assert.match(bundleGame(split).html,/潮汐守塔/);
  assert.equal(old.files,undefined);
  const added=changeGameFile(game,null,'声音.js');
  const edited=writeGameFile(added,'声音.js','function sound(){}');
  const renamed=changeGameFile(edited,'main.js','play.js');
  assert.match(renamed.html,/src="play.js"/);
  assert.ok(renamed.html.includes('after="main.js"'));
  assert.equal(renamed.files[0].content,game.files[0].content);
  const removed=changeGameFile(renamed,'声音.js',null);
  assert.ok(!bundleGame(removed).html.includes('sound()'));
  assert.ok(!game.html.includes('play.js'));
  for(const name of ['Main.js','/etc.js','a/b.js','..\\bad.js','AUX.js','play.html','x.js?x','a..b.js',' .css','x\0.js'])
    assert.throws(()=>changeGameFile(game,null,name));
  assert.throws(()=>changeGameFile(game,'index.html','remove.js'));
  assert.throws(()=>changeGameFile(game,'levels.js','levels.css'));
});

test('reject inconsistent, unsafe and over-budget documents before preview or export',()=>{
  const badHtml=[
    entry.replace('./levels.js','https://example.org/levels.js'),entry.replace('src="./levels.js"','defer src="./levels.js"'),
    entry.replace('</body>','<script src="main.js"></script></body>'),entry.replace('main.js','missing.js'),
    entry.replace('main.js','style.css'),entry.replace('href="./style.css"','href="/style.css"'),
    entry.replace('main.js"></script>','main.js">run()</script>')
  ];
  for(const bad of [
    ...badHtml.map(html=>({...game,html})),{...game,files:null},{...game,files:[]}, {...game,prompt:'private'},
    {...game,files:[...game.files,{name:'hidden.js',content:'unused'}]},
    {...game,files:[{...game.files[0],prompt:'private'},...game.files.slice(1)]},
    writeGameFile(game,'main.js','// </ScRipT>'),writeGameFile(game,'style.css','/* </STYLE > */'),
    writeGameFile(game,'main.js','字'.repeat(sourceLimit/3)),writeGameFile(game,'style.css','\0')
  ])assert.throws(()=>checkProject('game',bad));
  assert.throws(()=>checkProject('3d',game));
});

test('the entry counts toward the file limit and UTF-8 source capacity is shared across files',async()=>{
  let full=game;
  const long='关'.repeat(61)+'.js';
  full=changeGameFile(full,null,long);
  while(full.files.length<maxGameFiles-1)full=changeGameFile(full,null,'extra-'+full.files.length+'.css');
  assert.equal(maxGameFiles,100);
  assert.equal(sourceLimit,1024*1024);
  assert.throws(()=>changeGameFile(full,null,'overflow.css'),/100/);
  const available=sourceLimit-gameSize(full);
  const data='//'+'字'.repeat(Math.floor((available-2)/3))+'x'.repeat((available-2)%3);
  full=writeGameFile(full,long,data);
  assert.equal(gameSize(full),sourceLimit);
  assert.deepEqual(await importGameSources([new File([gameArchive(full)],'max.zip')]),full);
  assert.deepEqual(importFile('game',exportFile('game',{...draft,project:full})).project,full);
  assert.deepEqual(restoreProject(offlinePage('最大工程',full,await previewPage(full)),'game'),full);
  assert.throws(()=>bundleGame(writeGameFile(full,long,data+'x')),/1 MiB/);
  assert.throws(()=>changeGameFile(game,null,'A'+long),/64/);
});

test('offline webpage, loose sources, JSON and source ZIP all preserve the exact file contents',async()=>{
  const html=offlinePage('海 & "风" <script>',game,await previewPage(game));
  assert.ok(!html.includes('<script'));
  assert.match(html,/sandbox="allow-scripts"/);
  assert.deepEqual(restoreProject(html,'game'),game);
  assert.throws(()=>restoreProject(html,'3d'));
  const json=exportFile('game',{...draft,gameEdit:{other:'private'}});
  assert.ok(!/private|改关卡|targetFile/.test(json));
  assert.deepEqual(importFile('game',json).project,game);
  const file=new File([gameArchive(game)],'潮汐.zip');
  assert.deepEqual(await importGameSources([file]),game);
  const sources=[new File([entry],'index.html'),...game.files.map(f=>new File([f.content],f.name))];
  assert.deepEqual(await importGameSources(sources),game);
  await assert.rejects(importGameSources(sources.slice(1)));
  await assert.rejects(importGameSources([...sources,new File([new Uint8Array([255])],'extra.js')]),/UTF-8/);
  await assert.rejects(importGameSources([...sources,new File(['x'],'MAIN.js')]),/重复/);
  await assert.rejects(importGameSources([new File(['broken'],'bad.zip')]));
  for(const part of ['../play.js','con.js','game.json','index.html/other.js']){
    const archive=zipSync({'index.html':strToU8(entry),[part]:strToU8('')});
    await assert.rejects(importGameSources([new File([archive],'bad.zip')]));
  }
  const huge=zipSync({'index.html':strToU8(entry),'x.js':new Uint8Array(sourceLimit)});
  await assert.rejects(importGameSources([new File([huge],'huge.zip')]),/1 MiB/);
});

test('AI requests retain file scope across checkpoints, including after the closing html tag',()=>{
  const fresh={...draft,modify:false};
  assert.deepEqual(studioOptions('game',fresh,[]),{kind:'game',format:'html',multifile:true});
  assert.deepEqual(studioOptions('game',{...fresh,demo:true},[],true),
    {kind:'game',format:'html',demo:true,multifile:true});
  const old=sourceProject('game','<html><body><script>play()</script></body></html>');
  assert.deepEqual(studioOptions('game',{...draft,project:old},[]),{kind:'game',format:'html',base:old});
  const next=advanceCheckpoint(fresh,'rid',first);
  assert.equal(studioOptions('game',next,[]).continuation,first);
  const fragment='<<<FILE levels.js>>>\nconst levels = ';
  const edit=advanceCheckpoint(draft,'rid',fragment);
  assert.deepEqual(studioOptions('game',edit,[]),{kind:'game',format:'html',multifile:true,base:game,
    target_file:'levels.js',continuation:fragment});
  for(const bad of [first,fragment+'[]\n<<<END>>>',fragment+'{}\n<<<FILE main.js>>>\n',fragment.replace('levels','main'),'<html>']){
    assert.equal(checkpointOf(draft,bad),'');
  }
  assert.equal(checkpointOf({...draft,repair:true},fragment),'');
  const legacy={...fresh,checkpoint:'<html><body>'};
  assert.equal(studioOptions('game',legacy,[]).multifile,undefined);
  const rates={image_bound:1,multifile:{input_overhead:31,repair_overhead:32,continuation_overhead:50,target_overhead:15}};
  assert.equal(studioInputBytes(rates,edit,'改',1,false),50+15+1+Buffer.byteLength('levels.js改\n当前作品数据：\n'+JSON.stringify(game)+'\n续写前缀：\n'+fragment));
});
