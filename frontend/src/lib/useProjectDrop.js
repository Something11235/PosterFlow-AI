import {useEffect,useRef,useState} from 'react';

// Protected drag data may expose MIME types but no filenames until drop.
export function projectFileDrag(data,ignoreImages=false) {
  if(!data)return false;
  const items=Array.from(data.items||[]).filter(item=>item.kind==='file');
  const files=Array.from(data.files||[]);
  if(!items.length && !files.length && !Array.from(data.types||[]).includes('Files'))return false;
  return !ignoreImages || ![...items,...files].some(item=>
    /^image\//i.test(item.type) || /\.(png|jpe?g|webp|gif|avif|svg|bmp|heic|tiff?)$/i.test(item.name));
}

export function singleProjectFile(files) {
  if(!files?.length)throw new Error('未读取到文件，请从本机文件夹拖入文件。');
  if(files.length!==1)throw new Error('请每次只拖入一个文件。');
  return files[0];
}

export function useProjectDrop({onFile,onError,disabled=false,ignoreImages=false}) {
  const [dragging,setDragging]=useState(false);
  const depth=useRef(0);
  const reading=useRef(false);
  function reset(){depth.current=0;setDragging(false);}
  useEffect(()=>{if(disabled)reset();},[disabled]);
  function over(event){
    if(event.defaultPrevented || !projectFileDrag(event.dataTransfer,ignoreImages))return;
    event.preventDefault();
    const active=!disabled&&!reading.current;
    event.dataTransfer.dropEffect=active?'copy':'none';
    if(active)setDragging(true);
    return active;
  }
  const dropProps={
    onDragEnter(event){if(over(event))depth.current++;},
    onDragOver:over,
    onDragLeave(){if(--depth.current<=0)reset();},
    onDragEnd:reset,
    async onDrop(event){
      reset();
      if(event.defaultPrevented || !projectFileDrag(event.dataTransfer,ignoreImages))return;
      event.preventDefault();
      if(disabled || reading.current)return;
      reading.current=true;
      try{await onFile(singleProjectFile(event.dataTransfer.files));}
      catch(error){onError(error.message||'未能导入文件，请重试。');}
      finally{reading.current=false;}
    }
  };
  return {dragging:dragging&&!disabled,dropProps};
}
