import {productionModelLabel} from "../../lib/agent/modelIntent.js";
import ToolPicker from "./ToolPicker.jsx";
import {Check,ChevronDown,LockKeyhole,LockKeyholeOpen,Trash2,RotateCcw} from "lucide-react";
import {appendTool,changeStep,inputChoices} from "../../lib/agent/plan.js";
import TimelineFields from "./TimelineFields.jsx";
import CreditLimit from "./CreditLimit.jsx";
import {toolFor,unitLabel} from "../../lib/agent/catalog.js";
import {statusName} from "../../lib/agent/store.js";
import {filmEditable,filmNeeds,filmSpec} from "../../lib/agent/filmSetup.js";
import {FilmBatch,FilmBudget,FilmOverview} from "./FilmSetup.jsx";

function LocalInputs({item,task,change}){
  const {refs,deps}=inputChoices(task,item.tool,task.steps.indexOf(item));
  const inputs=toolFor(item.tool).inputs;
  const single=dep=>item.tool==="repair"||item.tool==="workflow"||
    inputs.includes("motion")&&toolFor(dep.tool).outputs.includes("motion");
  const candidates=deps.filter(d=>d.tool!=="brief");
  if(!refs.length&&!candidates.length)return null;
  function toggle(key,f,value){
    const ids=item[key].filter(i=>i!==f.id);
    if(!value)return change({[key]:ids});
    const rest=key==="deps"&&single(f)?ids.filter(i=>!candidates.some(d=>d.id===i&&single(d))):ids;
    change({[key]:[...rest,f.id]});
  }
  return <details><summary>选择本步使用的资料</summary>
    {[["refs",refs],["deps",candidates]].map(([key,items])=>items.map(f=>
      <label key={f.id} className="pa-check"><input type="checkbox" checked={item[key].includes(f.id)}
        onChange={e=>toggle(key,f,e.target.checked)}/>{f.name||"第 "+(task.steps.indexOf(f)+1)+" 步 · "+f.label}</label>))}
  </details>;
}
export function StepConfig({item,task,change,services}){
  const tool=toolFor(item.tool);
  const film=filmSpec(task);
  const params=item.params,maxPages=tool.runner==="ppt"?16:30;
  const patch=fields=>change({params:{...params,...fields}});
  return <>
    {(!film||item.note||item.tool==="brief")&&<label>本步补充要求<input value={item.note} maxLength={500} onChange={e=>change({note:e.target.value})} placeholder="例如，突出产品外观"/></label>}
    {item.tool==="web"&&<label>本次读取的公开网址<input type="url" value={params.url||""} maxLength={2048} onChange={e=>patch({url:e.target.value})}/></label>}
    {item.tool==="search"&&<label>检索词<input value={params.query||""} maxLength={500} onChange={e=>patch({query:e.target.value})}/></label>}
    {params.pages&&<label>演示页数<input type="number" min="1" max={maxPages} value={params.pages} onChange={e=>patch({pages:Math.max(1,Math.min(maxPages,Math.trunc(+e.target.value)))})}/></label>}
    {!film&&["render","edit","timeline"].includes(item.tool)&&<div className="pa-pair">
      <label>交付画幅<select value={params.ratio||"16:9"} onChange={e=>patch({ratio:e.target.value})}>
        <option>16:9</option><option>9:16</option>{item.tool==="render"&&<option>1:1</option>}</select></label>
      <label>输出规格<select value={params.short||1080} onChange={e=>patch({short:Number(e.target.value)})}>
        <option value={720}>720p</option><option value={1080}>1080p</option>{item.tool==="render"&&<option value={2160}>4K 试编码</option>}</select></label>
    </div>}
    {item.tool==="timeline"&&!params.bridgeId&&!film&&<TimelineFields {...{item,task,patch}}/>}
    {item.tool==="pickImage"&&<>
      <label>选用第几张<input type="number" min="1" max="120" value={params.index??1}
        onChange={e=>patch({index:Math.max(1,Math.min(120,Math.trunc(+e.target.value)))})}/></label>
      <small>从 1 开始，先按勾选顺序数附件，再按步骤顺序数图片和尾帧。</small>
    </>}
    {item.tool==="story"&&<div className="pa-pair"><label>片长（秒）<input defaultValue={params.seconds||30} type="number" min="5" max="120" onBlur={e=>patch({seconds:Math.max(5,Math.min(120,+e.target.value))})}/></label>
      <label>每秒帧数<select value={params.fps||30} onChange={e=>patch({fps:Number(e.target.value)})}><option>30</option><option>60</option></select></label></div>}
    {["slice","crop","watermark","still","revise","rename","inpaint","openStudio"].includes(item.tool)&&<div className="pa-pair">
      {({slice:["列数","行数"],crop:["左裁 %","上裁 %","右裁 %","下裁 %"],watermark:["水印"],still:["截帧秒数"],revise:["原文","替换为"],rename:["文件名前缀"],openStudio:["原文（可选）","替换为"],inpaint:["选区左 %","选区上 %","选区宽 %","选区高 %"]})[item.tool].map((label,n)=>
        <label key={n}>{label}<input value={params["p"+n]??""} maxLength={120} onChange={e=>patch({["p"+n]:e.target.value})}/></label>)}
    </div>}
    {["shot","spatial"].includes(item.tool)&&<label>镜头编号<input type="number" min={1} max={24} value={params.shot||3}
      onChange={e=>patch({shot:Math.max(1,Math.min(24,Math.trunc(+e.target.value)))})}/></label>}
    {["score","foley"].includes(item.tool)&&<div className="pa-pair">
      {!film&&<label>长度（秒）<input type="number" min="1" max="120" value={params.seconds||30} onChange={e=>patch({seconds:Math.max(1,Math.min(120,+e.target.value))})}/></label>}
      <label>每分钟节拍<input type="number" min="40" max="200" value={params.bpm||""} placeholder="跟随工程" onChange={e=>patch({bpm:e.target.value})}/></label>
    </div>}
    {item.tool==="mix"&&<div className="pa-pair">{item.refs.map((id,i)=><label key={id}>{task.assets.find(a=>a.id===id)?.name} 音量 %
      <input type="number" min="0" max="150" value={params["gain"+i]??100} onChange={e=>patch({["gain"+i]:Math.max(0,Math.min(150,+e.target.value))})}/></label>)}</div>}
    {["crop","join","watermark"].includes(item.tool)&&<div className="pa-pair">
      <label>图片格式<select value={params.format||""} onChange={e=>patch({format:e.target.value})}>
        <option value="">按要求选择</option><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
      <label>最长边（像素）<input type="number" min="64" max="8192" value={params.maximum??4096} onChange={e=>patch({maximum:e.target.value})}/></label>
    </div>}
    {tool.local&&!params.bridgeId&&!film&&<LocalInputs {...{item,task,change}}/>}
    {tool.paid&&services?.({item,task,change})}
  </>;
}
const stepState=item=>item.status==="done"?"已检查":item.status==="ready"?"待执行":statusName(item.status);
const tag=item=>item.source==="platform"?item.limit?"最多 "+unitLabel(item.limit)+" 积分":item.model?"待设置上限":"待选择模型和上限":item.source==="own_key"?"自带 Key · 实价未知":item.source==="public"?"需公开网页授权":"本机免费";

