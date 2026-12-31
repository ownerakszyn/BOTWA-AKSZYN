import { makeListHandler } from "../../compat/lib/ttlist.js";

const pluginConfig = {
  name: "tiktokreposts",
  alias: ["ttreposts", "ttrepost", "tiktokrepost"],
  category: "stalker",
  description: "Lihat daftar video yang di-repost user TikTok, bisa kirim videonya",
  usage: ".tiktokreposts <username> [nomor | list <jumlah>]",
  example: ".tiktokreposts bote291",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 10,
  energi: 1,
  isEnabled: true,
};

const handler = makeListHandler({
  tag: "TikTokReposts",
  title: "ᴛɪᴋᴛᴏᴋ ʀᴇᴘᴏsᴛs",
  endpoint: "https://api.bot.invalid/stalk/tiktokreposts",
  listKey: "reposts",
  emptyText: "Repost tidak ditemukan atau akun privat:",
});

export { pluginConfig as config, handler };
