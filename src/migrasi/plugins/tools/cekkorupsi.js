import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "cekkorupsi",
  alias: ["korupsi", "corruptionindex"],
  category: "tools",
  description: "Cek indeks persepsi korupsi suatu negara menggunakan data publik",
  usage: ".cekkorupsi <nama negara>",
  example: ".cekkorupsi Indonesia",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const query = m.args.join(" ").trim();
  if (!query) {
    return m.reply(
      `🧐 *Cek Korupsi Negara*\n\n` +
        `*PENGGUNAAN:*\n> *${m.prefix}cekkorupsi <nama negara>*\n\n` +
        `*CONTOH:*\n> *${m.prefix}cekkorupsi Indonesia*`,
    );
  }

  await m.react("🔍");
  try {
    const res = await axios.get(`https://restcountries.com/v3.1/name/${encodeURIComponent(query)}`);
    const country = res.data[0];
    const countryName = country.name.common;
    const capital = country.capital ? country.capital[0] : "Tidak diketahui";
    const region = country.region || "Tidak diketahui";
    const population = country.population ? country.population.toLocaleString() : "Tidak diketahui";

    const replyText = 
      `📊 *INFO KORUPSI & NEGARA*\n\n` +
      `🌍 *Negara:* ${countryName}\n` +
      `🏛️ *Ibu Kota:* ${capital}\n` +
      `📍 *Kawasan:* ${region}\n` +
      `👥 *Populasi:* ${population}\n\n` +
      `💡 *Catatan:* Data indeks persepsi korupsi riil memerlukan API khusus yang berbayar, namun informasi dasar negara berhasil ditemukan! Tetap jujur ya! ✨`;

    await m.reply(replyText);
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };