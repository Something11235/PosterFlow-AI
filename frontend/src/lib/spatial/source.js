export const freeFormat = {game:'html','3d':'three'};
export const isFree = project => project?.mode==='html' || project?.mode==='three';
export const sourceOf = project => project.mode==='html' ? project.html : project.code;
export const sourceProject = (kind,source='') => ({
  version:1,mode:freeFormat[kind],[kind==='game'?'html':'code']:source,
});
export const sourceLimit = 1024 * 1024;
export const sourceCapacity = '1 MiB';
// Allow for escaped JSON, ZIP directory entries and the HTML preview + encoded
// original project. The extracted sources still share a single 1 MiB budget.
export const projectJsonLimit = 3 * sourceLimit;
export const projectZipLimit = 2 * sourceLimit;
export const projectPageLimit = 16 * sourceLimit;
export const checkpointLimit = sourceLimit + 24 * 1024;
export const entryName='index.html';
export const maxGameFiles=100;

export function validFileName(name) {
  return typeof name==='string' && name.length<=64 && /^[a-zA-Z0-9_\u4e00-\u9fff][a-zA-Z0-9_.\u4e00-\u9fff-]*\.(?:js|css)$/.test(name) &&
    !name.includes('..') && !/^(?:con|aux|prn|nul|com[1-9]|lpt[1-9])\./i.test(name);
}
