import FormDataWrapper from './form-data.js';

class AxiosError extends Error {
  constructor(message, config, code, response) {
    super(message);
    this.name = 'AxiosError';
    this.config = config;
    this.code = code;
    this.response = response;
    this.isAxiosError = true;
  }
}

const defaults = {
  headers: { common: {} },
  timeout: 30000,
  validateStatus: (status) => status >= 200 && status < 300,
  responseType: 'json',
  transformRequest: [(data) => data],
  transformResponse: [(data) => data]
};

function buildUrl(baseURL, url, params) {
  let target = String(url || '');
  if (baseURL && !/^https?:\/\//i.test(target)) {
    target = `${String(baseURL).replace(/\/+$/, '')}/${target.replace(/^\/+/, '')}`;
  }
  if (params && typeof params === 'object') {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null) continue;
      if (Array.isArray(value)) value.forEach((item) => search.append(key, String(item)));
      else search.append(key, String(value));
    }
    const qs = search.toString();
    if (qs) target += (target.includes('?') ? '&' : '?') + qs;
  }
  return target;
}

function normalizeHeaders(headers) {
  const out = {};
  const source = headers || {};
  const common = source.common && typeof source.common === 'object' ? source.common : {};
  for (const key of Object.keys(common)) out[key] = common[key];
  for (const [key, value] of Object.entries(source)) {
    if (key === 'common' || value === undefined || value === null) continue;
    if (typeof value === 'object' && !Array.isArray(value) && !(value instanceof FormData)) continue;
    out[key] = value;
  }
  return out;
}

function encodeBody(data, headers) {
  if (data === undefined || data === null) return undefined;
  if (typeof data === 'string' || data instanceof ArrayBuffer || Buffer.isBuffer(data) || data instanceof FormData || data instanceof Blob) {
    return data;
  }
  if (data instanceof FormDataWrapper) {
    const native = data.toNative();
    Object.assign(headers, data.getHeaders());
    return native;
  }
  if (data instanceof URLSearchParams) {
    headers['Content-Type'] ||= 'application/x-www-form-urlencoded';
    return data.toString();
  }
  headers['Content-Type'] ||= 'application/json';
  return JSON.stringify(data);
}

async function request(configOrUrl, maybeConfig = {}) {
  const config = typeof configOrUrl === 'string' ? { ...maybeConfig, url: configOrUrl } : { ...configOrUrl };
  config.headers = normalizeHeaders({ ...defaults.headers, ...(config.headers || {}) });
  const url = buildUrl(config.baseURL, config.url, config.params);
  if (!url) throw new AxiosError('URL kosong', config, 'ERR_INVALID_URL');
  const method = String(config.method || 'GET').toUpperCase();
  const headers = { ...config.headers };
  const body = ['GET', 'HEAD'].includes(method) ? undefined : encodeBody(config.data, headers);
  const controller = new AbortController();
  const timeout = Number(config.timeout ?? defaults.timeout);
  const timer = timeout > 0 ? setTimeout(() => controller.abort(), timeout) : null;
  const started = Date.now();
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body instanceof FormDataWrapper ? body.toNative().body : body,
      signal: config.signal || controller.signal,
      redirect: config.maxRedirects === 0 ? 'manual' : 'follow'
    });
  } catch (error) {
    if (timer) clearTimeout(timer);
    throw new AxiosError(error?.message || 'Network Error', config, error?.name === 'AbortError' ? 'ECONNABORTED' : 'ERR_NETWORK');
  } finally {
    if (timer) clearTimeout(timer);
  }
  const responseType = config.responseType || 'json';
  let data;
  try {
    if (responseType === 'arraybuffer') data = await response.arrayBuffer();
    else if (responseType === 'buffer') data = Buffer.from(await response.arrayBuffer());
    else if (responseType === 'stream') data = response.body;
    else if (responseType === 'text' || responseType === 'document') data = await response.text();
    else {
      const text = await response.text();
      const contentType = response.headers.get('content-type') || '';
      if (config.forceJSONParse || contentType.includes('json')) {
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = text;
        }
      } else {
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = text;
        }
      }
    }
  } catch {
    data = null;
  }
  const result = {
    data,
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers.entries()),
    config,
    request: null,
    duration: Date.now() - started
  };
  const validate = config.validateStatus || defaults.validateStatus;
  if (!validate(response.status)) {
    throw new AxiosError(`Request failed with status code ${response.status}`, config, response.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST', result);
  }
  return result;
}

function create(instanceConfig = {}) {
  const instance = (configOrUrl, maybeConfig = {}) => {
    const merged =
      typeof configOrUrl === 'string'
        ? { ...instanceConfig, ...maybeConfig, url: configOrUrl }
        : { ...instanceConfig, ...configOrUrl };
    merged.headers = normalizeHeaders({ ...(instanceConfig.headers || {}), ...(merged.headers || {}) });
    return request(merged);
  };
  instance.defaults = { ...defaults, ...instanceConfig, headers: normalizeHeaders({ ...defaults.headers, ...(instanceConfig.headers || {}) }) };
  instance.interceptors = {
    request: { use: () => 0, eject: () => {}, clear: () => {} },
    response: { use: () => 0, eject: () => {}, clear: () => {} }
  };
  for (const [method, name] of [
    ['get', 'GET'],
    ['post', 'POST'],
    ['put', 'PUT'],
    ['patch', 'PATCH'],
    ['delete', 'DELETE'],
    ['head', 'HEAD'],
    ['options', 'OPTIONS']
  ]) {
    instance[method] = (url, dataOrConfig, config = {}) => {
      if (['GET', 'HEAD', 'DELETE', 'OPTIONS'].includes(name)) {
        return instance({ ...(dataOrConfig || {}), url, method: name });
      }
      return instance({ ...config, url, method: name, data: dataOrConfig });
    };
  }
  instance.request = instance;
  instance.create = (next) => create({ ...instanceConfig, ...(next || {}) });
  return instance;
}

const axios = create();
axios.AxiosError = AxiosError;
axios.isAxiosError = (value) => Boolean(value?.isAxiosError);
axios.all = (items) => Promise.all(items);
axios.spread = (fn) => (items) => fn(...items);
axios.request = axios;
axios.create = (config) => create(config);

export default axios;
export { axios, AxiosError, create };
