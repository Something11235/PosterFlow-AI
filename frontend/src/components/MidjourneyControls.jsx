import { useId } from "react";
import { Check, ChevronDown } from "lucide-react";
import { imageCreditCost, imageResolutionSpec, isMidjourney, MIDJOURNEY_V9 } from "../lib/provider";

function Slider({label, value, onChange, max, step=1}) {
  return <label className="block text-xs text-text-secondary">
    <span className="flex justify-between gap-2">{label}<span className="font-mono text-accent">{value}</span></span>
    <input className="h-7 w-full cursor-pointer accent-accent" type="range" min={0} max={max} step={step}
      value={value} aria-label={label} onChange={e=>onChange(Number(e.target.value))}/>
  </label>;
}

export default function MidjourneyControls({model,settings={},onChange,referenceCount=0,billingMode="platform"}) {
  const id = useId();
  if (!isMidjourney(model)) return null;
  const v9 = model === MIDJOURNEY_V9;
  const edit = !v9 && referenceCount > 0 && settings.mj_action === "edits";
  const set = key => value => onChange({...settings,[key]:value});
  const weightMax = model === "midjourney-niji-8" ? 2 : 3;
  const choice = (key, value, label, active, detail) => <button key={key + value} type="button" aria-pressed={active}
    onClick={()=>set(key)(value)} className={`min-h-11 rounded-lg border px-2 py-2 text-sm transition ${active
      ? "border-accent bg-accent/10 text-accent" : "border-border-subtle bg-bg-primary/40 text-text-secondary hover:border-accent/60"}`}>
    <span className="flex items-center justify-center gap-1 font-semibold">{active && <Check size={14}/>}{label}</span>
    {detail && <span className="mt-1 block text-xs">{detail}</span>}
  </button>;
  return <div className="mb-4 space-y-3">
    <fieldset>
      <legend className="mb-2 w-full text-sm font-medium text-text-secondary">
        <span className="flex flex-wrap items-center justify-between gap-2">
          {v9 ? "Fast 快速" : "生成速度"}
          <span className="rounded-md bg-accent/10 px-2 py-1 text-xs font-semibold text-accent">固定生成 {imageResolutionSpec(model).fixedCount} 张</span>
        </span>
      </legend>
      <div className="grid grid-cols-2 gap-2">
        {v9 ? <>
          {choice("mj_hd", !settings.mj_hd, "原生高清", !!settings.mj_hd, billingMode === "platform" ? "+1 积分 / 张" : "提高分辨率")}
          {choice("mj_thinking", !settings.mj_thinking, "思考模式", !!settings.mj_thinking, billingMode === "platform" ? "+2 积分 / 张" : "先思考再绘制")}
        </> : ["relax","fast"].map(speed=>choice("mj_speed",speed,speed==="fast"?"Fast 快速":"Relax 悠闲",
          speed===(settings.mj_speed||"relax"),billingMode==="platform" && imageCreditCost(model,0,"","png",speed)+" 积分 / 张"))}
      </div>
    </fieldset>
    {v9 && (settings.mj_hd || referenceCount > 0) && <p className="text-xs leading-5 text-text-muted">
      {settings.mj_hd && "高清画幅范围为 1:4 至 4:1。"}
      {referenceCount > 0 && "参考图用于引导构图。如需按指令编辑原图，请切换到 V8.2 或 Niji 8。"}
    </p>}
    {!v9 && referenceCount > 0 && <fieldset>
      <legend className="mb-2 text-sm font-medium text-text-secondary">参考图用途</legend>
      <div className="grid grid-cols-2 gap-2">
        {choice("mj_action","imagine","参考构图",!edit)}
        {choice("mj_action","edits","指令编辑",edit)}
      </div>
      <p className="mt-1 text-xs leading-5 text-text-muted">{edit?"在提示词中描述要保留和修改的部分，例如保留人物，更换服装。":"参考图片内容与构图，生成新画面。"}</p>
    </fieldset>}
    <details className="group rounded-lg border border-border-subtle bg-bg-primary/30 text-text-secondary">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm">
        风格与高级参数<ChevronDown size={16} className="transition group-open:rotate-180"/>
      </summary>
      <div className="space-y-2 px-3 pb-3">
        <Slider label="风格化" value={settings.mj_stylize ?? 100} max={1000} onChange={set("mj_stylize")}/>
        <Slider label="变化程度" value={settings.mj_chaos ?? 0} max={100} onChange={set("mj_chaos")}/>
        <Slider label="奇异度" value={settings.mj_weird ?? 0} max={3000} onChange={set("mj_weird")}/>
        {referenceCount > 0 && !edit && <Slider label="参考图权重" value={Math.min(settings.mj_iw ?? 1,weightMax)} max={weightMax} step={0.1} onChange={set("mj_iw")}/>}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <label>随机种子<input className="mt-1 min-h-10 w-full rounded-md border border-border-default bg-bg-primary px-2" placeholder="随机" type="number" min="0" max="4294967295"
            value={settings.mj_seed ?? ""} onChange={e=>set("mj_seed")(e.target.value===""?undefined:Number(e.target.value))}/></label>
          <label>风格代码<input className="mt-1 min-h-10 w-full rounded-md border border-border-default bg-bg-primary px-2" placeholder="数字或 random" maxLength={10}
            value={settings.mj_sref || ""} onChange={e=>set("mj_sref")(e.target.value)}/></label>
        </div>
        {settings.mj_sref?.trim() && <Slider label="风格权重" value={settings.mj_sw ?? 100} max={1000} onChange={set("mj_sw")}/>}
        <div className="flex flex-wrap gap-x-3 text-xs">
          {Object.entries({mj_raw:"原始风格",mj_tile:"无缝平铺",...(!v9 && {mj_hd:"原生高清"})}).map(([key,label])=>
            <label key={key} htmlFor={id+key} className="flex min-h-10 items-center gap-1">
              <input id={id+key} type="checkbox" className="accent-accent" checked={Boolean(settings[key])} onChange={e=>set(key)(e.target.checked)}/>{label}
            </label>)}
        </div>
        {!v9 && settings.mj_hd && <p className="text-xs text-text-muted">原生高清结果不支持再次 2× 放大。</p>}
        <button type="button" className="min-h-8 text-xs text-accent" onClick={()=>onChange(v9 ? {mj_hd:settings.mj_hd,mj_thinking:settings.mj_thinking} : {mj_speed:settings.mj_speed,mj_action:settings.mj_action})}>重置高级参数</button>
      </div>
    </details>
  </div>;
}
