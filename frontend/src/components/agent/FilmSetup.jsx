import {productionModelLabel} from "../../lib/agent/modelIntent.js";
import {ArrowDown,ChevronRight,Clapperboard,Copy,ShieldCheck} from "lucide-react";
import {unitLabel} from "../../lib/agent/catalog.js";
import {filmBatch,filmBudget,filmNeeds,setFilmInputs,syncFilmService} from "../../lib/agent/filmSetup.js";
import "./filmSetup.css";

const groups={search:"资料检索",split:"分镜脚本",generate:"分镜图",reference:"分镜图",animate:"图生视频",speech:"系统配音",voice:"配音",personalVoice:"个人音色"};
const shots=steps=>"第 "+steps.map(s=>s.params.filmShot).join("、")+" 镜";
function jump(section,index){
  const step=section.querySelectorAll(":scope > .pa-step")[index];
  if(step)step.open=true;
  const target=step?.querySelector("summary")||section.closest(".pa-control").querySelector(".pa-approve input,.pa-approve button");
  target?.focus({preventScroll:true});
  target?.scrollIntoView({block:"start"});
}
export function FilmOverview({task,spec}){
  const {total,missing}=filmBudget(task);
  const hasPlatform=task.steps.some(s=>s.source==="platform");
  const over=total>task.policy.budget;
  return <div className="pa-film-overview">
    <strong><Clapperboard size={17}/>{spec.filmCount} 个镜头 · {spec.seconds} 秒 · {spec.ratio}{spec.filmCaptions?" · 字幕":""}</strong>
    <small>{task.approved?"点击查看各步进度。完成后可以单独重做某一镜。":
      "按顺序选模型"+(spec.filmCount>1?"，首镜设置可同步":"")+"。核对输入授权和总额，确认后自动合成。"}</small>
    <div className="pa-film-groups">{Object.entries(groups).map(([tool,label])=>{
      const steps=task.steps.filter(s=>s.tool===tool);
      if(!steps.length)return null;
      const pending=steps.filter(s=>task.approved?s.status!=="done":filmNeeds(s));
      const target=pending.find(s=>!s.locked)||pending[0]||steps[0];
      const models=[...new Set(steps.map(s=>s.model).filter(Boolean))];
      const selected=models.length===1?productionModelLabel(models[0]):models.length?models.length+" 个模型":"";
      const own=steps.filter(s=>s.source==="own_key").length;
      const amount=steps.reduce((n,s)=>n+(s.receipt?.units??s.limit),0);
      return <button type="button" key={tool} data-stage={tool} onClick={e=>jump(e.currentTarget.closest(".pa-steps"),task.steps.indexOf(target))}>
        <b>{label}</b><span>{steps.length-pending.length}/{steps.length}</span>
        <small>{amount>0&&unitLabel(amount)+" 积分 "}{own>0&&"自带 Key "}{!amount&&!own&&!task.approved?selected||"待设置":""}</small>
        <ChevronRight size={14}/>
      </button>;
    })}</div>
    {hasPlatform&&<small>已结算与待执行上限合计 {unitLabel(total)} 积分{missing>0&&" · "+missing+" 步未设上限"}</small>}
    {!task.approved&&<button type="button" className="pa-film-total" onClick={e=>jump(e.currentTarget.closest(".pa-steps"))}>
      {over?"总额不足，去核对":"核对授权"}{hasPlatform&&" · "+unitLabel(task.policy.budget)+" 积分"}<ArrowDown size={14}/>
    </button>}
  </div>;
}

export function FilmBatch({task,item,apply}){
  const {targets,inputs}=filmBatch(task,item.id);
  if(!targets.length&&inputs.length<2)return null;
  const all=inputs.every(s=>s.allowUpload);
  const files=task.assets.filter(a=>inputs.some(s=>s.refs.includes(a.id))).map(a=>a.name);
  const content=["voice","speech"].includes(item.tool)?"朗读原文":
    item.tool==="animate"?"统一风格、画面与运镜要求、对应分镜图":"统一风格、画面与运镜要求";
  return <div className="pa-film-batch">
    {targets.length>0&&<>
      <small>{shots(targets)} 将改用本镜的服务、模型、参数{item.tool==="speech"?"、音色":""}
        {item.source==="platform"?"和每镜 "+unitLabel(item.limit)+" 积分上限":"，由服务商独立计费"}。保留每镜文案，变更后需重新授权。</small>
      <button type="button" data-film="sync" onClick={()=>apply(()=>syncFilmService(task,item.id))}>
        <Copy size={15}/>同步到其余 {targets.length} 镜
      </button>
    </>}
    {inputs.length>1&&<>
      <small>{shots(inputs)} · {groups[item.tool]} · {item.source==="platform"?"平台":item.params.origin} · {item.model}</small>
      <small>每镜发送本镜的{content}。{files.length>0&&"参考文件包括 "+files.join("、")+"。"}</small>
      <button type="button" data-film="inputs" aria-pressed={all} onClick={()=>apply(()=>setFilmInputs(task,item.id,!all))}>
        <ShieldCheck size={15}/>{all?"撤销这 "+inputs.length+" 镜的输入授权":"允许发送这 "+inputs.length+" 镜的输入"}
      </button>
    </>}
  </div>;
}

export function FilmBudget({task,update}){
  const {total,missing,canSet}=filmBudget(task);
  if(!task.steps.some(s=>s.source==="platform"))return null;
  return <div className="pa-film-budget">
    <p>已结算与待执行上限合计 {unitLabel(total)} 积分{missing>0&&"（另有 "+missing+" 步未设上限）"}</p>
    {canSet?<button type="button" onClick={()=>update({...task,policy:{...task.policy,budget:total}})}>
      将授权总额设为 {unitLabel(total)} 积分
    </button>:!missing&&total>task.policy.budget&&<small>超出预算，请降低每步上限或修改要求。</small>}
  </div>;
}
