import {createGameSound} from './sound.js';
import {createRun, advanceRun} from './play.js';
import {createArt, renderGame} from './art.js';

export function gameHint(mode) {
  if(typeof matchMedia==='function' && matchMedia('(pointer:coarse)').matches){
    if(mode==='maze') return '按方向键移动，集齐晶石后到达出口';
    if(mode==='breaker') return '拖动球拍，点发球，消除所有砖块';
    return '按左右键移动，连点跳跃可二段跳，集齐晶石后到达出口';
  }
  if(mode==='maze') return '方向键移动，收集所有晶石后到达出口';
  if(mode==='breaker') return '移动鼠标或按左右键，空格发球，消除所有砖块';
  return '左右键移动，空格二段跳，集齐晶石后到达出口';
}

// Only the focused canvas captures keys. Nothing runs while the preview is idle.
export function mountPlayer(canvas,game,onStatus,initialMute=false) {
  const sound=createGameSound(game);
  let muted=initialMute;
  const art=createArt(game);
  let run=createRun(game),frame=0,previous=0,last='';
  const held=new Set();
  const keys={x:0,y:0,action:false,pointer:null};
  const bindings={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down',
    KeyA:'left',KeyD:'right',KeyW:'up',KeyS:'down',Space:'action'};
  function report(){
    const status={phase:run.phase,muted,hasAudio:sound.available,lives:run.lives,seconds:Math.ceil(run.remaining),got:run.got,count:run.count,
      hint:run.feedback>0?'还差 '+(run.count-run.got)+' 颗晶石':game.mode==='breaker' && !run.vy?'点按画面或按空格发球':''};
    const key=JSON.stringify(status);
    if(last!==key){last=key;onStatus(status);}
  }
  function clear(){
    held.clear();keys.action=false;keys.pointer=null;
    cancelAnimationFrame(frame);frame=0;
  }
  function tick(time) {
    keys.x=Number(held.has('right'))-Number(held.has('left'));
    keys.y=Number(held.has('down'))-Number(held.has('up'));
    const cue=advanceRun(run,game,(time-previous)/1000,keys);
    if(!muted && cue)sound.cue(cue);
    previous=time;
    renderGame(canvas,game,art,run);
    report();
    if(run.phase==='playing')frame=requestAnimationFrame(tick);
    else clear();
  }
  function pause() {
    clear();sound.pause();
    if(run.phase==='playing'){run.phase='paused';report();}
  }
  function reset(){
    clear();sound.reset();
    run=createRun(game);
    renderGame(canvas,game,art,run);
    report();
  }
  function start() {
    if(run.phase==='playing')return;
    if(run.phase!=='paused')reset();
    run.phase='playing';
    if(!muted)sound.start();
    previous=performance.now();
    canvas.focus({preventScroll:true});
    frame=requestAnimationFrame(tick);
    report();
  }
  function toggleMute(){
    muted=!muted;
    if(muted)sound.reset();
    else if(run.phase==='playing')sound.start();
    report();
  }
  function press(action){
    if(run.phase!=='playing')start();
    if(action==='action' || (action==='up' && game.mode==='platform'))keys.action=true;
    if(action==='left'||action==='right')keys.pointer=null;
    held.add(action);
  }
  function release(action){held.delete(action);}
  function keyDown(event) {
    if(event.ctrlKey || event.metaKey || event.altKey)return;
    if(event.code==='KeyM' && sound.available){
      if(!event.repeat)toggleMute();
      return;
    }
    if(event.code==='Escape'||event.code==='KeyP'){
      if(!event.repeat && run.phase==='playing')pause();
      else if(!event.repeat && event.code==='KeyP')start();
      return;
    }
    if(!Object.hasOwn(bindings,event.code))return;
    event.preventDefault();
    if(!event.repeat)press(bindings[event.code]);
  }
  function keyUp(event){release(bindings[event.code]);}
  function pointerMove(event){
    if(game.mode!=='breaker' || run.phase!=='playing')return;
    const rect=canvas.getBoundingClientRect();
    keys.pointer=(event.clientX-rect.left)*20/rect.width;
  }
  function pointerDown(event) {
    if(event.button!==0)return;
    if(run.phase!=='playing'){start();return;}
    pointerMove(event);
    if(game.mode!=='maze')keys.action=true;
    canvas.focus({preventScroll:true});
  }
  function visibility(){if(document.hidden)pause();}
  const listeners=[
    [canvas,'keydown',keyDown],[canvas,'keyup',keyUp],[canvas,'pointerdown',pointerDown],
    [canvas,'pointermove',pointerMove],[window,'blur',pause],[document,'visibilitychange',visibility],
    [canvas,'blur',pause],
  ];
  listeners.forEach(([target,type,fn])=>target.addEventListener(type,fn));
  reset();
  return {reset,pause,start,press,release,toggleMute,destroy(){
    clear();sound.destroy();
    listeners.forEach(([target,type,fn])=>target.removeEventListener(type,fn));
  }};
}
