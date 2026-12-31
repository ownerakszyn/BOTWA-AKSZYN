function wrapResponse(response) {
  if (!response) return response;
  if (typeof response.buffer !== 'function') {
    response.buffer = async () => Buffer.from(await response.clone().arrayBuffer());
  }
  return response;
}

function fetchWrap(input, init = {}) {
  const controller = new AbortController();
  const timeout = init.timeout || init.headers?.timeout;
  const timer = timeout ? setTimeout(() => controller.abort(), Number(timeout) || 30000) : null;
  return fetch(input, { ...init, signal: init.signal || controller.signal })
    .then((response) => wrapResponse(response))
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}

const fetch = fetchWrap;
const Headers = globalThis.Headers;
const Request = globalThis.Request;
const Response = globalThis.Response;
const AbortController = globalThis.AbortController;

export default fetchWrap;
export { fetch, Headers, Request, Response, AbortController };
