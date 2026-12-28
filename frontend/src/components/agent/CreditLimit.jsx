import {unitLabel,units} from "../../lib/agent/catalog.js";

export default function CreditLimit({value,minimum=0,max=9999999.9999,change,report}){
  function validate(input,save){
    input.setCustomValidity("");
    try{
      const next=units(input.value);
      if(!input.validity.valid)throw new Error("请填写 "+minimum+" 至 "+max+" 积分，最多保留四位小数。");
      if(save&&next!==value)change(next);
    }catch(e){
      input.setCustomValidity(e.message);
      if(save)report(e.message);
    }
  }
  return <input key={value} data-credit="" type="number" inputMode="decimal" min={minimum} max={max}
    step="0.0001" required defaultValue={value||!minimum?unitLabel(value):""} placeholder="请确认上限"
    onChange={e=>validate(e.currentTarget,false)} onBlur={e=>validate(e.currentTarget,true)}/>;
}
