import {useState} from "react";

const preferenceKey = "posterflow.topbar.folded.v1";

export default function useWorkspaceTopbar() {
  const [folded, setFolded] = useState(() => {
    try { return window.localStorage.getItem(preferenceKey) === "1"; }
    catch { return false; }
  });
  function toggle() {
    const next = !folded;
    setFolded(next);
    try { window.localStorage.setItem(preferenceKey, next ? "1" : "0"); } catch {}
  }
  return {folded, toggle};
}
