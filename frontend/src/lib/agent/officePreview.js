// Display only the generated, immutable output. Live projects may have since
// been edited. Fall back to the file's extracted text for older tasks.
const hex=value=>/^#[a-f\d]{6}$/i.test(value||"")?value:undefined;
const position=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1280;
function element(e,key){
  if(!e||![e.x,e.y,e.w,e.h].every(position))return null;
  const base={id:String(key),x:e.x,y:e.y,w:e.w,h:e.h,color:hex(e.color),fill:hex(e.fill)};
  if(e.type==="rect")return {...base,type:"rect"};
  if(e.type==="text"&&typeof e.text==="string")return {...base,type:"text",text:e.text.slice(0,6000),bold:e.bold===true,
    align:["right","center"].includes(e.align)?e.align:"left",fontSize:position(e.fontSize)?Math.min(e.fontSize,180):32};
  if(e.type==="image"&&/^data:image\/(?:png|jpeg);base64,[a-z0-9+/]+=*$/i.test(e.src))return {...base,type:"image",src:e.src};
  return null;
}
export function previewDeck(deck){
  if(!Array.isArray(deck?.slides)||!deck.slides.length||deck.slides.length>100)return null;
  const slides=deck.slides.map((s,i)=>{
    if(!Array.isArray(s?.elements)||!s.elements.length||s.elements.length>150)return null;
    const elements=s.elements.map(element);
    return elements.every(Boolean)?{title:String(s.title||"第 "+(i+1)+" 页"),background:hex(s.background),elements}:null;
  });
  return slides.every(Boolean)?slides:null;
}

// Only the two exact formulas emitted by tableData are computed for display.
// No generic formula evaluation, remote links or workbook code.
export function previewAmount(rows,row,column,formula){
  const product=(values)=>{
    if(!values||!/^\d{1,8}(\.\d{1,2})?$/.test(values[1])||!/^\d{1,6}$/.test(values[2]))return null;
    const cents=Math.round(Number(values[1])*100)*Number(values[2]);
    return Number.isSafeInteger(cents)?cents:null;
  };
  const label="="+formula;
  if(column!==3||row<2)return label;
  const single=formula==="B"+row+"*C"+row;
  const sum=row>2&&formula==="SUM(D2:D"+(row-1)+")";
  if(!single&&!sum)return label;
  let total=0;
  for(let i=single?row:2;i<=(single?row:row-1);i++){
    const cents=product(rows[i-1]);
    if(cents==null||!Number.isSafeInteger(total+cents)||(sum&&Number(rows[i-1][3])!==cents/100))return label;
    total+=cents;
  }
  return (total/100).toFixed(2);
}

export async function previewSheets(blob){
  const {readOffice}=await import("../pptFiles.js");
  const office=readOffice(new Uint8Array(await blob.arrayBuffer()));
  const nodes=(el,name)=>Array.from(el?.getElementsByTagNameNS("*",name)||[]);
  const text=(el,n)=>el.getElementsByTagNameNS("*",n)[0]?.textContent||"";
  const shared=nodes(office.xml("xl/sharedStrings.xml"),"si").map(s=>s.textContent);
  const names=nodes(office.xml("xl/workbook.xml"),"sheet").map(e=>e.getAttribute("name"));
  const sheets=[];
  for(const [i,name] of names.slice(0,16).entries()){
    const data=nodes(office.xml("xl/worksheets/sheet"+(i+1)+".xml"),"row");
    if(!data.length)return null;
    const rows=[];
    let truncated=data.length>80;
    for(const row of data.slice(0,80)){
      const values=[];
      rows.push(values);
      const cells=nodes(row,"c");
      if(cells.length>24)truncated=true;
      for(const [j,cell] of cells.slice(0,24).entries()){
        // Generated sheets contain contiguous, explicit cells.
        if(cell.getAttribute("r")!==String.fromCharCode(65+j)+rows.length)return null;
        const type=cell.getAttribute("t"),v=text(cell,"v"),f=text(cell,"f");
        const value=f?previewAmount(rows,rows.length,j,f):type==="inlineStr"?text(cell,"is"):
          type==="s"?shared[Number(v)]||"":type==="b"?(v==="1"?"是":"否"):v;
        if(value.length>160)truncated=true;
        values.push(value.slice(0,160));
      }
    }
    sheets.push({name,rows,truncated:truncated||names.length>16});
  }
  return sheets.length?sheets:null;
}
