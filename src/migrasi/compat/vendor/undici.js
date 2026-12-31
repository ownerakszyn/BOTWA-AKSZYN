class Agent {
  constructor(options = {}) {
    this.options = options;
  }
  close() {
    return Promise.resolve();
  }
  destroy() {
    return Promise.resolve();
  }
}
class ProxyAgent extends Agent {}
class Pool extends Agent {}
class Client extends Agent {}

class Dispatcher {}

function fetch(input, init) {
  return globalThis.fetch(input, init);
}

async function request(url, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  let body = options.body;
  const headers = { ...(options.headers || {}) };
  if (body && typeof body === 'object' && !(body instanceof FormData) && !Buffer.isBuffer(body) && typeof body !== 'string') {
    body = JSON.stringify(body);
    headers['Content-Type'] ||= 'application/json';
  }
  if (options.query && typeof options.query === 'object') {
    const search = new URLSearchParams(options.query).toString();
    if (search) url += (String(url).includes('?') ? '&' : '?') + search;
  }
  const response = await globalThis.fetch(url, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : body,
    signal: options.signal
  });
  const headersObject = Object.fromEntries(response.headers.entries());
  const buffer = async () => Buffer.from(await response.clone().arrayBuffer());
  const bodyApi = {
    json: () => response.clone().json(),
    text: () => response.clone().text(),
    arrayBuffer: () => response.clone().arrayBuffer(),
    buffer,
    dump: async () => {
      await response.arrayBuffer().catch(() => {});
    }
  };
  return {
    statusCode: response.status,
    status: response.status,
    headers: headersObject,
    body: bodyApi,
    trailers: {},
    type: 'default',
    opaque: null,
    context: options
  };
}

function setGlobalDispatcher() {}
function getGlobalDispatcher() {
  return new Agent();
}

const FormData = globalThis.FormData;
const File = globalThis.File;
const Blob = globalThis.Blob;
const Headers = globalThis.Headers;
const Response = globalThis.Response;
const Request = globalThis.Request;
export { fetch, request, Agent, ProxyAgent, Pool, Client, Dispatcher, setGlobalDispatcher, getGlobalDispatcher, FormData, File, Blob, Headers, Response, Request };
export default { fetch, request, Agent, ProxyAgent, Pool, Client, Dispatcher, FormData, File, Blob, Headers, Response, Request };
