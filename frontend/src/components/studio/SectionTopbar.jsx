import React, { forwardRef } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import useWorkspaceTopbar from "./useWorkspaceTopbar";
import "./section-topbar.css";

// Keep the original header and its tools mounted, including portals and unsaved editor state.
const SectionTopbar = forwardRef(function SectionTopbar({ area, as: Bar = "header", children, className = "" }, ref) {
  const { folded, toggle } = useWorkspaceTopbar(area);
  const label = folded ? "展开顶栏" : "收起顶栏";
  const Icon = folded ? ChevronDown : ChevronUp;
  if (!area) return <Bar className={className} ref={ref}>{children}</Bar>;
  return <Bar ref={ref} className={className + " pf-section-bar"} data-folded={folded}>
    {children}
    <button type="button" className="pf-section-handle" title={label} aria-label={label} aria-expanded={!folded} onClick={toggle}>
      <Icon size={16} aria-hidden="true"/>
    </button>
  </Bar>;
});
export default SectionTopbar;
