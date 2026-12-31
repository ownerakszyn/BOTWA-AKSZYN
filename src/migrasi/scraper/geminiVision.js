// Gemini Vision — memakai scraper di gemini.js (cookies, tanpa API key).
// chat()   : dipakai bot-auto-ai*.js. Kirim imageBuffer/imageUrl -> vision, tanpa gambar -> teks biasa.
// vision() : khusus gambar, error kalau gambar tidak ada.
import gemini from "./gemini.js";

async function chat(input = {}) {
  return gemini(input);
}

async function vision({ imageBuffer = null, imageUrl = null, ...rest } = {}) {
  if (!imageBuffer && !imageUrl) throw new Error("Gambar wajib: kirim imageBuffer atau imageUrl.");
  return gemini({ ...rest, imageBuffer, imageUrl });
}

export { chat, vision };
export default chat;