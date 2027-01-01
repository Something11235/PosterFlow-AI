import {toolFor} from "./catalog.js";
import {createStep} from "./plan.js";
import {quantities} from "../productionInstructions.js";

// An existing video being trimmed or inspected is an input, not an order for
// another video. Select only the requested tools and their compatible inputs.
export function fileSteps(goal,assets){
  const q=quantities(goal);
  const steps=[];
  function add(tool,params={}){
    const accepts=toolFor(tool).inputs;
    const inputs=assets.filter(a=>accepts.includes("file")||accepts.includes(a.kind));
    if(!inputs.length)throw new Error("「"+toolFor(tool).name+"」需要原件。点「＋ → 添加制作附件」选好文件后告诉我继续。");
    if((tool==="join"||tool==="mix")&&inputs.length<2)throw new Error("请添加至少两份素材，再告诉我继续。");
    steps.push(createStep(tool,params,[],inputs.map(f=>f.id)));
  }
  if(/反推提示词/.test(q))add("describe",{prompt:goal});
  if(/取帧|截帧|首帧|尾帧|最后一帧/.test(q)){
    const time=q.match(/第?\s*(\d+(?:\.\d+)?)\s*秒.{0,5}(?:取帧|截帧|画面)/)?.[1];
    add("still",time!=null?{p0:time}:/首帧/.test(q)?{p0:"0"}:{});
  }
  if(/音轨(?!分离)|转.{0,3}wav|提取.{0,12}(?:声音|音频)/i.test(q)&&!/合并音轨/.test(q))add("wav");
  if(/参数/.test(q))add("probe");
  if(/网格切分|九宫格切|切图/.test(q))add("slice");
  if(/拼接图|拼图/.test(q))add("join");
  if(/加水印/.test(q)){
    const label=q.match(/水印(?:文字|内容)?[为是用：:，\s]*[「“"]([^」”"]+)[」”"]/u)?.[1]||
      q.match(/[「“"]([^」”"]+)[」”"]/)?.[1]||goal.split("\n").at(1)?.trim();
    if(!label)throw new Error("水印上要写什么？请直接发文字。");
    add("watermark",{p0:label.slice(0,80)});
  }
  if(/裁剪|裁切|压缩图片|图片转/.test(q)){
    const params={};
    if(/裁剪|裁切/.test(q)){
      for(const [i,side] of ["左","上","右","下"].entries()){
        const amount=q.match(new RegExp(side+"(?:边|侧)?(?:裁掉|去掉|裁去|裁剪|截去|裁)?\\s*(\\d+)"))?.[1];
        if(amount)params["p"+i]=amount;
      }
      if(!Object.keys(params).length)throw new Error("要裁去多少像素？例如「左边 20，右边 20」。");
    }
    if(/压缩图片/.test(q)){
      params.format=/webp/i.test(q)?"webp":"jpeg";
      params.maximum=Math.min(8192,Number(q.match(/(?:最长边|长边|最大|到)\s*(\d+)\s*(?:px|像素)/i)?.[1]||1920));
      params.quality=82;
    }
    add("crop",params);
  }
  if(/重命名|批量命名|批量改名/.test(q))add("rename",{p0:q.match(/[「“"]([^」”"]+)[」”"]/)?.[1]||"素材"});
  if(/分析节拍/.test(q))add("beats");
  if(/混音|合并音轨/.test(q))add("mix");
  if(/提取文档/.test(q))add("extract");
  return steps;
}
