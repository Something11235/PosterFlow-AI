import {toolFor} from "../../lib/agent/catalog.js";

export default function TimelineFields({item,task,patch}){
  const params=item.params;
  const files=kind=>[
    ...item.refs.map(id=>task.assets.find(f=>f.id===id)).filter(f=>f?.kind===kind).map(f=>f.name),
    ...task.steps.flatMap((s,i)=>!item.deps.includes(s.id)?[]:s.status==="done"?
      s.outputs.filter(f=>f.kind===kind).map(f=>f.name):toolFor(s.tool).outputs.includes(kind)?["来自第 "+(i+1)+" 步"]:[]),
  ];
  function seconds(key,title,placeholder="0"){
    return <label>{title}<input type="number" min="0" step="0.001" value={params[key]??""} placeholder={placeholder}
      onChange={e=>patch({[key]:e.target.value})}/></label>;
  }
  function volume(key,value){
    return <label>音量 %<input type="number" min="0" max="100" value={params[key]??value}
      onChange={e=>patch({[key]:e.target.value})}/></label>;
  }
  const audio=files("audio");
  return <>
    <div className="pa-pair">
      <label>片段间转场<select value={params.transition||"cut"} onChange={e=>patch({transition:e.target.value})}>
        <option value="cut">直接切换</option><option value="blend">叠化</option>
        <option value="slide">平移</option><option value="dip">淡入黑场</option>
      </select></label>
      {params.transition!=="cut"&&seconds("overlap","重叠时长（秒）","0.25")}
      <label>原声音量 %<input type="number" min="0" max="100" value={params.originalGain??100}
        onChange={e=>patch({originalGain:e.target.value})}/></label>
    </div>
    {files("video").map((name,i)=><details key={i}>
      <summary>片段 {i+1} · {name}</summary>
      <div className="pa-pair">
        {seconds("in"+i,"原片起点（秒）")}{seconds("out"+i,"原片终点（秒）","片尾")}
        {seconds("split"+i,"片内分割（秒）","不分割")}
      </div>
      <div className="pf-row">
        <label className="pa-check"><input type="checkbox" checked={!!params["mute"+i]}
          onChange={e=>patch({["mute"+i]:e.target.checked})}/>静音此段</label>
        <label className="pa-check"><input type="checkbox" checked={!!params["copy"+i]}
          onChange={e=>patch({["copy"+i]:e.target.checked})}/>本段后追加副本</label>
      </div>
    </details>)}
    {audio.map((name,i)=><details key={i}><summary>音频 {i+1} · {name}</summary>
      <div className="pa-pair">
        <label>用途<select value={params["role"+i]||"music"} onChange={e=>patch({["role"+i]:e.target.value})}>
          <option value="music">背景音乐</option><option value="voice">对白 / 配音</option>
        </select></label>
        {seconds("offset"+i,"开始（秒）")}{volume("gain"+i,params["role"+i]==="voice"?100:30)}
      </div>
    </details>)}
    {files("srt").length>0&&<details><summary>修改字幕</summary>
      <div className="pa-pair">
        {seconds("cueOffset","整体推迟（秒）")}
        <label>要改的字幕序号<input type="number" min="1" value={params.cueIndex??1}
          onChange={e=>patch({cueIndex:e.target.value})}/></label>
      </div>
      <label>替换文字<input maxLength={500} value={params.cueText||""} placeholder="留空保留原文"
        onChange={e=>patch({cueText:e.target.value})}/></label>
    </details>}
  </>;
}
