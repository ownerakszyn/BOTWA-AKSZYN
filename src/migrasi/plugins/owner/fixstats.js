import { getDatabase } from "../../compat/lib/database.js";

const pluginConfig = {
  name: "fixstats",
  alias: ["fixrpg"],
  category: "owner",
  description: "Fix RPG stats semua user",
  usage: ".fixstats",
  example: ".fixstats",
  isOwner: true,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 0,
  energi: 0,
  isEnabled: true,
};

const EXP_PER_LEVEL = 10000;
const MAX_LEVEL = 10000;

const boteBackup = {
  "name": "Bote",
  "jid": "6281524385851",
  "number": "6281524385851",
  "energi": -1,
  "isPremium": true,
  "isBanned": false,
  "exp": 9000000000,
  "koin": 7264700,
  "isRegistered": true,
  "regName": "Developer.",
  "regAge": 17,
  "regGender": "Laki-laki",
};

async function handler(m) {
  const db = getDatabase();
  const users = db.db.data.users;

  const boteKey = "6281524385851";
  if (users[boteKey]) {
    users[boteKey].exp   = boteBackup.exp;
    users[boteKey].koin  = boteBackup.koin;
  }

  let count = 0;
  for (const key of Object.keys(users)) {
    const user = users[key];
    if (!user.rpg) user.rpg = {};
    const exp = user.exp || 0;
    const level = Math.min(Math.floor(exp / EXP_PER_LEVEL) + 1, MAX_LEVEL);
    const maxHealth  = 100 + (level - 1) * 10;
    const maxMana    = 100 + (level - 1) * 5;
    const maxStamina = 100 + (level - 1) * 5;
    user.rpg.level      = level;
    user.rpg.maxHealth  = maxHealth;
    user.rpg.maxMana    = maxMana;
    user.rpg.maxStamina = maxStamina;
    user.rpg.health     = maxHealth;
    user.rpg.mana       = maxMana;
    user.rpg.stamina    = maxStamina;
    count++;
  }

  await db.save();
  await m.reply(`✅ Done! Fixed ${count} users.\nBote exp: ${users[boteKey]?.exp?.toLocaleString("id-ID")}\nBote koin: ${users[boteKey]?.koin?.toLocaleString("id-ID")}`);
}

export { pluginConfig as config, handler };