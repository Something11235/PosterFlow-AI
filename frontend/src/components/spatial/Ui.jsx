import React, {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Maximize, Minimize, X} from 'lucide-react';

export function Tool({icon:Icon,label,children,active,...props}) {
  return <button type="button" className="pfsp-tool" aria-label={label} title={label} aria-pressed={active} {...props}>
    <Icon size={17} strokeWidth={1.8} aria-hidden="true"/>{children}
  </button>;
}

export function Sheet({title,onClose,children}) {
  const ref=useRef(null),id=useId();
  useLayoutEffect(()=>{
    const node=ref.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  return <dialog ref={ref} className="pfsp-sheet" aria-labelledby={id} onCancel={e=>{e.preventDefault();onClose();}}
    onClick={e=>{if(e.target===ref.current)onClose();}}>
    <section><header><h2 id={id}>{title}</h2><Tool icon={X} label="关闭" onClick={onClose}/></header>{children}</section>
  </dialog>;
}

export function Fullscreen({target}) {
  const [full,setFull]=useState(false);
  useEffect(()=>{
    const update=()=>setFull(!!document.fullscreenElement && document.fullscreenElement===target.current);
    document.addEventListener('fullscreenchange',update);
    return ()=>document.removeEventListener('fullscreenchange',update);
  },[target]);
  useEffect(()=>{
    const node=target.current;
    const onKey=e=>{if (e.key==='Escape')setFull(false);};
    if (full && node && !document.fullscreenElement) {
      node.classList.add('is-full');
      document.addEventListener('keydown',onKey);
    }
    return ()=>{node?.classList.remove('is-full');document.removeEventListener('keydown',onKey);};
  },[full,target]);
  async function toggle(){
    if(full) {
      if(document.fullscreenElement) await document.exitFullscreen().catch(()=>{});
      setFull(false);
    } else {
      try {await target.current.requestFullscreen();}
      catch {setFull(true);}
    }
  }
  return <Tool icon={full?Minimize:Maximize} label={full?'退出全屏':'全屏查看'} onClick={toggle}/>;
}

export function Options({value,values,onChange,label,disabled}) {
  return <select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}>
    {Object.entries(values).map(([k,v])=><option key={k} value={k}>{Array.isArray(v)?v[0]:v}</option>)}
  </select>;
}
