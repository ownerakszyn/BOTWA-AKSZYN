const pluginConfig = {
  name: "private",
  alias: ["privmode", "botprivat", "modeprivat"],
  category: "group",
  description: "Mode privat: balasan bot hanya terlihat oleh pengetik command (sBPR v2)",
  usage: ".private <on/off/status/skip/unskip/list>",
  example: ".private on\n.private skip menu",
  isOwner: false,
  isPremium: false,
  isGroup: true,
  isPrivate: false,
  isAdmin: true,
  isBotAdmin: false,
  cooldown: 3,
  energi: 0,
  isEnabled: true,
};

async function handler(m, { db, prefix }) {
  const action = (m.args || [])[0]?.toLowerCase();
  const group = db.getGroup(m.chat) || {};
  const skip = Array.isArray(group.privateSkip) ? group.privateSkip : [];
  const on = group.privateMode === "on";

  const status = () =>
    `🔒 *Mode Privat*\n\n` +
    `> Status: *${on ? "✅ Aktif" : "❌ Nonaktif"}*\n` +
    `> Dikecualikan: ${skip.length ? skip.map((s) => "`" + s + "`").join(", ") : "-"}\n\n` +
    `Saat aktif, balasan bot untuk command member hanya terlihat oleh yang mengetik. ` +
    `Member lain tidak melihat apa pun.\n\n` +
    `> \`${prefix}private on\` / \`off\`\n` +
    `> \`${prefix}private skip <command>\`  (selalu tampil ke semua)\n` +
    `> \`${prefix}private unskip <command>\``;

  if (!action || action === "status" || action === "list") return m.reply(status());

  if (action === "on") {
    db.setGroup(m.chat, { ...group, privateMode: "on" });
    return m.reply("✅ *Mode privat aktif*\n\n> Balasan bot hanya terlihat oleh pengetik command.");
  }

  if (action === "off") {
    db.setGroup(m.chat, { ...group, privateMode: "off" });
    return m.reply("❌ *Mode privat nonaktif*\n\n> Balasan bot terlihat semua member lagi.");
  }

  if (action === "skip" || action === "unskip") {
    const cmd = (m.args[1] || "").toLowerCase().replace(/^[^a-z0-9]+/, "");
    if (!cmd) return m.reply(`Contoh: ${prefix}private ${action} menu`);
    const next = action === "skip" ? [...new Set([...skip, cmd])] : skip.filter((s) => s !== cmd);
    db.setGroup(m.chat, { ...group, privateSkip: next });
    return m.reply(
      action === "skip"
        ? `✅ \`${cmd}\` sekarang selalu tampil ke semua member.`
        : `✅ \`${cmd}\` mengikuti mode privat lagi.`
    );
  }

  return m.reply("❌ Gunakan: on, off, status, skip, atau unskip");
}

export { pluginConfig as config, handler };