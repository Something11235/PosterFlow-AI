import FeatureGuide from "./FeatureGuide.jsx";
import {useEffect, useRef, useState} from "react";
import {ChevronDown, FolderInput, Layers, Plus, Search, Trash2} from "lucide-react";
import {assetCategoryKey,assetCategoryLabel,personalCategories, affectedProjects, assetFile, assetLink, backupAsset, copyToProject, myAssets, restoreAsset, saveAsset} from "../lib/personalAssets.js";
import {CATEGORY_LIMIT,categoryName} from "../lib/libraryCategories.js";
import {deleteRecord} from "../lib/creativeStore.js";
import {saveBrowserFile} from "../lib/browserSave.js";
import "./production.css";
import "./assetShelf.css";

function AssetRow({item,work,onPick,onDelete,onAppend,disabled}){
  const [version,setVersion]=useState("");
  const current=item.versions.find(v=>v.id===version)||item.versions.at(-1);
  const [image,setImage]=useState(null);
  useEffect(()=>{
    if(!current.blob)return;
    const url=URL.createObjectURL(current.blob);
    setImage({id:current.id,url});
    return ()=>URL.revokeObjectURL(url);
  },[current.id,current.blob]);
  return <div className="pf-asset">
    {image?.id===current.id?<img src={image.url} alt={item.title} loading="lazy"/>:<span>{item.category==="voice"?"音色":"缺图"}</span>}
    <div><b>{item.title}</b><small>{assetCategoryLabel(item)} · {current.voiceId || (current.width+" × "+current.height)} · {item.id.slice(0,6)}</small></div>
    <select value={current.id} aria-label={item.title+"版本"} onChange={e=>setVersion(e.target.value)}>
      {item.versions.map(v=><option key={v.id} value={v.id}>V{v.number}</option>)}
    </select>
    {onPick?<button className="pf-primary" disabled={disabled} onClick={()=>work(()=>onPick(item,current))}>引用</button>:
    <div className="pf-row">
      {item.category!=="voice"&&<>
        <label className="pf-file">添加版本<input type="file" aria-label={item.title+"添加版本"} accept="image/*" disabled={disabled} onChange={e=>{
          const file=e.target.files[0];e.target.value="";if(file)onAppend(item,file);
        }}/></label>
        <button disabled={disabled} onClick={()=>work(()=>saveBrowserFile(item.title+".pfasset",()=>backupAsset(item)))}>导出</button>
      </>}
      <button disabled={disabled} aria-label={"删除资产 "+item.title} onClick={()=>onDelete(item)}><Trash2 size={15}/></button>
    </div>}
  </div>;
}

