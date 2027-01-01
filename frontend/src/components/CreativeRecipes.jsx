import FeatureGuide from "./FeatureGuide.jsx";
import {useState} from "react";
import {BookMarked, Download} from "lucide-react";
import {deleteRecord, records} from "../lib/creativeStore.js";
import {exportRecipe,importRecipe,recipeData,recipeQuote,resolveRecipe,saveRecipe,RECIPE_FILE_BYTES} from "../lib/creativeRecipe.js";
import {preparePersonalImage,personalMaterialFile} from "../lib/personalMaterials.js";
import {saveBrowserFile} from "../lib/browserSave.js";
import {useModelBadges} from "../lib/modelBadges.js";
import {imagePickerOptions} from "../lib/provider.js";
import {displayCredits} from "../lib/credits.js";
import ReferenceThumbnail from "./ReferenceThumbnail";
import "./production.css";

export default function CreativeRecipes({owner,form,onApply,disabled}) {
  const {health}=useModelBadges();
  const [items,setItems]=useState([]), [title,setTitle]=useState("");
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [draft,setDraft]=useState(null), [files,setFiles]=useState([]);
  const refresh=async()=>setItems(await records(owner,"recipe"));
  async function run(job){
    if(busy)return;setBusy(true);setNotice("");
    try{await job();}
    catch(e){setNotice(e.message);}
    finally{setBusy(false);}
  }
  const quote=draft&&recipeQuote(draft,files,{billingMode:form.billingMode,imageService:form.source,health,customModel:form.source.customModel,
    negativeModel:form.negativeModel});
  const models=imagePickerOptions(form.model,form.billingMode,form.source.customModel);
  return <details className="pf-tools pf-recipes" onToggle={e=>{if(e.currentTarget.open)void run(refresh);}}>
    <summary><BookMarked size={16} style={{display:"inline"}}/> 创作配方</summary>
    <div className="pf-row">
      <input value={title} onChange={e=>setTitle(e.target.value)} maxLength={60} placeholder="给本次创作起名" aria-label="配方名称"/>
      <button disabled={busy||disabled} onClick={()=>run(async()=>{
        const row=recipeData(form,title);await saveRecipe(owner,row);setTitle("");await refresh();setNotice("配方已保存到当前账号的本机预设。");
      })}>保存当前配方</button><FeatureGuide name="recipes" title="创作配方" compact/>
      <label className="pf-file">导入配方<input type="file" accept=".json" aria-label="导入配方" disabled={busy} onChange={e=>{
        const file=e.target.files[0];e.target.value="";
        if(file)void run(async()=>{
          if(file.size>RECIPE_FILE_BYTES)throw new Error("请选择不超过 2 MB 的配方 JSON。");
          const row=importRecipe(await file.text());await saveRecipe(owner,row);await refresh();setNotice("已导入，套用前请核对素材。");
        });
      }}/></label>
    </div>
    <small>个人资产按版本记录。普通文件仅保留位置。导出会移除素材、链接和凭据，请先检查提示词内的私人信息。</small>
    {!draft&&items.map(row=><div className="pf-row" key={row.id}>
      <span style={{flex:1}}>{row.title}</span>
      <button disabled={busy||disabled} onClick={()=>run(async()=>{const refs=await resolveRecipe(owner,row);setFiles(refs);setDraft(row);})}>预览套用</button>
      <button disabled={busy} aria-label={"导出配方 "+row.title} onClick={()=>run(()=>saveBrowserFile("配方-"+row.title+".json",()=>new Blob([exportRecipe(row)],{type:"application/json"})))}><Download size={14}/></button>
      <button disabled={busy} onClick={()=>{if(window.confirm("删除本机配方「"+row.title+"」？"))void run(async()=>{await deleteRecord(owner,"recipe",row.id,row.revision);await refresh();});}}>删除</button>
    </div>)}
    {draft&&<div className="pf-callout">
      <strong>替换当前模型、正负提示词、参数及全部参考图</strong>
      <p>{form.model} → {draft.model} · {draft.billingMode==="platform"?"积分":"自带 Key"} · {quote.config} · {draft.mjSettings.count||draft.count} 张</p>
      <div className="max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
        <p>{draft.prompt}</p><small>负面提示词　{draft.negativePrompt||"无"}</small>
      </div>
      {files.map((f,i)=><div className="pf-row" key={i}>
        {f&&<div style={{width:58}}><ReferenceThumbnail file={f} number={i+1}/></div>}
        <span>@图{i+1} {f?f.name:"原件缺失"}</span>
        <label className="pf-file">替换<input type="file" aria-label={"替换配方图"+(i+1)} accept="image/*" disabled={busy} onChange={e=>{
          const next=e.target.files[0];e.target.value="";
          if(next)void run(async()=>{const replacement=personalMaterialFile(await preparePersonalImage(next));setFiles(files.map((old,j)=>i===j?replacement:old));});
        }}/></label>
      </div>)}
      {quote.reason?<><p role="alert">{quote.reason}</p>
        <select aria-label="手动替换配方模型" value="" onChange={e=>{if(e.target.value)setDraft({...draft,model:e.target.value,mjSettings:{},count:1});}}>
          <option value="">手动替换模型…</option>
          {models.map(m=><option key={m.value} value={m.value}>{m.label}</option>)}
        </select></>:<p>当前报价　{quote.price==null?"自带 Key，供应商实际费用未知":displayCredits(quote.price)+" 积分"}</p>}
      <button disabled={busy} onClick={()=>{setDraft(null);setFiles([]);setNotice("");}}>取消套用</button>
      <button className="pf-primary" disabled={busy||disabled||!!quote.reason} onClick={()=>run(async()=>{
        await onApply({...draft,referenceFiles:files});setDraft(null);setFiles([]);setNotice("已填入，尚未提交生成。");
      })}>确认套用</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </details>;
}
