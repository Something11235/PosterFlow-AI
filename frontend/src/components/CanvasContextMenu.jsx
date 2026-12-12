import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { CANVAS_ICONS } from "./creationCanvasIcons";
import { CANVAS_NODE_TYPES } from "./creationCanvasLayout";

export function CanvasNodeChoices({onAdd}) {
  return Object.entries(CANVAS_NODE_TYPES).map(([type,spec])=>{
    const Icon=CANVAS_ICONS[type];
    return <button type="button" key={type} onClick={()=>onAdd(type)}>
      <Icon size={16} style={{color:spec.color}}/>{spec.label}
    </button>;
  });
}

export default function CanvasContextMenu({anchor, onClose, onAdd, groups}) {
  const panel=useRef(null);
  useLayoutEffect(()=>{
    const el=panel.current;
    const viewport=window.visualViewport;
    const left=(viewport?.offsetLeft??0)+8, top=(viewport?.offsetTop??0)+8;
    const width=(viewport?.width??document.documentElement.clientWidth)-16;
    const height=(viewport?.height??window.innerHeight)-16;
    el.style.maxWidth=width+"px";
    el.style.maxHeight=height+"px";
    el.style.left=Math.max(left,Math.min(anchor.clientX,left+width-el.offsetWidth))+"px";
    el.style.top=Math.max(top,Math.min(anchor.clientY,top+height-el.offsetHeight))+"px";
    el.querySelector("button")?.focus({preventScroll:true});
    function dismissOutside(event) {
      if (!el.contains(event.target)) onClose();
    }
    document.addEventListener("pointerdown",dismissOutside,true);
    document.addEventListener("scroll",dismissOutside,true);
    window.addEventListener("resize",onClose);
    window.addEventListener("blur",onClose);
    viewport?.addEventListener("resize",onClose);
    return ()=>{
      document.removeEventListener("pointerdown",dismissOutside,true);
      document.removeEventListener("scroll",dismissOutside,true);
      window.removeEventListener("resize",onClose);
      window.removeEventListener("blur",onClose);
      viewport?.removeEventListener("resize",onClose);
    };
  },[anchor,onClose]);

  function onKeyDown(event) {
    const items=Array.from(panel.current.querySelectorAll("button"));
    const index=items.indexOf(event.target);
    const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-2,ArrowDown:2,Home:-index,End:items.length-1-index};
    if (!Object.hasOwn(offsets,event.key)) return;
    event.preventDefault();
    items[(index+offsets[event.key]+items.length)%items.length].focus();
  }

  return createPortal(<div className="cc-menu cc-context-menu" ref={panel} role="group" aria-label="画布快捷菜单"
    onContextMenu={e=>e.preventDefault()} onKeyDown={onKeyDown}
    onBlur={event=>{if(event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose();}}>
    <section aria-label="添加节点"><h3>添加节点</h3><CanvasNodeChoices onAdd={onAdd}/></section>
    {groups.map(([label,actions])=><section aria-label={label} key={label}>
      <h3>{label}</h3>
      {actions.map(([Icon,title,run,pressed])=><button key={title} type="button" aria-pressed={pressed}
        onClick={()=>{onClose();run();}}><Icon size={16}/>{title}</button>)}
    </section>)}
  </div>,document.body);
}
