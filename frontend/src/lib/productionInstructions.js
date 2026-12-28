// Parse only numbers next to production units. Never rewrite the user's original
// brief, brand names, search terms or the text handed to a service.
const digits="零一二三四五六七八九";
const places={十:10,百:100,千:1000};
function decimal(text){
  const [whole,part]=text.replaceAll("两","二").replaceAll("〇","零").split("点");
  const digit=char=>digits.indexOf(char);
  let value=0;
  if(/[十百千]/.test(whole)){
    let previous=10000,current=null;
    for(const char of whole){
      const scale=places[char];
      if(!scale){
        if(current&&digit(char))return text;
        current=digit(char);
      }else{
        if(scale>=previous)return text;
        value+=(current??1)*scale;
        previous=scale;
        current=null;
      }
    }
    value+=current||0;
  }else value=Number([...whole].map(digit).join(""));
  return String(value)+(part?"."+[...part].map(digit).join(""):"");
}

export function quantities(text){
  return text.replace(/[０-９．]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0))
    .replace(/(?<![零〇一二两三四五六七八九十百千])[零〇一二两三四五六七八九十百千]{1,12}(?:点[零〇一二两三四五六七八九]{1,8})?(?=\s*(?:个?积分|(?:个\s*)?(?:分镜|镜头|镜)|页|秒|分钟?|张|幅|版|帧))/g,decimal);
}

export function durationSeconds(text,otherwise=30){
  const value=quantities(text);
  const minutes=value.match(/(\d+(?:\.\d+)?)\s*分(?:钟|(?=\s*\d+\s*秒)|(?=半))(?:\s*(?:(\d+(?:\.\d+)?)\s*秒|(半)))?/);
  if(minutes)return Number(minutes[1])*60+Number(minutes[2]||(minutes[3]?30:0));
  const seconds=value.match(/(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
  return seconds?Number(seconds[1]):otherwise;
}

const forbidden=/请勿|禁止|无需|不要|不需要|不用|不必|不想|别|无|不/;
const object=/(?:背景音乐|配乐|音乐|任何声音|声音|旁白|人声|配音|字幕|海报|封面|视频|短片|背景图|图片|生图|重绘|歌曲|音效|游戏|PPT)/;
const omit=new RegExp("(?:"+forbidden.source+")"+String.raw`\s*(?:再|额外)?\s*(?:使用\s*AI|用\s*AI|AI|实际)?\s*(?:生成|制作|添加|加入|配上|做|写|加|出|带|提供)?\s*(?:任何|新的)?`+
  object.source+"(?:[、和及与或]"+object.source+")*","gi");

export function omissions(goal){
  let skipped="";
  const clean=goal.replace(omit,match=>{skipped+=match+" ";return "";});
  const silent=/(?<!不要)(?<!不用)静音|无声(?:版|片|视频)?|不要任何声音/.test(goal);
  return {
    clean,
    noVoice:silent||/配音|人声|旁白|声音/.test(skipped),
    noScore:silent||/配乐|音乐|声音/.test(skipped),
    noCaptions:skipped.includes("字幕")
  };
}
