import {useId,useRef,useState} from "react";
import {AudioLines,BookOpen,ChevronDown,Clapperboard,FileText,FolderOpen,Gamepad2,Image as ImageIcon,Layers,Plus,Presentation,Search,X} from "lucide-react";
import {tools} from "../../lib/agent/catalog.js";
import {permits} from "../../lib/agent/plan.js";
import "./toolPicker.css";

const icons={"资料与文本":FileText,"演示文稿与文件":Presentation,"视频与分镜":Clapperboard,
  "音乐与声音":AudioLines,"图像与无限画布":ImageIcon,"酒馆与剧情":BookOpen,
  "画布与本机工具":Layers,"作品与复用":FolderOpen,"交互作品":Gamepad2};
const groups=[...new Set(Object.values(tools).map(item=>item.group))].map(name=>({
  name,Icon:icons[name]||Layers,items:Object.values(tools).filter(item=>item.group===name)
}));
const normalize=value=>value.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
const access=item=>item.paid?"需授权":item.runner==="web"?"需联网":item.runner==="device"?"依设备":"本机";

export default function ToolPicker({policy,onAdd}){
  const [open,setOpen]=useState(false),[expanded,expand]=useState([]),[term,setTerm]=useState("");
  const id=useId(),button=useRef(null),panel=useRef(null),search=useRef(null);
  const query=normalize(term);
  const visible=open?groups.map(group=>({...group,items:group.items.filter(item=>permits(policy,item.id)&&
    (!query||normalize(group.name+item.name+access(item)+item.id).includes(query)))})).filter(group=>group.items.length):[];
  function toggle(){
    setOpen(!open);expand([]);setTerm("");
    if(open)button.current?.focus({preventScroll:true});
    else requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"nearest"}));
  }
  function filter(value){
    setTerm(value);
    expand(normalize(value)?groups.map(g=>g.name):[]);
  }
  function selectGroup(name,heading){
    const active=expanded.includes(name);
    if(query)expand(active?expanded.filter(group=>group!==name):[...expanded,name]);
    else expand(active?[]:[name]);
    if(!active)requestAnimationFrame(()=>{
      const parent=heading.closest(".pa-tool-list");
      if(parent)parent.scrollTop+=heading.getBoundingClientRect().top-parent.getBoundingClientRect().top;
    });
  }
  return <div className="pa-tool-picker" ref={panel} onKeyDown={event=>{
    if(!open||event.key!=="Escape"||event.nativeEvent.isComposing)return;
    event.preventDefault();event.stopPropagation();
    if(term){filter("");search.current?.focus();}else toggle();
  }}>
    <button type="button" className="pa-tool-toggle" ref={button} aria-expanded={open} aria-controls={id} onClick={toggle}>
      <Plus size={17}/><span>添加制作步骤</span><ChevronDown size={16}/>
    </button>
    <div id={id} hidden={!open} className="pa-tool-body">
      {open&&<>
        <div className="pa-tool-search">
          <Search size={16}/>
          <input type="search" ref={search} aria-label="搜索制作工具" placeholder="搜索工具或分类" value={term}
            onChange={event=>filter(event.target.value)}/>
          {term&&<button type="button" aria-label="清空工具搜索" onClick={()=>{filter("");search.current?.focus();}}><X size={15}/></button>}
        </div>
        <div className="pa-tool-list">
          {visible.map(({name,Icon,items},index)=>{
            const shown=expanded.includes(name),target=id+"-"+index;
            return <div key={name} className="pa-tool-group">
              <button type="button" className="pa-tool-category" aria-label={name} aria-expanded={shown} aria-controls={target}
                onClick={event=>selectGroup(name,event.currentTarget)}>
                <Icon size={17}/><strong>{name}</strong><small>{items.length} 项</small><ChevronDown size={15}/>
              </button>
              <div id={target} role="group" aria-label={name+"工具"} hidden={!shown}>
                {shown&&items.map(item=><button type="button" key={item.id} className="pa-tool-item" data-add-tool={item.id}
                  aria-label={"添加 "+item.name+" · "+access(item)} onClick={()=>{
                    if(onAdd(item.id)){
                      toggle();
                      requestAnimationFrame(()=>button.current?.scrollIntoView({block:"nearest"}));
                    }
                  }}>
                  <span>{item.name}</span><small data-paid={item.paid}>{access(item)}</small><Plus size={15}/>
                </button>)}
              </div>
            </div>;
          })}
          {!visible.length&&<p role="status">{query?"没有找到可用工具，试试其他关键词。":"当前要求下没有可添加的步骤。"}</p>}
        </div>
        <p>仅列出本次允许使用的工具。添加后可调整，确认执行才开始。</p>
      </>}
    </div>
  </div>;
}
