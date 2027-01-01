import {useEffect,useState} from "react";
import {createPortal} from "react-dom";
import {Clock3,Download} from "lucide-react";
import "./launcherNotice.css";

// The public site does not have a launcher package yet. This never invokes
// the browser's install prompt or navigates to the private download page.
export default function LauncherNoticeButton({className,disabled=false}){
  const [notice,show]=useState(null);
  function announce(event){
    const button=event.currentTarget;
    const box=button.getBoundingClientRect();
    const style={left:Math.min(window.innerWidth-124,Math.max(124,box.left+box.width/2)),top:box.bottom+10};
    if(box.bottom>window.innerHeight-78)style.top=Math.max(10,box.top-60);
    show({style,container:button.closest("dialog[open]")||document.body});
  }
  useEffect(()=>{
    if(!notice)return;
    const hide=()=>show(null);
    const escape=e=>{if(e.key==="Escape")hide();};
    const timer=setTimeout(hide,3200);
    window.addEventListener("resize",hide);
    document.addEventListener("keydown",escape);
    return ()=>{clearTimeout(timer);window.removeEventListener("resize",hide);document.removeEventListener("keydown",escape);};
  },[notice]);
  return <>
    <button type="button" className={className} disabled={disabled} onClick={announce}>
      <Download size={18} strokeWidth={2.25} aria-hidden="true"/>下载桌面启动器
    </button>
    {!!notice&&createPortal(<div className="pf-launcher-soon" role="status" style={notice.style}>
      <Clock3 size={18} aria-hidden="true"/>即将上线，敬请期待
    </div>,notice.container)}
  </>;
}
