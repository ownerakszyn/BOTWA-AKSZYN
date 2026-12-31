'use strict';
function req(url, config = {}) {
  const method = String(config.method || 'GET').toUpperCase();
  const headers = config.headers || {};
  let body = config.data;
  if (body && typeof body === 'object' && !(body instanceof Buffer) && !(body instanceof FormData)) {
    body = JSON.stringify(body);
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
  return fetch(url, { method, headers, body: ['GET','HEAD'].includes(method) ? undefined : body })
    .then(async (res) => {
      const type = config.responseType || (res.headers.get('content-type') || '').includes('json') ? 'json' : 'text';
      let data;
      if (type === 'arraybuffer') data = await res.arrayBuffer();
      else if (type === 'buffer') data = Buffer.from(await res.arrayBuffer());
      else if (type === 'text') data = await res.text();
      else { const t = await res.text(); try { data = t ? JSON.parse(t) : null; } catch { data = t; } }
      return { data, status: res.status, headers: Object.fromEntries(res.headers.entries()) };
    });
}
function axios(config) { return req(config.url, config); }
axios.get = (url, config = {}) => req(url, config);
axios.post = (url, data, config = {}) => req(url, { ...config, method: 'POST', data });
axios.request = axios;
module.exports = axios;
module.exports.default = axios;
