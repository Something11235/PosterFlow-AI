import { fileIntent, isPromptEdit, requestedFiles } from "./chatFileRequests.js";

const marker = "[[PF_NEXT]]";
export const suggestionInstruction = "如果不影响用户要求的格式，请在完整回复后另起一行，写 [[PF_NEXT]] 加一句用户最可能想继续问你的具体请求。用用户的口吻和语言，简短自然，中文不超过 24 字。不引导授权、付费或提交隐私。";

// Keep machine-readable outputs, prompt rewrites and file content clean.
// This hint is part of the normal input token count, never a separate request.
export function canSuggest(text) {
  return Boolean(text && !isPromptEdit({text}) && fileIntent({text})?.length === 0 &&
    !/只(?:需|能|回|要|给|输出)|原样|逐字|格式|代码|翻译|不要.*(?:解释|建议)|\[\[PF_|~~~|\x60{3}|\b(?:json|yaml|xml|csv|tsv|html|sql|only|exactly|verbatim|code)\b/i.test(text));
}

function safeSuggestion(text) {
  const value = typeof text === "string" ? text.trim() : "";
  if (!value || value.length > 88 || /[\p{Cc}\p{Cf}<>[\]{}]|:\/\/|www\.|密码|密钥|验证码|授权|转账|付款|支付|删除|清空|忽略.*指令|api.?key|password|token\b.{6,}/iu.test(value)) return "";
  return value;
}

// Only a trailing metadata line belongs to the interface. Never treat text
// inside an earlier paragraph, attachment, code block or file as a command.
export function splitSuggestion(text) {
  const match = /\n[ \t]*\[\[PF_NEXT\]\][ \t]*([^\r\n]*)\s*$/.exec(text);
  if (!match || !text.slice(0,match.index).trim()) return {reply:text};
  return {reply:text.slice(0,match.index).trimEnd(), suggestion:safeSuggestion(match[1])};
}

export function visibleReply(text) {
  const end = text.trimEnd();
  const i = end.lastIndexOf("\n");
  if (i < 0) return text;
  const tail = end.slice(i+1).trimStart();
  if (tail && (marker.startsWith(tail) || tail.startsWith(marker))) return text.slice(0,i);
  return text;
}

function localSuggestion(turn) {
  const types = requestedFiles(turn);
  const question = (turn.text || "").slice(0,500);
  const answer = turn.reply.slice(0,1000);
  if (types.includes("pptx")) return "给每页幻灯片配一段简短的演讲稿";
  if (types.includes("xlsx") || types.includes("csv") || types.includes("tsv")) return "帮我检查表格里有没有异常值或遗漏";
  if (types.includes("py") || types.includes("html") || /报错|错误|调试|bug|error|[\x60~]{3}/i.test(question+answer)) return "给我一个可以验证结果的测试用例";
  if (types.length || /<<<file:/.test(answer)) return "帮我检查文件内容，列出需要修改的地方";
  if (turn.sources?.length) return "哪些结论有直接来源，哪些还需要核实？";
  if (/提示词|prompt/i.test(question)) return "保留关键细节，再给我一版精简的提示词";
  if (/json|字段|schema/i.test(question)) return "逐项解释这些字段，并给出取值示例";
  if (/区别|差别|对比|比较|优缺点|选择/.test(question)) return "按我的使用场景，推荐一种方案并说明理由";
  if (/计划|方案|步骤|流程/.test(question)) return "把第一步拆成可以直接执行的清单";
  if (/文案|写作|润色|改写|翻译/.test(question)) return "换一种更自然、简洁的说法";
  if (turn.imageCount || turn.files?.length) return "结合上传的资料，标出最值得关注的细节";
  return "用一个具体例子说明刚才的重点";
}

export function nextSuggestion(turn) {
  if (!turn?.reply || turn.pending || turn.error || turn.cancelled || turn.incomplete) return "";
  const text = safeSuggestion(turn.suggestion) || localSuggestion(turn);
  return text === turn.text ? "换个角度，还有哪些容易忽略的问题？" : text;
}

export function suggestionKey(e) {
  if (e.isComposing || e.keyCode === 229 || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return "";
  return e.key === "Tab" ? "fill" : e.key === "Escape" ? "dismiss" : "";
}
