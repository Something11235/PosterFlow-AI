import { quantities } from "../productionInstructions.js";

const number = value => Number(quantities(value+"张").slice(0,-1));
const image = String.raw`(?:@?图\s*([零〇一二两三四五六七八九十百\d]+)|第\s*(\d+)\s*张(?:图片|图|照片)?)`;
const position = String.raw`(首帧|尾帧)`;
const placement = String.raw`(?:作为|设为|用作|当作|做为|当成|设置为|作|当|做|是|为|放在|放到|放|[：:])`;
const phrases = [
  new RegExp(image+String.raw`\s*`+placement+String.raw`\s*`+position,"g"),
  new RegExp(position+String.raw`\s*(?:选用|选择|使用|用|取|改成|设为|选|是|为|[：:])\s*`+image,"g"),
];
const sequence = new RegExp(String.raw`(?:参考图|图片|素材|多图)?\s*(?:顺序(?:为|是|按|改成|改为|设为)?|排列为|排成|依次(?:用|按|为)?|按)\s*[:：]?\s*(`+image+String.raw`(?:\s*(?:[,，、→>]|然后|再|和)\s*`+image+String.raw`)+)`,"g");

// Resolve only unambiguous production attachment numbers. A mention in a
// scene description is not an instruction to reassign a file.
export function pictureIntent(goal, images) {
  const text=quantities(goal.normalize("NFKC"));
  const ends={};
  const conflict="请给首帧和尾帧各指定一张不同的制作图片。";
  const invalid="请核对图号，按制作附件中图片的顺序从图 1 开始编号。";
  const seen=new Set();
  if (/(?:不要|不用|拒绝|不选|别用|不能|排除)(?:再|去|选|用|使用|把|将|设置|设为|作|当|做|为|\s){0,6}(?:首帧|尾帧|顺序|图\s*[一二三四五六七八九十\d])/.test(text)
      && /首帧|尾帧|多图参考/.test(text)) return {error:"请直接写明要使用的图号和顺序，避免选中已排除的图片。"};
  for (const [i,re] of phrases.entries()) {
    for (const m of text.matchAll(re)) {
      const label=i?m[1]:m[3], idx=number(i?m[2]||m[3]:m[1]||m[2]);
      if (!images[idx-1]) return {error:invalid};
      if (ends[label] && ends[label]!==idx) return {error:conflict};
      ends[label]=idx;
      seen.add(m[0]);
    }
  }
  const orders=[...text.matchAll(sequence)];
  if (seen.size && orders.length) return {error:"请只选用首尾帧或多图参考中的一种方式。"};
  if (seen.size) {
    if (images.length===2) {
      ends.首帧??=3-ends.尾帧;
      ends.尾帧??=3-ends.首帧;
    }
    if (!ends.首帧 || !ends.尾帧 || ends.首帧===ends.尾帧) {
      if (images.length===1 && ends.首帧===1 && !ends.尾帧) return {mode:"animate", refs:images};
      return {error:conflict};
    }
    return {mode:"ends",refs:[images[ends.首帧-1],images[ends.尾帧-1]],reason:"首帧用图 "+ends.首帧+"，尾帧用图 "+ends.尾帧};
  }
  if (orders.length && /视频|宣传片|短片|可灵|Seedance|多图参考|参考多张图/i.test(text) && !/只(?:生成|做|要|画)(?:一张)?(?:图片|海报|插画)/.test(text)) {
    const indices=[...orders[0][1].matchAll(new RegExp(image,"g"))].map(m=>number(m[1]||m[2]));
    if (orders.length!==1 || new Set(indices).size!==indices.length || indices.some(n=>!images[n-1])) return {error:invalid};
    return {mode:"videoReference", refs:indices.map(n=>images[n-1]),reason:"参考图按制作附件中的 "+indices.join("、")+" 排列"};
  }
  return null;
}
