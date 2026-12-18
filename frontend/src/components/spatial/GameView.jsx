import React, {useEffect, useRef, useState} from 'react';
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Clock3, Diamond, Heart, Pause, PencilLine, Play, RotateCcw, Volume2, VolumeX} from 'lucide-react';
import {checkGame, gameModes, isBlankGame, paintCells} from '../../lib/spatial/game';
import {createArt, renderGame} from '../../lib/spatial/art';
import {createRun} from '../../lib/spatial/play';
import {gameHint, mountPlayer} from '../../lib/spatial/player';
import {Fullscreen, Tool} from './Ui';
import './game.css';

function BoardEditor({canvas,game,brush,locked,change}) {
  const stroke=useRef(null);
  const actions=useRef({brush,change,locked});
  useEffect(()=>{actions.current={brush,change,locked};},[brush,change,locked]);
  useEffect(()=>{
    const node=canvas.current,art=createArt(game);
    const redraw=(next,hover)=>renderGame(node,next,art,createRun(next),true,hover);
    redraw(game);
    function cell(event) {
      const box=node.getBoundingClientRect();
      const x=Math.floor((event.clientX-box.left)*20/box.width);
      const y=Math.floor((event.clientY-box.top)*12/box.height);
      return x<0||x>=20||y<0||y>=(game.mode==='breaker'?8:12)?null:y*20+x;
    }
    function move(event) {
      const to=cell(event);
      const s=stroke.current;
      if(!s){redraw(game,to);return;}
      if(s.id!==event.pointerId || to===null)return;
      s.next=paintCells(s.next,s.tool,s.from,to);
      s.from=to;redraw(s.next,to);
    }
    function start(event) {
      const from=cell(event);
      if(actions.current.locked || stroke.current || from===null || ![0,2].includes(event.button))return;
      node.setPointerCapture(event.pointerId);
      stroke.current={from,next:game,id:event.pointerId,tool:event.button===2?'.':actions.current.brush};
      move(event);
    }
    function end(event) {
      const s=stroke.current;
      if(!s || s.id!==event.pointerId)return;
      stroke.current=null;
      if(!actions.current.locked && event.type==='pointerup' && s.next!==game)actions.current.change(s.next);
      else redraw(game);
    }
    function menu(event){event.preventDefault();}
    const handlers={pointerdown:start,pointermove:move,pointerup:end,pointercancel:end,lostpointercapture:end,
      pointerleave:()=>{if(!stroke.current)redraw(game);},contextmenu:menu};
    Object.entries(handlers).forEach(([name,handler])=>node.addEventListener(name,handler));
    return ()=>{
      stroke.current=null;
      Object.entries(handlers).forEach(([name,handler])=>node.removeEventListener(name,handler));
    };
  },[canvas,game]);
  return null;
}

function HandControls({mode,player}) {
  const directions=[['left','向左',ArrowLeft],['right','向右',ArrowRight]];
  if(mode==='maze')directions.push(['up','向上',ArrowUp],['down','向下',ArrowDown]);
  else directions.push(['action',mode==='breaker'?'发球':'跳跃',ArrowUp]);
  return <div className="pfsp-pad">
    {directions.map(([id,name,Icon])=><button key={id} type="button" aria-label={name}
      onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);player.current?.press(id);}}
      onLostPointerCapture={()=>player.current?.release(id)}
      onContextMenu={e=>e.preventDefault()}><Icon size={20}/>{id==='action'?name:null}</button>)}
  </div>;
}

const phaseLabels={ready:'开始试玩',playing:'暂停',paused:'继续',lost:'重新挑战',won:'再玩一次'};

