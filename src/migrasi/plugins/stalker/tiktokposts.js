import { makeListHandler } from "../../compat/lib/ttlist.js";

const pluginConfig = {
  name: "tiktokposts",
  alias: ["ttposts", "ttpost", "tiktokpost", "stalkttposts"],
  category: "stalker",
  description: "Lihat daftar postingan TikTok milik user, bisa kirim videonya",
  usage: ".tiktokposts <username> [nomor | list <jumlah>]",
  example: ".tiktokposts bote291",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

const handler = makeListHandler({
  tag: "TikTokPosts",
  title: "ᴛɪᴋᴛᴏᴋ ᴘᴏsᴛs",
  endpoint: "https://api.bot.invalid/stalk/tiktok-posts",
  listKey: "vt",
  emptyText: "Postingan tidak ditemukan atau akun privat:",
});

export { pluginConfig as config, handler };
