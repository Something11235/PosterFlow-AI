import {FilePlus2,FolderInput,Paperclip,Plus} from "lucide-react";
import ChatModelMenu from "../ChatModelMenu";
import {LauncherAction} from "../LauncherAction.jsx";
import ToolbarMenu from "./ToolbarMenu.jsx";
import AgentAccess from "./AgentAccess.jsx";
import "./agentToolbar.css";

export default function AgentToolbar({upload,webReference,editorLocked,blocked,modelName,modelPicker,
  effortName,persistent,continuing,goal,production,pickers,access}){
  const fileAction=!!goal.trim();
  return <>
    <ToolbarMenu name="inputs" label="添加附件和工具" width={352} trigger={<Plus size={20}/>}>
      {dismiss=><>
        {webReference&&<>
          <button type="button" data-dismiss className="chat-upload" aria-label="添加对话附件" disabled={editorLocked} onClick={upload}>
            <Paperclip/>添加对话附件<small>发给 AI 阅读</small>
          </button>
          {webReference}
        </>}
        <button type="button" data-dismiss data-agent="production-file" aria-label="添加制作附件"
          title="添加原图、脚本、配乐或工程包，不随对话发送" disabled={blocked} onClick={production}>
          <FilePlus2/>添加制作附件<small>用在作品里</small>
        </button>
        {pickers(dismiss)}
        <LauncherAction data-dismiss data-agent="project-files" kind={fileAction?"fileCommand":"files"}
          value={goal} disabled={blocked} title="选择授权文件夹，核对文件操作后执行">
          <FolderInput/>{fileAction?"本机处理":"连接本机文件夹"}</LauncherAction>
      </>}
    </ToolbarMenu>
    <AgentAccess {...access} disabled={blocked}/>
    <span className="pa-tool-space"/>
    <ChatModelMenu modelName={modelName} effortName={effortName}
      continuing={continuing} modelPicker={modelPicker} persistent={persistent}/>
  </>;
}
