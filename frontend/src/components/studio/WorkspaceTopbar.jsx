import AccountEntry from "../AccountEntry";
import { TaskButton } from "../TaskCenter";
import React, {useId} from "react";
import {ChevronDown, ChevronUp} from "lucide-react";
import "./workspace-topbar.css";

export default function WorkspaceTopbar({preference, children}) {
  const id = useId();
  const {folded, toggle} = preference;
  const label = folded ? "展开顶栏" : "收起顶栏";
  const Icon = folded ? ChevronDown : ChevronUp;
  return <div className="workspace-topbar" data-folded={folded}>
    <div className="workspace-topbar-content" id={id} hidden={folded}>{children}</div>
    <TaskButton/>
    <button type="button" className="workspace-topbar-toggle" aria-label={label} title={label}
      aria-expanded={!folded} aria-controls={id} onClick={toggle}>
      <Icon size={16} strokeWidth={1.8} aria-hidden="true"/>{folded && <span>{label}</span>}
    </button>
    <AccountEntry/>
  </div>;
}
