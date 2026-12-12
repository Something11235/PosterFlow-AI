import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import useCanvasAssetUrl from '../src/components/useCanvasAssetUrl.js';
import {appendFilmSources, filmTimeline, getCanvasFilm, moveFilmClip, removeFilmClip, parseFilmSrt, setFilmClip, setFilmTrack, storyboardFilmSources} from '../src/lib/canvasFilm.js';
import {bindProjectLibraryAsset, getProjectLibrary, libraryShotUsage, saveProjectLibraryImage, setProjectLibraryPrimary} from '../src/lib/canvasProjectLibrary.js';
import {addStoryboardShots} from '../src/lib/creationCanvasStoryboard.js';

const media = (id,kind='video',durationMs=5000) => ({id,title:id,assetId:id,kind,durationMs});

test('opening an empty film or removing its last clip renders without a media URL',()=>{
  function Preview({project}) {
    const [picked]=getCanvasFilm(project).clips;
    const url=useCanvasAssetUrl('guest','project',picked?.source.assetId);
    return createElement('span',null,url||'empty');
  }
  const project=appendFilmSources({nodes:[],edges:[]},[media('clip')]);
  const cleared=removeFilmClip(project,project.film.clips[0].id);
  for (const current of [{},cleared]) {
    assert.equal(renderToStaticMarkup(createElement(Preview,{project:current})),'<span>empty</span>');
  }
});

test('the film keeps the original ordered media and supports one-shot replacement and precise trimming',()=>{
  let project=addStoryboardShots({nodes:[],edges:[]},Array.from({length:6},(_,i)=>({title:'镜头 '+(i+1)})));
  const shots=project.storyboard.shots;
  project={...project,nodes:project.nodes.map(node=>node.type==='video'?{...node,run:{status:'completed',assetId:node.id}}:node)};
  const selected=storyboardFilmSources(project,shots.map(shot=>shot.id).reverse());
  assert.deepEqual(selected.map(source=>source.shotId),shots.map(shot=>shot.id));
  project=appendFilmSources(project,selected.map(source=>({...source,durationMs:5000})));
  project=appendFilmSources(project,selected.map(source=>({...source,durationMs:5000})));
  const first=getCanvasFilm(project);
  assert.equal(first.clips.length,6);
  assert.equal(filmTimeline(first).durationMs,30000);
  project=moveFilmClip(project,first.clips[0].id,first.clips[1].id);
  assert.equal(getCanvasFilm(project).clips[0].id,first.clips[1].id);
  project=setFilmClip(project,first.clips[2].id,{source:media('replacement')});
  project=setFilmClip(project,first.clips[2].id,{startMs:250,endMs:5000});
  assert.equal(filmTimeline(getCanvasFilm(project)).durationMs,29750);
  assert.equal(getCanvasFilm(project).clips[2].source.shotId,shots[2].id);
  assert.equal(getCanvasFilm(project).clips[2].source.assetId,'replacement');
  assert.throws(()=>setFilmClip(project,first.clips[2].id,{startMs:6000}),/裁剪范围/);
});

test('film tracks preserve separate gains and subtitle timestamps',()=>{
  let project={nodes:[],edges:[]};
  project=setFilmTrack(project,'voice',{source:media('voice','audio'),gain:80,offsetMs:350});
  project=setFilmTrack(project,'music',{source:media('music','audio')});
  project=setFilmTrack(project,'captions',{source:media('captions','subtitle')});
  const film=getCanvasFilm(project);
  assert.equal(film.voice.gain,80);
  assert.equal(film.music.gain,30);
  assert.equal(film.captions.source.assetId,'captions');
  assert.deepEqual(parseFilmSrt('1\r\n00:00:01,100 --> 00:00:02,000\r\n<i>对白</i>',350),[
    {startMs:1450,endMs:2350,text:'对白'},
  ]);
});

test('project asset versions change only explicitly selected references and retain delivered runs',()=>{
  let project=addStoryboardShots({nodes:[],edges:[]},[{title:'一'},{title:'二'}]);
  const [first,second]=project.storyboard.shots;
  const done={status:'completed',assetId:'delivered',requestId:crypto.randomUUID()};
  project={...project,nodes:project.nodes.map(node=>node.id===first.imageNodeId?{...node,run:done}:node)};
  project=saveProjectLibraryImage(project,'photo-a',{name:'主角',category:'character',filename:'a.png'});
  const [entry]=getProjectLibrary(project),a=entry.primaryId;
  project=bindProjectLibraryAsset(project,entry.id,a,[first.id,second.id],'image',{});
  project=saveProjectLibraryImage(project,'photo-b',{id:entry.id,name:'主角',category:'character',filename:'b.png'});
  const b=getProjectLibrary(project)[0].versions.at(-1).id;
  project=setProjectLibraryPrimary(project,entry.id,b);
  assert.deepEqual(libraryShotUsage(project,entry.id).map(item=>item.versionId),[a,a]);
  project=bindProjectLibraryAsset(project,entry.id,b,[first.id],'image',{});
  assert.deepEqual(libraryShotUsage(project,entry.id).map(item=>item.versionId),[b,a]);
  assert.equal(project.nodes.find(node=>node.id===first.imageNodeId).run,done);
});
