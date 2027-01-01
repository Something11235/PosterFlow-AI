import {fileLink,readAssetFile} from "./personalAssets.js";
import {numberProblem} from "./namedReferences.js";
import {describeModel} from "./imageComparePlan.js";
import {imageResolutionSpec,isMidjourney} from "./provider.js";
import {midjourneyFields} from "./midjourney.js";
import {saveRecord} from "./creativeStore.js";

const schema="posterflow-recipe-1";
// File parsing has its own byte budget. A local draft is never an API request.
export const RECIPE_FILE_BYTES = 2 * 1024 * 1024;

// Rebuild portable content from a small list of creative fields. A private
// material becomes a numbered slot, even if the destination has matching IDs.
export function publicText(value,limit=6000) {
  return String(value??"").replace(/(?:https?|file|blob|data|speaker):[^\s，。]+/gi,"[链接已移除]")
    .replace(/(?:authorization|bearer|api[_-]?key|access[_-]?token|password|密钥)\s*[:=]?\s*(?:bearer\s+)?[^\s,，。]+|(?:sk|pk|sb_secret)-[\w-]{6,}|eyJ[\w-]+\.[\w-]+\.[\w-]+/gi,"[凭据已移除]")
    .replace(/(?:[a-z]:[\\/]|\\\\|\/(?:Users|home|private|tmp)\/)[^\s，。]+/gi,"[路径已移除]").slice(0,limit);
}
const id=value=>typeof value==="string" && /^[\w.-]{1,130}$/.test(value)&&!/^sk-/i.test(value)?value:"";
export function recipeData(form,title,{portable=false}={}){
  const files=form.referenceFiles;
  const refs=files?files.map(f=>fileLink(f)||{}):form.refs;
  if(!Array.isArray(refs)||refs.length>32||typeof form.prompt!=="string"||!form.prompt.trim()||!title?.trim()||
    !id(form.model)||!["platform","own_key"].includes(form.billingMode))throw new Error("请检查配方名称、提示词、参考素材及模型。");
  const params=midjourneyFields(form.model,form.mjSettings,refs.length);
  if(params.mj_sref&&!/^[\d\s-]{1,300}$/.test(params.mj_sref)){delete params.mj_sref;delete params.mj_sw;}
  const customSize={width:String(Number(form.customSize?.width || 1024)),height:String(Number(form.customSize?.height || 1024))};
  return {format:schema,title:publicText(title.trim(),60),model:form.model,billingMode:form.billingMode,
    prompt:publicText(form.prompt,Infinity),negativePrompt:publicText(form.negativePrompt,Infinity),
    size:id(form.size),customSize,resolution:id(form.resolution)||"1K",outputFormat:id(form.outputFormat)||"png",
    count:Number.isInteger(form.count)?form.count:1,mjSettings:params,
    refs:refs.map((r,i)=>portable||!id(r?.id)||!id(r?.version)?{slot:i+1}:
      {slot:i+1,id:r.id,version:r.version,number:Number(r.number),hash:id(r.hash),title:publicText(r.title,64)})};
}
function checkRecipeFile(text) {
  if (typeof text !== "string" || text.length > RECIPE_FILE_BYTES || new TextEncoder().encode(text).length > RECIPE_FILE_BYTES) {
    throw new Error("配方文件超过 2 MB，请缩小文件后重试。本机原稿未更改。");
  }
}
export function exportRecipe(row) {
  const text = JSON.stringify(recipeData(row,row.title,{portable:true}),null,2);
  checkRecipeFile(text);
  return text;
}
export function importRecipe(text){
  checkRecipeFile(text);
  const value=JSON.parse(text);
  if(value?.format!==schema)throw new Error("请选择新版配方。旧版请从预设库导入。");
  return recipeData({...value,referenceFiles:undefined},value.title,{portable:true});
}
export function recipeFromResult(task,captured){
  if(captured?.model===task.model && captured.prompt.trim()===task.prompt?.trim())return captured;
  const p=task.parameters||{};
  return recipeData({model:task.model,billingMode:task.billingMode,prompt:task.prompt,count:p.count,
    resolution:p.resolution,size:p.size,customSize:{width:p.custom_width,height:p.custom_height},mjSettings:p,
    outputFormat:p.output_format,refs:Array.from({length:Math.min(32,p.reference_count||0)},()=>({}))},"历史作品");
}
export function saveRecipe(owner,recipe){return saveRecord(owner,"recipe",crypto.randomUUID(),recipe);}

export async function resolveRecipe(owner,recipe){
  return Promise.all(recipe.refs.map(async ref=>{
    if(!ref.id)return null;
    try{return await readAssetFile(owner,ref);}catch{return null;}
  }));
}
export function recipeQuote(recipe,files,context) {
  const missing=files.flatMap((file,i)=>file?.size?[]:[i+1]);
  const spec=imageResolutionSpec(recipe.model);
  const problem=numberProblem(recipe.prompt,files.length);
  if(recipe.billingMode!==context.billingMode)return {reason:"服务方式不同。请先自行切换，或另选同一服务的配方。"};
  if(missing.length)return {reason:"待替换参考图 "+missing.join("、")+"。请选择本机文件。"};
  if(problem)return {reason:problem};
  if(recipe.count<1||(!isMidjourney(recipe.model)&&recipe.count>(spec?.maxCount||4)))return {reason:"张数超过模型限制，请先调整。"};
  if(recipe.outputFormat==="gif" && (recipe.size || (!spec?.gifReferences && files.length)))return {reason:"请核对 GIF 画幅与参考图支持情况。"};
  const quote=describeModel({...recipe,...context,referenceFiles:files},recipe.model);
  if(quote.price!=null&&!spec?.fixedCount)quote.price*=recipe.count;
  return quote;
}
