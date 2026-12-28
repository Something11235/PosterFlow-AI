import {lazy,Suspense,useContext,useEffect,useRef,useState} from "react";
import {UsageNoticeReady} from "../lib/usageNotice.js";
import {CircleHelp} from "lucide-react";
import {GuideAccount,useWorkspaceGuide} from "./useCanvasGuide.js";
import "./featureGuide.css";

const FeatureWalkthrough=lazy(()=>import("./FeatureWalkthrough.jsx"));

// Only visible, open workspaces count. Inactive tabs and closed details stay unvisited.
export default function FeatureGuide({name,title,active=true,compact=false}){
  const account=useContext(GuideAccount);
  const noticeReady=useContext(UsageNoticeReady);
  const ref=useRef(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    const el=ref.current;
    if(!el||!active||!noticeReady)return;
    function update(){
      setVisible(el.getClientRects().length>0&&!el.closest('details:not([open]),[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(el).visibility!=="hidden");
    }
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    document.addEventListener("toggle",update,true);
    return ()=>{observer.disconnect();document.removeEventListener("toggle",update,true);};
  },[active,noticeReady]);
  const {tourOpen,openTour,closeTour,markShown}=useWorkspaceGuide(account?.owner,account?.user,
    Boolean(active&&visible&&account?.ready),"posterflow_"+name+"_guide_seen",ref);
  const label=title+"新手指引";
  return <>
    <button type="button" className={"pf-guide"+(compact?" is-compact":"")} ref={ref}
      data-feature-guide={name} aria-haspopup="dialog" aria-expanded={tourOpen} aria-label={label} title={label} disabled={!active||!account?.ready}
      onClick={e=>{e.preventDefault();e.stopPropagation();openTour();}}>
      <CircleHelp size={16} aria-hidden="true"/>{!compact&&<span>新手指引</span>}
    </button>
    {tourOpen&&<Suspense fallback={null}><FeatureWalkthrough name={name} label={label} entry={ref} onShown={markShown} onDismiss={closeTour}/></Suspense>}
  </>;
}
