import {mediaOptions} from "./mediaService.js";
import {mediaInputs} from "./serviceChoices.js";
import {quantities} from "../productionInstructions.js";
import {frameChoices} from "./visualIntent.js";

const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const series=(text,regex)=>[...text.matchAll(regex)].at(-1)?.[1];

export function videoSettings(item,task,scope,values){
  const refs=mediaInputs(item,task);
  const goal=quantities(task.goal.normalize("NFKC"));
  const resolution=series(goal,/(?:^|[^a-z0-9])(360p|480p|540p|720p|1080p|2160p|4k)\b/ig)?.toLowerCase().replace("2160p","4k");
  const duration=series(goal,/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/ig);
  const ratios=frameChoices(goal);
  const ratio=values.ratio||ratios.at(-1);
  let fields=[];
  const params=item.params.settings={...item.params.settings};
  const read=()=>mediaOptions(item,scope,refs);
  const select=(field,wanted,label)=>{
    if(wanted==null||wanted==="")return;
    const option=field?.options?.find(o=>same(o.value,wanted)||same(o.label,wanted));
    if(!field||field.disabled||!option){
      const err=new Error("当前模型不支持"+label+" "+wanted+"，请选择可用的"+label+"。");
      if(field?.options?.length)err.choice={kind:label==="画幅"?"ratio":field.key,values:field.options};
      throw err;
    }
    params[field.key]=option.value;
  };
  const pick=(pattern,key,wanted,title)=>{
    const field=read().controls.find(c=>pattern.test(c.label)||c.key===key);
    select(field,values[key]??wanted,title);
  };
  pick(/清晰度|分辨率/,"resolution",resolution,"清晰度");
  pick(/^时长|生成时长|视频时长/,"duration",duration,"时长");
  const aspect=read().controls.find(c=>/画幅|比例/.test(c.label));
  if(ratios.length>1&&!values.ratio)throw Object.assign(new Error("这段视频用哪个画幅？"),{choice:{kind:"ratio",values:ratios}});
  select(aspect,ratio,"画幅");
  const audio=read().controls.find(c=>["generate_audio","audio"].includes(c.key));
  const sound=values.sound??(/关闭原声|不要声音|静音|无声|不要原声/.test(goal)?"no":/开启原声|带声音|有声视频|生成声音/.test(goal)?"yes":null);
  if(sound!=null){
    if(!audio||audio.disabled)throw new Error("这款模型不能单独切换声音，请换一个视频模型。");
    params[audio.key]=sound==="yes";
  }
  const {controls,settings,quote}=read();
  for(const c of controls){
    const key=/画幅|比例/.test(c.label)?"ratio":c.key;
    if(c.disabled||!c.options?.length||!["duration","resolution","ratio"].includes(key))continue;
    fields.push({kind:key,title:key==="ratio"?"画幅":key==="duration"?"时长":"清晰度",
      current:settings.params[c.key],values:c.options});
  }
  if(audio&&!audio.disabled)fields.push({kind:"sound",title:"生成声音",current:settings.params[audio.key]?"yes":"no",
    values:[{value:"yes",label:"开启"},{value:"no",label:"关闭"}]});
  item.params.settings={...params,...Object.fromEntries(controls.filter(c=>["duration","resolution",aspect?.key,audio?.key].includes(c.key)&&
    settings.params[c.key]!=null).map(c=>[c.key,settings.params[c.key]]))};
  return {fields,quote};
}
