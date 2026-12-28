import {useEffect,useState} from "react";
import {inputChoices,inputProvenance} from "../../lib/agent/plan.js";
import CreditLimit from "./CreditLimit.jsx";
import {toolFor} from "../../lib/agent/catalog.js";
import {currentConnection,serviceHost} from "../../lib/agent/serviceCommon.js";
import {serviceConfig,serviceModels,musicVersions,pricePreview} from "../../lib/agent/serviceChoices.js";
import {SEED_AUDIO_LANGUAGES} from "../../lib/seedAudio.js";
import VoiceChoice from "./VoiceChoice.jsx";
import ModelPicker from "../ModelPicker.jsx";

function Choice({label,value,options,onChange}){
  return <label>{label}<select value={value??""} onChange={e=>onChange(options[e.target.selectedIndex]?.value)}>
    {options.map(o=><option key={String(o.value)} value={o.value}>{o.label||String(o.value)||"自动"}</option>)}</select></label>;
}
const requiredRights={personalVoice:"已获得此人授权，本次作品可以使用所选音色",soundReference:"已获录音及声音使用授权",dub:"已获原视频对白的翻配授权",adapt:"已获原音频的改编授权",inspo:"已获参考音频的使用授权"};
export default function ServiceFields({owner,context,item,task,change,report}){
  const {runner}=toolFor(item.tool),own=item.source==="own_key";
  const profile=currentConnection(owner,runner,context);
  const custom=!["tts","ppt","canvasAI"].includes(runner)&&!["search","sceneAI","gameAI","pageAI"].includes(item.tool);
  const metered=["chat","ppt","canvasAI"].includes(runner);
  const connected=profile?.mode==="own_key"&&!!(profile.key||profile.apiKey)&&!!serviceHost(profile);
  const [config,load]=useState(null),[issue,warn]=useState(""),[reload,retry]=useState(0);
  const currentRates=context.videoPricing.currentRates;
  useEffect(()=>{
    let live=true;
    serviceConfig(runner,{currentRates}).then(data=>{if(live){load(data);warn("");}})
      .catch(e=>{if(live)warn(e.message);});
    return ()=>{live=false;};
  },[runner,currentRates,reload]);
  const params=item.params,options=serviceModels(item,context,profile,config);
  const patch=fields=>change({params:{...params,...fields}});
  const preview=pricePreview(item,task,own&&runner==="video"?{...context,videoConnection:profile}:context,config);
  const versions=musicVersions(item.model);
  const {refs,deps:dependencies}=inputChoices(task,item.tool,task.steps.indexOf(item));
  const origins=inputProvenance(task,item).filter(f=>!item.refs.includes(f.id));
  const assets=refs.filter(a=>a.kind!=="text"&&(a.kind!=="document"||runner==="video"||/\.pptx$/i.test(a.name)));
  const setting=(key,value)=>patch({settings:{...params.settings,[key]:value}});
  return <div className="pa-service">
    {custom&&<Choice label="计费来源" value={item.source}
      options={[{value:"platform",label:"平台积分"},{value:"own_key",label:"自带 Key · 服务商实价未知"}]}
      onChange={source=>change({source,model:"",limit:0,params:{...params,origin:source==="own_key"?serviceHost(profile):"",settings:{},version:"",rights:false,voiceGrant:""}})}/>}
    {issue&&<button onClick={()=>retry(n=>n+1)}>{issue}　刷新配置</button>}
    {own&&<small>{connected?"服务地址　"+serviceHost(profile)+"，只使用当前账号配置。":"请先在相应工作区配置自带 Key，未连接时不会改用平台服务。"}</small>}
    <ModelPicker aria-label={item.label+"模型"} billingMode={item.source} value={item.model} options={options}
      disabled={!options.length||own&&!connected} onChange={model=>change({model,limit:0,params:{...params,origin:own?serviceHost(profile):"",settings:runner==="video"&&(task.policy.noScore||task.policy.noVoice)?{audio:false,generate_audio:false}:{},rights:false,voiceGrant:"",
        version:own&&profile.version||musicVersions(model)[0]||""}})}/>
    {item.tool.startsWith("mj")&&item.tool!=="mjReroll"&&<Choice label="使用原图" value={params.index||1}
      options={[1,2,3,4].map(value=>({value,label:"第 "+value+" 张"}))} onChange={index=>patch({index})}/>}
    {item.tool==="canvasPrompt"&&<div className="pa-pair">
      <Choice label="处理方式" value={params.mode||"polish"} onChange={mode=>patch({mode})}
        options={[{value:"draft",label:"起草"},{value:"polish",label:"润色"},{value:"complete",label:"续写"}]}/>
      <Choice label="文字用途" value={params.target||"image"} onChange={target=>patch({target})}
        options={Object.entries({image:"图像",negative:"负面词",video:"视频",music:"音乐",lyrics:"歌词",ppt:"PPT",tavern:"酒馆",text:"文字"}).map(([value,label])=>({value,label}))}/>
    </div>}
    {item.tool==="canvasStory"&&<label>分镜数<input type="number" min={1} max={16} value={params.count||6}
      onChange={e=>patch({count:Math.max(1,Math.min(16,Math.trunc(+e.target.value)))})}/></label>}
    {["pptRevise","pptMotion","pptPage","pptEdit"].includes(item.tool)&&<div className="pa-pair">
      <label>指定页码<input type="number" min={1} max={100} value={params.page||1}
        onChange={e=>patch({page:Math.max(1,Math.min(100,Math.trunc(+e.target.value)))})}/></label>
      {item.tool==="pptEdit"&&<label>文字框序号<input type="number" min={1} max={256} value={params.textIndex||1}
        onChange={e=>patch({textIndex:Math.max(1,Math.min(256,Math.trunc(+e.target.value)))})}/></label>}
    </div>}
    {["sceneAI","gameAI","pageAI"].includes(item.tool)&&<small>会发送本步选定的工程源文件和参考资料。只提交一次，结果存为新副本并隔离试跑。</small>}
    {item.tool==="pptEdit"&&<small>仅发送页标题、背景色和选中的一个文字框。其余文字、图片与备注留在本机。</small>}
    {["pptRevise","pptMotion"].includes(item.tool)&&<small>只发送所选页的文字或动效对象、标题和页码。原稿文件留在本机。</small>}
    {runner==="music"&&versions.length>0&&<Choice label="模型版本" value={params.version}
      options={versions.map(value=>({value}))} onChange={version=>patch({version})}/>}
    {runner==="tts"&&<Choice label="系统音色" value={params.voice||""} options={[{value:"",label:"选择朗读音色"},
      ...(config?.tts_voices||[]).map(v=>({value:v.id,label:v.displayName||v.name}))]} onChange={voice=>patch({voice})}/>}
    {item.tool==="personalVoice"&&<VoiceChoice key={item.source+"-"+item.model}
      options={{...own&&profile,mode:item.source,authHeaders:context.authHeaders}}
      disabled={owner==="guest"||!item.model||own&&!connected} {...{params,patch}}/>}
    {runner==="tts"&&<label>语速<select value={params.speed||1} onChange={e=>patch({speed:Number(e.target.value)})}>
      {[.75,1,1.25,1.5,1.75,2].map(v=><option key={v} value={v}>{v} 倍</option>)}</select></label>}
    {runner==="music"&&!task.policy.noVoice&&<label className="pa-check"><input type="checkbox" checked={params.instrumental!==false}
      onChange={e=>patch({instrumental:e.target.checked})}/>只要纯音乐</label>}
    {item.tool==="dub"&&<Choice label="译成" value={params.language||"zh"} onChange={language=>patch({language})}
      options={Object.entries(SEED_AUDIO_LANGUAGES).map(([value,label])=>({value,label}))}/>}
    {preview.controls?.length>0&&<div className="pa-pair">{preview.controls.map(c=>
      c.type==="checkbox"?<label key={c.key} className="pa-check"><input type="checkbox" checked={!!c.effectiveValue}
        onChange={e=>setting(c.key,e.target.checked)}/>{c.label}</label>:
      c.type==="number"?<label key={c.key}>{c.label}<input type="number" min={c.min} max={c.max} step={c.step}
        value={params.settings?.[c.key]??c.effectiveValue??""} onChange={e=>setting(c.key,e.target.value)}/></label>:
      <Choice key={c.key} label={c.label||c.key} options={c.options} value={c.effectiveValue}
        onChange={v=>setting(c.key,v)}/>)}</div>}
    {!item.tool.startsWith("mj")&&!["search","dub","dialogue","canvasAnalysis","pptMotion","finalVideo"].includes(item.tool)&&<label>{["speech","voice","personalVoice"].includes(item.tool)?"朗读原文":"发给模型的要求"}
      <textarea rows={2} value={params.prompt||""} maxLength={4000}
        placeholder={["speech","voice","personalVoice"].includes(item.tool)?"留空使用本步补充要求或前一步文稿":"留空使用本次任务要求"} onChange={e=>patch({prompt:e.target.value})}/></label>}
    {preview.error&&<p role="alert">{preview.error}</p>}
    {!own&&<><small>{preview.detail} {preview.charge>0&&"预留 "+preview.charge+" 积分。"}</small>
      <label>本步上限（积分）<CreditLimit key={item.model} value={item.limit} minimum={metered?0.01:0.0001}
        max={metered?100:undefined} change={limit=>change({limit})} report={report}/></label>
      {preview.charge>0&&item.limit!==Math.round(preview.charge*10000)&&
        <button onClick={()=>change({limit:Math.round(preview.charge*10000)})}>按预计预留额设置上限</button>}
    </>}
    {assets.length+dependencies.length>0&&<details><summary>选择本步使用的资料</summary>
      {[["refs",assets],["deps",dependencies]].map(([field,items])=>items.map(a=>
        <label key={a.id} className="pa-check"><input type="checkbox" checked={item[field].includes(a.id)}
          onChange={e=>change({[field]:e.target.checked?[...item[field],a.id]:item[field].filter(id=>id!==a.id)})}/>{a.name||a.label}</label>))}
    </details>}
    {origins.length>0&&<small>前置结果涉及　{origins.map(f=>f.name).join("、")}。本步使用前置结果，原件只按直接勾选的范围发送。</small>}
    {requiredRights[item.tool]&&<label className="pa-check"><input type="checkbox" checked={!!params.rights} disabled={item.tool==="personalVoice"&&!params.voiceGrant}
      onChange={e=>patch({rights:e.target.checked})}/>{requiredRights[item.tool]}</label>}
    {(item.deps.length>0||item.refs.length>0)&&<label className="pa-check"><input type="checkbox" checked={!!item.allowUpload}
      onChange={e=>change({allowUpload:e.target.checked})}/>允许将上面列出的输入发给本步模型</label>}
  </div>;
}
