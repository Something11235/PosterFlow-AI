import {useId,useLayoutEffect,useRef,useState} from "react";
import {toolbarPosition} from "./toolbarPosition.js";

// Keep the controls mounted so a nested file chooser or web reader can outlive the tray.
export default function ToolbarMenu({name,label,trigger,children,width=312,align="left",...props}){
  const anchor=useRef(null),panel=useRef(null),id=useId();
  const [open,setOpen]=useState(false);
  function dismiss(){
    panel.current?.close();
    setOpen(false);
  }
  useLayoutEffect(()=>{
    if(!open)return;
    const el=panel.current,button=anchor.current,viewport=window.visualViewport;
    function place(){
      const view=viewport??{width:window.innerWidth,height:window.innerHeight};
      Object.assign(el.style,toolbarPosition(button.getBoundingClientRect(),view,width,align));
    }
    place();
    el.showModal();
    el.scrollTop=0;
    const observer=new ResizeObserver(place);
    observer.observe(button);
    window.addEventListener("resize",place);
    viewport?.addEventListener("resize",place);
    viewport?.addEventListener("scroll",place);
    return ()=>{
      observer.disconnect();
      window.removeEventListener("resize",place);
      viewport?.removeEventListener("resize",place);
      viewport?.removeEventListener("scroll",place);
      if(el.open)el.close();
    };
  },[open,width,align]);
  return <>
    <button type="button" className="pa-tool" data-agent={name} ref={anchor} title={label}
      aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(true)} {...props}>{trigger}</button>
    <dialog id={id} aria-label={label} className="pa-tray" data-tray={name} ref={panel}
      onCancel={e=>{if(e.target===panel.current){e.preventDefault();dismiss();}}}
      onClickCapture={e=>{
        if(e.currentTarget.contains(e.target)&&e.target.closest("[data-dismiss],.pf-web-trigger,.chat-own-model"))dismiss();
      }}
      onClick={e=>{if(e.target===e.currentTarget)dismiss();}}>
      <div className="pa-tray-body">{typeof children==="function"?children(dismiss):children}</div>
    </dialog>
  </>;
}
