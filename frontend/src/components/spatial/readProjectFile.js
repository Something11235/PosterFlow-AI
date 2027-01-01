import {importFile,newProject} from '../../lib/spatial/projects.js';
import {checkFreeProject} from '../../lib/spatial/free.js';
import {projectJsonLimit,projectPageLimit} from '../../lib/spatial/source.js';
import {prepareSceneSource,restoreProject} from '../../lib/spatial/previewPage.js';

export const sceneFileTypes='.json,.js,.html,.htm';

export async function readProjectFile(kind,entry) {
  if(kind==='3d' && !sceneFileTypes.split(',').some(ext=>entry.name.toLowerCase().endsWith(ext))){
    throw new Error('请选择 JSON、JS 或 HTML 场景文件。');
  }
  if(/\.json$/i.test(entry.name)){
    if(entry.size>projectJsonLimit)throw new Error('请选择 3 MiB 以内的 JSON 工程。');
    const text=await entry.text();
    try{return importFile(kind,text);}
    catch(error){
      if(error instanceof SyntaxError)throw new Error('文件格式无效，请选择导出的 JSON 工程。');
      throw error;
    }
  }
  if(entry.size>projectPageLimit)throw new Error('请选择 16 MiB 以内的网页或脚本。');
  const text=await entry.text();
  const project=kind==='3d'?await prepareSceneSource(text):checkFreeProject(kind,restoreProject(text,kind));
  return {...newProject(kind,entry.name.replace(/\.[^.]+$/,''),project),modify:true};
}
