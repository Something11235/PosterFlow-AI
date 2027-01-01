import {automaticFilm} from "../../lib/agent/creativeSkills.js";
import {Clapperboard} from "lucide-react";
import {filmOptions,wantsShotFilm} from "../../lib/agent/filmPlan.js";
import {scopeFlags} from "../../lib/agent/plan.js";
import {omissions} from "../../lib/productionInstructions.js";
import "./shotFilmOptions.css";

export default function ShotFilmOptions({goal,options,assets,disabled,change,automatic,local}){
  const policy=scopeFlags(goal),{clean,noCaptions}=omissions(goal);
  const auto=!policy.onlyPlan&&!policy.free&&!policy.uploadsOnly&&!options.uploadsOnly&&
    !/ppt|幻灯片|演示[稿文]/i.test(clean)&&(automatic?automaticFilm(goal):wantsShotFilm(goal));
  const enabled=options.film===undefined?auto:!!options.film;
  const draft=options.film||{};
  const directed=!local&&enabled&&(draft.mode==="ai"||automatic&&options.film===undefined);
  const {seconds,count,ratio,voice,captions,music,effects}=filmOptions(goal,draft);
  const audio=assets.some(a=>a.kind==="audio");
  const patch=value=>change({...draft,...value});
  return <div className="pa-shot-options" data-agent="shot-film">
    <div className="pa-shot-pick"><button type="button" aria-pressed={enabled} disabled={disabled}
      onClick={()=>change(enabled?false:automatic?{mode:"ai"}:{})}>
      <Clapperboard size={16}/>逐镜制作短片
    </button>
    {enabled&&!local&&<div role="group" aria-label="短片参数">
      <button type="button" disabled={disabled} aria-pressed={directed} onClick={()=>change({mode:"ai"})}>AI 决定</button>
      <button type="button" disabled={disabled} aria-pressed={!directed}
        onClick={()=>change({count,seconds,ratio,voice,captions,music,effects})}>手动设置</button>
    </div>}</div>
    {directed&&<small>{automatic?"按你的要求制作，未指定的镜头、时长、画幅和声音交给 AI。":"确认执行后，AI 先设计分镜与参数，生成图片和视频前再请你批准。"}</small>}
    {enabled&&!directed&&<fieldset disabled={disabled}>
      <legend>AI 分镜 → 逐镜生图 → 图生视频 → 合成 MP4</legend>
      <div className="pa-shot-spec">
        <label>镜头数<input type="number" min={1} max={10} value={draft.count??count}
          onChange={e=>patch({count:e.target.value})} onBlur={()=>{if(draft.count==="")patch({count:undefined});}}/></label>
        <label>时长（秒）<input type="number" min={5} max={120} value={draft.seconds??seconds}
          onChange={e=>patch({seconds:e.target.value})} onBlur={()=>{if(draft.seconds==="")patch({seconds:undefined});}}/></label>
        <label>成片画幅<select value={ratio} onChange={e=>patch({ratio:e.target.value})}>
          <option value="16:9">横屏 16:9</option><option value="9:16">竖屏 9:16</option>
        </select></label>
      </div>
      <div className="pf-row">
        <label><input type="checkbox" checked={voice} disabled={policy.noVoice} onChange={e=>patch({voice:e.target.checked})}/>逐镜配音</label>
        <label><input type="checkbox" checked={captions} disabled={noCaptions} onChange={e=>patch({captions:e.target.checked})}/>字幕</label>
        <label><input type="checkbox" checked={audio?!policy.noScore&&draft.music!==false:music} disabled={policy.noScore}
          onChange={e=>patch({music:e.target.checked})}/>{audio?"附件配乐":"本机配乐"}</label>
        <label><input type="checkbox" checked={effects} disabled={policy.noScore||/(?:不要|不用|无需|无)音效/.test(goal)}
          onChange={e=>patch({effects:e.target.checked})}/>音效</label>
      </div>
      <small>{automatic?"可在要求中指定图片和视频模型，未指定时按镜头选择。":"确认执行前可选模型、音色和每镜上限。生成时请保持页面打开。"}</small>
    </fieldset>}
  </div>;
}
