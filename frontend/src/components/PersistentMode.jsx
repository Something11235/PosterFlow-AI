import { Infinity as InfinityIcon } from "lucide-react";
import { defaultPlan, requestCeiling } from "../lib/persistent";
import "./persistentMode.css";

export default function PersistentMode({value, onChange, disabled, custom, preview}) {
  return <div className="pf-persistent" data-on={!!value}>
    <button type="button" role="switch" aria-checked={!!value} aria-label="持续模式"
      disabled={disabled} onClick={()=>onChange(value ? null : {...defaultPlan})}>
      <InfinityIcon size={18} aria-hidden />持续模式
      <span>自动复核与改进</span>
      <i aria-hidden />
    </button>
    {value && !custom &&
      <div className="pf-persistent-limits">
        <label>本次积分上限
          <select disabled={disabled} value={value.budget} aria-label="持续模式积分上限"
            onChange={e=>onChange({...value, budget:Number(e.target.value)})}>
            {[1,2,5,10,20,50,100].map(n=><option key={n} value={n}>{n} 积分</option>)}
          </select>
        </label>
      </div>}
    {preview && value && <p>仅预览 · 这些设置不会执行任务或扣费。</p>}
    {!preview && value && <p>AI 判断达标或没有新进展时自动结束。{custom ? "自带 API 由服务商计费。" : "含首次生成，按实际用量计费。"}
      最多发起 {requestCeiling(custom)} 次请求。请保持页面打开，可随时停止。</p>}
  </div>;
}
