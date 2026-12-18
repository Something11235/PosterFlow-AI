import React, {useRef, useState} from 'react';
import {ArrowUpRight, Blocks, CodeXml, Diamond, DoorOpen, Eraser, Flag, Gamepad2, Mountain, Music2, Paintbrush, Sparkles, Square, TriangleAlert, Trophy} from 'lucide-react';
import {checkGame,gameProject,gameModes,heroes,isBlankGame,themes,musicStyles,effectStyles} from '../../lib/spatial/game';
import {gameAudio} from '../../lib/spatial/score';
import {createPortal} from 'react-dom';
import {exampleProject} from '../../lib/spatial/demos';
import FreeView from './FreeView';
import {Options,Sheet} from './Ui';
import Studio from './Studio';
import GameView from './GameView';

const tileSet={
  '#':['地形',Mountain,'#81d6bb'],'*':['晶石',Diamond,'#ffce75'],'^':['尖刺',TriangleAlert,'#ff8c9d'],
  P:['起点',Flag,'#9fccff'],E:['出口',DoorOpen,'#ccbdff'],'.':['擦除',Eraser,'#d0daea'],
};
function GameTrial({game,notify,demo=false}) {
  const api=useRef(null);
  const [trial,setTrial]=useState(null);
  async function play(button){
    try {
      const data=demo?(await exampleProject('game',game)).project:checkGame(game);
      if(button.isConnected)setTrial(data);
    } catch(e){notify(e.message);}
  }
  const title=demo?game.title:'当前关卡';
  return <>
    <button type="button" className={demo?'pfsp-example-play':undefined} aria-label={'试玩 '+title}
      aria-haspopup="dialog" onClick={e=>play(e.currentTarget)}><Gamepad2 size={15}/>试玩</button>
    {trial && createPortal(<Sheet title={'试玩 · '+title} onClose={()=>setTrial(null)}>
      <div className="pfsp-trial">
        {trial.mode==='html'?<FreeView publicView autoRun data={trial} title={title} api={api}/>:
          <GameView publicView autoStart data={trial} api={api}/>}
      </div>
    </Sheet>,document.body)}
  </>;
}

function SoundSettings({game,change,notify}) {
  const audio=gameAudio(game);
  const set=patch=>change({...game,audio:{...audio,...patch}});
  return <section className="pfsp-sound">
    <div className="pfsp-inline">
      <h3><Music2 size={16}/>音乐与音效</h3>
      <GameTrial game={game} notify={notify}/>
    </div>
    <label className="pfsp-field">背景音乐<Options value={audio.style} label="背景音乐" values={musicStyles} onChange={style=>set({style})}/></label>
    {audio.style!=='off' && <label className="pfsp-brightness">速度
      <input aria-label="音乐速度" type="range" min="60" max="180" step="1" value={audio.bpm} onChange={e=>set({bpm:Number(e.target.value)})}/>
      <output>{audio.bpm} BPM</output></label>}
    <label className="pfsp-field">游戏音效<Options value={audio.effects} label="游戏音效" values={effectStyles} onChange={effects=>set({effects})}/></label>
    {audio.style!=='off' && <p className="pfsp-hint">{audio.melody?'使用作品中的旋律，可让 AI 修改。':'可在「AI 创作」中描述想要的旋律和节奏。'}</p>}
  </section>;
}

function GameStage({onEdit,onPrompt,busy,...props}) {
  if(props.editing || !isBlankGame(props.data))return <GameView {...props}/>;
  return <div className="pfsp-view pfsp-blank-game">
    <Gamepad2 size={56} strokeWidth={1.45} aria-hidden="true"/>
    <h2>{busy?'正在生成游戏…':'空白游戏'}</h2>
    <p>{props.locked ? (busy?'完成后就能在这里试玩。':'请在「AI 创作」中查询原任务。')
      :'描述你的游戏，让 AI 生成第一关，或自己绘制地图。'}</p>
    {!props.locked && <div className="pfsp-inline">
      <button type="button" className="pfsp-main" onClick={onPrompt}><Sparkles size={16}/>填写创作描述</button>
      <button type="button" onClick={onEdit}><Paintbrush size={16}/>手绘关卡</button>
    </div>}
  </div>;
}

