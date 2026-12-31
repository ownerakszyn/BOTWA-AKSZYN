import axios from "../../compat/vendor/axios.js";
import te from "../../compat/lib/error.js";
import config from "../../adapters/config.js";

const pluginConfig = {
  name: "ffstalk",
  alias: ["freefireid", "stalkff"],
  category: "stalker",
  description: "Stalk ID Free Fire",
  usage: ".ffstalk <id>",
  example: ".ffstalk 775417067",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

const API_URL = `${config.apiUrl || "https://api.bot.invalid"}/stalk/freefire`;

const pick = (obj, ...keys) => {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return "-";
};

async function handler(m, { sock }) {
  const id = m.args[0];

  if (!id) {
    return m.reply(
      `🔥 *ꜰʀᴇᴇ ꜰɪʀᴇ sᴛᴀʟᴋ*\n\n` +
        `> Masukkan ID Free Fire\n\n` +
        `\`Contoh: ${m.prefix}ffstalk 775417067\``,
    );
  }

  m.react("🔍");

  try {
    const { data: body } = await axios.get(API_URL, {
      params: { uid: id },
      timeout: 30000,
    });

    // Terima beberapa bentuk respons: {status,data:{...}} / {result:{...}} / langsung objek.
    const r = body?.data ?? body?.result ?? (body?.uid || body?.name ? body : null);

    if (body?.status === false || !r || typeof r !== "object") {
      m.react("❌");
      return m.reply(`❌ ID *${id}* tidak ditemukan`);
    }

    const caption =
      `🔥 *ꜰʀᴇᴇ ꜰɪʀᴇ sᴛᴀʟᴋ*\n\n` +
      `🎮 *Game:* Free Fire\n` +
      `🆔 *User ID:* ${pick(r, "uid", "id")}\n` +
      `👤 *Nickname:* ${pick(r, "name", "nickname")}\n` +
      `📊 *Level:* ${pick(r, "level")}\n` +
      `⭐ *EXP:* ${pick(r, "exp")}\n` +
      `🌍 *Region:* ${pick(r, "region")}\n` +
      `❤️ *Likes:* ${pick(r, "likes")}\n\n` +
      `🏆 *BR Rank Point:* ${pick(r, "br_rank_point")}\n` +
      `🥇 *BR Max Rank:* ${pick(r, "br_max_rank")}\n` +
      `🎯 *CS Rank Point:* ${pick(r, "cs_rank_point")}\n` +
      `🏅 *CS Max Rank:* ${pick(r, "cs_max_rank")}\n\n` +
      `📅 *Created:* ${pick(r, "created_at")}\n` +
      `🕒 *Last Login:* ${pick(r, "last_login")}\n` +
      `🆔 *Season ID:* ${pick(r, "season_id")}\n\n` +
      `👥 *Guild:* ${pick(r, "guild_name")}\n` +
      `🆔 *Guild ID:* ${pick(r, "guild_id")}\n\n` +
      `🐾 *Pet ID:* ${pick(r, "pet_id")}\n` +
      `📈 *Pet Level:* ${pick(r, "pet_level")}\n\n` +
      `🧾 *Bio:* ${pick(r, "signature", "bio")}\n` +
      `⚧ *Gender:* ${pick(r, "gender")}\n` +
      `🌐 *Language:* ${pick(r, "language")}\n`;

    m.react("✅");

    const banner = pick(r, "banner_image", "banner");
    if (banner !== "-") {
      await sock.sendMedia(m.chat, banner, null, m, { caption, type: "image" });
    } else {
      await m.reply(caption);
    }
  } catch (error) {
    console.log(error?.response?.data || error.message);
    m.react("☢");
    m.reply(te(m.prefix, m.command, m.pushName));
  }
}

export { pluginConfig as config, handler };