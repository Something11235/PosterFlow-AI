import React, {useRef, useState} from "react";
import {ArrowUpLeft, Check, ChevronLeft, ChevronRight, Expand, Feather, Images, X} from "lucide-react";
import {exampleDraft, PROMPT_CHARACTER_LIMIT} from "../../lib/imageInspiration";
import arc from "./examples/arc.webp";
import arcThumb from "./examples/arc-sm.webp";
import island from "./examples/island.webp";
import islandThumb from "./examples/island-sm.webp";
import bloom from "./examples/bloom.webp";
import bloomThumb from "./examples/bloom-sm.webp";
import amber from "./examples/amber.webp";
import amberThumb from "./examples/amber-sm.webp";
import "./inspiration.css";

const examples = [
  {
    title:"极光之环", category:"幻想风景", image:arc, thumb:arcThumb, position:"68% 12%",
    alt:"极光掠过雪山，一位旅行者站在湖边的透明玻璃环下",
    prompt:"蓝调时刻的冰川湖，雪山和极光映在湖面。巨大的莫比乌斯玻璃环悬在画面右侧，边缘折射出青紫和微橙的光，环下站着一位穿橙色外套的旅行者。电影感远景，左侧留白。",
    edit:"保留原图主体和轮廓，把背景换成暮色中的冰川湖与雪山。青紫色极光从天空掠过，在主体边缘形成微妙的冷光，湖面保留自然倒影。",
  },
  {
    title:"琥珀时刻", category:"产品摄影", image:amber, thumb:amberThumb, position:"63% 12%",
    alt:"夕阳照亮黑色岩石上的琥珀色香水与飞溅的水珠",
    prompt:"一瓶琥珀色香水立在深色火山岩上，棱纹透明瓶身，黑色球形瓶盖。夕阳穿过玻璃，在水面折出金色光斑，右侧溅起一道弧形水花。低机位商业静物摄影，深棕背景，无字无标。",
    edit:"保持产品形状、材质和原有文字不变，将产品置于湿润的深色岩石上。背景虚化，以琥珀色侧逆光勾勒轮廓，让飞溅的水珠映出金色高光。",
  },
  {
    title:"海岸慢车", category:"手绘插画", image:island, thumb:islandThumb, position:"65% 46%",
    alt:"明黄小火车驶过海边石拱桥，不远处是白墙红瓦的小镇",
    prompt:"夏日海湾，黄色小火车驶过石拱桥，远处是白墙红瓦的小镇与红白灯塔。松枝和几朵橙红色花朵框住前景，蓝绿色海面漂着一叶白帆。水粉手绘插画，保留纸纹和明亮厚涂笔触。",
    edit:"保持主体位置和画面透视，改成明快的夏日水粉插画。用海蓝、松石绿和暖橙铺出大色块，保留纸张纹理和手绘笔触，远景轻盈柔和。",
  },
  {
    title:"绯色侧影", category:"时尚人像", image:bloom, thumb:bloomThumb, position:"64% 24%",
    alt:"身着黑色高领的女子微微侧身，发间一朵红花，薄纱围绕脸庞",
    prompt:"一位成年东亚女性的侧面肖像，黑色褶裥高领，发间一朵朱红色小花。她闭目微仰，前景红色薄纱随风扬起，侧光勾勒下颌线。深酒红背景，85mm 镜头，保留自然的肌肤质感。",
    edit:"保留原图人物的五官、发型和神态，换成深酒红色的摄影棚背景。红色薄纱从画面边缘拂过，柔和侧光描出脸部轮廓，保留真实肤质。",
  },
];

export default function Inspiration({mode, prompt, apply, preparing}) {
  const [index, select] = useState(0);
  const viewer = useRef(null);
  const item = examples[index];
  const idea = mode === "iterative" ? item.edit : item.prompt;
  const {filled, exceeds, next} = exampleDraft(prompt, idea);
  const move = step => select(previous => (previous + step + examples.length) % examples.length);
  const stepper = <div className="iw-stepper">
    <button type="button" aria-label="上一张示例" onClick={()=>move(-1)}><ChevronLeft size={18}/></button>
    <span aria-hidden="true">0{index+1} / 0{examples.length}</span>
    <button type="button" aria-label="下一张示例" onClick={()=>move(1)}><ChevronRight size={18}/></button>
  </div>;
  return <div className="iw-inspiration" role="region" aria-label="灵感示例">
    <div className="iw-feature">
      <img key={item.thumb} src={item.image} srcSet={item.thumb+" 480w, "+item.image+" 1774w"}
        sizes="(max-width: 1023px) 100vw, (max-width: 1360px) 55vw, 65vw"
        style={{objectPosition:item.position,backgroundImage:"url("+item.thumb+")"}} alt={item.alt} decoding="async" />
      <button type="button" className="iw-zoom" aria-label="放大示例图" onClick={()=>viewer.current.showModal()}><Expand size={17}/></button>
      <div className="iw-caption" aria-live="polite" aria-atomic="true">
        <span><Images size={15}/> 灵感示例 <i/> {item.category}</span>
        <h2>{item.title}</h2>
      </div>
      {stepper}
    </div>
    <div className="iw-example-body">
      <div className="iw-example-tools">
        <h3><Feather size={16}/>{mode === "iterative" ? "修改提示词示例" : "示例提示词"}</h3>
        <button type="button" className="iw-apply" disabled={preparing||filled||exceeds} onClick={()=>apply(next)}>
          {filled ? <><Check size={16}/>已填入</> : <><ArrowUpLeft size={16}/>{prompt.trim() ? "追加提示词" : "填入提示词"}</>}
        </button>
      </div>
      {exceeds && <p role="status">追加后超过 {PROMPT_CHARACTER_LIMIT} 字，请先精简原文。</p>}
      <p>{idea}</p>
    </div>
    <div className="iw-examples" role="group" aria-label="选择示例风格">
      {examples.map(({title,category,thumb,position},i)=><button type="button" key={title} aria-pressed={index===i}
        onClick={()=>select(i)} aria-label={category+" · "+title}>
        <img loading="lazy" decoding="async" alt="" src={thumb} style={{objectPosition:position}}/>
        <span>{category}</span>
        {i===index&&<i><Check size={12} strokeWidth={3}/></i>}
      </button>)}
    </div>
    <dialog ref={viewer} className="iw-viewer" aria-label="示例图预览" onKeyDown={e=>{
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();move(e.key==="ArrowLeft"?-1:1);}
    }} onClick={e=>{if(e.target===e.currentTarget)viewer.current.close();}}>
      <div>
        <button type="button" aria-label="关闭示例图" onClick={()=>viewer.current.close()}><X size={18}/></button>
        <img src={item.image} alt={item.alt} loading="lazy"/>
        {stepper}
      </div>
    </dialog>
  </div>;
}
