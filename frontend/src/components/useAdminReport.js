import { useEffect, useState } from 'react';

const TEXT_SECTIONS = new Set(['3d', 'game', 'ai_chat', 'ppt']);

// Each successful overview query creates a new filters object, even when the
// values match. Reuse completed tabs only within that query and login.
export function useAdminReport(kind, filters, authHeaders) {
  const [cache, setCache] = useState(null);
  const isText = TEXT_SECTIONS.has(kind);
  const enabled = (isText || kind === 'audio') && !!filters;
  const report = cache?.filters === filters && cache?.authHeaders === authHeaders ? cache?.reports[kind] : null;
  useEffect(() => {
    if (!enabled || report) return;
    const controller = new AbortController();
    function remember(value) {
      if (controller.signal.aborted) return;
      setCache(previous => {
        const reports = previous?.filters === filters && previous?.authHeaders === authHeaders ? previous.reports : {};
        return { filters, authHeaders, reports: { ...reports, [kind]: value } };
      });
    }
    async function load() {
      try {
        const params = new URLSearchParams({ ...filters, section: kind });
        const response = await fetch('/api/admin/console?' + params, {
          headers: authHeaders, credentials: 'include', signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) throw new Error();
        const payload = await response.json();
        remember({ data: payload[kind], error: payload[kind + '_error'] });
      } catch {
        remember({ error: '统计暂时不可用，请点击上方「查询」重试。' });
      }
    }
    void load();
    return () => controller.abort();
  }, [kind, enabled, filters, authHeaders, report]);
  return { ...report, isText, loading: enabled && !report };
}
