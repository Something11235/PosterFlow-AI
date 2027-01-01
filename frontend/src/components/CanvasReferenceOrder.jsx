import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowLeftRight, ArrowDown, ArrowUp, Check, Film, ImagePlus, Plus, Unplug, X } from "lucide-react";
import { sourceStatus } from "../lib/canvasReferenceOrder.js";
import useCanvasNodeMedia from "./useCanvasNodeMedia";
import "./canvasReferenceOrder.css";

function Picture({node, owner, projectId}) {
  const src = useCanvasNodeMedia(owner,projectId,node);
  return src ? <img src={src} alt={node.filename || node.title} draggable={false}/> : <ImagePlus size={16}/>;
}

// Distinguish two blank nodes even if the user has not named them yet.
function sourceName(node, nodes) {
  const name = node.filename || node.title;
  const group = nodes.filter(n => (n.filename || n.title) === name);
  if (group.length < 2) return name;
  const i = group.findIndex(n => n.id === node.id);
  return name + " #" + (i+1);
}

function Thumb({item, scope}) {
  const {node, type} = item;
  if (!node) return <Plus size={18}/>;
  const waiting = sourceStatus(node, scope.frameStatus);
  if (waiting) return <span className="cc-ref-wait">{waiting}</span>;
  if (type === "image") return <Picture node={node} owner={scope.owner} projectId={scope.projectId}/>;
  return <><Film size={16}/><span>{node.filename || node.title}</span></>;
}

export function ReferenceStrip({target, layout, scope, onOpen, onChange, onHighlight, connecting, onAssign}) {
  const {slots, pair, items} = layout;
  const visible = slots.slice(0,slots.length > 3 ? 2 : 3);
  function tile(item) {
    const {node, type, label, ordinal} = item;
    const index = ordinal-1;
    const emptyTail = !node && index === 1 && !items.length;
    const description = emptyTail ? "请先选择首帧" : node ? sourceName(node, scope.nodes) : "添加图片";
    return <button key={label} type="button" className={"cc-ref-tile"+(!node?" is-empty":"")}
      data-reference-port={type === "image" ? target : undefined} data-order={index}
      aria-label={label+"，"+description} title={description} disabled={emptyTail}
      onMouseEnter={() => onHighlight(node?.id)} onMouseLeave={() => onHighlight(null)}
      onFocus={() => onHighlight(node?.id)} onBlur={() => onHighlight(null)}
      onClick={() => {
        onHighlight(null);
        if (connecting && type === "image") onAssign(target,index);
        else onOpen(type === "image" && (pair || !node) ? index : null);
      }}>
      <Thumb item={item} scope={scope}/><b>{label}</b>
    </button>;
  }
  return <div className={"cc-ref-strip"+(pair?" is-pair":"")}>
    {pair ? <>{tile(slots[0])}<button type="button" className="cc-ref-swap" title="交换首尾帧" aria-label="交换首尾帧"
      disabled={items.length !== 2} onClick={() => onChange({action:"move", index:0, to:1})}><ArrowLeftRight size={15}/></button>{tile(slots[1])}</> :
      <>{visible.map(tile)}{slots.length > visible.length && <button type="button" className="cc-ref-extra" onClick={() => onOpen(null)}
        aria-label={"查看全部 "+items.length+" 份素材"}>+{slots.length-visible.length}</button>}</>}
  </div>;
}

