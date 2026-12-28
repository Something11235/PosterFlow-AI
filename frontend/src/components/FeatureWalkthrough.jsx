import CreationCanvasTour from "./CreationCanvasTour.jsx";
import {guides} from "../lib/featureGuides.js";

export default function FeatureWalkthrough({entry,name,label,onDismiss,onShown}){
  const guide=guides[name];
  const scope=guide&&entry.current?.closest(guide.scope);
  return <CreationCanvasTour scope={scope||entry.current?.parentElement} label={label} steps={guide?.steps||[]}
    onShown={onShown} onDismiss={onDismiss}/>;
}
