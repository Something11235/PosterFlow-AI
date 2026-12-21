import assert from 'node:assert/strict';
import test from 'node:test';
import {readSketch} from '../src/lib/spatial/liveSketch.js';
import {object3d} from '../src/lib/spatial/scene.js';

test('incomplete preview marks wait for a literal color and dimensions, and outrank guessed shapes',()=>{
  const source='// @preview box -1 0 3 4 .7 6 #77ffaa 栈桥\nnew THREE.BoxGeometry(1, 2, 3);\n'+
    '// @preview sphere 2 4 -3 .5 1 2 #8811';
  const a=readSketch('3d',source);
  assert.equal(a.parts.length,1);
  assert.deepEqual(a.parts[0],{kind:'box',color:'#77ffaa',name:'栈桥',position:[-1,0,3],scale:[4,.7,6]});
  const b=readSketch('3d',source+'cc 太阳');
  assert.equal(b.parts[1].name,'太阳');
  assert.deepEqual(a.parts[0],b.parts[0]);
});

test('a multifile game extracts safe filenames, device independent coordinates and escaped patch replacements',()=>{
  const source='<<<FILE index.html>>>\n<!-- @preview circle 180 20 35 35 #8822ff 灯 -->\n'+
    '<<<FILE main.js>>>\n// @preview rect 320 110 400 60 #ff9988 平台\n<<<FILE ../unsafe.js>>>\n';
  const sketch=readSketch('game',source);
  assert.equal(sketch.name,'main.js');
  assert.equal(sketch.fileCount,2);
  assert.deepEqual(sketch.parts.map(p=>p.name),['灯','平台']);
  assert.deepEqual(sketch.parts[1].position,[320,110]);
  const edits=JSON.stringify({edits:[{file:'engine.js',before:source,after:'const tag = "A";\n// @preview triangle 100 240 30 50 #ffff00 新的\n'},
    {new:'// @preview line 40 20 60 5 #123456 线\nfunction draw() {'}]});
  const patch=readSketch('game',edits.slice(0,-9));
  assert.equal(patch.name,'engine.js');
  assert.deepEqual(patch.parts.map(p=>p.name),['新的','线']);
  assert.equal(patch.lines[0],'const tag = "A";');
});

test('unannotated literal calls project geometry and native canvas coordinates, without evaluating expressions',()=>{
  const scene=readSketch('3d','const a=new THREE.Mesh(new THREE.SphereGeometry(2,48,24),new THREE.MeshStandardMaterial({color:0xff2255}));a.position.set(1,.2,-1);new THREE.BoxGeometry(unknown, 1, 2);');
  assert.deepEqual(scene.parts,[{kind:'sphere',position:[1,.2,-1],scale:[4,4,4],color:'#ff2255',name:'球体'}]);
  const game=readSketch('game','<canvas width="480" height=270></canvas>\nc.fillStyle="#fed";c.fillRect(12,5,10,20);c.arc(20,25,5,0,Math.PI*2);c.fillRect(1+x,2,3,4);');
  assert.deepEqual(game.parts.map(p=>[p.position,p.scale,p.color]),[[[34,30],[20,40],'#ffeedd'],[[40,50],[20,20],'#ffeedd']]);
});

test('structured demo streams accept only complete parts, copy overrides and complete map rows',()=>{
  const base={objects:[object3d('cabin','#112233'),object3d('pine','#556677')]};
  const data='{"objects":[0,{"copy":1,"color":"#ffeabc"},["sphere","球体 ] [","#112233",[2,0,0],2,90],["box","半';
  const sketch=readSketch('3d',data,base);
  assert.deepEqual(sketch.parts.map(o=>o.kind),['cabin','pine','sphere']);
  assert.equal(sketch.parts[1].color,'#ffeabc');
  assert.equal(base.objects[1].color,'#556677');
  assert.deepEqual(sketch.parts[2].rotation,[0,90,0]);
  const map=readSketch('game','{"mode":"maze","hero":"robot","map":["####################","#P...#....');
  assert.equal(map.board.mode,'maze');
  assert.equal(map.board.hero,'robot');
  assert.deepEqual(map.board.map,['####################']);
});

test('limits geometry, files, title text, color channels and code excerpts for untrusted streams',()=>{
  const marks=['box 0 0 0 1 1 -2 #abcdef','box 1e30 0 0 1 1 1 #ffffff','box 0 0 0 1 1 1 url(https://invalid)',
    '__proto__ 1 2 3 1 2 3 #abcdef','sphere NaN 2 3 1 2 3 #123456','rect 1 2 3 4 #112233'];
  assert.deepEqual(readSketch('3d',marks.map(m=>'// @preview '+m).join('\n')).parts,[]);
  assert.deepEqual(readSketch('game','// @preview plane 0 0 1 1 #ffffff').parts,[]);
  const many=readSketch('game',Array.from({length:220},(_,i)=>'<<<FILE file'+i+'.js>>>\n// @preview rect 10 20 100 200 #123456 '+'名'.repeat(80)).join('\n')+'\n'+'x'.repeat(8000));
  assert.equal(many.parts.length,48);
  assert.equal(many.parts[0].name.length,32);
  assert.equal(many.fileCount,100);
  assert.equal(many.lines.length,7);
  assert.ok(many.lines.every(line=>line.length<=112));
  assert.equal(readSketch('3d','').lines.length,0);
});

test('titles come from the actual project and a flat plane receives only a minimal visible thickness',()=>{
  assert.equal(readSketch('game','<title>月光渡口</title>').title,'月光渡口');
  assert.equal(readSketch('3d','// 标题：<img>').title,'');
  const three=readSketch('3d','// 标题：灯塔\n// @preview plane 0 0 0 8 0 8 #007799 水面');
  assert.equal(three.title,'灯塔');
  assert.deepEqual(three.parts[0].scale,[8,.01,8]);
  assert.equal(readSketch('game','// @preview rect 3000 3000 400 400 #feeeea').parts.length,0);
});
