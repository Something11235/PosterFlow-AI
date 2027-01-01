import {createStep} from "./plan.js";
import {tableData} from "./content.js";

// A general report must come from the user's material or an authorised
// writing call. The product proposal sample is never a substitute for either.
function manualTitle(quoted,goal,doc,pdf){
  if(!quoted||!/原样|直接转|只用本机|本地排版/.test(goal))return "";
  const named=goal.match(/(?:标题|命名)(?:为|是|叫)?[「“"]([^」”"]+)[」”"]/);
  return named?.[1]?.replace(/[\\/:*?"<>|]/g,"").trim().slice(0,40)||(doc?"文稿":pdf?"排版文档":"数据表");
}
export function documentSteps(goal,assets,free){
  const refs=assets.filter(f=>["text","document"].includes(f.kind));
  const steps=[];
  const add=(tool,params,deps=[],inputs=[])=>{
    const step=createStep(tool,params,deps,inputs);
    steps.push(step);
    return step.id;
  };
  const source=refs.length?[add("extract",{},[],refs.map(f=>f.id))]:[];
  const brief=add("brief",{},source);
  const sheet=/报价表|报表|表格|清单表|excel|xlsx/i.test(goal);
  const pdf=/pdf/i.test(goal);
  const doc=/word|docx/i.test(goal)||!sheet&&!pdf;
  const quoted=goal.match(/(?:原文|内容|原话|文字|保存|导出|排版|原样|请将|把)[：:是为\s]*[「“"]([^」”"]+)[」”"]/);
  const topic=goal.match(/[「“《]([^」”》\n]{1,36})[」”》]/)?.[1]?.replace(/[\\/:*?"<>|]/g,"").trim();
  const title=manualTitle(quoted,goal,doc,pdf)||((goal.split(/[，,。：:\n]/)[0].replace(/^(?:(?:请|我想|给我|帮我|做成|制作|生成|整理|下载|写|创建|一份|一个|做个|做|输出|导出|转成|排版|把|用)\s*)+/,"")
    .replace(/(?:excel|word|docx|xlsx|pdf|文档|文件|[\\/:*?"<>|])/gi,"").replace(/\s+/g," ").trim().replace(/^的|的$/g,"").trim().slice(0,40)||"创作文件"));
  const manual=free||!!quoted&&!/续写|润色|扩写|改写/.test(goal)||source.length&&/(?:原样|直接转|格式转换|转换格式)/.test(goal);
  if(manual&&!source.length&&!quoted&&!sheet)throw new Error("请添加含正文的制作附件，或把原文放在引号中。我会在本机排版，不调用模型。");
  if(doc||pdf){
    const written=manual?source:[add("write",{format:"article",prompt:goal},source)];
    const params={article:true,title,...(manual&&quoted&&{literal:quoted[1]})};
    if(doc)add("document",params,[brief,...written]);
    if(pdf)add("pdf",params,[brief,...written]);
  }
  if(sheet){
    const rows=orderLines(goal);
    if(rows.length&&!source.length&&/报价|单价|小计/.test(goal)){
      add("table",{article:true,title:topic?topic+"-报价表":title,order:rows},[brief]);
    }else if(manual){
      if(!source.length&&!quoted)throw new Error("请把表头和数据贴在引号里，或添加表格制作附件。");
      add("table",{article:true,title,literal:quoted?.[1]||""},[brief,...source]);
    }else{
      const written=add("write",{format:"spreadsheet",prompt:goal},source);
      add("table",{article:true,title},[brief,written]);
    }
  }
  return steps;
}

export function orderLines(goal){
  const rows=[];
  for(const line of goal.split(/[；;\n。]/)){
    const match=line.match(/([^：:，,、\s]{1,40})\s*(?:单价|报价)[为是￥¥\s：:]*(\d{1,8}(?:\.\d{1,2})?)\s*元?\s*[，,、\s]*数量[为是共\s：:]*(\d{1,6})(?!\d)/);
    if(!match)continue;
    rows.push([match[1],Number(match[2]),Number(match[3])]);
  }
  return rows.length===(goal.match(/(?:单价|报价)(?=[为是￥¥\s：:]*\d)/g)||[]).length?rows:[];
}
export const documentInstruction=format=>format==="spreadsheet"?
  '根据用户提供的资料生成可编辑表格。只返回 JSON {"sheets":[{"name":"工作表名","rows":[["列名","列名"],["内容",1]]}]}。首行为表头，缺失数据标为待确认，保留数值类型，不写公式、外链或脚本。':
  "交付可直接放入文件的完整正文。第一行是简洁标题。根据实际主题组织内容，不要套用产品宣传模板。只依据提供的信息写具体事实，不够的信息注明待补充。不要加开场白、制作说明、下载链接或代码围栏。";

export async function documentSource(step,text){
  const {order,literal}=step.params;
  if(order)return JSON.stringify(tableData({rows:order}));
  const raw=String(literal||text).trim();
  if(!raw)throw new Error("没有完整正文，未生成空文件。");
  if(step.tool!=="table")return raw;
  const {parseSpreadsheet}=await import("../chatSpreadsheet.js");
  const sheets=parseSpreadsheet(raw);
  if(sheets.some(s=>s.rows.some(r=>r.some(c=>typeof c==="object"&&c!==null))))
    throw new Error("当前表格包含未核对的公式，未写入文件。请要求仅使用普通数据。");
  return raw;
}
