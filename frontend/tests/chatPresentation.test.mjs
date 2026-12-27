import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getEnv } from 'fabric/node'
import { buildPresentation, parsePresentation } from '../src/lib/chatPresentation.js'
import { importOriginalPpt, exportOriginalPpt } from '../src/lib/pptOriginal.js'

const { window } = getEnv()
globalThis.DOMParser = window.DOMParser
globalThis.XMLSerializer = window.XMLSerializer

test('chat presentation accepts JSON and Markdown with or without a separate cover', () => {
  const page = {title:'收支变化',bullets:['收入提高','支出减少']}
  const data = {title:'年度回顾',subtitle:'财务组',slides:[page]}
  assert.deepEqual(parsePresentation(JSON.stringify(data)), data)
  assert.deepEqual(parsePresentation('# 年度回顾\n财务组\n## 收支变化\n- **收入提高**\n- 支出减少'), data)
  assert.deepEqual(parsePresentation('收支变化\n1. 收入提高\n2. 支出减少\n---\n# 计划\n- 后续安排').slides,
    [page,{title:'计划',bullets:['后续安排']}])
  assert.deepEqual(parsePresentation('\x60\x60\x60json\n' + JSON.stringify([page]) + '\n\x60\x60\x60').slides, [page])
})

test('invalid, incomplete, or excessive presentations do not create empty files or omit content', async () => {
  for (const value of ['', '无法生成演示稿', '{"slides":[', '# 标题', '{"slides":[]}', '{"slides":[null]}',
    '{"slides":[{"title":"标题","bullets":[{}]}]}', '# ' + '标题'.repeat(70) + '\n正文']) {
    assert.throws(() => parsePresentation(value), /演示稿/)
  }
  await assert.rejects(buildPresentation(JSON.stringify({slides:Array(201).fill({title:'内容',bullets:['测试']})})), /200/)
})

test('downloaded chat PPTX reopens, edits, and round-trips through PosterFlow native slide editing', async () => {
  const source = {title:'增长 & 收入',subtitle:'产品线 🚀',slides:[
    {title:'对比', bullets:['A < B & C > D', '新增 30 名客户']},
    {title:'计划', bullets:['测试\u0000迭代']},
  ]}
  const blob = await buildPresentation(JSON.stringify(source))
  assert.equal(blob.type,'application/vnd.openxmlformats-officedocument.presentationml.presentation')
  const {deck, originalFile} = await importOriginalPpt(new File([blob],'简报.pptx'))
  assert.equal(deck.slides.length, 3)
  assert.equal(deck.originalAspectRatio, 16 / 9)
  const editable = page => page.elements.filter(item => item.type === 'text' && !item.originalLocked)
  assert.deepEqual(editable(deck.slides[0]).map(e => e.text), [source.title,source.subtitle])
  assert(editable(deck.slides[2]).some(e => e.text === '测试 迭代'))
  const row = editable(deck.slides[1]).find(e => e.text === 'A < B & C > D')
  assert(row)
  row.text = '更新后的文字'
  const changed = await exportOriginalPpt(deck,originalFile)
  const reopened = await importOriginalPpt(new File([changed],'简报.pptx'))
  assert(editable(reopened.deck.slides[1]).some(e => e.text === row.text))
})

test('long Chinese bullets paginate without cropping or losing text, and a single page needs no cover', async () => {
  const body = '新项目进展🚀'.repeat(125)
  const source = {slides:[{title:'研发进度',bullets:[body, ...Array(14).fill('排期')]}]}
  const blob = await buildPresentation(JSON.stringify(source))
  const {deck} = await importOriginalPpt(new File([blob],'研发.pptx'))
  assert(deck.slides.length >= 5)
  const chunks = []
  for (const page of deck.slides) {
    for (const el of page.elements) {
      assert(el.x >= 0 && el.y >= 0 && el.x + el.w <= 1280 && el.y + el.h <= 720)
      if (el.type === 'text' && Math.round(el.x) === 169) chunks.push(el.text)
    }
  }
  assert.equal(chunks.join(''), source.slides[0].bullets.join(''))
  const single = await buildPresentation('# 研发进度\n- 主体功能已提交')
  const read = await importOriginalPpt(new File([single],'研发.pptx'))
  assert.equal(read.deck.slides.length, 1)
})
