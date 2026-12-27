const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const invalid = () => new Error('未识别到完整演示稿，请让 AI 按页给出标题和要点。')

function clean(value) {
  if (typeof value !== 'string') throw invalid()
  return value.replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, ' ').replace(/\s+/g, ' ').trim()
}

// Some providers return a Markdown outline instead of the requested JSON.
function outline(source) {
  const sections = []
  const list = /^(?:[-*+•]|\d+[.)、])\s+/
  const plain = text => text.replace(/\*\*(.+?)\*\*/g, '$1')
  let page
  for (const line of source.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    const heading = line.match(/^(#{1,6})\s+(.+)/)
    if (/^-{3,}$/.test(line)) { page = null; continue }
    if (heading || !page) {
      if (!heading && !sections.length && !/^---+\s*$/m.test(source)) throw invalid()
      page = {title:plain(heading?.[2] || line), level:heading?.[1].length, bullets:[]}
      sections.push(page)
    } else {
      if (list.test(line)) page.list = true
      page.bullets.push(plain(line.replace(list, '')))
    }
  }
  const first = sections[0]
  if (sections.length > 1 && !first.list && (!first.bullets.length || first.level < sections[1].level)) {
    sections.shift()
    return {title:first.title, subtitle:first.bullets.join(' '), slides:sections}
  }
  return {slides:sections}
}

// Estimate line widths in ems without loading any fonts in the chat view.
function width(text) {
  let total = 0
  for (const ch of text) total += /[ -~]/.test(ch) && !/[MW@%]/.test(ch) ? 0.64 : 1
  return total
}

export function parsePresentation(source) {
  const raw = source.trim().replace(/^\x60{3}(?:json|md|markdown)?\s*\n([\s\S]+)\n\x60{3}$/i, '$1').trim()
  let deck
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try { deck = JSON.parse(raw) } catch { throw invalid() }
    if (Array.isArray(deck)) deck = {slides:deck}
  } else deck = outline(raw)
  if (!Array.isArray(deck.slides) || !deck.slides.length) throw invalid()
  const title = clean(deck.title ?? ''), subtitle = clean(deck.subtitle ?? '')
  if (subtitle && !title) throw invalid()
  const slides = deck.slides.map(page => {
    const heading = clean(page?.title)
    const bullets = page?.bullets ?? page?.points
    if (!heading || !Array.isArray(bullets)) throw invalid()
    const lines = bullets.map(clean).filter(Boolean)
    if (!lines.length) throw invalid()
    return {title:heading, bullets:lines}
  })
  if (width(title) > 70 || width(subtitle) > 118 || slides.some(page => width(page.title) > 68)) {
    throw new Error('演示稿标题或副标题过长，请精简标题后重试。')
  }
  return {title, subtitle, slides}
}

// Reuse the PPT editor's 1280 × 720 canvas and native, editable text/shape export.
const bar = (x, y, w, h, fill) => ({type:'rect', x, y, w, h, fill})
const label = (text, x, y, w, h, fontSize, color, bold = false, align = 'left') =>
  ({type:'text', text, x, y, w, h, fontSize, color, bold, align})
const ink = '#10203F', blue = '#2157DA', mint = '#56DFCB'

function cover(title, subtitle) {
  const size = Math.min(74, Math.floor(2060 / Math.max(1, width(title))))
  const height = Math.ceil(width(title) * size / 700) * size * 1.55
  const top = 360 - (height + (subtitle ? 116 : 0)) / 2
  const elements = [
    bar(82, top - 40, 84, 8, mint),
    label(title, 80, top, 780, height, size, '#FFFFFF', true),
  ]
  if (subtitle) elements.push(label(subtitle, 82, top + height + 22, 760, 155,
    Math.min(28, Math.floor(2690 / width(subtitle))), '#C4D6F5'))
  for (let i = 0; i < 12; i++) {
    const h = 110 + 365 * Math.sin(i / 11 * Math.PI) ** 2
    elements.push(bar(905 + i * 25, 355 - h / 2 + 55 * Math.cos(i / 2), 15, h,
      ['#345DE1','#467CF2','#659FF9',mint][Math.floor(i / 3)]))
  }
  return {background:ink, elements}
}

// Keep short bullets together. Split unusually long ones over as many slides
// as needed, retaining their original number and every Unicode code point.
function* paginate({title, bullets}) {
  let rows = [], used = 0
  for (const [index, text] of bullets.entries()) {
    const chars = Array.from(text)
    for (let start = 0; start < chars.length;) {
      let end = start, units = 0
      while (end < chars.length && units + width(chars[end]) <= 34 * 9) units += width(chars[end++])
      const lines = Math.ceil(units / 34)
      if (used + lines + 0.5 > 10) {
        yield {title, rows}
        rows = []
        used = 0
      }
      rows.push({number:index + 1, text:chars.slice(start, end).join(''), lines})
      used += lines + 0.5
      start = end
    }
  }
  yield {title, rows}
}

function content({title, rows}) {
  const elements = [
    bar(80, 39, 66, 6, blue),
    label(title, 78, 61, 1120, 108, width(title) <= 21 ? 46 : Math.min(36, Math.floor(1900 / width(title))), ink, true),
  ]
  const lines = rows.reduce((sum, row) => sum + row.lines, 0)
  const widest = Math.max(...rows.map(row => width(row.text) / row.lines))
  const size = Math.floor(Math.min(40, 960 / widest, 440 / (lines * 1.5 + rows.length * 0.6)))
  const gap = Math.min(56, (440 - lines * size * 1.5) / rows.length)
  let y = 397 - (lines * size * 1.5 + (rows.length - 1) * gap) / 2
  for (const [i, row] of rows.entries()) {
    const height = row.lines * size * 1.5
    if (i) elements.push(bar(80, y - gap / 2, 1120, 1, '#D7E2F5'))
    elements.push(
      label(String(row.number).padStart(2, '0'), 80, y + (size - 22) / 2, 72, 34, 22, blue, true),
      label(row.text, 169, y, 1030, height, size, ink),
    )
    y += height + gap
  }
  return {background:'#F7FAFF', elements}
}

export async function buildPresentation(source) {
  const deck = parsePresentation(source)
  const slides = deck.title ? [cover(deck.title, deck.subtitle)] : []
  for (const page of deck.slides) {
    for (const part of paginate(page)) {
      if (slides.length >= 200) throw new Error('演示稿排版后超过 200 页，请拆成多个文件。')
      slides.push(content(part))
    }
  }
  slides.forEach(({elements}, i) => {
    if (!deck.title || i > 0) elements.push(
      bar(80, 667, 920 * (i + 1) / slides.length, 4, blue),
      label((i + 1) + ' / ' + slides.length, 1030, 654, 170, 35, 19, '#536686', false, 'right'),
    )
    elements.forEach((element, index) => { element.id = element.type + (index + 1) })
  })
  const {exportPptFile} = await import('./pptFiles.js')
  const blob = await exportPptFile({title:deck.title || deck.slides[0].title, slides})
  return blob.slice(0, blob.size, mime)
}
