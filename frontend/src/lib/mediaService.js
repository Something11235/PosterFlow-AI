function validEndpoint(value) {
  if (!/^https:\/\//i.test(value) || /[\s{}?#]/u.test(value) || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

// Music and video share the server's custom_endpoints contract.
export function mediaServiceSettings({ key = "", endpoint = "", queryTemplate = "", remember, authType }) {
  key = key.trim();
  endpoint = endpoint.trim();
  queryTemplate = queryTemplate.trim();
  if (!key || /\s/u.test(key)) throw new Error("请填写有效的 API Key，不能包含空格或换行。");
  if (!validEndpoint(endpoint)) throw new Error("请填写完整的 HTTPS 生成接口地址，不含凭据、查询参数或片段。");
  if (queryTemplate) {
    const query = queryTemplate.replace("{task_id}", "task");
    if (query === queryTemplate || queryTemplate.length > 2048 || !validEndpoint(query)) {
      throw new Error("查询地址可留空，填写时须为完整的 HTTPS 地址并包含一次 {task_id}。");
    }
    if (new URL(query).origin !== new URL(endpoint).origin) {
      throw new Error("生成和查询接口须使用同一域名与端口。");
    }
  }
  return { mode: "own_key", key, endpoint, queryTemplate, remember: Boolean(remember), ...(authType && { authType }) };
}
