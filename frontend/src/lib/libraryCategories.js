// A custom folder is private project metadata. Keep a stable ID so that
// renaming never rewrites shot references or the underlying media versions.
export const PROJECT_ASSET_TYPES=Object.freeze({character:"角色",scene:"场景",prop:"道具",style:"风格",reference:"参考素材"});
export const CATEGORY_LIMIT=32;
export const categoryKey=name=>name.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim();
const reserved=new Set(["全部素材","全部类型","授权音色",...Object.values(PROJECT_ASSET_TYPES)].map(categoryKey));

export function categoryName(value){
  const name=typeof value==="string"?value.trim():"";
  if(!name||name.length>CATEGORY_LIMIT||/[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069]/u.test(name)||!/[^\p{Cf}\s]/u.test(name))
    throw new Error("请填写 1–32 个字的分类名称。");
  if(reserved.has(categoryKey(name)))throw new Error("已有同名分类，请换一个名称或直接选用。");
  return name;
}
export function projectCategories(project){
  return {...PROJECT_ASSET_TYPES,...Object.fromEntries((project.libraryCategories||[]).map(c=>[c.id,c.name]))};
}
export const libraryCategory=item=>item.categoryId||item.category;
export function categoryFields(project,id){
  if(Object.hasOwn(PROJECT_ASSET_TYPES,id))return {category:id};
  if(!project.libraryCategories?.some(c=>c.id===id))throw new Error("分类不存在，请重新选择。");
  // Older readers still see a usable reference image.
  return {category:"reference",categoryId:id};
}
export function validateCategories(items=[]){
  const ids=new Set(),names=new Set();
  if(!Array.isArray(items)||items.length>512)throw new Error("项目分类信息不完整。");
  return items.map(({id,name})=>{
    const title=categoryName(name),key=categoryKey(title);
    if(typeof id!=="string"||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)||ids.has(id)||names.has(key))
      throw new Error("项目分类有重复或无效的编号、名称。");
    names.add(key);ids.add(id);
    return {id,name:title};
  });
}
export function saveCategory(project,title,existingId){
  const name=categoryName(title),rows=project.libraryCategories||[];
  if(rows.some(c=>c.id!==existingId&&categoryKey(c.name)===categoryKey(name)))
    throw new Error("已有同名分类，请换一个名称或直接选用。");
  if(existingId&&!rows.some(c=>c.id===existingId))throw new Error("此分类已移除，请重新选择。");
  if(!existingId&&rows.length>=512)throw new Error("本项目的分类已达上限，请先整理现有分类。");
  const libraryCategories=existingId?rows.map(c=>c.id===existingId?{...c,name}:c):[...rows,{id:crypto.randomUUID(),name}];
  return {...project,libraryCategories};
}
export function removeCategory(project,id){
  const rows=project.libraryCategories||[];
  if(!rows.some(c=>c.id===id))throw new Error("只可移除本项目的自定义分类。");
  const projectLibrary=(project.projectLibrary||[]).map(item=>{
    if(item.categoryId!==id)return item;
    const copy={...item,category:"reference"};
    delete copy.categoryId;
    return copy;
  });
  return {...project,projectLibrary,libraryCategories:rows.filter(c=>c.id!==id)};
}
// An independent project reuses a category by name, never a foreign project ID.
export function ensureCategory(project,title){
  const name=categoryName(title);
  const match=project.libraryCategories?.find(c=>categoryKey(c.name)===categoryKey(name));
  if(match)return {project,id:match.id};
  const next=saveCategory(project,name);
  return {project:next,id:next.libraryCategories.at(-1).id};
}
