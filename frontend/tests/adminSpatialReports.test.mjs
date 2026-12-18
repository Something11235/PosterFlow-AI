import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('3D and game reports split platform requests by task and retain chat billing details', async t => {
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, logLevel: 'error',
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom',
  });
  t.after(() => server.close());
  const { default: Report } = await server.ssrLoadModule('/src/components/AdminTextOverview.jsx');
  const { useAdminReport } = await server.ssrLoadModule('/src/components/useAdminReport.js');
  const render = (component, props) => renderToStaticMarkup(createElement(component, props)).replace(/<[^>]+>/g, ' ');

  const model = { model: 'gpt-6.3-astra', requests: 4, credits: '0.1276', failed: 1, input_tokens: 600, output_tokens: 943 };
  const data = {
    metrics: { ...model, completed: 2, pending: 1, users: 2, free: 2, demo: 1, blender: 1 },
    failures: [{ error_code: 'AI_CHAT_TIMEOUT', requests: 1 }],
    models: [model],
  };
  for (const kind of ['3d', 'game']) {
    const tasks = [kind + '_free', kind + '_demo'];
    if (kind === '3d') tasks.push('blender');
    const jobs = tasks.map((task, index) => ({
      request_id: 'request-' + index, kind: task, model: model.model, status: index ? 'failed' : 'succeeded',
      charged_credits: index ? 0 : '0.0254', cache_read_tokens: 40, cache_write_tokens: 8,
      error_code: index ? 'AI_CHAT_TIMEOUT' : null,
    }));
    const title = kind === '3d' ? '3D 创作' : '游戏创作';
    function LoadingReport() {
      const report = useAdminReport(kind, { search: '' }, {});
      return report.isText && createElement(Report, { kind, ...report });
    }
    assert.ok(render(LoadingReport).includes('正在读取' + title));
    const text = render(Report, { kind, data: { ...data, jobs } });
    assert.match(text, /自由创作\s+2 次\s+灵感 Demo\s+1 次/);
    assert.match(text, /自由创作\s+GPT-6.3 Astra/);
    assert.match(text, /灵感 Demo\s+GPT-6.3 Astra/);
    assert.equal(text.includes('Blender AI 助手'), kind === '3d');
    if (kind === '3d') assert.match(text, /Blender AI 助手\s+GPT-6.3 Astra/);
    for (const term of ['66.7%', '0.0254', '实扣 0.1276 积分', '服务超时', '缓存读取 40', '写入 8 Token', '失败原因分布']) {
      assert.ok(text.includes(term), term);
    }
    assert.match(render(Report, { kind, data: { metrics: {} } }), /暂无.*使用记录/);
  }
  for (const kind of ['ai_chat', 'ppt']) {
    assert.doesNotMatch(render(Report, { kind, data }), /自由创作|灵感 Demo|Blender AI 助手/);
  }
});
