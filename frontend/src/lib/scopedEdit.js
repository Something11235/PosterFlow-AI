// A command may identify a single shot, never expand the caller's selection.
const ordinal=/第\s*([0-9０-９零〇一二两三四五六七八九十]+)\s*(?:个)?\s*镜(?:头)?/gu;
function number(raw){
  const value=raw.normalize("NFKC").replaceAll("两","二").replaceAll("〇","零");
  if(/^\d+$/.test(value))return Number(value);
  const digit=c=>"零一二三四五六七八九".indexOf(c);
  if(/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(value)){
    const [l,r]=value.split("十");
    return (l?digit(l):1)*10+(r?digit(r):0);
  }
  return digit(value);
}

export function singleShotIndex(instruction) {
  const ids=Array.from(instruction.matchAll(ordinal),match=>number(match[1]));
  if(new Set(ids).size>1||/所有镜|全部镜|每一?镜|其他镜|其它镜|整片|全片|所有节点|第[\d一二三四五六七八九十]+[至到、和与及-]/.test(instruction))
    throw new Error("请一次只选一个镜头或节点。跨工作区修改请另行指定范围。");
  if(!ids.length)return null;
  if(!Number.isSafeInteger(ids[0])||ids[0]<=0)throw new Error("请使用有效的镜头编号。");
  return ids[0]-1;
}

export function changeText(before,instruction,field){
  const text=instruction.replace(ordinal,"").trim().replace(/^(?:请|仅|只|帮我|将|把|的|这个|当前|节点|镜头名称|画面描述|景别|镜头与运镜|运镜|提示词|镜头|，|,|\s)+/u,"");
  const substitution=text.match(/^(.+?)\s*(?:换成|改成|改为|替换为)\s*(.+)$/u);
  const clean=s=>s.trim().replace(/^[“「"]|[”」"]$/g,"");
  let after="";
  if(substitution&&before.includes(clean(substitution[1]))){
    after=before.replaceAll(clean(substitution[1]),()=>clean(substitution[2]));
  }else if(/^(?:改成|改为|替换为|换成|改写成|设置为|设置成|写成|设为|改到|[:：])/.test(text)){
    after=clean(text.replace(/^(?:改成|改为|替换为|换成|改写成|设置为|设置成|写成|设为|改到|[:：])/,""));
  }else if(/^(?:追加|加上|添加|补充|加入)/.test(text)){
    after=[before,clean(text.replace(/^(?:追加|加上|添加|补充|加入)[:：]?/,""))].filter(Boolean).join("，");
  }else if(/^(?:去掉|删除|移除)/.test(text)){
    after=before.replaceAll(clean(text.replace(/^(?:去掉|删除|移除)/,"")),"");
  }else if(field==="camera"&&/^(?:大?特写|近景|中景|全景|远景|俯拍|仰拍|推镜|环绕|跟拍)/.test(text))after=text;
  if(!after?.trim()||after===before)throw new Error("未找到明确的改动。可写「改为特写」「追加窗边的光」「把蓝色换成金色」，或选择 AI 润色。");
  return after;
}

export function verifyScopedEdit(edit,current,undo=false){
  if((undo?edit.after:edit.before)!==current)throw new Error("选中内容已经变化，请重新预览。");
  const next=undo?edit.before:edit.after;
  if(typeof next!=="string"||(!undo&&!next.trim())||next.length>edit.maxLength)throw new Error("修改内容为空或超过 "+edit.maxLength+" 字。");
  return next;
}
