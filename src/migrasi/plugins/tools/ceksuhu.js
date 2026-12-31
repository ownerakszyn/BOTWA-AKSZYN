import te from "../../compat/lib/error.js";

const pluginConfig = {
  name: "ceksuhu",
  alias: ["suhu", "weather", "cuaca"],
  category: "tools",
  description: "Cek suhu dan cuaca suatu kota menggunakan wttr.in",
  usage: ".ceksuhu <nama kota>",
  example: ".ceksuhu Jakarta",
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
      `🌡️ *CEK SUHU / CUACA*\n\n` +
        `*PENGGUNAAN:*\n> *${m.prefix}ceksuhu <nama kota>*\n\n` +
        `*CONTOH:*\n> *${m.prefix}ceksuhu Jakarta*`
    );
  }

  await m.react("🕕");
  try {
    const response = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`);
    if (!response.ok) throw new Error("Gagal mengambil data cuaca");
    const data = await response.json();
    
    const current = data.current_condition[0];
    const area = data.nearest_area[0];
    
    const cityName = area.areaName[0].value;
    const country = area.country[0].value;
    const tempC = current.temp_C;
    const tempF = current.temp_F;
    const desc = current.weatherDesc[0].value;
    const humidity = current.humidity;
    const windspeedKmph = current.windspeedKmph;

    const replyText = 
      `🌡️ *INFO SUHU & CUACA*\n\n` +
      `📍 *Lokasi:* ${cityName}, ${country}\n` +
      `🔥 *Suhu:* ${tempC}°C (${tempF}°F)\n` +
      `☁️ *Kondisi:* ${desc}\n` +
      `💧 *Kelembapan:* ${humidity}%\n` +
      `💨 *Kecepatan Angin:* ${windspeedKmph} km/h`;

    await sock.sendMessage(m.chat, { text: replyText }, { quoted: m });
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };