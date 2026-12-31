import { f } from "../compat/lib/http.js";

function stripHtml(html = "") {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

async function requestWithRetry(url, options = {}, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await f(url, options.responseType || "json", "GET", options.headers || {});
      if (res === null) throw new Error("Permintaan gagal");
      return res;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError || new Error("Permintaan gagal");
}

async function scrapeWikiId(query) {
  const search = await requestWithRetry(
    `https://id.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=1`
  );
  const hit = search?.query?.search?.[0];
  if (!hit) throw new Error(`Artikel Wikipedia untuk "${query}" tidak ditemukan.`);
  const title = hit.title;
  const summary = await requestWithRetry(
    `https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`
  );
  const extract = summary?.extract || stripHtml(hit.snippet || "");
  return {
    title: summary?.title || title,
    desc: extract,
    description: extract,
    extract,
    url: summary?.content_urls?.desktop?.page || `https://id.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    link: summary?.content_urls?.desktop?.page || `https://id.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    thumbnail: summary?.thumbnail?.source || "",
    image: summary?.thumbnail?.source || ""
  };
}

export { scrapeWikiId, requestWithRetry, stripHtml };
export default { scrapeWikiId };
