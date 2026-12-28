export const CINEMATIC_PRESET=Object.freeze({
  id:"product-film-v1",
  label:"试试电影级宣传片",
  text:"帮我制作一支电影级的产品宣传片，你可以使用本站所有工具，自行决定制作方案。",
});

export function inputSnapshot(field){
  return {value:field.value,start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection,scroll:field.scrollTop};
}
export function presetStep(current,backup,undo=false){
  if(undo){
    if(!backup)return null;
    return {next:backup.draft,backup:{draft:current,redo:!backup.redo}};
  }
  const value=CINEMATIC_PRESET.text;
  const next={value,start:value.length,end:value.length,direction:"none",scroll:0};
  return {next,backup:current.value===value?backup:{draft:current,redo:false}};
}