export default function Plan({task,update,services,newPlan,retry,activeId,onStep,report}){
  const film=filmSpec(task);
  const editable=!task.approved&&(!film||!task.archiveOnly&&task.status!=="running");
  function apply(fn){
    try{update(fn());return true;}catch(e){report(e.message);return false;}
  }
  return <section className="pa-steps" data-agent="plan">
    <header><h3>制作方案</h3><small>{task.steps.filter(s=>s.status==="done").length} / {task.steps.length} 步</small></header>
    {film&&<FilmOverview task={task} spec={film}/>}
    {task.steps.map((item,i)=>{
      const meta=toolFor(item.tool),done=item.status==="done";
      const change=patch=>apply(()=>changeStep(task,item.id,patch));
      const canChange=editable&&!done&&!item.locked&&(!film||filmEditable(task,item));
      return <details key={item.id} className="pa-step" data-status={item.status} data-tool={item.tool} data-shot={item.params.filmShot}>
        <summary>
          <b>{done?<Check size={14}/>:i+1}</b>
          <div><strong>{item.label}{!film&&item.params.ratio&&" · "+item.params.ratio}{item.tool==="poster"&&" "+((item.params.n||0)+1)}</strong>
            <small>{film&&editable&&filmNeeds(item)||stepState(item)} · {tag(item)}{item.model&&" · "+(film?productionModelLabel(item.model):item.model)}</small></div>
          {item.locked&&<LockKeyhole size={14}/>}<ChevronDown size={14}/>
        </summary>
        <div className="pa-step-body">
          <p>{item.reason}</p><small>{meta.name} v{meta.version} · {meta.location} · {meta.quote}</small>
          {meta.paid&&<small>原请求号　{item.rid}</small>}
          <small>输入　{[...task.steps.filter(s=>item.deps.includes(s.id)).map(s=>s.label),...item.refs.map(id=>task.assets.find(a=>a.id===id)?.name)].join("、")||"本次要求"}</small>
          {canChange&&<StepConfig {...{item,task,change,services}}/>}
          {canChange&&film&&item.params.filmShot>0&&<FilmBatch {...{task,item,apply}}/>}
          {item.note&&(item.locked||!editable)&&<p>{item.note}</p>}
          {film&&!canChange&&item.params.prompt&&<p>{item.params.prompt}</p>}
          {item.error&&<p role="alert">{item.error}</p>}
          {item.elapsed!=null&&<small>耗时 {(item.elapsed/1000).toFixed(1)} 秒 · {item.source==="own_key"?"请查服务商账单":item.receipt?.units==null&&meta.paid?"待回执":unitLabel(item.receipt?.units||0)+" 积分"}</small>}
          <div className="pf-row">
            {item.outputs.length>0&&<button aria-pressed={item.id===activeId} onClick={()=>onStep(item.id)}>查看产物</button>}
            {editable&&(!film||done||filmEditable(task,item))&&<><button aria-pressed={item.locked} onClick={()=>change({locked:!item.locked})}>{item.locked?<LockKeyhole size={14}/>:<LockKeyholeOpen size={14}/>}{item.locked?"解锁":"锁定"}</button>
              {!done&&!film&&<button aria-label={"移除第 "+(i+1)+" 步"} disabled={item.locked||task.steps.length===1} onClick={()=>change(null)}><Trash2 size={14}/>移除</button>}</>}
            {!editable&&!task.archiveOnly&&task.status!=="running"&&<>
              <button onClick={()=>newPlan(item)}>{item.locked?"解锁":"锁定"}并另存版本</button>
              <button disabled={item.locked} onClick={()=>retry(item.id)}><RotateCcw size={14}/>从这一步重做</button>
            </>}
          </div>
        </div>
      </details>;
    })}
    {editable&&!film&&<ToolPicker policy={task.policy} onAdd={id=>apply(()=>appendTool(task,id))}/>}
  </section>;
}

export function Budget({task,update,report}){
  const pending=task.steps.filter(s=>s.source==="platform"&&s.dispatched&&!s.receipt).reduce((n,s)=>n+s.limit,0);
  return <div className="pa-budget">
    <div>已结算 {unitLabel(task.spent)} · 在途 {unitLabel(pending)} · 剩余 {unitLabel(Math.max(0,task.policy.budget-task.spent-pending))} 积分</div>
    {!task.approved&&filmSpec(task)&&<FilmBudget {...{task,update}}/>}
    {!task.approved&&task.steps.some(s=>s.source==="platform")&&<label>授权总额（积分）<CreditLimit value={task.policy.budget}
      change={budget=>update({...task,policy:{...task.policy,budget}})} report={report}/></label>}
    {task.steps.some(s=>s.source==="own_key")&&<p>自带 Key 由服务商另行计费，平台积分上限无法约束服务商账单。</p>}
  </div>;
}
