import os from "os";

const pluginConfig = {
  name: "cekram",
  alias: ["ram", "memory"],
  category: "system",
  description: "Mengecek penggunaan RAM secara detail pada server/perangkat",
  usage: ".cekram",
  example: ".cekram",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 1,
  isEnabled: true,
};

function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toFixed(2)} ${units[i]}`;
}

async function handler(m, { sock }) {
  await m.react("🕕");
  try {
    const totalMemory = os.totalmem();
    const freeMemory = os.freemem();
    const usedMemory = totalMemory - freeMemory;
    const memoryUsagePercent = ((usedMemory / totalMemory) * 100).toFixed(2);

    const message = 
      `🖥️ *DETAIL PENGGUNAAN RAM* 🖥️\n\n` +
      `> *Total RAM:* ${formatBytes(totalMemory)}\n` +
      `> *Terpakai:* ${formatBytes(usedMemory)} (${memoryUsagePercent}%)\n` +
      `> *Tersedia:* ${formatBytes(freeMemory)}\n\n` +
      `_Status: Sistem berjalan dengan stabil!_`;

    await sock.sendMessage(m.chat, { text: message }, { quoted: m });
    await m.react("✅");
  } catch (e) {
    console.error(e);
    await m.react("☢");
    m.reply(`❌ Terjadi kesalahan saat memeriksa penggunaan RAM.`);
  }
}

export { pluginConfig as config, handler };