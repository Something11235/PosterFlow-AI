import FeatureGuide from "./FeatureGuide.jsx";
import {useLayoutEffect,useRef,useState} from "react";
import {Sparkles,X} from "lucide-react";
import {ASSIST_MODEL_NAME,canvasTextReceipt} from "../lib/creationCanvasText.js";
import {tokenBillingHint} from "../lib/textBilling.js";
import {
  CANVAS_FIELDS,canvasTargets,previewCanvasEdit,scopedTextInput,applyCanvasEdit,undoCanvasEdit,
} from "../lib/canvasAssistant.js";
import "./production.css";

export default function CanvasAssistant({project,onEdit,ai,onClose,context}){
  const panel=useRef(null);
  const [adding,selectMode]=useState(false),[brief,describe]=useState(""),[graph,show]=useState(null);
  const targets=canvasTargets(project);
  const [target,choose]=useState(targets.length===1?targets[0].id:"");
  const [field,pick]=useState("auto"),[instruction,write]=useState("");
  const [draft,preview]=useState(null),[review,prepare]=useState(null);
  const [message,report]=useState(""),[busy,working]=useState(false);
  const task=project.textRequest,proposal=project.textProposal,scoped=proposal?.input?.scopedEdit;
  const change=scoped?{...scoped,after:proposal.text}:draft;
  const item=targets.find(t=>t.id===target);
  const frozen=!!(task||proposal||busy);
  useLayoutEffect(()=>{
    const dialog=panel.current,last=document.activeElement;
    dialog.showModal();
    return ()=>{dialog.close();if(last?.isConnected)last.focus({preventScroll:true});};
  },[]);
  function reset(){preview(null);prepare(null);report("");}
  async function act(fn){
    if(busy)return;
    working(true);report("");
    try{await fn();}catch(e){report(e.message);}finally{working(false);}
  }
  function stage(remote){
    reset();
    void act(()=>{
      const args={instruction,target,field};
      if(remote)prepare(scopedTextInput(project,args));
      else preview(previewCanvasEdit(project,args));
    });
  }
  async function append(){
    await act(async()=>{
      const {buildAgentCanvas,appendAgentCanvas}=await import("../lib/agent/canvasBuild.js");
      if(!graph){
        show(buildAgentCanvas({goal:brief,context}));
        return;
      }
      await onEdit(p=>{
        if(p.revision!==project.revision)throw new Error("画布已变化，请核对项目后再追加。");
        return appendAgentCanvas(p,graph);
      });
      onClose();
    });
  }
  function confirm(){
    return act(async()=>{
      if(scoped)await ai.apply(p=>applyCanvasEdit(p,change),true);
      else await onEdit(p=>applyCanvasEdit(p,change));
      reset();report("已采用修改。尚未生成图片或视频。");
    });
  }
  return <dialog className="pf-tools cc-assistant" ref={panel} aria-label="画布助手" onCancel={onClose}
    onClick={e=>{if(e.target===panel.current&&e.clientX<e.currentTarget.getBoundingClientRect().left)onClose();}}>
    <header className="pf-row"><Sparkles size={18}/><strong>画布助手</strong><FeatureGuide name="assistant" title="画布助手" compact/>
      <button type="button" aria-label="关闭画布助手" onClick={onClose}><X size={16}/></button>
    </header>
    {!scoped&&<div className="pf-row">
      <button disabled={frozen} aria-pressed={!adding} onClick={()=>{selectMode(false);reset();}}>修改已有内容</button>
      <button disabled={frozen} aria-pressed={adding} onClick={()=>{selectMode(true);reset();}}>追加镜头</button>
    </div>}
    {adding&&!scoped?<section>
      <label>新镜头要求
        <textarea rows={4} value={brief} disabled={busy} onChange={e=>{describe(e.target.value);show(null);reset();}}
          placeholder="例如，追加两镜共 10 秒。先拍海面，再拍灯塔，竖屏，用可灵 4.5。"/>
      </label>
      {graph&&<div>
        <strong>将追加 {graph.agentDraft.imageIds?graph.agentDraft.imageIds.length+" 个生图节点":graph.agentDraft.videoIds.length+" 镜"}，共 {graph.nodes.length} 个节点、{graph.edges.length} 条连线</strong>
        {graph.storyboard.shots.map(s=><p key={s.id}>{s.title} · {s.suggestedDuration} 秒<br/>{s.description}</p>)}
      </div>}
      <p>原节点和素材保留。本次清单只生成新增内容，追加后还需确认。</p>
      <button className="pf-primary" disabled={frozen||!brief.trim()} onClick={append}>{graph?"确认追加到当前画布":"预览新增镜头"}</button>
    </section>:<>
    <p>一次只改一处，确认后写入当前项目。已生成的素材保持不变。</p>
    {!scoped&&<>
      <label>允许修改的范围
        <select value={target} disabled={frozen} onChange={e=>{choose(e.target.value);pick("auto");reset();}}>
          <option value="">按要求中的镜头编号定位</option>
          {targets.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      {item?.type!=="node"&&<label>修改内容
        <select value={field} disabled={frozen} onChange={e=>{pick(e.target.value);reset();}}>
          <option value="auto">根据要求选择一项</option>
          {Object.entries(CANVAS_FIELDS).filter(([v])=>v!=="text").map(([v,[label]])=><option key={v} value={v}>{label}</option>)}
        </select>
      </label>}
      <label>修改要求
        <textarea value={instruction} onChange={e=>{write(e.target.value);reset();}} rows="3" maxLength={1600} disabled={frozen}
          placeholder={item?.type==="node"?"把蓝色换成金色":"仅将第三镜改成特写"}/>
      </label>
      <div className="pf-row">
        <button className="pf-primary" disabled={frozen||!instruction.trim()} onClick={()=>stage(false)}>本机预览修改</button>
        <button disabled={frozen||!instruction.trim()||ai.configured===false} onClick={()=>stage(true)}>AI 润色…</button>
      </div>
      <small>本机替换、追加和撤销免费。{ai.configured===false?"文字服务未开通。":ASSIST_MODEL_NAME+" · "+tokenBillingHint+"。"} 图片、视频须另行核价生成。</small>
    </>}
    {review&&!task&&!proposal&&<section>
      <strong>仅向文字模型提交以下内容</strong>
      <p>{review.fieldLabel}</p><blockquote>{review.text}</blockquote>
      <p>{review.context}</p>
      <div className="pf-row">
        <button onClick={reset}>取消</button>
        <button disabled={frozen} onClick={()=>{prepare(null);void ai.start(review);onClose();}}>确认提交文字任务</button>
      </div>
    </section>}
    {change&&<section>
      <strong>{change.label}</strong><p>修改前</p><blockquote>{change.before||"空白"}</blockquote>
      <p>修改后</p><blockquote className="cc-new-copy">{change.after}</blockquote>
      {scoped&&<small>{canvasTextReceipt(proposal)}</small>}
      <div className="pf-row">
        <button disabled={busy} onClick={()=>{if(scoped)void ai.apply();reset();}}>取消修改</button>
        <button className="pf-primary" disabled={busy} onClick={confirm}>确认修改</button>
      </div>
    </section>}
    {task&&<p>原文字任务待确认。<button onClick={ai.query}>查询原任务</button>
      {ai.missing&&<button onClick={ai.retry}>核对后用原编号重试</button>}</p>}
    {proposal&&!scoped&&<p>请先处理画布上已有的 AI 建议。</p>}
    {project.assistantUndo?.length>0&&<section>
      <button disabled={frozen} onClick={()=>act(async()=>{await onEdit(undoCanvasEdit);reset();report("已撤销编辑，已产生的费用不变。");})}>撤销助手修改</button>
      <small>仅撤销编辑，不撤回已发生的模型调用或费用。</small>
    </section>}
    </>}
    {(message||project.textError)&&<p className="pf-callout" role="status">{message||project.textError}</p>}
  </dialog>;
}
