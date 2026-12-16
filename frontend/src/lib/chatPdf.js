import { PDFDocument, PageSizes, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontUrl from "@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff?url";

let fontData;
async function fontBytes() {
  if (!fontData) {
    fontData = fetch(fontUrl).then(response => {
      if (!response.ok) throw new Error("字体加载失败");
      return response.arrayBuffer();
    }).catch(error => { fontData = undefined; throw error; });
  }
  return fontData;
}

export async function renderPdf(text) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await fontBytes(), {subset:true});
  const available = new Set(font.getCharacterSet());
  const [width,height] = PageSizes.A4;
  const margin = 52;
  const muted = rgb(.33,.41,.52);
  let page, y;
  function newPage() {
    page = doc.addPage(PageSizes.A4);
    y = height - margin;
    page.drawLine({start:{x:margin,y:40},end:{x:width-margin,y:40},thickness:.6,color:rgb(.82,.85,.89)});
    page.drawText(String(doc.getPageCount()),{font,size:9,x:width-margin-14,y:23,color:muted});
  }
  newPage();
  const widths = new Map();
  function measure(char) {
    if (!widths.has(char)) widths.set(char, font.widthOfTextAtSize(char, 1));
    return widths.get(char);
  }
  async function line(value, size) {
    if (y < margin + size*1.6) newPage();
    y -= size;
    if (Array.from(value).every(c => available.has(c.codePointAt(0)))) {
      page.drawText(value, {font, x:margin, y, size, color:rgb(.09,.15,.23)});
    } else {
      // Keep uncommon characters and emoji visible using the device fonts.
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil((width - 2*margin)*3);
      canvas.height = Math.ceil(size*4.5);
      const ctx = canvas.getContext("2d");
      ctx.font = size*3 + "px sans-serif";
      ctx.fillStyle = "#17263b";
      ctx.fillText(value,0,size*3,canvas.width);
      const image = await doc.embedPng(canvas.toDataURL());
      page.drawImage(image,{x:margin,y:y-size*.5,width:canvas.width/3,height:canvas.height/3});
    }
    y -= size*.6;
  }
  for (const raw of text.split(/\r?\n/)) {
    const heading = raw.match(/^(#{1,6})\s+/);
    const size = heading ? (heading[1].length === 1 ? 21 : 15) : 11;
    const content = raw.slice(heading?.[0].length || 0).replace(/\*\*(.+?)\*\*/g,"$1").replaceAll("\t","    ");
    if (!content.trim()) { y -= 9; continue; }
    if (heading && y < margin + size*1.6 + 22) newPage();
    let row = "", used = 0;
    for (const c of content) {
      const advance = measure(c)*size;
      if (used + advance > width - 2*margin) {
        await line(row,size);
        row = ""; used = 0;
      }
      row += c;
      used += advance;
    }
    await line(row,size);
    y -= heading ? 7 : 3;
  }
  return doc.save();
}