export default function GameView({data,api,editing,locked,change,notify,publicView=false,autoStart=false,brush}) {
  const wrapper=useRef(null),canvas=useRef(null),player=useRef(null);
  const mute=useRef(false);
  const [status,setStatus]=useState({phase:'ready'});
  const [testing,setTesting]=useState(false);
  const playing=status.phase==='playing';
  const drawing=editing && !testing;
  const breaker=data.mode==='breaker';
  const blank=drawing && isBlankGame(data);
  let invalid;
  try{checkGame(data);}catch(e){invalid=e.message;}
  useEffect(()=>{setTesting(false);},[editing,data]);
  useEffect(()=>{
    const node=canvas.current;
    api.current={capture(width,height){
      const out=document.createElement('canvas');
      out.width=width;out.height=height;
      renderGame(out,data,createArt(data),createRun(data));
      return out;
    }};
    if(drawing)return ()=>{api.current=null;};
    if(invalid){
      renderGame(node,data,createArt(data),createRun(data));
      return ()=>{api.current=null;};
    }
    const active=mountPlayer(node,data,next=>{
      mute.current=next.muted;
      setStatus(next);
    },mute.current);
    player.current=active;
    if(autoStart || (testing && editing))active.start();
    return ()=>{active.destroy();api.current=null;player.current=null;};
  },[api,drawing,data,invalid,testing,editing,autoStart]);
  function toggle() {
    if(invalid){notify?.(invalid);return;}
    if(drawing)setTesting(true);
    else if(playing)player.current?.pause();
    else player.current?.start();
  }
  return <div className={'pfsp-view pfsp-player'+(publicView?' pfsp-public':'')} ref={wrapper}>
    <div className="pfsp-game-top">
      <strong>{gameModes[data.mode]}</strong>
      {!drawing && !invalid && <div className="pfsp-stats" aria-label="本局进度">
        <span title="剩余生命"><Heart size={15}/>{status.lives}</span>
        <span title={breaker?'消除砖块':'收集晶石'}><Diamond size={15}/>{status.got}/{status.count}</span>
        <span title="剩余时间"><Clock3 size={15}/>{status.seconds} s</span>
      </div>}
      <Fullscreen target={wrapper}/>
    </div>
    <div className="pfsp-screen">
      <div className="pfsp-game-frame">
        <canvas width="1200" height="720" ref={canvas}
          aria-label={drawing?'关卡网格，拖动绘制，右键擦除':gameModes[data.mode]+'，'+gameHint(data.mode)}
          tabIndex={drawing||invalid?-1:0} className={drawing?'is-editing':''}/>
        {drawing && <BoardEditor canvas={canvas} game={data} brush={brush} locked={locked} change={change}/>}
        {!drawing && !invalid && ['won','lost','paused'].includes(status.phase) &&
          <div className="pfsp-ended" role="status">
            <strong>{{won:'挑战成功',lost:status.seconds?'生命耗尽':'时间到',paused:'已暂停'}[status.phase]}</strong>
            <button type="button" className="pfsp-main" onClick={toggle}><Play size={16}/>{phaseLabels[status.phase]}</button>
          </div>}
      </div>
    </div>
    <div className="pfsp-game-controls">
      <p className={invalid && !blank?'pfsp-error':''} role="status">{blank ?
        (breaker?'在上方八行绘制砖块':data.mode==='maze'?'先放置起点和出口，再画出迷宫。':'先画出地形，再放置起点和出口。') :
        invalid || (drawing ?
        (breaker?'在上方八行绘制砖块':'拖动绘制，右键擦除') :
        (playing && status.hint || gameHint(data.mode)))}</p>
      <div className="pfsp-inline">
        {editing && testing && <Tool icon={PencilLine} label="返回编辑" onClick={()=>setTesting(false)}>编辑</Tool>}
        {!drawing && !invalid && status.hasAudio && <Tool icon={status.muted?VolumeX:Volume2}
          label={status.muted?'开启声音':'静音'} title={status.muted?'开启声音 (M)':'静音 (M)'}
          onPointerDown={e=>e.preventDefault()} onClick={()=>player.current?.toggleMute()}/>}
        {!drawing && <Tool icon={RotateCcw} label="重置关卡进度" onClick={()=>player.current?.reset()}/>}
        <button type="button" className="pfsp-main" disabled={!!invalid} onPointerDown={e=>e.preventDefault()} onClick={toggle}>
          {playing && !drawing?<Pause size={15}/>:<Play size={15}/>}{drawing?'试玩关卡':phaseLabels[status.phase]}
        </button>
      </div>
    </div>
    {!drawing && !invalid && <HandControls mode={data.mode} player={player}/>}
  </div>;
}
