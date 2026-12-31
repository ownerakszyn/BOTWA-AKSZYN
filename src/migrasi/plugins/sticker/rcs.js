import { getDatabase } from "../../compat/lib/database.js";
import te from "../../compat/lib/error.js";
import { slotsOf, getLimits, sendStickerReaction, RCS_ALIAS_MAX } from "../../compat/lib/rcs.js";

const pluginConfig = {
  name: "rcs",
  alias: ["reactstiker", "reactsticker", ...Array.from({ length: RCS_ALIAS_MAX }, (_, i) => `rcs${i + 1}`)],
  category: "sticker",
  description: "kirim react stiker ke pesan yang dibalas (bisa ditumpuk)",
  usage: ".rcs1 [jumlah] atau .rcs <slot> [jumlah]",
  example: ".rcs1 5",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  isAdmin: false,
  isBotAdmin: false,
  cooldown: 5,
  energi: 0,
  isEnabled: true,
};

async function handler(m, { sock }) {
  try {
    const db = getDatabase();
    const { maxSlots, maxRepeat, delayMs } = getLimits();
    const cmd = String(m.command || "").toLowerCase();
    const viaNumber = cmd.match(/^rcs(\d+)$/);
    const slot = viaNumber ? parseInt(viaNumber[1], 10) : parseInt(m.args?.[0], 10);
    const countArg = parseInt(viaNumber ? m.args?.[0] : m.args?.[1], 10);
    const p = m.prefix;

    if (!Number.isInteger(slot)) {
      return m.reply(`୨ৎ *react stiker*\n\n› balas pesan lalu ketik ${p}rcs1\n› tumpuk: ${p}rcs1 5 (maks ${maxRepeat})\n› tambah stiker: ${p}addrcs (balas stiker)\n› lihat daftar: ${p}listrcs`);
    }
    if (slot < 1 || slot > maxSlots) return m.reply(`୨ৎ *slot salah*\n\n› isi angka 1 sampai ${maxSlots}`);
    if (!m.quoted?.key?.id) return m.reply(`୨ৎ *balas pesannya*\n\n› balas pesan yang mau diberi reaksi, lalu ketik ${p}rcs${slot}`);

    const saved = slotsOf(db, m.sender)[String(slot)];
    if (!saved) return m.reply(`୨ৎ *slot ${slot} kosong*\n\n› isi dulu: balas stiker lalu ketik ${p}addrcs ${slot}`);

    const count = Number.isInteger(countArg) ? Math.min(maxRepeat, Math.max(1, countArg)) : 1;
    const sent = await sendStickerReaction(sock, m.chat, m.quoted.key, saved, count, delayMs);
    if (countArg > maxRepeat) await m.reply(`୨ৎ *dibatasi*\n\n› maksimal ${maxRepeat} reaksi sekali kirim, terkirim ${sent}`);
  } catch (e) {
    console.error("[rcs]", e);
    await m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };