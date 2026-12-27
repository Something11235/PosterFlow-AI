import React,{useEffect,useRef,useState} from 'react';
import {CheckCircle2,Download,TriangleAlert} from 'lucide-react';
import {sourceProject} from '../../lib/spatial/free';
import {studioModel} from '../../lib/spatial/generation';
import {downloadBlob,newProject} from '../../lib/spatial/projects';
import {Sheet} from './Ui';

export default function SceneDraft({source,draft,book,notify,onClose}) {
  const [result,setResult]=useState(null);
  const [edited,setEdited]=useState(null);
  const input=useRef(null);
  const code=edited ?? source;
  useEffect(()=>{
    let live=true;
    const timer=setTimeout(()=>{
      import('../../lib/spatial/draftCheck').then(({inspectSceneDraft})=>{
        if(live)setResult(inspectSceneDraft(code));
      }).catch(()=>{
        if(live)setResult({ok:false,message:'暂时无法加载检查工具。请先下载草稿，保留原文。'});
      });
    },edited===null?0:400);
    return ()=>{live=false;clearTimeout(timer);};
  },[code,edited]);
  function locate() {
    const field=input.current;
    const lines=field.value.split('\n');
    const index=result.line-1;
    const offset=lines.slice(0,index).reduce((n,s)=>n+s.length+1,0)+(result.column||1)-1;
    field.focus();
    field.setSelectionRange(offset,offset+1);
    field.scrollTop=Math.max(0,index*20-field.clientHeight/2);
  }
  function recover(){
    if(!result?.ok || result.code!==code || book.save!=='saved')return;
    const entry=newProject('3d',draft.title.slice(0,27)+' · 恢复副本',sourceProject('3d',code),draft.source);
    book.open({...entry,prompt:draft.prompt,model:studioModel(draft),effort:draft.effort,modify:true});
    onClose();
    notify('已打开恢复副本，原草稿仍在「我的项目」。');
  }
  const Icon=result?.ok?CheckCircle2:TriangleAlert;
  return <Sheet title="检查草稿" onClose={onClose}>
    <div className="pfsp-draft-check">
      <div role="status" className={result?.ok?'is-valid':result?'is-invalid':''}>
        {result&&<Icon size={17}/>}
        <span>{result?.line && <button type="button" onClick={locate}>第 {result.line} 行，第 {result.column} 列</button>}
          {result?.message||'正在本机检查语法和场景结构…'}</span>
      </div>
      <div className="pfsp-inline">
        <span>scene.js · {code.length.toLocaleString()} 字符</span>
        {edited===null?<button type="button" onClick={()=>{setEdited(source);input.current.focus();}}>临时编辑</button>:
          <button type="button" onClick={()=>{setEdited(null);setResult(null);}}>还原原文</button>}
      </div>
      <textarea aria-label="草稿源码" spellCheck={false} autoComplete="off" wrap="off" readOnly={edited===null}
        ref={input} value={code} onChange={e=>{setEdited(e.target.value);setResult(null);}}/>
      <p>仅在本机检查，不运行代码，不扣积分。{edited===null?'检查通过后可另存副本，原草稿会保留。':'临时修改不会覆盖原稿，关闭前请下载或另存副本。'}</p>
      <div className="pfsp-inline">
        <button type="button" onClick={()=>downloadBlob(draft.title,'scene.txt',new Blob([code],{type:'text/plain;charset=utf-8'}))}>
          <Download size={15}/>下载草稿</button>
        {result?.ok && <button type="button" className="pfsp-main" disabled={book.save!=='saved'} onClick={recover}>另存为副本</button>}
      </div>
      {book.save==='error'&&<p className="pfsp-error">原草稿未保存，请先下载备份并释放本机空间。</p>}
    </div>
  </Sheet>;
}