function GameTools({data,change,brush,selectBrush,notify}) {
  const set=patch=>change({...data,...patch});
  const breaker=data.mode==='breaker';
  const tools=breaker ? {
    '1':['主色',Square,data.accent],'2':['青色',Square,'#71fadc'],'3':['粉色',Square,'#f477a1'],
    '4':['蓝色',Square,'#909bff'],'.':tileSet['.'],
  } : tileSet;
  function switchMode(mode) {
    if(mode===data.mode)return;
    const current=gameProject(data.mode),next=gameProject(mode,{blank:isBlankGame(data)});
    set({mode,map:next.map,seconds:data.seconds===current.seconds?next.seconds:data.seconds,
      lives:data.lives===current.lives?next.lives:data.lives});
    selectBrush(mode==='breaker'?'1':'#');
    notify('已切换玩法，可撤销恢复上一张地图。');
  }
  return <div className="pfsp-game-tools">
    <section>
      <h3><Gamepad2 size={16}/>玩法</h3>
      <div className="pfsp-segment">{Object.entries(gameModes).map(([key,name])=>
        <button type="button" key={key} aria-pressed={data.mode===key} onClick={()=>switchMode(key)}>{name}</button>)}</div>
    </section>
    <section>
      <h3><Paintbrush size={15}/>绘制地图</h3>
      <div className="pfsp-brushes">{Object.entries(tools).map(([key,[name,Icon,tint]])=>
        <button type="button" key={key} aria-pressed={brush===key} onClick={()=>selectBrush(key)}>
          <Icon size={16} color={tint} fill={Icon===Square?tint:'none'}/>{name}
        </button>)}</div>
      <p className="pfsp-hint">{breaker?'下方四行留给发球和移动。':'选择起点或出口后，点击格子即可移动它。'}切换玩法会重置地图，可撤销。</p>
    </section>
    <section>
      <h3><Blocks size={15}/>画面</h3>
      <label className="pfsp-field">主题<Options value={data.theme} values={themes} label="主题" onChange={theme=>set({theme})}/></label>
      <label className="pfsp-field">主角<Options value={data.hero} values={heroes} label="主角" onChange={hero=>set({hero})}/></label>
      <label className="pfsp-field">{breaker?'球拍与第一种砖块':'晶石颜色'}
        <input type="color" aria-label="关卡颜色" value={data.accent} onChange={e=>set({accent:e.target.value})}/></label>
    </section>
    <SoundSettings game={data} change={change} notify={notify}/>
    <section>
      <h3><Trophy size={15}/>难度</h3>
      {[['speed','速度',.6,1.6,.1,'×'],['seconds','时间',30,300,1,' s'],['lives','生命',1,9,1,'']].map(([k,name,min,max,step,suffix])=>
        <label className="pfsp-brightness" key={k}>{name}
          <input type="range" aria-label={name} min={min} max={max} step={step} value={data[k]} onChange={e=>set({[k]:Number(e.target.value)})}/>
          <output>{data[k]}{suffix}</output>
        </label>)}
    </section>
  </div>;
}

const gameExports={
  options:[
    ['html',CodeXml,'离线游戏 · HTML','含配乐与音效，双击即可离线试玩。'],
    ['godot',Blocks,'Godot 4 工程 · ZIP','含脚本、关卡数据、美术和声音资源。'],
  ],
  save:async(key,draft)=>(await import('../../lib/spatial/gameExport')).saveGame(key,draft),
  help:<><a href="https://godotengine.org/download/" target="_blank" rel="noopener noreferrer">
    从官网下载 Godot 4 <ArrowUpRight size={14}/></a>
    <p>解压 ZIP，用 Godot 导入 project.godot。按 F5 运行，在 game.json 中修改关卡。网页版试玩无需安装。</p></>,
};

export default function GameStudio(props) {
  const [tile,selectBrush]=useState('#');
  const game={View:GameStage,Tools:GameTools,GameTrial,exports:gameExports,selectBrush,
    brushFor:mode=>mode==='breaker'?('1234.'.includes(tile)?tile:'1'):('#*^PE.'.includes(tile)?tile:'#')};
  return <Studio {...props} game={game}/>;
}
