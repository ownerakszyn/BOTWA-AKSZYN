import axios from "../compat/vendor/axios.js";

// Cari foto Pinterest lewat api-cloud: GET /search/pinterest?action=search&query=...
const PIN_URL = "https://api.bot.invalid/search/pinterest";

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export function pickImageUrls(data) {
  if (!data?.status) throw new Error(data?.message || data?.error || "Pencarian Pinterest gagal.");
  const list = data?.result?.results;
  if (!Array.isArray(list)) return [];
  return list
    .map((it) => it?.images?.large || it?.images?.original || it?.images?.medium || it?.images?.thumbnail)
    .filter((u) => typeof u === "string" && /^https?:\/\//i.test(u));
}

/** Return array URL gambar (acak, maksimal `limit`). */
export async function searchPinterest(query, limit = 5) {
  const q = String(query || "").trim();
  if (!q) throw new Error("Query pencarian kosong.");
  const { data } = await axios.get(PIN_URL, {
    params: { action: "search", query: q },
    timeout: 20000,
  });
  return shuffle(pickImageUrls(data)).slice(0, limit);
}

export default searchPinterest;