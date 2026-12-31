const REQUEST_TIMEOUT = 60_000;
const sock = null;

async function f(url, responseType = 'json', method = 'GET', headers = {}, body = null) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        ...(headers || {})
      },
      body: body || undefined,
      signal: controller.signal
    });
    if (!response.ok) {
      await response.arrayBuffer().catch(() => {});
      return null;
    }
    if (responseType === 'json') return await response.json();
    if (responseType === 'text') return await response.text();
    if (responseType === 'arrayBuffer') return await response.arrayBuffer();
    if (responseType === 'buffer') return Buffer.from(await response.arrayBuffer());
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export { f, sock };
