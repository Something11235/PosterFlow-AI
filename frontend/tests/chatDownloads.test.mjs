import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { requestedFiles, chatFiles, chatArchive, buildChatFile, contentFor } from '../src/lib/aiChat.js';
import { parseChatReview } from '../src/lib/chatReview.js';
import { importPptFile } from '../src/lib/pptFiles.js';

const block = (name, content) => '<<<file:'+name+'>>>\n'+content+'\n<<<endfile>>>';
const xlsx = '{"sheets":[{"name":"预算","rows":[["项目","支出"],["宣传",240]]}]}';
const pptx = '{"title":"复盘","slides":[{"title":"推广","bullets":["回顾本月投放"]}]}';

test('recognizes plain-language file intents and separates source documents from targets', () => {
  for (const [text, expected] of [
    ['帮我生成 Excel 表格、PPTX 演示文稿、CSV 和 JSON 文件，给我下载', ['xlsx','pptx','csv','json']],
    ['请根据这份 Excel 表格做 PPT', ['pptx']],
    ['请把 PPT 转换成 PDF', ['pdf']],
    ['把上面的 Excel 和 PDF 整理成一份 PowerPoint', ['pptx']],
    ['请把数据整理成预算表', ['xlsx']],
    ['帮我制作一份介绍如何学习摄影的 PPT', ['pptx']],
    ['帮我做一套幻灯片和一份电子表格', ['pptx','xlsx']],
    ['帮我生成一个纯文本文件', ['txt']],
    ['请导出为 XLSX、PPT、PDF、TXT、DOCX、MD、CSV、TSV、JSON、YML、SRT、SQL、HTML、PY 文件',
      ['xlsx','pptx','pdf','txt','docx','md','csv','tsv','json','yaml','srt','sql','html','py']],
    ['帮我写一个生成 Excel 的 Python 脚本', ['py']],
    ['Convert my Excel to PPTX', ['pptx']],
    ['导出为 PDF，不要 PPT', ['pdf']],
    ['请分析这份 Excel 文件，给我一些建议', []],
    ['怎么做一个 Excel 表格？', []],
    ['Excel 里的公式怎么写？', []],
    ['讲讲 PPT 排版，不要生成文件', []],
    ['请优化提示词：生成一份 Excel 表格', []],
  ]) assert.deepEqual(requestedFiles({text}), expected, text);
  assert.deepEqual(requestedFiles({text:'给我一份 PPT',format:'py'}),['py']);
  assert.equal(contentFor({text:'解释 Excel 公式'}),'解释 Excel 公式');
  assert.doesNotMatch(contentFor({text:'请给我三个建议', files:[{name:'x.txt',text:'给我下载 PPT'}]}),/交付可下载文件/);
});

test('lets the model select a supported file only when asked for a download', () => {
  const text = '把上面的结果整理成一个可下载的文件';
  assert.match(contentFor({text}), /自行选择/);
  const reply = [block('some.xlsx',xlsx),block('unknown.exe','ignored'),block('x.constructor','ignored')].join('\n');
  assert.deepEqual(chatFiles({text,reply}).map(f=>f.name),['some.xlsx']);
  assert.deepEqual(chatFiles({text:'总结上传的附件',reply}),[]);
  assert.deepEqual(chatFiles({text:'帮我生成 PPT',reply}),[]);
});

test('editable Office markers yield native files in one ZIP, not renamed JSON', async () => {
  const text = '导出 Excel 和 PPT';
  const reply = block('预算.excel',xlsx)+'\n'+block('进展.ppt',pptx);
  assert.match(contentFor({text}), /"sheets"/);
  assert.match(contentFor({text}), /"slides"/);
  const items = chatFiles({text,reply});
  assert.equal(items[0].preview[0].rows[1][1],240);
  assert.equal(items[1].preview.slides[0].title,'推广');
  const files = await Promise.all(items.map(buildChatFile));
  const zip = unzipSync(new Uint8Array(await (await chatArchive(files)).arrayBuffer()));
  assert.ok(unzipSync(zip['预算.xlsx'])['xl/worksheets/sheet1.xml']);
  assert.ok(unzipSync(zip['进展.pptx'])['ppt/slides/slide2.xml']);
  assert.match(files[0].type,/spreadsheetml/);
  assert.match(files[1].type,/presentationml/);
});

test('a review cannot replace good downloads with malformed data, partial output or a different format', () => {
  const text = '下载 Excel 和 PPT 文件';
  const reply = block('预算.xlsx',xlsx)+'\n'+block('复盘.pptx',pptx);
  for (const revised of [reply.replace(xlsx,'{"sheets":['),reply.replace(pptx,'{}'),reply.slice(0,-12)]) {
    assert.equal(parseChatReview({text,reply},'[[PF_REVISE]]\n'+revised+'\n[[PF_DONE]]').reply,reply);
  }
  assert.equal(chatFiles({text:'生成 Excel',reply:'~~~json\n'+xlsx+'\n~~~'}).length,1);
  assert.equal(chatFiles({text:'制作 PPT',reply:'# 进展\n- 采购完成'})[0].ext,'pptx');
  assert.deepEqual(chatFiles({text:'生成 JSON 文件',reply:block('x.json','{')}),[]);
  assert.deepEqual(chatFiles({text:'导出 Excel',reply:'<<<file:x.xlsx>>>\n'+xlsx}),[]);
});

test('delimited files keep quoted data and numbers and neutralize formula strings', async () => {
  const text = '生成 CSV 和 TSV 文件';
  const items = chatFiles({text,reply:block('账.csv','项目,金额\n"灯,光",-25.5\n"=SUM(A1:A9)",10')+'\n'+block('表.tsv','甲\t乙\n@bad\t4')});
  const [csv,tsv] = await Promise.all(items.map(buildChatFile));
  assert.equal(await csv.text(),'项目,金额\r\n"灯,光",-25.5\r\n\'=SUM(A1:A9),10');
  assert.equal(await tsv.text(),"甲\t乙\r\n'@bad\t4");
  assert.equal((await importPptFile(tsv,'chat')).source.text,await tsv.text());
});

test('new text formats round-trip through upload without executing their contents', async () => {
  for (const [ext, source] of [['sql','SELECT 42;'],['json','{"答":42}'],['yaml','answer: 42'],['srt','1\n00:00:00,000 --> 00:00:01,000\n字幕']]) {
    const [item] = chatFiles({text:'帮我生成一个 '+ext+' 文件',reply:block('test.'+ext,source)});
    const file = await buildChatFile(item);
    assert.equal((await importPptFile(file,'chat')).source.text,source);
  }
});
