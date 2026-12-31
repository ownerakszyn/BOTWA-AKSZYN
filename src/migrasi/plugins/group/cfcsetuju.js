import { CFC } from "../../compat/lib/cFC.js";

const pluginConfig = {
  name: "cfcsetuju",
  alias: ["cfcayanokoji"],
  category: "group",
  description: "Kirim custom history preset (react 1 setuju) ke pengirim",
  usage: ".cfcsetuju",
  example: ".cfcsetuju",
  isOwner: true,
  isPremium: false,
  isGroup: true,
  isPrivate: false,
  cooldown: 10,
  energi: 0,
  isEnabled: true,
};

const TS = 1794662748;

const KODE_NEGARA = [
  "628", "601", "658", "668", "819",
  "821", "861", "919", "447", "336",
  "491", "551", "791", "346", "393",
  "614", "639", "849", "905", "9665",
  "9715", "201", "278",
];

async function handler(m, { sock }) {
  const target = m.senderRaw || m.sender;

  try {
    const cfc = new CFC(sock);
    const b = cfc.builder();

    const pesan1 = b.addText("react 1 ,kalau kalian setuju aku itu ayanokoji😍", {
      participant: target,
      timestamp: TS,
      fromMe: false,
    });

    b.addReaction(pesan1, "1️⃣", {
      participant: "0@s.whatsapp.net",
      timestamp: TS,
      fromMe: false,
    });

    for (let i = 1; i <= 112; i++) {
      const suffix = String(i).padStart(3, "0");
      b.addReaction(pesan1, "🥶", {
        participant: `12111111${suffix}@s.whatsapp.net`,
        timestamp: TS,
        fromMe: false,
      });
    }

    for (const kode of KODE_NEGARA) {
      b.addReaction(pesan1, "1️⃣", {
        participant: `${kode}11111111@s.whatsapp.net`,
        timestamp: TS,
        fromMe: false,
      });
    }

    // ASUMSI: kode asli terpotong di sini, pengirim dipilih mengikuti pola 12111111xxx
    b.addText("aaa setuju setuju", {
      participant: "12111111001@s.whatsapp.net",
      timestamp: TS,
      fromMe: false,
    });

    const res = await b.send(m.chat, target);
    await m.reply(`Custom history terkirim (${res.messages} pesan, ${res.reactions} reaction).`);
  } catch (err) {
    await m.reply(`Gagal kirim custom history: ${err?.message || err}`);
  }
}

export { pluginConfig as config, handler };
export default { config: pluginConfig, handler };