export default function AssetShelf({owner, guide, onPick, scope, onEdit, onCopied, personal, imagesOnly, term="", compact=false}) {
  const [items,setItems]=useState(null), [category,setCategory]=useState("all"), [search,setSearch]=useState(term);
  const [making,setMaking]=useState(false),[type,setType]=useState("character"),[title,setTitle]=useState("");
  const [custom,setCustom]=useState("");
  const categories=personalCategories(items);
  const filter=Object.hasOwn(categories,category)?category:"all";
  const [voice,setVoice]=useState(""),[allowed,setAllowed]=useState(false);
  const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  const [remove,setRemove]=useState(null);
  const lock=useRef(false);
  useEffect(()=>setSearch(term),[term]);
  useEffect(()=>{
    let live=true;
    const refresh=()=>myAssets(owner).then(value=>{if(live)setItems(value);}).catch(e=>{if(live)setNotice(e.message);});
    const changed=e=>{if(e.detail.owner===owner && e.detail.kind==="asset")void refresh();};
    void refresh();window.addEventListener("posterflow:creative-change",changed);
    return ()=>{live=false;window.removeEventListener("posterflow:creative-change",changed);};
  },[owner]);
  async function work(fn){
    if(lock.current)return;
    lock.current=true;setBusy(true);setNotice("");
    try{await fn();}
    catch(error){setNotice(error.message);}
    finally{lock.current=false;setBusy(false);}
  }
  function add(file,original){
    void work(async()=>{
      const name=title.trim()||file?.name?.replace(/\.[^.]+$/,"").slice(0,64);
      const label=original?original.customCategory:
        type==="new"?categoryName(custom):type.startsWith("custom:")?categories[type]:undefined;
      const row=await saveAsset(owner,{id:original?.id,category:original?.category||(label?"reference":type),
        customCategory:label,title:original?.title||name,authorized:allowed,voiceId:voice},file);
      if(type==="new"){setCustom("");setType(assetCategoryKey(row));}
      setMaking(false);setTitle("");setVoice("");setAllowed(false);setCategory("all");setSearch("");
      setNotice("已存入「"+row.title+"」，共 "+row.versions.length+" 版。");
    });
  }
  async function copy(item,version){
    const link=assetLink(item,version);
    if(item.category==="voice"){
      await onEdit(p=>({...p,voiceAssets:[...(p.voiceAssets||[]).filter(v=>v.id!==item.id),{...link,voiceId:version.voiceId}]}));
      setNotice("本项目已记录音色引用，请在配音时核对授权。");return;
    }
    const file=assetFile(item,version);
    const next=await onEdit((p,[id])=>copyToProject(p,id,link,file.name),[file]);
    onCopied?.(next.projectLibrary.find(e=>e.personalId===item.id).id);
    setNotice("已引用「"+item.title+"」V"+version.number+"。本项目保存独立副本，已有镜头不变。");
  }
  const found=(items||[]).filter(item=>!(imagesOnly&&item.category==="voice") &&
    (filter==="all"||filter===assetCategoryKey(item)) &&
    (item.title+" "+assetCategoryLabel(item)+" "+item.id).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="pf-tools pf-shelf" aria-label="我的资产">
    <div className="pf-row">
      {guide}
      {!compact&&<strong><Layers size={16}/> 我的资产</strong>}{!imagesOnly&&<FeatureGuide name="assets" title="我的资产" compact/>}
      <label className="pf-search"><Search size={15}/><input type="search" placeholder="搜名称、类别或编号" aria-label="搜索我的资产" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <select aria-label="个人资产类型" value={filter} onChange={e=>setCategory(e.target.value)}>
        <option value="all">全部类型</option>{Object.entries(categories).filter(([k])=>!imagesOnly||k!=="voice").map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      {!onPick&&!scope&&<>
        <button onClick={()=>{if(!making&&!Object.hasOwn(categories,type))setType("character");setMaking(!making);}} aria-expanded={making}><Plus size={15}/>添加资产</button>
        <label className="pf-file"><FolderInput size={15}/>恢复资产<input type="file" accept=".pfasset" disabled={busy} onChange={e=>{
          const file=e.target.files[0];e.target.value="";if(file)void work(async()=>{const row=await restoreAsset(owner,file);setNotice("已恢复「"+row.title+"」，共 "+row.versions.length+" 版。");});
        }}/></label>
      </>}
    </div>
    {making&&<div className="pf-callout">
      <div className="pf-row">
        <select value={type} aria-label="新资产类型" onChange={e=>setType(e.target.value)}>{Object.entries(categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          <option value="new">＋ 自定义分类</option>
        </select>
        {type==="new"&&<input aria-label="个人资产分类名称" placeholder="自定义分类名称" maxLength={CATEGORY_LIMIT} value={custom} onChange={e=>setCustom(e.target.value)}/>}
        <input aria-label="新资产名称" placeholder="素材名称" maxLength={64} value={title} onChange={e=>setTitle(e.target.value)}/>
        {type==="voice"?<>
          <input value={voice} placeholder="音色 ID，勿填密钥" onChange={e=>setVoice(e.target.value)} maxLength={120}/>
          <label><input type="checkbox" checked={allowed} onChange={e=>setAllowed(e.target.checked)}/> 我有权在项目中使用此音色</label>
          <button onClick={()=>add()} disabled={busy||!allowed}>保存音色引用</button>
        </>:<>
          <label className="pf-file">从本机添加<input type="file" aria-label="添加个人资产图片" disabled={busy} accept="image/png,image/jpeg,image/gif,image/webp" onChange={e=>{
            const file=e.target.files[0];e.target.value="";if(file)add(file);
          }}/></label>
          {personal?.blob&&<button disabled={busy} onClick={()=>add(new File([personal.blob],personal.name,{type:personal.type}))}>用当前个人图片</button>}
        </>}
      </div>
      <small>只保存在本机当前账号。导出仅含选中资产的所有图片版本，请妥善保管。</small>
    </div>}
    {notice&&<p role="status">{notice}</p>}
    {remove&&<div className="pf-callout"><p>删除「{remove.item.title}」的所有个人版本？{remove.names.length?"相关项目或配方有 "+remove.names.join("、")+"。独立副本仍可用，配方需恢复原件。":"未找到项目引用。"}</p>
      <button onClick={()=>setRemove(null)}>取消</button>
      <button disabled={busy} onClick={()=>work(async()=>{await deleteRecord(owner,"asset",remove.item.id,remove.item.revision);setRemove(null);})}>确认删除资产</button>
    </div>}
    <div className="pf-asset-list">
      {found.map(item=><AssetRow key={item.id} item={item} work={work} disabled={busy} onPick={onPick||(scope?copy:null)}
        onAppend={(item,file)=>add(file,item)} onDelete={item=>work(async()=>setRemove({item,names:await affectedProjects(owner,item.id)}))}/>)}
    </div>
    {items&&!found.length&&<small>{items.length?"没有匹配的资产。":"在「创作素材」添加图片，或从项目素材库保存版本，即可跨项目引用。"}</small>}
  </section>;
}

export function AssetDrawer({label="我的资产",...props}){
  const [open,setOpen]=useState(false);
  return <details className="pf-tools pf-asset-drawer" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary><Layers size={16}/> {label} <ChevronDown size={15}/></summary>
    {open&&<AssetShelf {...props} key={props.owner} compact/>}
  </details>;
}
