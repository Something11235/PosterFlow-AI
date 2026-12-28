// Only known extensions can produce downloads. No provider code is run here.
export const formats = {
  docx: ["Word 文档", "Word 文稿，用 # 和 ## 标示标题", "文档"],
  pdf: ["PDF 文档", "PDF 文稿，用 # 和 ## 标示标题，纯文本分段，不写生成 PDF 的代码", "文档"],
  xlsx: ["Excel 工作簿", '输出严格 JSON {"sheets":[{"name":"表1","rows":[["名称","数量"],["甲",2]]}]}。第一行是表头，数字用数值，可多张表。计算可用 {"formula":"SUM(B2:B5)"}，限本表单元格四则运算及 SUM/AVERAGE/COUNT/MIN/MAX', "工作簿"],
  pptx: ["PowerPoint 演示文稿", '输出严格 JSON {"title":"封面标题","subtitle":"副标题","slides":[{"title":"页标题","bullets":["具体内容","具体内容"]}]}。每页 3 至 5 个简明要点，写实际内容。封面另占一页，按指定总页数安排，单页或无需封面时省略顶层 title 和 subtitle', "演示文稿"],
  html: ["HTML 网页", "完整独立 HTML 网页，包含 doctype、内嵌样式和脚本", "index"],
  py: ["Python 脚本", "完整 Python 源代码，保留缩进", "main"],
  md: ["Markdown", "Markdown 正文", "说明"],
  txt: ["纯文本", "纯文本正文", "文本"],
  csv: ["CSV 表格", "英文逗号分隔，首行表头，含逗号、换行或引号的字段用双引号包住，内部双引号写两次", "表格"],
  tsv: ["TSV 表格", "用真实制表符分列，首行表头", "表格"],
  json: ["JSON 数据", "严格 JSON，无注释或尾逗号", "数据"],
  yaml: ["YAML 配置", "有效 YAML，空格缩进", "配置"],
  sql: ["SQL 脚本", "SQL 语句，说明写成注释", "查询"],
  srt: ["SRT 字幕", "标准 SRT 字幕，含编号和时分秒毫秒时间码，段落之间空一行", "字幕"],
};

const aliases = {python:"py", python3:"py", htm:"html", word:"docx", doc:"docx", markdown:"md", text:"txt",
  ppt:"pptx", powerpoint:"pptx", excel:"xlsx", xls:"xlsx", yml:"yaml",
  "幻灯片":"pptx","演示文稿":"pptx","演示稿":"pptx","演示文档":"pptx","工作簿":"xlsx","电子表格":"xlsx",
  "纯文本":"txt","文本文档":"txt","文本文件":"txt","记事本":"txt","网页":"html","字幕文件":"srt"};
export function fileType(value) {
  const key = value.toLowerCase();
  return Object.hasOwn(aliases,key) ? aliases[key] : Object.hasOwn(formats,key) ? key : "";
}

// Classify the user's instruction before attaching reference documents or chat history.
export function isPromptEdit({text = "", format}) {
  if (format && format !== "chat") return false;
  const sample = text.trim();
  const command = sample.length > 360 ? sample.slice(0, 220) + "\n" + sample.slice(-140) : sample;
  if (/(?:生成|写|做|开发|制作|实现|创建)[^。！？\n：:]{0,24}(?:工具|网页|脚本|程序|插件|应用|代码|文件)[^。！？\n：:]{0,20}(?:提示[词语]|prompt)|(?:提示[词语]|prompt)的?(?:工具|网站|程序|插件|应用|脚本|网页|代码|表单)/i.test(command)) return false;
  if (!/(?:优化|润色|改写|完善|扩写|精简|调整|修改|重写|补全|改进|enhance|rewrite|improve|polish|optimize)[^。！？\n]{0,42}(?:提示[词语]|prompt)|(?:提示[词语]|prompt)[^。！？\n]{0,30}(?:优化|润色|改写|完善|调整|修改|重写|扩写|精简)/i.test(command)) return false;
  // Explicit requests to also deliver source or files take priority.
  return !/(?:并|然后|再|同时|之后|接着|最后|还要|另外|直接输出|直接给我|and\s+|then\s+)[^。！？\n：:]{0,18}(?:代码|脚本|文件|网页|编程|code|file)|(?:导出|保存|打包|下载)(?:为|成)?\s*(?:文件|pdf|docx|word|html|txt|md|py|pptx?|powerpoint|excel|xlsx|csv|tsv|json|srt|sql|xml|ya?ml|markdown)\b/i.test(command);
}

const typePattern = /\b(?:python3?|py|pdf|html?|docx?|word|md|markdown|txt|pptx?|powerpoint|xlsx?|excel|csv|tsv|json|ya?ml|sql|srt)\b|电子表格|工作簿|幻灯片|演示文稿|演示稿|演示文档|纯文本|文本文件|文本文档|记事本|字幕文件|网页/gi;
const deliver = /文件|下载|附件|导出|保存|打包|文档|脚本|\.([a-z0-9]{2,8})\b|\b(?:file|download|export|save)\b/i;
const action = /生成|写|做|导出|打包|制作|创建|新建|给我|下载|转[为成换]|保存|输出|整理|制成|改成|制表|来[份个张套]|需要|我要|提供|create|make|generate|export|download|save|convert|prepare|write/i;
const convert = /(?:导出|转换?|保存|整理|生成|打包|输出|制作|改|做|制|写|另存)(?:为|成)|(?:export|convert|save)\s+(?:as|to)\s+|\bto\s+(?=xlsx|excel|pptx?|powerpoint|pdf|word|docx|csv|json)/i;
const standalone = /^(?:请|麻烦|帮我|给我|能否|可以|能不能|你能|你能不能|我想|我想要|想要|一下|\s)*(?:做|生成|给|写|制作|整理成|输出|创建|导出|保存|来|要|需要|我要)/;
const spreadsheet = /预算表|考勤表|排班表|收支表|明细表|数据表|统计表|成绩表|课程表|表格文件/;

