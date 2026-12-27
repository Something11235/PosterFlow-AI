import { strToU8, zipSync } from "fflate";

const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const invalid = () => { throw new Error("Excel 数据不完整，请让 AI 重新输出包含表头和数据行的工作表。"); };

function escapeXml(value) {
  return value.replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, ch => "\n\r\t".includes(ch) ? ch : "")
    .replace(/_x[\da-f]{4}_/gi, m => "_x005F_" + m.slice(1))
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// Plain text cells remain literal, even when starting with "=". Only explicit
// formula objects can use local arithmetic or a single range per aggregate.
function formulaCell(value) {
  if (typeof value !== "string" || value.length > 8192) invalid();
  const expression = value.replace(/^=/, "").toUpperCase().trim();
  const tokens = expression.match(/\$?[A-Z]{1,3}\$?[1-9]\d*|\d+(?:\.\d+)?|[A-Z]+|[^\s]/g) || [];
  let index = 0;
  const fail = () => { throw new Error("Excel 公式只支持本表单元格四则运算和 SUM、AVERAGE、MIN、MAX、COUNT 区域计算。"); };
  function reference() {
    const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/.exec(tokens[index++]);
    if (!match || Number(match[2]) > 1048576 || (match[1].length === 3 && match[1] > "XFD")) fail();
  }
  function expect(token) { if (tokens[index++] !== token) fail(); }
  function arithmetic(depth) {
    if (depth > 64) fail();
    for (;;) {
      if (tokens[index] === "-" || tokens[index] === "+") index++;
      const token = tokens[index];
      if (token === "(") {
        index++;
        arithmetic(depth + 1);
        expect(")");
      } else if (["SUM", "AVERAGE", "MIN", "MAX", "COUNT"].includes(token)) {
        index++;
        expect("(");
        reference();
        if (tokens[index] === ":") { index++; reference(); }
        expect(")");
      } else if (/^\d/.test(token)) {
        index++;
      } else reference();
      if (!["+", "-", "*", "/"].includes(tokens[index])) return;
      index++;
    }
  }
  arithmetic(0);
  if (index !== tokens.length) fail();
  return {formula:tokens.join("")};
}

function cell(value) {
  if (typeof value === "string") {
    if (value.length > 32767) throw new Error("Excel 单元格内容超过 32767 个字符，请拆分成多行。");
    return value;
  }
  if (value === null || typeof value === "boolean" || Number.isFinite(value)) return value;
  if (value && Object.hasOwn(value, "formula")) return formulaCell(value.formula);
  invalid();
}

function records(rows) {
  if (!Array.isArray(rows) || !rows.length) invalid();
  if (rows.every(Array.isArray)) return rows;
  if (rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) invalid();
  const fields = [...new Set(rows.flatMap(row => Object.keys(row)))];
  if (fields.length * rows.length > 500000) invalid();
  return [fields, ...rows.map(row => fields.map(k => Object.hasOwn(row, k) ? row[k] : null))];
}

// Used by CSV and TSV downloads as well. Leave quoting-sensitive values and
// leading zeroes intact so the caller can decide how to encode each cell.
export function parseDelimited(text, delimiter) {
  const fail = () => { throw new Error("分隔符或引号不完整，请让 AI 重新生成表格。"); };
  if (typeof text !== "string" || ![",", "\t"].includes(delimiter) || !text.trim()) fail();
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const rows = [];
  let field = "", quoted = false, closed = false, row = [];
  for (let i = 0; i <= source.length; i++) {
    const c = source[i] ?? "\n";
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === delimiter || c === "\n") {
      row.push(field);
      field = "";
      closed = false;
      if (c === "\n") { rows.push(row); row = []; }
    } else if (closed) fail();
    else if (c === '"' && !field) quoted = true;
    else field += c;
  }
  if (quoted) fail();
  return rows;
}

function parseTable(text) {
  const lines = text.split("\n");
  const divider = lines.findIndex(s => s.includes("|") && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?$/.test(s.trim()));
  let rows = [];
  if (divider > 0 && lines[divider - 1].includes("|")) {
    const split = s => s.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(v => v.trim().replaceAll("\\|", "|"));
    rows.push(split(lines[divider - 1]));
    for (const line of lines.slice(divider + 1)) {
      if (!line.includes("|")) break;
      rows.push(split(line));
    }
  } else {
    const delimiter = lines[0].includes("\t") ? "\t" : ",";
    rows = parseDelimited(text, delimiter);
    if (rows.length < 2 || rows[0].length < 2 || rows.some(row => row.length !== rows[0].length)) invalid();
  }
  return rows.map((row, i) => i ? row.map(v =>
    /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) && v.length <= 15 ? Number(v) : v) : row);
}

function sheetName(value, used, index) {
  let base = typeof value === "string" ? value : "";
  base = base.replace(/[\p{Cc}\p{Cs}*?:/\\[\]\ufffe\uffff]/gu, " ").replace(/^[\s']+|[\s']+$/g, "");
  if (!base || /^history$/i.test(base)) base = "工作表" + (index + 1);
  let suffix = "", name;
  for (let i = 2; ; i++) {
    name = base.slice(0, 31 - suffix.length).replace(/[\ud800-\udbff]$/, "").replace(/[' ]+$/, "") + suffix;
    if (!used.has(name.toUpperCase())) break;
    suffix = " (" + i + ")";
  }
  used.add(name.toUpperCase());
  return name;
}

export function parseSpreadsheet(source) {
  if (typeof source !== "string") invalid();
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "")
    .replace(/^(?:\x60{3}|~~~)[\w-]*\n([\s\S]*?)\n(?:\x60{3}|~~~)\s*$/, "$1");
  let data;
  if (/^\s*[{[]/.test(text)) {
    try { data = JSON.parse(text); } catch { invalid(); }
  } else data = {rows:parseTable(text)};
  const sheets = Array.isArray(data) ? [{rows:data}] : data.sheets ?? [data];
  if (!Array.isArray(sheets) || !sheets.length || sheets.length > 256) invalid();
  const names = new Set();
  let count = 0;
  return sheets.map((sheet, i) => {
    const rows = records(sheet?.rows);
    if (rows.length > 1048576 || !rows.some(row => row.some(v => typeof v === "string" ? v.trim() : v != null))) invalid();
    const name = sheetName(sheet.name, names, i);
    return {name, rows:rows.map(row => {
      count += row.length;
      if (row.length > 16384 || count > 500000) invalid();
      return row.map(cell);
    })};
  });
}

function letters(n) {
  let name = "";
  for (; n; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + (n - 1) % 26) + name;
  return name;
}

const styles = xml + `<styleSheet xmlns="${main}">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF17324E"/><name val="Microsoft YaHei"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF205499"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF5FF"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">${[0,2,3].map(fill => `<xf xfId="0" numFmtId="0" fontId="${fill===2?1:0}" fillId="${fill}" borderId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`).join("")}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(rows) {
  const widths = [];
  const body = rows.map((row, i) => {
    let lines = 1;
    const cells = row.map((value, j) => {
      const ref = `r="${letters(j+1)}${i+1}" s="${i===0?1:i%2?0:2}"`;
      widths[j] = widths[j] || 13;
      if (value === null) return `<c ${ref}/>`;
      if (typeof value === "number") return `<c ${ref}><v>${value}</v></c>`;
      if (typeof value === "boolean") return `<c ${ref} t="b"><v>${Number(value)}</v></c>`;
      if (typeof value === "object") return `<c ${ref}><f>${value.formula}</f></c>`;
      let height = 0;
      for (const line of value.split("\n")) {
        const size = line.replace(/\P{ASCII}/gu,"xx").length;
        widths[j] = Math.max(widths[j], Math.min(54, size + 5));
        height += Math.max(1, Math.ceil(size/49));
      }
      lines = Math.max(lines, height);
      return `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    });
    return `<row r="${i+1}" ht="${Math.min(405,lines*18+(i?5:10))}" customHeight="1">${cells.join("")}</row>`;
  });
  const ref = `A1:${letters(widths.length)}${rows.length}`;
  const cols = widths.map((w,j) => `<col min="${j+1}" max="${j+1}" width="${w}" customWidth="1"/>`);
  return xml + `<worksheet xmlns="${main}">
    <dimension ref="${ref}"/>
    <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols>${cols.join("")}</cols><sheetData>${body.join("")}</sheetData>
    ${rows.length > 1 ? `<autoFilter ref="${ref}"/>` : ""}
  </worksheet>`;
}

export async function buildSpreadsheet(source) {
  const sheets = parseSpreadsheet(source);
  const files = {};
  const relationships = rows => xml + `<Relationships xmlns="${packageRel}">${rows.map(([type, target], i) =>
    `<Relationship Id="rId${i+1}" Type="${rel}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
  const parts = sheets.map(({rows}, i) => {
    const path = `worksheets/sheet${i+1}.xml`;
    files["xl/" + path] = strToU8(sheetXml(rows));
    return ["worksheet", path];
  });
  parts.push(["styles", "styles.xml"]);
  files["xl/styles.xml"] = strToU8(styles);
  files["_rels/.rels"] = strToU8(relationships([["officeDocument", "xl/workbook.xml"]]));
  files["xl/_rels/workbook.xml.rels"] = strToU8(relationships(parts));
  files["xl/workbook.xml"] = strToU8(xml + `<workbook xmlns="${main}" xmlns:r="${rel}">
    <sheets>${sheets.map(({name},i) =>
      `<sheet name="${escapeXml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")}</sheets>
    <calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>`);
  files["[Content_Types].xml"] = strToU8(xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
    ${parts.map(([type, path]) => `<Override PartName="/xl/${path}" ContentType="${mime}.${type}+xml"/>`).join("")}
  </Types>`);
  return new Blob([zipSync(files)], {type:mime + ".sheet"});
}
