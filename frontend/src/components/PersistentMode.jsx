import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Infinity as InfinityIcon } from "lucide-react";
import { defaultPlan, requestCeiling } from "../lib/persistent";
import "./persistentMode.css";

function Settings({value, onChange, disabled, custom, compact}) {
  return <div className="pf-persistent" data-on={!!value}>
    <button type="button" role="switch" aria-checked={!!value} aria-label="持续模式"
      disabled={disabled} onClick={()=>onChange(value ? null : {...defaultPlan})}>
      <InfinityIcon size={18} aria-hidden />持续模式
      <span>自动复核与改进</span>
      <i aria-hidden />
    </button>
    {value && !custom &&
      <div className="pf-persistent-limits">
        <label>本次积分上限
          <select disabled={disabled} value={value.budget} aria-label="持续模式积分上限"
            onChange={e=>onChange({...value, budget:Number(e.target.value)})}>
            {[1,2,5,10,20,50,100].map(n=><option key={n} value={n}>{n} 积分</option>)}
          </select>
        </label>
      </div>}
    {(value || compact) && <p>AI 判断达标或没有新进展时自动结束。{custom ? "自带 API 由服务商计费。" : "含首次生成，按实际用量计费。"}
      最多发起 {requestCeiling(custom)} 次请求。请保持页面打开，可随时停止。</p>}
  </div>;
}

function SettingsPopup({anchor, id, close, children}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const panel = ref.current, button = anchor.current;
    const viewport = window.visualViewport;
    function place() {
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      const w = viewport?.width ?? innerWidth, h = viewport?.height ?? innerHeight;
      const box = button.getBoundingClientRect();
      const width = Math.min(308, w - 16);
      const left = Math.max(x + 8, Math.min(box.right - width, x + w - width - 8));
      Object.assign(panel.style, {left:left+'px', width:width+'px', maxHeight:(h-16)+'px'});
      const height = panel.offsetHeight;
      const top = box.top - height - 8;
      panel.style.top = Math.max(y+8, Math.min(top >= y+8 ? top : box.bottom+8, y+h-height-8))+'px';
    }
    panel.showModal();
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("resize",place);
    viewport?.addEventListener("resize",place);
    viewport?.addEventListener("scroll",place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize",place);
      viewport?.removeEventListener("resize",place);
      viewport?.removeEventListener("scroll",place);
      panel.close();
      if (button.isConnected) button.focus({preventScroll:true});
    };
  },[anchor]);
  return createPortal(<dialog ref={ref} id={id} className="pf-persistent-popup" aria-label="持续模式设置"
    onCancel={close} onClick={e=>{if (e.target===e.currentTarget) close();}}>
    {children}
  </dialog>,document.body);
}

export default function PersistentMode(props) {
  const [open,setOpen] = useState(false);
  const anchor = useRef(null), id = useId();
  if (!props.compact) return <Settings {...props}/>;
  const active = Boolean(props.value);
  const status = active ? (props.custom ? "已开启，自带 API" : "已开启，上限 "+props.value.budget+" 积分") : "未开启";
  return <>
    <button type="button" className="chat-persistent" ref={anchor} disabled={props.disabled}
      data-on={active} aria-label={"持续模式，"+status} title={"持续模式 · "+status}
      aria-haspopup="dialog" aria-controls={open ? id : undefined} aria-expanded={open} onClick={()=>setOpen(true)}>
      <InfinityIcon aria-hidden/><span>持续模式</span><ChevronDown aria-hidden/>
    </button>
    {open && <SettingsPopup anchor={anchor} id={id} close={()=>setOpen(false)}><Settings {...props}/></SettingsPopup>}
  </>;
}
