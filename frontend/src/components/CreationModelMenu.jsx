import {ChevronDown} from "lucide-react";
import ChatModelMenu, {ChatEffort} from "./ChatModelMenu";
import ModelBadge from "./ModelBadge";
import ModelPicker from "./ModelPicker";
import PersistentMode from "./PersistentMode";
import {effortLabels} from "../lib/reasoningEffort";

export default function CreationModelMenu({
  id,label,model,options,onModel,disabled,efforts,effort,onEffort,
  plan,setPlan,planDisabled=disabled,custom,
}){
  const modelName=custom?"自定义 API · "+(custom.label||"请配置"):
    options.find(option=>option.value===model)?.label||"请选择模型";
  const withEffort=!custom&&!!efforts?.length;
  return <div className="pf-create-model">
    <ChatModelMenu id={id} heading={label} modelName={modelName}
      badge={!custom&&options.length>0&&<ModelBadge model={model}/>}
      effortName={withEffort&&effortLabels[effort]} continuing={!!setPlan&&!!plan}
      modelPicker={<>
        {custom?<button type="button" data-dismiss className="chat-model chat-own-model" onClick={custom.open} disabled={disabled}>
          <span>{modelName}</span><ChevronDown size={16}/>
        </button>:<ModelPicker className="chat-model" aria-label={label}
          disabled={disabled||!options.length} value={model} options={options} onChange={onModel}/>}
        {withEffort&&<ChatEffort efforts={efforts} value={effort} onChange={onEffort} disabled={disabled}/>}
      </>}
      persistent={setPlan&&<PersistentMode value={plan} onChange={setPlan} disabled={planDisabled} custom={!!custom}/>}/>
  </div>;
}
