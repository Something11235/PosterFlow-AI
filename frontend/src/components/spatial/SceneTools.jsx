import React, {useState} from 'react';
import {ArrowLeft, Box, CirclePlus, Copy, Eye, EyeOff, Layers, Trash2} from 'lucide-react';
import { MATERIALS, MOTIONS, SHAPES, WORLDS, object3d, validName } from '../../lib/spatial/scene';
import {Options, Sheet, Tool} from './Ui';

const presets=['#e95745','#fcb75b','#4cb699','#6dbdfd','#9c90fb','#f9aece','#faf4de','#303855'];
const categories=[['基础形状',0,10],['曲线与轮廓',10,13],['场景模型',13]];
export function PartPicker({onPick,onClose}) {
  return <Sheet title="添加部件" onClose={onClose}>
    {categories.map(([label,left,right])=><div className="pfsp-type-group" key={label}><h3>{label}</h3>
      <div>{Object.entries(SHAPES).slice(left,right).map(([k,v])=>
        <button key={k} type="button" onClick={()=>onPick(object3d(k))}>{v}</button>)}</div>
    </div>)}
  </Sheet>;
}

function Editable({value,label,onCommit,type='text',...props}) {
  const [edit,setEdit]=useState(null);
  return <input {...props} value={edit??value} type={type} aria-label={label} onChange={e=>setEdit(e.target.value)}
    onBlur={()=>{
      if (edit!==null && edit.trim() && edit!==String(value))onCommit(type==='number'?Number(edit):edit);
      setEdit(null);
    }}
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing) return;
      if(e.key==='Enter')e.target.blur();
      if(e.key==='Escape'){e.stopPropagation();setEdit(null);}
    }}/>;
}

function Vector({title,values,onChange,step,min,max}) {
  return <div className="pfsp-vector"><span>{title}</span>
    <div>{values.map((v,i)=><label key={i}><span>{'XYZ'[i]}</span>
      <Editable label={title+' '+'XYZ'[i]} value={v} step={step} min={min} max={max} type="number"
        onCommit={n=>onChange(values.map((x,j)=>i===j?Math.max(min,Math.min(max,n)):x))}/>
    </label>)}</div>
  </div>;
}

export function Palette({color,onChange}) {
  const [live,setLive]=useState(null);
  return <div className="pfsp-palette">
    <input type="color" value={live||color} aria-label="自定义颜色" onChange={e=>setLive(e.target.value)}
      onBlur={()=>{if(live&&live!==color)onChange(live);setLive(null);}}/>
    {presets.map(hex=><button type="button" key={hex} style={{background:hex}} aria-label={'设为 '+hex}
      aria-pressed={hex===color} onClick={()=>onChange(hex)}/>)}
  </div>;
}

function Inspector({item,update,back,copy,remove}) {
  return <div className="pfsp-inspect">
    <div className="pfsp-inline"><Tool icon={ArrowLeft} onClick={back} label="返回部件列表"/>
      <Editable maxLength={36} value={item.name} label="部件名称" onCommit={name=>validName(name)&&update({name})}/>
      <Tool icon={Copy} label="复制部件" onClick={copy}/><Tool icon={Trash2} label="移除部件" onClick={remove}/>
    </div>
    <section><h3>外观</h3><Palette color={item.color} onChange={color=>update({color})}/>
      <label className="pfsp-field">材质<Options label="材质" values={MATERIALS} value={item.material} onChange={material=>update({material})}/></label>
      <label className="pfsp-field">动画<Options label="动画" values={MOTIONS} value={item.motion||'still'} onChange={motion=>update({motion})}/></label>
    </section>
    <section><h3>变换</h3>
      <Vector title="位置" min={-100} max={100} step={0.1} values={item.position} onChange={position=>update({position})}/>
      <Vector title="旋转角度" min={-360} max={360} step={5} values={item.rotation} onChange={rotation=>update({rotation})}/>
      <Vector title="缩放" min={0.01} max={40} step={0.1} values={item.scale} onChange={scale=>update({scale})}/>
    </section>
    {item.points && <section><h3>控制点</h3>{item.points.map((p,i)=><Vector key={i} title={'点 '+(i+1)}
      values={p} min={-10} max={10} step={0.05} onChange={next=>update({points:item.points.map((v,j)=>j===i?next:v)})}/>)}</section>}
  </div>;
}

export function SceneTools({data,selected,pick,update,change,duplicate,remove,add}) {
  const [light,setLight]=useState(null);
  const item=data.objects[selected];
  if(item)return <Inspector key={selected} item={item} update={patch=>update(selected,patch)} back={()=>pick(-1)} copy={duplicate} remove={remove}/>;
  return <div className="pfsp-hierarchy">
    <section><h3>环境与光线</h3>
      <div className="pfsp-moods">{Object.entries(WORLDS).map(([key,[label,dark,pale]])=>
        <button key={key} type="button" style={{background:'linear-gradient(130deg,'+dark+','+pale+')'}}
          aria-pressed={data.world===key} onClick={()=>change({...data,world:key})}>{label}</button>)}</div>
      <label className="pfsp-brightness">亮度<input type="range" min="0.25" max="2" step="0.05" value={light??data.light}
        onChange={e=>setLight(Number(e.target.value))}
        onPointerUp={e=>{change({...data,light:Number(e.target.value)});setLight(null);}}
        onBlur={()=>{if(light!==null)change({...data,light});setLight(null);}}
        onKeyUp={e=>{if(light!==null)change({...data,light:Number(e.target.value)});setLight(null);}}/>
        <output>{Math.round((light??data.light)*100)}%</output></label>
    </section>
    <section><div className="pfsp-inline"><h3><Layers size={15}/>场景部件 · {data.objects.length}</h3>
      <Tool icon={CirclePlus} label="向场景添加部件" onClick={add}/></div>
      {data.objects.map((o,i)=><div className={'pfsp-part'+(o.hidden?' is-hidden':'')} key={i}>
        <button type="button" onClick={()=>pick(i)}><Box size={15} style={{color:o.color}}/><span>{o.name}</span></button>
        <Tool icon={o.hidden?EyeOff:Eye} label={(o.hidden?'显示':'隐藏')+o.name} onClick={()=>update(i,{hidden:!o.hidden})}/>
      </div>)}
    </section>
  </div>;
}