// [] means regular chat, null lets the model pick a file type for an explicit
// download request. Never inspect attachment text or previous replies for intent.
export function fileIntent({text = "", format, discussion}) {
  if (isPromptEdit({text, format})) return [];
  if (Object.hasOwn(formats,format)) return [format]; // old saved turns
  const sample = text.trim();
  const prompt = sample.length > 2400 ? sample.slice(0,1200) + "\n" + sample.slice(-1200) : sample;
  if (discussion && /还没想好|尚未确定|可能做|先聊|先讨论|先分析|从哪(?:里)?入手|给些?思路|有什么建议|该选哪|是否适合|可以做什么|只写提纲|只要大纲/.test(prompt) &&
      !/下载|导出|打包|另存/.test(prompt)) return [];
  if (!action.test(prompt) ||
      /(?:不要|不需要|不用)(?:生成|导出|下载|文件)|只(?:需|要)?(?:给|看|输出)?(?:代码|文字|文本)|\b(?:how (?:to|can)|do not (?:create|generate|export))\b/i.test(prompt)) return [];
  if (/能生成哪些|支持哪些|(?:告诉我|说说|教我|解释|讲讲)[^。！？\n]{0,24}(?:如何|怎么|怎样)/.test(prompt)) return [];
  if (/(?:如何|怎么|怎样)/.test(prompt) && !standalone.test(prompt)) return [];
  if (/^(?:帮我|给我|请|麻烦|能否)*(?:看看|分析|读取|总结|解释|概括|检查|解读|教我)/.test(prompt) && !/输出|生成|导出|转为|做成|整理成|制作|下载/.test(prompt)) return [];
  // Drop named inputs in "把 Excel 转成 PPT" and "根据 PDF 和表格制作演示文稿".
  const output = prompt.split(convert).at(-1).replace(/^[^。！？\n]{0,40}?(?:根据|参考|基于|读取|结合|用这|使用这|分析|上传的|按照|对照)[^。！？\n]{0,160}?(?=制作|做|创建|写|生成|导出|输出)/, "");
  if (/生成.*(?:pdf|html|pptx?|excel|xlsx|word).*的\s*(?:python|py)\s*(?:文件|脚本|程序)/i.test(output)) return ["py"];
  const types = new Set();
  for (const match of output.matchAll(typePattern)) {
    const ext = fileType(match[0]);
    const before = output.slice(0,match.index);
    const after = output.slice(match.index+match[0].length);
    if (/(?:不要|无需|别用|不用|不含|不需要|不生成|不要输出)\s*$/.test(before)) continue;
    // References and implementation technologies are not extra deliverables.
    if (/^\s*(?:里|中|内|文件里的|表格中的|的内容|转成|转换|导出为|教程|使用方法|公式|函数|宏|大纲|提纲)/.test(after)) continue;
    if (/^(?:py|json|sql|yaml)$/.test(ext) && !deliver.test(prompt) && !convert.test(prompt)) continue;
    if (/^(?:py|json|sql|yaml)$/.test(ext) && /(?:用|通过|基于|使用|with|using)\s*$/i.test(before) && !/^\s*(?:文件|脚本)/.test(after)) continue;
    types.add(ext);
  }
  if (types.size) return [...types];
  if (spreadsheet.test(output) || (/表格/.test(output) && (deliver.test(prompt) || standalone.test(prompt) || convert.test(prompt)))) return ["xlsx"];
  if (/(?:生成|制作|导出|创建|做|给我|整理成|打包|保存为|转成)[^。！？\n]{0,24}(?:可下载|文件|文档)|(?:给我|供我|提供|打包|直接)下载|downloadable file/i.test(prompt)
    && !/分析|读取|解读|解释|文件夹|上传文件|\b(?:jpg|png|mp4|mp3|exe|svg|zip|gif|psd)\b/i.test(prompt)) return null;
  return [];
}

export const requestedFiles = turn => fileIntent(turn) || [];

export function fileInstruction(turn) {
  const types = fileIntent(turn);
  if (types?.length === 0) return "";
  const start = types ? "交付可下载文件：" : "用户希望下载文件，请按用途自行选择最适合的格式。若需要补充信息或所需格式不受支持，直接用文字说明。支持的格式：";
  return start + (types || Object.keys(formats)).map(k => k + "（" + formats[k][1] + "）").join("、") +
    "。每个文件独立输出，第一行写 <<<file:文件名.扩展名>>>，接着换行写完整内容，最后单独一行写 <<<endfile>>>。" +
    "使用指定或简洁的文件名。不要额外代码围栏、说明、链接或 Base64。本站负责排版、打包和下载。";
}
