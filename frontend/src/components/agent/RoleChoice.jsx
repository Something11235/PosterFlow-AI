import {useState} from "react";
import {BUILTIN_CHARACTERS} from "../../lib/tavern.js";
import TransferDialog from "./TransferDialog.jsx";

export default function RoleChoice({owner,disabled,choose,close}){
  const [mine,save]=useState([]),[person,show]=useState(null),[error,report]=useState("");
  const [loaded,setLoaded]=useState(false);
  async function load(){
    try{
      const {loadTavernState}=await import("../../lib/tavernStorage.js");
      const {characters}=await loadTavernState(owner);
      save(characters);
      setLoaded(true);
    }catch(e){report(e.message||"未能读取本机角色列表。");}
  }
  const list=[...BUILTIN_CHARACTERS,...mine];
  return <div className="pa-role-choice">
    <select aria-label="选择酒馆角色" disabled={disabled} value="" onChange={e=>show(list[Number(e.target.value)])}>
      <option disabled value="">选择酒馆角色</option>
      {list.map((c,i)=><option key={i} value={i}>{c.name}{i>=BUILTIN_CHARACTERS.length?" · 我的":""}</option>)}
    </select>
    {!loaded?<button type="button" className="pa-use-answer" disabled={disabled} onClick={load}>加载我的角色</button>:
      <small>{mine.length?"已加入 "+mine.length+" 个本机角色":"本机暂无自建角色"}</small>}
    <button type="button" className="pa-use-answer" disabled={disabled} onClick={close}>取消</button>
    {error&&<small role="alert">{error}</small>}
    {person&&<TransferDialog owner={owner} character={person} onRole={choose} close={()=>show(null)}/>}
  </div>;
}
