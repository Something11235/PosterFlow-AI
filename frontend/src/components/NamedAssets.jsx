import FeatureGuide from "./FeatureGuide.jsx";
import {lazy,Suspense,useEffect,useState,useRef} from "react";
import {ArrowLeft, ArrowRight} from "lucide-react";
import {activeMention,moveReference,insertAsset,numberProblem} from "../lib/namedReferences.js";
import {assetFile,fileLink} from "../lib/personalAssets.js";
import "./production.css";

const AssetShelf=lazy(()=>import("./AssetShelf"));
export default function NamedAssets({owner,field,prompt,files=[],limits,onChange,disabled,append,count}) {
  const [manual,setManual]=useState(false), [match,setMatch]=useState(null), [replace,setReplace]=useState(-1);
  const [notice,setNotice]=useState("");
  const live=useRef(true);
  useEffect(()=>{
    const input=field.current;
    live.current=true;
    if(!input)return;
    function inspect(e){
      if(e.isComposing)return;
      const token=activeMention(input.value,input.selectionStart);
      setMatch(token);setReplace(-1);setManual(false);setNotice("");
    }
    function hide(e){if(e.key==="Escape"){setMatch(null);setManual(false);}}
    for(const type of ["input","compositionend","click"])input.addEventListener(type,inspect);
    input.addEventListener("keydown",hide);
    return ()=>{
      live.current=false;
      for(const type of ["input","compositionend","click"])input.removeEventListener(type,inspect);
      input.removeEventListener("keydown",hide);
    };
  },[field]);
  const shown=match||manual;
  const total=count??files.length;
  async function pick(item,version) {
    const file=assetFile(item,version);
    const input=field.current;
    if(!input||input.value!==prompt)throw new Error("输入已变化，请重选素材。");
    const start=match?.start??input.selectionStart??prompt.length, end=match?.end??input.selectionEnd??prompt.length;
    const result=append ? {index:await append(file)} : insertAsset(files,file,limits,replace);
    if(!live.current)return;
    const mention="@图"+(result.index+1);
    if(input.value!==prompt)throw new Error("素材已添加，请重新核对提示词中的图片编号。");
    onChange({prompt:replace<0?prompt.slice(0,start)+mention+prompt.slice(end):prompt,referenceFiles:result.referenceFiles});
    setMatch(null);setManual(false);setReplace(-1);
    setNotice(mention+" · "+item.title+" V"+version.number);
    requestAnimationFrame(()=>{input.focus();if(replace<0)input.setSelectionRange(start+mention.length,start+mention.length);});
  }
  const issue=numberProblem(prompt,total);
  return <div className="pf-tools pf-mentions">
    <div className="pf-row">
      <button type="button" disabled={disabled} aria-expanded={!!shown} onClick={()=>{setManual(!shown);setMatch(null);setReplace(-1);}}>{shown?"收起资产":"@ 引用资产"}</button>
      <small>{notice||"输入 @ 查找角色、场景或风格"} · {total}/{limits.limit} 张</small>
    </div>
    {shown&&!disabled&&<Suspense fallback={<small>打开资产…</small>}>
      {replace>=0&&<small>将替换 @图{replace+1}，已有编号不变</small>}
      <AssetShelf compact imagesOnly guide={<FeatureGuide name="mentions" title="引用资产" compact/>} key={owner} owner={owner} term={match?.term||""} onPick={pick}/>
    </Suspense>}
    {issue&&<small role="alert">{issue}</small>}
    {!append&&files.length>0&&<details><summary>核对素材顺序 · {files.length} 张</summary>
      {files.map((f,i)=>{const link=fileLink(f);return <div className="pf-row" key={i}>
        <span style={{flex:"1 1 100px"}}>@图{i+1}　{link?link.title+" V"+link.number:f.name}</span>
        <button type="button" aria-label={"前移图"+(i+1)} disabled={disabled||!i} onClick={()=>onChange(moveReference(prompt,files,i,i-1))}><ArrowLeft size={14}/></button>
        <button type="button" aria-label={"后移图"+(i+1)} disabled={disabled||i===files.length-1} onClick={()=>onChange(moveReference(prompt,files,i,i+1))}><ArrowRight size={14}/></button>
        <button type="button" disabled={disabled} onClick={()=>{setManual(true);setMatch(null);setReplace(i);}}>替换</button>
      </div>;})}
    </details>}
  </div>;
}