export function ReferenceDialog({target, layout, scope, initial, onClose, onChange}) {
  const dialog = useRef(null), file = useRef(null);
  const [pick, setPick] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragged,setDragged] = useState(null);
  const {items,slots,pair,counts,maxImages,canPair,canReference,mode} = layout;
  const choosing = pick != null;
  const selected = slots.find(s => s.type === "image" && s.ordinal === pick+1);
  const name = selected?.label || "图 "+(pick+1);
  const images = scope.nodes.filter(n => n.id !== target.id && (n.type === "image" || n.type === "frame" ||
    n.type === "reference" && (!n.assetKind || n.assetKind === "image")));
  const changePick = value => { setPick(value); setError(""); };
  const apply = async (change, upload) => {
    if (busy) return;
    setBusy(true); setError("");
    try { await onChange({...change,stamp:layout.stamp},upload); changePick(null); }
    catch (e) { setError(e.message || "无法调整素材，请重试。"); }
    finally { setBusy(false); }
  };
  useLayoutEffect(() => {
    const el = dialog.current;
    el.showModal();
    return () => el.close();
  },[]);
  const move = (type,index,to) => apply({action:"move",type,index,to});
  return <dialog ref={dialog} className="cc-refs-dialog" aria-labelledby="cc-ref-heading" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <header>
      {choosing && <button type="button" aria-label="返回素材顺序" onClick={()=>changePick(null)} disabled={busy}><ArrowLeft size={17}/></button>}
      <h2 id="cc-ref-heading">{choosing?"选择"+name:pair?"首尾帧":"素材顺序"}</h2>
      <button type="button" aria-label="关闭素材设置" disabled={busy} onClick={onClose}><X size={18}/></button>
    </header>
    <div className="cc-refs-body">
      {choosing ? <>
        <input ref={file} type="file" hidden accept="image/*" onChange={e => {
          const value = e.target.files?.[0]; e.target.value="";
          if (value) void apply({action:"assign",index:pick}, value);
        }}/>
        <button className="cc-refs-add" disabled={busy} onClick={()=>file.current?.click()}><ImagePlus size={17}/>上传图片</button>
        <p>也可以选择画布上的图片。尚未生成的图片会先占位。</p>
        {images.map(node => {
          const assigned = items.find(s => s.node.id === node.id);
          const active = node.id === selected?.node?.id;
          const wait = sourceStatus(node,scope.frameStatus);
          return <button key={node.id} type="button" className="cc-refs-choice" aria-pressed={active}
            disabled={busy || active || Boolean(assigned && !selected?.node)}
            onClick={() => apply({action:"assign",index:pick,sourceId:node.id})}>
            <span className="cc-refs-thumb"><Thumb item={{node,type:"image"}} scope={scope}/></span>
            <span className="cc-refs-label">{sourceName(node,scope.nodes)}{wait && <small>{wait}</small>}</span>
            {active ? <Check size={16}/> : assigned ? (selected?.node?"与"+assigned.label+"互换":"已用作"+assigned.label) : "设为"+name}
          </button>;
        })}
      </> : <>
        {canPair && canReference && <div className="cc-refs-modes">
          <button aria-pressed={pair} disabled={busy || pair} onClick={()=>apply({action:"mode",mode:"frames"})}>首尾帧</button>
          <button aria-pressed={!pair} disabled={busy || mode==="reference"} onClick={()=>apply({action:"mode",mode:"reference"})}>多图参考</button>
        </div>}
        <p>{pair ? "首帧决定开场，尾帧决定收尾。点图片可以换来源。" : "拖动或点箭头调整同类素材的顺序。提示词中的编号跟随这里的顺序。"}{target.run?.status==="completed" && "调整仅用于下次生成。"}</p>
        {slots.map(item => {
          const {node,type,ordinal,label} = item;
          const index = ordinal-1;
          const total = counts[type] || 0;
          const title = node ? sourceName(node,scope.nodes) : (index && !items.length ? "请先选择首帧":"添加图片");
          const wait = node ? sourceStatus(node,scope.frameStatus) : "";
          const removable = pair && index===0 && total===2 ? "断开首帧，原尾帧移至首帧" : "断开"+label;
          return <div key={node?.id || label} className="cc-refs-row"
            draggable={!!node && total>1 && !busy}
            onDragStart={e=>{e.dataTransfer.setData("text/plain",label);setDragged({type,index});}}
            onDragEnd={()=>setDragged(null)} onDragOver={e=>{if(dragged?.type===type && node)e.preventDefault();}}
            onDrop={e=>{e.preventDefault();e.stopPropagation();if(node && dragged?.type===type && index!==dragged.index)void move(type,dragged.index,index);setDragged(null);}}>
            <strong>{label}</strong>
            <button className="cc-refs-origin" title={title} onClick={()=>changePick(index)}
              disabled={busy || type!=="image" || !node && !!index && !items.length}>
              <span className="cc-refs-thumb"><Thumb item={item} scope={scope}/></span>
              <span className="cc-refs-label">{title}{wait && <small>{wait}</small>}</span>
            </button>
            {node && <div className="cc-refs-tools">
              {pair ? index === 0 && <button aria-label="交换首尾帧" disabled={busy||total!==2} onClick={()=>move(type,0,1)}><ArrowLeftRight size={16}/></button> :
              total>1 && <><button aria-label={label+"上移"} disabled={busy||index===0} onClick={()=>move(type,index,index-1)}><ArrowUp size={15}/></button>
              <button aria-label={label+"下移"} disabled={busy||index===total-1} onClick={()=>move(type,index,index+1)}><ArrowDown size={15}/></button></>}
              <button title={removable} aria-label={removable} disabled={busy} onClick={()=>apply({action:"remove",type,index})}><Unplug size={15}/></button>
            </div>}
          </div>;
        })}
        {!pair && (counts.image||0)<maxImages && <button className="cc-refs-add" type="button" disabled={busy}
          onClick={()=>changePick(counts.image||0)}><Plus size={16}/>添加图片</button>}
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    <footer><span aria-live="polite">{busy?"保存中…":choosing?"仅改变当前节点的输入":"自动保存 · 仅影响当前节点"}</span>
      <button type="button" disabled={busy} onClick={onClose}>完成</button></footer>
  </dialog>;
}
