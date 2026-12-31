const MAX_LINK_BYTES = 50 * 1024 * 1024;

function extractLinkFromMessage(m) {
  const argUrl = String(m?.args?.[0] || '').trim();
  if (/^https?:\/\//i.test(argUrl)) return argUrl;
  const quotedText = String(m?.quoted?.text || m?.quoted?.body || m?.quoted?.caption || '').trim();
  if (/^https?:\/\//i.test(quotedText)) return quotedText;
  return null;
}

export function hasLinkInput(m) {
  return extractLinkFromMessage(m) !== null;
}

export async function resolveMediaOrLink(m) {
  const linkUrl = extractLinkFromMessage(m);
  if (linkUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(linkUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Gagal mengunduh tautan (${response.status})`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) throw new Error('File dari link kosong');
      if (buffer.length > MAX_LINK_BYTES) throw new Error('Ukuran file terlalu besar');
      return { buffer, isLink: true, linkUrl };
    } finally {
      clearTimeout(timer);
    }
  }

  let buffer = null;
  if (m?.quoted?.isMedia && typeof m.quoted.download === 'function') {
    buffer = await m.quoted.download();
  } else if (m?.isMedia && typeof m.download === 'function') {
    buffer = await m.download();
  }
  return { buffer, isLink: false, linkUrl: null };
}
