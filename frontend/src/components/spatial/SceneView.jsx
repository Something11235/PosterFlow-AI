import React, {useEffect, useRef, useState} from 'react';
import {Axis3D, Box, BoxSelect, ChevronDown, Focus, Grid2x2, Minus, Move3D, Orbit, Pause, Play, Plus, Rotate3D, Scaling, View, Waypoints} from 'lucide-react';
import {Fullscreen, Tool} from './Ui';

const modes=[
  ['orbit','环绕',Orbit],['translate','移动',Move3D],['rotate','旋转',Rotate3D],['scale','缩放',Scaling],
];
const views={orbit:'立体视图',front:'正视图',side:'右视图',top:'俯视图'};
const noop=()=>{};

export default function SceneView({data,api,pick=noop,update=noop,selected=-1,fitKey=0,add,locked=false,publicView=false,cover}) {
  const wrapper=useRef(null), canvas=useRef(null);
  const [mode,setMode]=useState('orbit');
  const [axis,setAxis]=useState('orbit');
  const [grid,setGrid]=useState(false);
  const [wire,setWire]=useState(false);
  const [auto,setAuto]=useState(false);
  const [zoom,setZoom]=useState(100);
  const [version,setVersion]=useState(0);
  const [ready,setReady]=useState(false);
  const [failed,setFailed]=useState(false);
  const [playing,setPlaying]=useState(publicView && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const animated=data.objects.some(p=>!p.hidden && p.motion && p.motion!=='still');
  const controls=useRef({});
  useEffect(()=>{controls.current={pick,update,locked,publicView};});
  useEffect(()=>{
    let live=true;
    let stage;
    function fail(){if(live){setFailed(true);setReady(false);api.current=null;}}
    import('../../lib/spatial/stage').then(({createStage})=>{
      if(!live) return;
      stage=createStage(canvas.current,{
        onSelect:i=>{
          const current=controls.current;
          if (!current.publicView && !current.locked) {setPlaying(false);current.pick(i);}
        },
        onChange:(i,patch)=>controls.current.update(i,patch),
        onView:z=>{if(live)setZoom(z);},
        onError:fail,
      });
      api.current=stage;
      setReady(true);
    }).catch(fail);
    return ()=>{live=false;api.current=null;stage?.dispose();};
  },[api,version]);
  useEffect(()=>{
    if(!ready) return;
    try {api.current?.redraw(data);}
    catch {setFailed(true);setReady(false);api.current=null;}
  },[ready,data,api]);
  useEffect(()=>{
    if(ready) {
      api.current?.fit('orbit');
      setAxis('orbit');
      if(!publicView)setPlaying(false);
    }
  },[api,ready,fitKey,publicView]);
  useEffect(()=>{
    if(!ready) return;
    api.current?.grid(grid);
    api.current?.wire(wire);
    api.current?.rotate(auto);
  },[grid,wire,auto,api,ready]);
  useEffect(()=>{
    if(!ready) return;
    api.current?.motion(playing && animated);
    api.current?.focus(playing && animated || locked ? -1:selected,mode);
  },[api,ready,locked,selected,mode,animated,playing]);
  function frame(view){
    setAxis(view);
    api.current?.fit(view);
    setAuto(false);
  }
  return <div className={'pfsp-view pfsp-scene'+(publicView?' pfsp-public':'')} ref={wrapper}>
    <canvas ref={canvas} key={version} aria-label="三维场景，拖动旋转视角，滚轮缩放"/>
    {failed && <div className="pfsp-fallback" role="alert">{cover&&<img src={cover} alt="作品封面"/>}
      <span>无法启动 3D 预览，请检查浏览器的硬件加速和 WebGL 2 支持。</span>
      <button type="button" onClick={()=>{setFailed(false);setVersion(v=>v+1);}}>重新加载</button>
    </div>}
    {!ready && !failed && <div className="pfsp-loading" role="status">正在搭建场景…</div>}
    {ready && <>
      <div className="pfsp-toolgroup pfsp-upper-left">
        <label className="pfsp-angle"><Box size={16}/>{views[axis]}<ChevronDown size={13}/>
          <select value={axis} aria-label="切换视图" onChange={e=>frame(e.target.value)}>
            {Object.entries(views).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {!publicView && <><b/><Tool icon={Grid2x2} label="地面网格" active={grid} onClick={()=>setGrid(!grid)}/>
          <Tool icon={BoxSelect} label="线框视图" active={wire} onClick={()=>setWire(!wire)}/></>}
      </div>
      <div className="pfsp-toolgroup pfsp-upper-right">
        {animated && <Tool icon={playing?Pause:Play} label={playing?'暂停动画':'播放动画'} active={playing} onClick={()=>setPlaying(!playing)}/>}
        <Tool icon={View} label="自动环绕" active={auto} onClick={()=>setAuto(!auto)}/>
        <Tool icon={Focus} label="适应画面" onClick={()=>frame('orbit')}/>
        <Fullscreen target={wrapper}/>
      </div>
      {!publicView && !data.objects.some(o=>!o.hidden) &&
        <div className="pfsp-empty-overlay"><Waypoints size={32}/><span>从添加部件或输入描述开始</span></div>}
      {add && <div className="pfsp-toolgroup pfsp-dock">
        <Tool icon={Plus} label="添加部件" disabled={locked} onClick={add}><span>添加部件</span></Tool><b/>
        {modes.map(([value,label,icon])=><Tool key={value} label={label} icon={icon} active={mode===value} disabled={locked}
          onClick={()=>{setAuto(false);setPlaying(false);setMode(value);}}><span>{label}</span></Tool>)}
      </div>}
      <div className="pfsp-toolgroup pfsp-zoom"><Tool label="缩小" icon={Minus} onClick={()=>api.current?.zoom(1/1.2)}/>
        <button title="还原视角" type="button" onClick={()=>frame('orbit')}>{zoom}%</button>
        <Tool label="放大" icon={Plus} onClick={()=>api.current?.zoom(1.2)}/></div>
      {!publicView && <div className="pfsp-overlay-info"><Axis3D size={17}/>{mode!=='orbit' && selected<0 ? '点击要调整的部件':data.objects.length+' 个部件'}</div>}
    </>}
  </div>;
}
