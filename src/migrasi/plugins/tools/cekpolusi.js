import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "cekpolusi",
  alias: ["airquality", "polusi", "aqi"],
  category: "tools",
  description: "Cek kualitas udara dan tingkat polusi berdasarkan nama kota menggunakan API publik",
  usage: ".cekpolusi <nama kota>",
  example: ".cekpolusi Jakarta",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};

async function handler(m, { sock }) {
  const city = m.args.join(" ");
  if (!city) {
    return m.reply(
      `🌍 *CEK POLUSI UDARA*\n\n` +
        `*PENGGUNAAN:*\n> *${m.prefix}cekpolusi <nama kota>*\n\n` +
        `*CONTOH:*\n> *${m.prefix}cekpolusi Jakarta*`,
    );
  }

  await m.react("🕕");
  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=id&format=json`;
    const geoRes = await axios.get(geoUrl);

    if (!geoRes.data || !geoRes.data.results || geoRes.data.results.length === 0) {
      await m.react("❌");
      return m.reply(`Aduh, kota *${city}* tidak ditemukan! Coba cek ejaannya ya.`);
    }

    const { latitude, longitude, name, country } = geoRes.data.results[0];

    const airUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latitude}&longitude=${longitude}&current=european_aqi,pm10,pm2_5,nitrogen_dioxide`;
    const airRes = await axios.get(airUrl);
    const current = airRes.data.current;

    const aqi = current.european_aqI ?? "Tidak tersedia";
    const pm25 = current.pm2_5 ?? "Tidak tersedia";
    const pm10 = current.pm10 ?? "Tidak tersedia";
    const no2 = current.nitrogen_dioxide ?? "Tidak tersedia";

    let status = "Baik 🟢";
    if (aqi > 20 && aqi <= 40) status = "Sedang 🟡";
    else if (aqi > 40 && aqi <= 60) status = "Buruk untuk Kelompok Sensitif 🟠";
    else if (aqi > 60 && aqi <= 80) status = "Buruk 🔴";
    else if (aqi > 80) status = "Sangat Buruk / Berbahaya 🟣";

    const replyText = 
      `🌬️ *KUALITAS UDARA: ${name.toUpperCase()} (${country})*\n\n` +
      `> *AQI (European):* ${aqi}\n` +
      `> *Status:* ${status}\n` +
      `> *PM2.5:* ${pm25} µg/m³\n` +
      `> *PM10:* ${pm10} µg/m³\n` +
      `> *Nitrogen Dioxide (NO2):* ${no2} µg/m³\n\n` +
      `_Tetap jaga kesehatan dan gunakan masker jika diperlukan!_`;

    await sock.sendMessage(m.chat, { text: replyText }, { quoted: m });
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };