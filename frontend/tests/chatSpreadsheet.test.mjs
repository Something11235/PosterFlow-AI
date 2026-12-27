import test from "node:test";
import assert from "node:assert/strict";
import {strFromU8, unzipSync} from "fflate";
import {buildSpreadsheet, parseSpreadsheet, parseDelimited} from "../src/lib/chatSpreadsheet.js";

test("Excel download is an editable workbook with linked sheets, typed cells and frozen headers", async () => {
  const source = JSON.stringify({sheets:[
    {name:"明细/表", rows:[["产品", "数量", "单价", "金额", "已付"], ["<A> & B\u0001", 3, 12.5, {formula:"=B2*C2"}, true],
      ["001", null, "=SUM(A2:A3)", {formula:"sum($D$2:D2) / (1 + 0.05)"}, false]]},
    {name:"明细:表", rows:[["摘要", ...Array(26).fill("列")], ["保留\n换行"]]},
  ]});
  const blob = await buildSpreadsheet(source);
  assert.equal(blob.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  const zip = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const xml = path => strFromU8(zip[path]);
  assert.match(xml("[Content_Types].xml"), /spreadsheetml.sheet.main\+xml/);
  assert.match(xml("_rels/.rels"), /xl\/workbook.xml/);
  assert.match(xml("xl/_rels/workbook.xml.rels"), /rId2.*worksheets\/sheet2.xml/);
  assert.match(xml("xl/workbook.xml"), /明细 表.*明细 表 \(2\)/);
  assert.match(xml("xl/styles.xml"), /<cellXfs/);
  const sheet = xml("xl/worksheets/sheet1.xml");
  assert.match(sheet, /state="frozen"/);
  assert.match(sheet, /<autoFilter ref="A1:E3"/);
  assert.match(sheet, /&lt;A&gt; &amp; B<\/t>/);
  assert.match(sheet, /<v>12.5<\/v>/);
  assert.match(sheet, /<f>B2\*C2<\/f>/);
  assert.match(sheet, /<f>SUM\(\$D\$2:D2\)\/\(1\+0.05\)<\/f>/);
  assert.match(sheet, /t="b"><v>0<\/v>/);
  assert.match(sheet, /t="inlineStr"><is><t xml:space="preserve">=SUM\(A2:A3\)<\/t>/);
  assert.match(xml("xl/worksheets/sheet2.xml"), /r="AA1"/);
});

test("Excel handles standard tables in text, fenced JSON and record arrays", () => {
  const expected = [["产品","数量"], ["001",2]];
  for (const input of [
    "产品,数量\n001,2", "产品\t数量\n001\t2",
    "表格如下\n| 产品 | 数量 |\n| --- | ---: |\n| 001 | 2 |\n\n完成",
    '~~~json\n[{"产品":"001","数量":2}]\n~~~',
    JSON.stringify(expected), JSON.stringify({rows:expected}),
  ]) assert.deepEqual(parseSpreadsheet(input)[0].rows, expected);
  assert.deepEqual(parseSpreadsheet('[{"x":1},{"y":false}]')[0].rows, [["x","y"],[1,null],[null,false]]);
  assert.deepEqual(parseSpreadsheet('名称\t值\n甲\t')[0].rows, [["名称","值"],["甲",""]]);
  assert.equal(parseSpreadsheet(JSON.stringify({name:"\ud800",rows:[[1]]}))[0].name, "工作表1");
});

test("CSV and TSV parsing preserves delimiters, escaped quotes, blanks, quoted newlines and single columns", () => {
  assert.deepEqual(parseDelimited('\ufeff姓名,说明,\r\n李明,"一,二\r\n""三""",0\r\n', ","),
    [["姓名","说明",""], ["李明",'一,二\n"三"',"0"]]);
  assert.deepEqual(parseDelimited("编号\n001", ","), [["编号"],["001"]]);
  assert.deepEqual(parseDelimited('A\t"B\tC"\t', "\t"), [["A","B\tC",""]]);
  assert.throws(() => parseDelimited('a,"b\nc', ","));
  assert.throws(() => parseDelimited('a,"b"c', ","));
});

test("Excel rejects incomplete data, unsafe functions and out-of-bounds references", () => {
  for (const invalid of ["", "不完整", "[]", '{"sheets":[]}', "[[2", "[[{}]]", "a,b\n1", JSON.stringify([["x".repeat(32768)]])]) {
    assert.throws(() => parseSpreadsheet(invalid));
  }
  for (const formula of ['HYPERLINK("https://example.org")', "Sheet1!B2", "SUM(B2:B3)+A0", "XFE2", "A1048577",
    "A1+", "<foo/>", "[other.xlsx]Sheet1!A1", "SUM(B2:A5)()"]) {
    assert.throws(() => parseSpreadsheet(JSON.stringify([[{formula}]])), /公式/);
  }
});
