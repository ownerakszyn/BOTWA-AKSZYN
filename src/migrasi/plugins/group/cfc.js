import { CFC } from "../../compat/lib/cFC.js";

const pluginConfig = {
  name: "cfc",
  alias: ["customhistory", "cch"],
  category: "group",
  description: "Kirim custom history grup ke target (CFC-CCH)",
  usage: ".cfc <@tag/nomor> pesan1 | 628xxx:pesan2 | react 1 👍",
  example: ".cfc @tag selamat datang | 628123456789:omaga sepuh",
  isOwner: true,
  isPremium: false,
  isGroup: true,
  isPrivate: false,
  cooldown: 10,
  energi: 0,
  isEnabled: true,
};

const SYSTEM_JID = "0@s.whatsapp.net";
const MAX_MESSAGES = 20;
const STEP_SECONDS = 10;
const GAP_SECONDS = 120;

async function handler(m, { sock }) {
  const raw = (m.text || "").trim();
  if (!raw) {
    return m.reply(
      `Format:\n${pluginConfig.usage}\n\nContoh:\n${pluginConfig.example}\n\n` +
        `Pisahkan pesan dengan "|". Awali dengan "nomor:" untuk memilih pengirim, ` +
        `tanpa nomor pengirimnya ${SYSTEM_JID}.\n` +
        `Reaction: "react <no pesan> <emoji>" atau "nomor:react <no pesan> <emoji>".`
    );
  }

  let targetJid = m.mentionedJid?.[0] || m.quoted?.sender || null;
  let body = raw;

  const first = raw.split(/\s+/)[0];
  if (/^@?\+?\d{6,}$/.test(first)) {
    if (!targetJid) targetJid = first.replace(/\D/g, "") + "@s.whatsapp.net";
    body = raw.slice(first.length).trim();
  }

  if (!targetJid) return m.reply("Target tidak ditemukan. Tag, reply, atau tulis nomornya.");

  const parts = body
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_MESSAGES);

  if (!parts.length) return m.reply("Isi pesan kosong.");

  try {
    const builder = new CFC(sock).builder();
    const base = Math.floor(Date.now() / 1000) - GAP_SECONDS - parts.length * STEP_SECONDS;

    const sent = [];
    parts.forEach((part, i) => {
      const timestamp = base + i * STEP_SECONDS;

      const react = part.match(/^(?:(\d{6,})\s*:\s*)?react\s+(\d+)\s+(\S+)$/i);
      if (react) {
        const target = sent[Number(react[2]) - 1];
        if (!target) throw new Error(`react "${part}": pesan nomor ${react[2]} belum ada`);
        builder.addReaction(target, react[3], {
          participant: react[1] ? `${react[1]}@s.whatsapp.net` : SYSTEM_JID,
          timestamp,
        });
        return;
      }

      const match = part.match(/^(\d{6,})\s*:\s*([\s\S]+)$/);
      sent.push(
        builder.addText(match ? match[2].trim() : part, {
          participant: match ? `${match[1]}@s.whatsapp.net` : SYSTEM_JID,
          timestamp,
        })
      );
    });

    const res = await builder.send(m.chat, targetJid);
    await m.reply(`Custom history terkirim (${res.messages} pesan).`);
  } catch (err) {
    await m.reply(`Gagal kirim custom history: ${err?.message || err}`);
  }
}

export { pluginConfig as config, handler };
export default { config: pluginConfig, handler };
