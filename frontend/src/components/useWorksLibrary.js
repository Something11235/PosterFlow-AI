import { useCallback, useEffect, useRef, useState } from "react";
import { cleanPromptHistory, readGuestPrompts } from "../lib/promptHistory";
import { subscribeLocalWorks } from "../lib/localWorksCapture";
import { getLocalWorksLocation, listLocalWorks } from "../lib/localWorksStore";
import { listCanvasProjects } from "../lib/creationCanvasProject";
import { listPptDrafts } from "../lib/pptProject";

export default function useWorksLibrary(userId, authHeaders, includeProjects) {
  const owner = userId || "guest";
  const [entries, setEntries] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [library, setLibrary] = useState({ files:[], loading:true });
  const [drafts, setDrafts] = useState([]);
  const [draftError, setDraftError] = useState("");
  const [revision, setRevision] = useState(0);
  const [localRevision, setLocalRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const active = useRef(null);
  const refreshLocal = useCallback(() => setLocalRevision(n => n+1), []);

  const load = useCallback(async (next = null) => {
    if (active.current) return;
    setError("");
    if (!userId) {
      setEntries(readGuestPrompts()); setLoading(false);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const params = new URLSearchParams({ works:"1" });
      if (next) params.set("cursor", next);
      const response = await fetch("/api/history?" + params, { headers:authHeaders, credentials:"include", signal:controller.signal });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.error || "历史记录读取失败。");
      setWarning(data.previews_unavailable ? "预览信息暂时无法读取，提示词仍可使用。" : "");
      setEntries(old => cleanPromptHistory(next ? [...old, ...data.entries] : data.entries));
      setCursor(data.next_cursor || null);
    } catch (reason) {
      if (active.current === controller) setError(controller.signal.aborted ? "历史记录读取超时。" :
        reason instanceof SyntaxError || reason instanceof TypeError ? "无法连接到历史记录服务。" : reason.message);
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) { active.current = null; setLoading(false); }
    }
  }, [userId, authHeaders]);

  useEffect(() => {
    load();
    return () => { active.current?.abort(); active.current = null; };
  }, [load, revision]);
  useEffect(() => {
    const expire = () => {
      setNow(Date.now());
      setEntries(previous => cleanPromptHistory(previous));
    };
    const timer = setInterval(expire, 30000);
    window.addEventListener("focus", expire);
    return () => { clearInterval(timer); window.removeEventListener("focus", expire); };
  }, []);
  useEffect(() => subscribeLocalWorks(owner, refreshLocal), [owner, refreshLocal]);
  useEffect(() => {
    let current = true;
    async function read() {
      const place = await getLocalWorksLocation(owner);
      if (!current) return;
      if (place.permission !== "granted") {
        setLibrary({ files:[], error:"本机文件夹需要重新授权，请打开「保存与备份」连接。" });
        return;
      }
      const files = await listLocalWorks(owner);
      if (current) setLibrary({ files, key:place.key });
    }
    read().catch(() => { if (current) setLibrary({ files:[], error:"本机作品暂不可用，请检查浏览器存储与文件夹权限。" }); });
    return () => { current = false; };
  }, [owner, revision, localRevision]);
  useEffect(() => {
    if (!includeProjects) return;
    let current = true;
    Promise.allSettled([listCanvasProjects(owner), listPptDrafts(owner)]).then(results => {
      if (!current) return;
      setDrafts(results.flatMap(({ value }, i) => (value || []).map(item => ({ ...item, type:i ? "ppt" : "canvas" }))));
      setDraftError(results.some(item => item.status === "rejected") ? "部分项目草稿暂时无法读取。" : "");
    });
    return () => { current = false; };
  }, [owner, includeProjects, revision]);
  return {entries, drafts, library, now, cursor, loading, error, warning, draftError, load,
    refresh:() => { setNow(Date.now()); setRevision(n => n+1); }};
}
