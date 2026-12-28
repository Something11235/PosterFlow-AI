import {useState} from "react";
import {ChevronDown} from "lucide-react";

function initiallyOpen(key) {
  try { return localStorage.getItem(key) !== "1"; }
  catch { return true; }
}

export default function MaterialZone({zone, owner, icon:Icon, title, count, children}) {
  const key = "posterflow.materials.folded.v1:" + zone + ":" + owner;
  const [open, setOpen] = useState(() => initiallyOpen(key));
  const [visited, setVisited] = useState(open);
  function toggle() {
    setVisited(true);
    setOpen(!open);
    try { localStorage.setItem(key, open ? "1" : "0"); }
    catch { /* Keep the control usable while browser storage is unavailable. */ }
  }
  return <section className={zone + " material-zone"} aria-labelledby={zone + "-title"}>
    <h2 id={zone + "-title"}>
      <button type="button" className="material-zone-toggle" aria-expanded={open} aria-controls={zone + "-body"}
        onClick={toggle} aria-label={title}>
        <Icon size={19} aria-hidden="true" />
        <span>{title}</span>
        <small>{count}</small>
        <span aria-hidden="true">{open ? "收起" : "展开"}<ChevronDown size={17} /></span>
      </button>
    </h2>
    <div className="material-zone-body" id={zone + "-body"} hidden={!open}>
      {visited && children}
    </div>
  </section>;
}
