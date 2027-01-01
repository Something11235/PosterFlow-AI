import {useState} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import PptSlide from "../ppt/PptSlide.jsx";

export default function InlineOffice({view}){
  const [index,setIndex]=useState(0);
  const items=view.slides||view.sheets;
  const current=items[index]||items[0];
  const unit=view.slides?"页":"张工作表";
  return <div className="pa-office-view">
    {view.slides?<PptSlide slide={current}/>:<>
      <div className="pa-sheet-view" tabIndex={0} role="region" aria-label={current.name+"预览"}>
        <table>
          <caption>{current.name}</caption>
          <thead><tr>{current.rows[0].map((t,i)=><th scope="col" key={i}>{t}</th>)}</tr></thead>
          <tbody>{current.rows.slice(1).map((row,i)=><tr key={i}>{row.map((t,j)=><td key={j}>{t}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {current.truncated&&<small>仅展示部分内容，下载后可查看完整表格。</small>}
    </>}
    {items.length>1&&<div className="pa-office-nav">
      <button type="button" aria-label={"上一"+unit} disabled={index===0} onClick={()=>setIndex(index-1)}><ChevronLeft size={17}/></button>
      <span aria-live="polite">{index+1} / {items.length}</span>
      <button type="button" aria-label={"下一"+unit} disabled={index===items.length-1} onClick={()=>setIndex(index+1)}><ChevronRight size={17}/></button>
    </div>}
  </div>;
}
