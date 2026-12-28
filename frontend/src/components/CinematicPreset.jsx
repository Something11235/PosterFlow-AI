import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {Sparkles,Undo2,Redo2} from "lucide-react";
import {CINEMATIC_PRESET,inputSnapshot,presetStep} from "../lib/cinematicPreset.js";
import "./cinematicPreset.css";

// The owner and project key on the caller scopes undo to one editable draft.
export default function CinematicPreset({input,value,onChange,disabled,controls,showCount=true}) {
  const [backup,save]=useState(null);
  const composing=useRef(false),next=useRef(null);
  useEffect(()=>{
    const field=input.current;
    const begin=()=>{composing.current=true;};
    const end=()=>{composing.current=false;};
    const typed=()=>save(prev=>prev?.redo?null:prev);
    field.addEventListener("compositionstart",begin);
    field.addEventListener("compositionend",end);
    field.addEventListener("input",typed);
    return ()=>{
      field.removeEventListener("compositionstart",begin);
      field.removeEventListener("compositionend",end);
      field.removeEventListener("input",typed);
    };
  },[input]);
  function focus(){
    const field=input.current,draft=next.current;
    if(!field||!draft||field.value!==draft.value)return;
    field.focus({preventScroll:true});
    field.setSelectionRange(draft.start,draft.end,draft.direction);
    field.scrollTop=draft.scroll;
    next.current=null;
  }
  useLayoutEffect(focus);
  function apply(undo=false){
    if(disabled||composing.current||!input.current||input.current.disabled)return;
    const step=presetStep(inputSnapshot(input.current),backup,undo);
    if(!step)return;
    next.current=step.next;
    save(step.backup);
    if(value===step.next.value)focus();
    else onChange(step.next.value);
  }
  const wait=e=>{if(composing.current)e.preventDefault();};
  return <div className="pf-cinema-fill">
    {showCount&&<small aria-live="polite">{Array.from(value).length} 字符</small>}
    <div className="music-preset-actions">
      <button className="studio-example" type="button" data-preset={CINEMATIC_PRESET.id} disabled={disabled} aria-controls={controls}
        onPointerDown={wait} onClick={()=>apply()}><Sparkles size={14}/>{CINEMATIC_PRESET.label}</button>
      {backup&&<button className="studio-example" type="button" disabled={disabled} onPointerDown={wait} onClick={()=>apply(true)} aria-controls={controls}>
        {backup.redo?<Redo2 size={14}/>:<Undo2 size={14}/>}{backup.redo?"重做填充":"撤销填充"}</button>}
    </div>
  </div>;
}
