import te from "../../compat/lib/error.js";

const config = {
  name: "remini",
  alias: ["hd", "enhance", "upscale"],
  category: "tools",
  description: "Enhance gambar jadi HD",
  usage: ".remini (reply gambar)",
  example: ".remini",
  cooldown: 15,
  energi: 1,
  isEnabled: true,
};

const API = "https://api.bot.invalid/tools/remini";

async function uploadImage(buf) {
  const f = new FormData();
  f.append("image", new Blob([buf], { type: "image/jpeg" }), "img.jpg");

  // Pakai img402.dev — gratis, tanpa auth, return URL direct link
  const r = await fetch("https://img402.dev/api/free", {
    method: "POST",
    body: f,
  });

  if (!r.ok) throw new Error(`Upload gagal: ${r.status}`);

  const j = await r.json();
  const url = j?.url;
  if (!url) throw new Error(`Gagal mendapatkan URL gambar: ${JSON.stringify(j)}`);

  return url;
}

async function remini(imageUrl) {
  const url = `${API}?url=${encodeURIComponent(imageUrl)}`;

  const r = await fetch(url);
  if (!r.ok) throw new Error(`Remini API error: ${r.status} ${await r.text()}`);

  const j = await r.json();
  if (!j?.status || !j?.result?.enhanced_image) {
    throw new Error(`Remini gagal: ${JSON.stringify(j)}`);
  }

  return j.result;
}

async function handler(m, { sock }) {
  const img = m.isImage || (m.quoted && m.quoted.type === "imageMessage");

  if (!img) {
    return m.reply(
      `*🪁 HD IMAGE*\n> Reply gambar\n\n\`\`\`${m.prefix}remini\`\`\``,
    );
  }

  m.react("🕕");

  try {
    const b = m.quoted?.isMedia ? await m.quoted.download() : await m.download();
    if (!b || b.length < 100) throw new Error("Download gambar gagal");

    // 1. Upload ke img402.dev
    const publicUrl = await uploadImage(b);

    // 2. Panggil API remini
    const res = await remini(publicUrl);

    // 3. Download hasil enhanced
    const outRes = await fetch(res.enhanced_image);
    if (!outRes.ok) throw new Error("Gagal download hasil enhance");

    const outBuf = Buffer.from(await outRes.arrayBuffer());
    if (!outBuf || outBuf.length < 100) throw new Error("Hasil gambar kosong");

    m.react("✅");

    const caption =
      `*✨ REMINI HD*\n\n` +
      `📐 ${res.original_resolution} → ${res.output_resolution}\n` +
      `📦 ${res.original_size} → ${res.output_size}\n` +
      `⏱️ ${res.processing_time}`;

    await sock.sendMedia(m.chat, outBuf, caption, m, { type: "image" });
  } catch (e) {
    console.log("[remini error]", e.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { config, handler };