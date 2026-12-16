import { strToU8, zipSync } from "fflate";

export const formats = {
  chat: ["普通对话", ""],
  docx: ["Word 文档", "按 Word 文稿撰写，用 # 和 ## 标示标题，段落间换行。"],
  md: ["Markdown", "按 Markdown 文档撰写。"],
  txt: ["纯文本", "按纯文本格式撰写，不使用 Markdown。"],
};
export function contentFor(turn) {
  const sources = turn.files?.map(file => "参考资料 " + JSON.stringify(file.name) + "\n" + file.text) || [];
  const format = formats[turn.format]?.[1];
  return [turn.text, format && format + "只返回正文，本站负责生成文件。", ...sources].filter(Boolean).join("\n\n");
}

export function contextFor(turns, next) {
  const messages = [{ role: "user", content: contentFor(next) }];
  let budget = 228000 - new TextEncoder().encode(messages[0].content).length;
  for (const turn of turns.slice(-15).reverse()) {
    if (!turn.reply) continue;
    const input = contentFor(turn);
    budget -= new TextEncoder().encode(input + turn.reply).length;
    if (budget < 0) break;
    messages.unshift({role:"user", content:input}, {role:"assistant", content:turn.reply});
  }
  return messages;
}

function wordDocument(text) {
  const xml = s => s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const paragraphs = text.split(/\r?\n/).map(line => {
    const h = line.match(/^(#{1,6})\s+/);
    const size = h ? (h[1].length === 1 ? 36 : 30) : 22;
    return '<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr>' +
      (h ? "<w:b/>" : "") + '<w:sz w:val="' + size + '"/></w:rPr><w:t xml:space="preserve">' +
      xml(line.slice(h?.[0].length || 0)) + "</w:t></w:r></w:p>";
  }).join("");
  return zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paragraphs + "</w:body></w:document>"),
  });
}

export function makeFile(turn, format) {
  const name = (turn.text.replace(/[\\/:*?"<>|\s]+/g, " ").trim().slice(0, 36) || "AI 对话") + "." + format;
  return format === "docx"
    ? new File([wordDocument(turn.reply)], name, {type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"})
    : new File([turn.reply], name, {type: format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8"});
}

export async function chatRequest(headers, rid, body, onDelta) {
  const response = await fetch(body ? "/api/chat/messages" : "/api/chat/requests/" + encodeURIComponent(rid), {
    headers: {...headers, Accept:"application/x-ndjson", "Content-Type":"application/json"},
    method: body ? "POST" : "GET", credentials:"include", cache:"no-store",
    body: body && JSON.stringify({...body, request_id:rid}), signal:AbortSignal.timeout(body ? 210000 : 20000),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status < 500 || data.code === "AI_CHAT_MODEL_UNAVAILABLE") {
      throw Object.assign(new Error(data.message || "请求未完成，请检查登录状态。"), {rejected:true});
    }
    throw new Error("暂时无法确认结果。");
  }
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return response.json();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "", pending = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (pending + value).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line);
      if (event.type === "delta") { text += event.text; onDelta(text); }
      if (event.type === "done") return event;
      if (event.type === "error") throw new Error(event.message);
    }
  }
  throw new Error("连接中断，请查询原消息。");
}
