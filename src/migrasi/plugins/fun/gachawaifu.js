import axios from "../../compat/vendor/axios.js";
import { getDatabase } from "../../compat/lib/database.js";
import te from "../../compat/lib/error.js";
import { prepareWAMessageMedia, generateWAMessageFromContent } from "../../compat/vendor/baileys.js";

const pluginConfig = {
  name: ["gachawaifu", "waifuaction", "tinggalinwaifu", "waifuku", "istriku", "tokowaifu", "waifushop", "misiwaifu", "waifudaily", "topwaifu", "lbwaifu"],
  alias: ["gachaistri"],
  category: "fun",
  description: "Gacha waifu impianmu, jaga perasaannya, dan jadikan dia pasanganmu!",
  usage: ".gachawaifu | .waifuku | .tokowaifu | .misiwaifu | .waifudaily | .topwaifu | .tinggalinwaifu",
  example: ".gachawaifu",
  isOwner: false,
  isPremium: false,
  isGroup: false,
  isPrivate: false,
  cooldown: 5,
  energi: 2,
  isEnabled: true,
};

const waifuPool = [
  
  { name: "Sakura Haruno", age: 16, height: "161 cm", weight: "45 kg", tier: "Common", keyword: "Sakura Haruno aesthetic icon", weightChance: 50 },
  { name: "Hinata Hyuga", age: 16, height: "160 cm", weight: "45 kg", tier: "Common", keyword: "Hinata Hyuga aesthetic anime", weightChance: 50 },
  { name: "Asuna Yuuki", age: 17, height: "168 cm", weight: "55 kg", tier: "Common", keyword: "Asuna Yuuki icon", weightChance: 50 },
  { name: "Ochako Uraraka", age: 15, height: "156 cm", weight: "43 kg", tier: "Common", keyword: "Ochako Uraraka aesthetic", weightChance: 50 },
  { name: "Nobara Kugisaki", age: 16, height: "160 cm", weight: "45 kg", tier: "Common", keyword: "Nobara Kugisaki anime icon", weightChance: 50 },
  { name: "Nami", age: 20, height: "170 cm", weight: "50 kg", tier: "Common", keyword: "Nami one piece aesthetic", weightChance: 50 },
  { name: "Nico Robin", age: 30, height: "188 cm", weight: "60 kg", tier: "Common", keyword: "Nico Robin aesthetic", weightChance: 50 },
  { name: "Rukia Kuchiki", age: 15, height: "144 cm", weight: "33 kg", tier: "Common", keyword: "Rukia Kuchiki icon", weightChance: 50 },
  { name: "Chizuru Mizuhara", age: 20, height: "162 cm", weight: "48 kg", tier: "Common", keyword: "Chizuru Mizuhara aesthetic", weightChance: 50 },
  { name: "Ruka Sarashina", age: 18, height: "153 cm", weight: "43 kg", tier: "Common", keyword: "Ruka Sarashina icon", weightChance: 50 },
  { name: "Lucy Heartfilia", age: 17, height: "165 cm", weight: "47 kg", tier: "Common", keyword: "Lucy Heartfilia aesthetic icon", weightChance: 50 },
  { name: "Erza Scarlet", age: 19, height: "169 cm", weight: "50 kg", tier: "Common", keyword: "Erza Scarlet aesthetic icon", weightChance: 50 },

  { name: "Miku Nakano", age: 17, height: "165 cm", weight: "49 kg", tier: "Rare", keyword: "Miku Nakano aesthetic icon", weightChance: 30 },
  { name: "Nino Nakano", age: 17, height: "165 cm", weight: "49 kg", tier: "Rare", keyword: "Nino Nakano aesthetic icon", weightChance: 30 },
  { name: "Yotsuba Nakano", age: 17, height: "165 cm", weight: "49 kg", tier: "Rare", keyword: "Yotsuba Nakano icon", weightChance: 30 },
  { name: "Itsuki Nakano", age: 17, height: "165 cm", weight: "49 kg", tier: "Rare", keyword: "Itsuki Nakano icon", weightChance: 30 },
  { name: "Ichika Nakano", age: 17, height: "165 cm", weight: "49 kg", tier: "Rare", keyword: "Ichika Nakano icon", weightChance: 30 },
  { name: "Rem", age: 17, height: "154 cm", weight: "45 kg", tier: "Rare", keyword: "Rem ReZero aesthetic", weightChance: 30 },
  { name: "Ram", age: 17, height: "154 cm", weight: "45 kg", tier: "Rare", keyword: "Ram ReZero aesthetic", weightChance: 30 },
  { name: "Shinobu Kocho", age: 18, height: "151 cm", weight: "37 kg", tier: "Rare", keyword: "Shinobu Kocho aesthetic", weightChance: 30 },
  { name: "Mitsuri Kanroji", age: 19, height: "167 cm", weight: "56 kg", tier: "Rare", keyword: "Mitsuri Kanroji aesthetic", weightChance: 30 },
  { name: "Nezuko Kamado", age: 14, height: "153 cm", weight: "45 kg", tier: "Rare", keyword: "Nezuko Kamado aesthetic", weightChance: 30 },
  { name: "Kaguya Shinomiya", age: 17, height: "158 cm", weight: "46 kg", tier: "Rare", keyword: "Kaguya Shinomiya aesthetic", weightChance: 30 },

  { name: "Elaina", age: 18, height: "155 cm", weight: "45 kg", tier: "Epic", keyword: "Elaina wandering witch aesthetic icon", weightChance: 15 },
  { name: "Yor Forger", age: 27, height: "170 cm", weight: "55 kg", tier: "Epic", keyword: "Yor Forger aesthetic icon", weightChance: 15 },
  { name: "Makima", age: 24, height: "173 cm", weight: "58 kg", tier: "Epic", keyword: "Makima aesthetic icon", weightChance: 15 },
  { name: "Power", age: 17, height: "170 cm", weight: "52 kg", tier: "Epic", keyword: "Power chainsaw man aesthetic", weightChance: 15 },
  { name: "Aqua", age: 17, height: "158 cm", weight: "47 kg", tier: "Epic", keyword: "Aqua konosuba aesthetic", weightChance: 15 },
  { name: "Hu Tao", age: 18, height: "155 cm", weight: "46 kg", tier: "Epic", keyword: "Hu Tao aesthetic icon", weightChance: 15 },
  { name: "Raiden Shogun", age: 500, height: "170 cm", weight: "55 kg", tier: "Epic", keyword: "Raiden Shogun aesthetic icon", weightChance: 15 },
  { name: "Furina", age: 500, height: "155 cm", weight: "45 kg", tier: "Epic", keyword: "Furina aesthetic icon", weightChance: 15 },
  { name: "Ganyu", age: 3000, height: "158 cm", weight: "48 kg", tier: "Epic", keyword: "Ganyu aesthetic icon", weightChance: 15 },
  { name: "Kafka", age: 25, height: "170 cm", weight: "55 kg", tier: "Epic", keyword: "Kafka honkai star rail aesthetic", weightChance: 15 },
  { name: "Firefly", age: 20, height: "158 cm", weight: "47 kg", tier: "Epic", keyword: "Firefly honkai star rail aesthetic", weightChance: 15 },

  { name: "Zero Two", age: 16, height: "170 cm", weight: "55 kg", tier: "Legendary", keyword: "Zero Two aesthetic icon", weightChance: 5 },
  { name: "Kurumi Tokisaki", age: 17, height: "157 cm", weight: "46 kg", tier: "Legendary", keyword: "Kurumi Tokisaki aesthetic", weightChance: 5 },
  { name: "Saber (Artoria)", age: 24, height: "154 cm", weight: "42 kg", tier: "Legendary", keyword: "Saber Artoria Pendragon icon", weightChance: 5 },
  { name: "Frieren", age: 1000, height: "152 cm", weight: "40 kg", tier: "Legendary", keyword: "Frieren aesthetic icon", weightChance: 5 },
  { name: "Hoshino Ai", age: 20, height: "151 cm", weight: "42 kg", tier: "Legendary", keyword: "Hoshino Ai aesthetic icon", weightChance: 5 },
  { name: "Eula", age: 22, height: "172 cm", weight: "53 kg", tier: "Legendary", keyword: "Eula aesthetic icon", weightChance: 5 },
  { name: "Rias Gremory", age: 18, height: "172 cm", weight: "58 kg", tier: "Legendary", keyword: "Rias Gremory aesthetic icon", weightChance: 5 },
  { name: "Akeno Himejima", age: 18, height: "168 cm", weight: "54 kg", tier: "Legendary", keyword: "Akeno Himejima aesthetic icon", weightChance: 5 },
  { name: "Esdeath", age: 20, height: "170 cm", weight: "56 kg", tier: "Legendary", keyword: "Esdeath aesthetic icon", weightChance: 5 },
];

async function getWaifuImage(keyword) {
  const pick = (arr) => {
    const valid = (arr || []).filter((i) => i && i.image_url);
    if (!valid.length) return null;
    return valid[Math.floor(Math.random() * Math.min(15, valid.length))].image_url;
  };
  const sources = [
    async () => {
      const r = await axios.get(`https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(keyword)}`, { timeout: 15000 });
      return pick(r.data?.data);
    },
    async () => {
      const r = await axios.get(`https://api.cuki.biz.id/api/search/pinterest?apikey=cuki-x&query=${encodeURIComponent(keyword)}&type=image`, { timeout: 15000 });
      return pick(r.data?.data?.results);
    },
  ];
  for (const src of sources) {
    try {
      const url = await src();
      if (url) return url;
    } catch (e) {
      console.error("[Gacha] Pinterest API error:", e.message);
    }
  }
  return "https://i.pinimg.com/736x/8f/3e/2a/8f3e2a77ec65cdbcfad4ff3bc17e825f.jpg";
}

async function getBuffer(url) {
  try {
    const res = await axios.get(url, { responseType: "arraybuffer", timeout: 15000 });
    return Buffer.from(res.data);
  } catch {
    return null;
  }
}

function rollWaifu() {
  const totalWeight = waifuPool.reduce((acc, w) => acc + w.weightChance, 0);
  let random = Math.random() * totalWeight;
  for (const waifu of waifuPool) {
    random -= waifu.weightChance;
    if (random <= 0) return waifu;
  }
  return waifuPool[waifuPool.length - 1];
}

const TZ = "Asia/Makassar";
const dayKey = (offset = 0) => new Date(Date.now() + offset * 86400000).toLocaleDateString("en-CA", { timeZone: TZ });
const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const fmt = (n) => Number(n || 0).toLocaleString("id-ID");
const TIER_BONUS = { Common: 0, Rare: 20, Epic: 40, Legendary: 70 };
const MOOD_LABEL = { senang: "Senang 😊", biasa: "Biasa 😐", ngambek: "Ngambek 😤" };

const GIFTS = {
  coklat: { emoji: "🍫", label: "Coklat", price: 500, gain: 8 },
  bunga: { emoji: "🌹", label: "Buket Bunga", price: 1500, gain: 15 },
  boneka: { emoji: "🧸", label: "Boneka Beruang", price: 4000, gain: 30 },
  kalung: { emoji: "📿", label: "Kalung Berlian", price: 10000, gain: 55 },
};
const GIFT_IDS = Object.keys(GIFTS);
const favGift = (name) => {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return GIFT_IDS[h % GIFT_IDS.length];
};

const QUESTS = [
  { id: "act", key: "act", need: 3, reward: 1000, label: "Lakukan 3 interaksi dengan waifu" },
  { id: "gift", key: "gift", need: 1, reward: 2000, label: "Kasih 1 kado ke waifu" },
  { id: "buy", key: "buy", need: 1, reward: 1000, label: "Beli 1 barang di toko" },
];

function getMeta(user) {
  if (!user.waifuMeta || typeof user.waifuMeta !== "object") user.waifuMeta = {};
  const meta = user.waifuMeta;
  if (!meta.inv || typeof meta.inv !== "object") meta.inv = {};
  if (typeof meta.streak !== "number") meta.streak = 0;
  if (typeof meta.lastDaily !== "string") meta.lastDaily = "";
  const today = dayKey();
  if (!meta.quest || meta.quest.date !== today) {
    meta.quest = { date: today, act: 0, gift: 0, buy: 0, claimed: {} };
  }
  if (!meta.quest.claimed) meta.quest.claimed = {};
  return meta;
}

// Kejadian acak setelah interaksi: mengubah mood/affection/koin dan mengembalikan teks.
function rollEvent(waifu, user) {
  const n = waifu.name;
  const pool = [
    { w: 3, mood: "ngambek", aff: -8, text: `😤 Tiba-tiba *${n}* ngambek karena merasa kurang diperhatikan.` },
    { w: 2, mood: "ngambek", aff: -6, text: `😒 *${n}* cemburu melihat HP-mu yang ramai notifikasi. Dia pasang muka cemberut.` },
    { w: 3, mood: "senang", aff: 6, text: `🌸 *${n}* sedang senang sekali hari ini dan tiba-tiba memelukmu!` },
    { w: 2, mood: "senang", aff: 4, text: `💌 *${n}* menyelipkan surat cinta kecil di sakumu.` },
    { w: 2, aff: 5, text: `🌧️ Hujan turun mendadak, kalian berteduh berdua di bawah satu payung.` },
    { w: 2, koin: [500, 1500], text: `🪙 *${n}* menemukan uang jajan terselip di jaketmu dan memberikannya padamu.` },
  ];
  const total = pool.reduce((a, e) => a + e.w, 0);
  let r = Math.random() * total;
  let ev = pool[pool.length - 1];
  for (const e of pool) { r -= e.w; if (r <= 0) { ev = e; break; } }

  let text = `🎲 *KEJADIAN ACAK!*\n${ev.text}`;
  if (ev.aff) {
    let delta = ev.aff;
    if (delta < 0) delta = waifu.married ? 0 : -Math.min(-delta, Math.max(0, waifu.affection - 1));
    else delta = Math.min(delta, 100 - waifu.affection);
    waifu.affection += delta;
    if (delta !== 0) text += `\n💞 Affection ${delta > 0 ? "+" : ""}${delta}`;
  }
  if (ev.koin) {
    const k = rand(ev.koin[0], ev.koin[1]);
    user.koin = (user.koin || 0) + k;
    text += `\n💰 Koin +${fmt(k)}`;
  }
  if (ev.mood) {
    waifu.mood = ev.mood;
    text += `\n🎭 Mood: ${MOOD_LABEL[ev.mood]}`;
  }
  return text;
}

async function sendWaifuMessage(m, sock, waifu, textContent, customButtons = null) {
  let imgBuffer = null;
  if (waifu.imageUrl) {
    imgBuffer = await getBuffer(waifu.imageUrl);
  }
  if (!imgBuffer) {
    const newUrl = await getWaifuImage(waifu.keyword);
    waifu.imageUrl = newUrl;
    imgBuffer = await getBuffer(newUrl);
  }

  let media = null;
  if (imgBuffer && imgBuffer.length) {
    try {
      media = await prepareWAMessageMedia(
        { image: imgBuffer },
        { upload: sock.waUploadToServer }
      );
    } catch (e) {
      console.error("[Gacha] upload gambar gagal:", e.message);
    }
  }

  let buttons = customButtons;
  if (!buttons) {
    if (waifu.affection < 80) {
      buttons = [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🚶‍♂️ Jalan-jalan", id: `${m.prefix}waifuaction jalanjalan` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "☕ Ke Kafe", id: `${m.prefix}waifuaction kafe` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🎬 Nonton Bioskop", id: `${m.prefix}waifuaction bioskop` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🛍️ Belanja", id: `${m.prefix}waifuaction belanja` }) },
      ];
    } else if (waifu.affection < 100) {
      buttons = [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🫂 Peluk", id: `${m.prefix}waifuaction peluk` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💋 Cium", id: `${m.prefix}waifuaction cium` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🛏️ Tidur Bareng", id: `${m.prefix}waifuaction tidur` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🛁 Mandi Bareng", id: `${m.prefix}waifuaction mandi` }) },
      ];
    } else {
      if (!waifu.married) {
        buttons = [
          { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💍 Nikahi Dia", id: `${m.prefix}waifuaction nikah` }) },
          { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💝 Minta Hadiah", id: `${m.prefix}waifuaction hadiah` }) },
        ];
      } else {
        buttons = [
          { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "👨‍👩‍👦 Bermesraan", id: `${m.prefix}waifuaction mesra` }) },
          { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💌 Rayu Istrimu", id: `${m.prefix}waifuaction rayu` }) },
        ];
      }
    }
  }

  if (!customButtons) {
    const mk = (text, id) => ({ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: text, id: `${m.prefix}${id}` }) });
    buttons = [
      ...(waifu.mood === "ngambek" ? [mk("🥺 Bujuk", "waifuaction bujuk")] : []),
      ...buttons,
      mk("📋 Menu Waifu", "waifuaction menu"),
    ];
  }

  let footerText = "❤️ Jaga terus perasaannya ya!";
  if (customButtons) footerText = "💭 Dia menunggu jawabanmu...";
  else if (waifu.married) footerText = "❤️ Kamu sudah menikahinya!";
  if (!customButtons && waifu.mood === "ngambek") footerText = "😤 Dia sedang ngambek... bujuk dulu ya!";

  const msg = generateWAMessageFromContent(m.chat, {
    viewOnceMessage: {
      message: {
        messageContextInfo: {
          deviceListMetadata: {},
          deviceListMetadataVersion: 2,
        },
        interactiveMessage: {
          body: { text: textContent },
          footer: { text: footerText },
          header: {
            title: `🌟 *${waifu.tier.toUpperCase()} TIER WAIFU* 🌟`,
            subtitle: waifu.name,
            hasMediaAttachment: !!media,
            ...(media ? { imageMessage: media.imageMessage } : {})
          },
          nativeFlowMessage: { buttons }
        }
      }
    }
  }, { quoted: m });

  await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
}

async function handler(m, { sock }) {
  const db = getDatabase();
  const user = db.getUser(m.sender);
  if (!user) return;

  const rawCmd = m.command.toLowerCase();
  const FORCED = { tokowaifu: "toko", waifushop: "toko", misiwaifu: "misi", waifudaily: "daily" };
  const forcedAction = FORCED[rawCmd] || null;
  const cmd = forcedAction ? "waifuaction" : rawCmd;
  if (cmd === "waifuku" || cmd === "istriku") {
    if (!user.waifu) {
      return m.reply(`⚠️ *Kamu belum memiliki waifu!*\nSilakan ketik *${m.prefix}gachawaifu* untuk memulainya!`);
    }
    m.react("🕕");
    const waifu = user.waifu;
    let statusPernikahan = waifu.married ? "Telah Menikah 💍" : "Pendekatan 💖";
    const textContent = `📸 *STATUS WAIFU KAMU* 📸\n\n` +
      `💖 *Nama Lengkap:* ${waifu.name}\n` +
      `🎂 *Usia:* ${waifu.age} tahun\n` +
      `💎 *Tier:* ${waifu.tier}\n` +
      `💞 *Affection:* ${waifu.affection}/100\n` +
      `💍 *Status:* ${statusPernikahan}\n` +
      `🎭 *Mood:* ${MOOD_LABEL[waifu.mood || "biasa"]}\n\n` +
      `Lanjutkan interaksi dengan memilih salah satu aksi kencan di bawah ini!`;

    m.react("✅");
    return await sendWaifuMessage(m, sock, waifu, textContent, null);
  }
  if (cmd === "topwaifu" || cmd === "lbwaifu") {
    const all = db.getAllUsers();
    const mine = String(m.sender).split("@")[0].split(":")[0];
    const sorted = Object.entries(all)
      .filter(([jid, u]) => !String(jid).startsWith("waifu_") && u && u.waifu)
      .map(([jid, u]) => ({
        jid: String(jid).split("@")[0],
        u,
        name: u.name || String(jid).split("@")[0].replace(/^(\d{3})\d+(\d{3})$/, "$1xxx$2"),
        w: u.waifu,
        score: (u.waifu.affection || 0) + (u.waifu.married ? 100 : 0) + (TIER_BONUS[u.waifu.tier] || 0),
      }))
      .sort((a, b) => b.score - a.score || b.w.affection - a.w.affection);
    if (!sorted.length) {
      return m.reply(`🏆 Belum ada yang punya waifu. Jadilah yang pertama dengan *${m.prefix}gachawaifu*!`);
    }
    const medal = ["🥇", "🥈", "🥉"];
    let t = `🏆 *LEADERBOARD WAIFU* 🏆\n\n`;
    sorted.slice(0, 10).forEach((r, i) => {
      t += `${medal[i] || `${i + 1}.`} *${r.name}*\n` +
        `    💖 ${r.w.name} (${r.w.tier}) • ${r.w.married ? "💍 Menikah" : "💞 Pendekatan"} • ${r.w.affection}/100\n`;
    });
    const myIdx = sorted.findIndex((r) => r.u === user || r.jid === mine);
    t += myIdx >= 0
      ? `\n📍 Peringkatmu: *#${myIdx + 1}* dari ${sorted.length} pemain`
      : `\n📍 Kamu belum punya waifu. Ketik *${m.prefix}gachawaifu*!`;
    t += `\n\n_Skor = affection + bonus tier + bonus menikah_`;
    return m.reply(t);
  }
  if (cmd === "tinggalinwaifu") {
    if (!user.waifu) {
      return m.reply(`⚠️ *Kamu bahkan belum punya waifu!* Apa yang mau ditinggalin? Halu ya?`);
    }

    const waifuName = user.waifu.name;
    const waifuJid = 'waifu_' + waifuName.replace(/\s+/g, '') + '@s.whatsapp.net';
    if (user.waifu.married) {
      if (user.fun && user.fun.pasangan === waifuJid) {
        user.fun.pasangan = "";
      }
      db.setUser(waifuJid, { fun: { pasangan: "" } });
    }

    delete user.waifu;
    db.setUser(m.sender, user);

    m.react("💔");
    return m.reply(
      `💔 *KAMU MEMUTUSKAN UNTUK MENINGGALKAN ${waifuName.toUpperCase()}!*\n\n` +
      `Kamu mengemas barang-barangmu dan mengatakan kepadanya bahwa hubungan ini sudah tidak bisa dilanjutkan lagi. ` +
      `Dia menangis tersedu-sedu dan memohon agar kamu tetap tinggal, namun hatimu sudah membeku.\n\n` +
      `Kalian kini resmi berpisah.`
    );
  }
  if (cmd === "gachawaifu" || cmd === "gachaistri") {
    if (user.waifu) {
      m.react("😡");
      let pesanStatus = user.waifu.married ? "Dia sudah menjadi istrimu!" : "Dia sangat mencintaimu!";
      return m.reply(
        `⚠️ *Kamu sudah memiliki waifu!*\n\n` +
        `Nama: *${user.waifu.name}*\n` +
        `Tier: *${user.waifu.tier}*\n` +
        `Affection: *${user.waifu.affection}/100*\n\n` +
        `Jangan serakah! Jaga waifu yang kamu miliki sekarang. ${pesanStatus} Ketik *${m.prefix}waifuku* untuk berinteraksi dengannya.`
      );
    }

    const sub = (m.args[0] || "").toLowerCase();

    if (sub !== "start") {
      const panduan = `💕 *SISTEM GACHA WAIFU* 💕\n\n` +
        `Simulasi kencan virtual interaktif. Dapatkan waifu impianmu, dekati hatinya, dan nikahi dia!\n\n` +
        `*PENGGUNAAN COMMAND:*\n` +
        `• *${m.prefix}gachawaifu* — Membuka menu panduan ini\n` +
        `• *${m.prefix}waifuku* — Membuka panel interaksi dengan waifumu\n` +
        `• *${m.prefix}waifudaily* — Hadiah harian (makin rajin, makin besar!)\n` +
        `• *${m.prefix}misiwaifu* — Misi harian dengan hadiah koin\n` +
        `• *${m.prefix}tokowaifu* — Beli kado untuk waifumu\n` +
        `• *${m.prefix}topwaifu* — Leaderboard waifu\n` +
        `• *${m.prefix}tinggalinwaifu* — Mencampakkan waifu dan mereset status\n\n` +
        `*PENJELASAN ALUR CERITA:*\n` +
        `1. Tekan tombol **Mulai Gacha** di bawah untuk mendapatkan waifu pertamamu.\n` +
        `2. Akan ada 3 Fase Hubungan berdasarkan Poin Cinta (Affection).\n` +
        `3. *Fase Pendekatan (< 80)*: Lakukan aksi standar (Kencan, Kafe). Pilihan jalan-jalanmu akan memengaruhi *mood* sang waifu!\n` +
        `4. *Fase Intim (80 - 99)*: Terbuka interaksi fisik. Hati-hati, jika kamu mesum di saat affection masih rendah, dia akan marah besar!\n` +
        `5. *Fase Menikah (100)*: Capai affection penuh dan nikahi dia untuk mendapatkan *Reward Eksklusif* berupa koin dan limit melimpah!`;

      const msg = generateWAMessageFromContent(m.chat, {
        viewOnceMessage: {
          message: {
            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
            interactiveMessage: {
              body: { text: panduan },
              footer: { text: "Tekan tombol di bawah untuk memulai pencarian jodohmu!" },
              nativeFlowMessage: {
                buttons: [
                  { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🎲 Mulai Gacha Sekarang!", id: `${m.prefix}gachawaifu start` }) }
                ]
              }
            }
          }
        }
      }, { quoted: m });
      return await sock.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
    }

    m.react("🕕");
    try {
      const waifuData = rollWaifu();
      const waifu = {
        ...waifuData,
        affection: 50,
        married: false,
        mood: "biasa",
        imageUrl: await getWaifuImage(waifuData.keyword)
      };

      user.waifu = waifu;
      db.setUser(m.sender, user);

      const textContent = `🎉 *SELAMAT! KAMU MENDAPATKAN WAIFU BARU!* 🎉\n\n` +
        `💖 *Nama Lengkap:* ${waifu.name}\n` +
        `🎂 *Usia:* ${waifu.age} tahun\n` +
        `📏 *Tinggi Badan:* ${waifu.height}\n` +
        `⚖️ *Berat Badan:* ${waifu.weight}\n` +
        `💎 *Tier:* ${waifu.tier}\n` +
        `💞 *Affection:* ${waifu.affection}/100\n\n` +
        `Silakan pilih interaksi (kencan) di bawah ini untuk memulai PDKT dan meningkatkan poin cintanya. Hati-hati jangan sampai poin cintanya habis ya!`;

      m.react("✅");
      await sendWaifuMessage(m, sock, waifu, textContent, null);
    } catch (err) {
      console.error(err);
      m.react("☢");
      return m.reply(te(m.prefix, m.command, m.pushName));
    }
    return;
  }
  if (cmd === "waifuaction") {
    if (!user.waifu) {
      m.react("❌");
      return m.reply(`Kamu belum memiliki waifu! Silakan ketik *${m.prefix}gachawaifu* untuk mendapatkan waifu pertamamu.`);
    }

    const action = (forcedAction || m.args[0] || "").toLowerCase();
    let waifu = user.waifu;
    let responseText = "";
    let affectionChange = 0;
    if (action === "jalanjalan") {
      return sendWaifuMessage(m, sock, waifu, `Kamu mengajak *${waifu.name}* jalan-jalan bersamamu. Mau pergi kemana hari ini?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🌳 Ke Taman", id: `${m.prefix}waifuaction kencan_taman` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🏢 Ke Mall", id: `${m.prefix}waifuaction kencan_mall` }) }
      ]);
    }
    if (action === "kafe") {
      return sendWaifuMessage(m, sock, waifu, `Kalian pergi ke kafe yang sedang hits di kota. Ingin memesankan minuman apa untuknya?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "☕ Kopi Pahit", id: `${m.prefix}waifuaction kencan_kopi` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🍵 Matcha Latte", id: `${m.prefix}waifuaction kencan_matcha` }) }
      ]);
    }
    if (action === "bioskop") {
      return sendWaifuMessage(m, sock, waifu, `Kalian berdiri di depan loket bioskop. Mau pilih tiket film genre apa?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💞 Romantis", id: `${m.prefix}waifuaction kencan_romantis` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "👻 Horor", id: `${m.prefix}waifuaction kencan_horor` }) }
      ]);
    }
    if (action === "belanja") {
      return sendWaifuMessage(m, sock, waifu, `Kalian berkeliling di pusat perbelanjaan elit. Kamu mau membelikannya hadiah apa?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "👗 Baju Lucu", id: `${m.prefix}waifuaction kencan_baju` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💎 Perhiasan", id: `${m.prefix}waifuaction kencan_perhiasan` }) }
      ]);
    }
    const meta = getMeta(user);
    const P = m.prefix;
    const mk = (text, id) => ({ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: text, id: `${P}${id}` }) });
    const saveUser = () => db.setUser(m.sender, user);
    const menuButtons = [
      mk("🎁 Hadiah Harian", "waifuaction daily"),
      mk("📜 Misi Harian", "waifuaction misi"),
      mk("🛒 Toko Kado", "waifuaction toko"),
      mk("🎀 Kasih Kado", "waifuaction kado"),
      mk("🏆 Leaderboard", "topwaifu"),
    ];

    if (action === "menu") {
      return sendWaifuMessage(m, sock, waifu,
        `📋 *MENU WAIFU*\n\n💖 *${waifu.name}* • 🎭 ${MOOD_LABEL[waifu.mood || "biasa"]}\n` +
        `💰 Koin: ${fmt(user.koin)}\n🔥 Streak harian: ${meta.streak} hari\n\nPilih menu di bawah ini:`,
        [...(waifu.mood === "ngambek" ? [mk("🥺 Bujuk", "waifuaction bujuk")] : []), ...menuButtons, mk("↩️ Kembali", "waifuku")]);
    }

    if (action === "daily") {
      const today = dayKey();
      if (meta.lastDaily === today) {
        return sendWaifuMessage(m, sock, waifu,
          `⏳ Kamu sudah mengambil hadiah harian hari ini.\nKembali lagi besok ya! (🔥 Streak: ${meta.streak} hari)`,
          [mk("📜 Misi Harian", "waifuaction misi"), mk("📋 Menu Waifu", "waifuaction menu")]);
      }
      meta.streak = meta.lastDaily === dayKey(-1) ? meta.streak + 1 : 1;
      meta.lastDaily = today;
      const koinGet = 1000 + Math.min(meta.streak, 7) * 300;
      user.koin = (user.koin || 0) + koinGet;
      let bonus = "";
      if (meta.streak % 7 === 0) {
        meta.inv.bunga = (meta.inv.bunga || 0) + 1;
        bonus = `\n🌹 Bonus streak ${meta.streak} hari: +1 Buket Bunga!`;
      }
      let affGet = 0;
      if (!waifu.married && waifu.affection < 100) {
        affGet = Math.min(3, 100 - waifu.affection);
        waifu.affection += affGet;
      }
      user.waifu = waifu;
      saveUser();
      m.react("🎁");
      return sendWaifuMessage(m, sock, waifu,
        `🎁 *HADIAH HARIAN DIAMBIL!*\n\n💰 Koin: +${fmt(koinGet)}` +
        (affGet ? `\n💞 Affection: +${affGet} (${waifu.affection}/100)` : "") +
        `\n🔥 Streak: ${meta.streak} hari${bonus}\n\nJangan lupa kembali besok supaya streak-nya tidak putus!`,
        [mk("📜 Misi Harian", "waifuaction misi"), mk("🛒 Toko Kado", "waifuaction toko"), mk("📋 Menu Waifu", "waifuaction menu")]);
    }

    if (action === "misi" || action === "misi_klaim") {
      const q = meta.quest;
      let head = "";
      if (action === "misi_klaim") {
        let gain = 0;
        for (const Q of QUESTS) {
          if ((q[Q.key] || 0) >= Q.need && !q.claimed[Q.id]) { q.claimed[Q.id] = true; gain += Q.reward; }
        }
        if (QUESTS.every((Q) => q.claimed[Q.id]) && !q.claimed.bonus) {
          q.claimed.bonus = true;
          gain += 3000;
          meta.inv.coklat = (meta.inv.coklat || 0) + 1;
          head = `🏅 Semua misi tuntas! Bonus +3.000 koin & 🍫 1 Coklat\n`;
        }
        if (gain > 0) {
          user.koin = (user.koin || 0) + gain;
          saveUser();
          head = `🎉 *Klaim berhasil: +${fmt(gain)} koin*\n${head}\n`;
        } else {
          head = `⚠️ Belum ada misi yang bisa diklaim.\n\n`;
        }
      }
      const lines = QUESTS.map((Q) => {
        const prog = Math.min(q[Q.key] || 0, Q.need);
        const icon = q.claimed[Q.id] ? "✅" : prog >= Q.need ? "🟡" : "⬜";
        return `${icon} ${Q.label} (${prog}/${Q.need}) — 💰 ${fmt(Q.reward)}`;
      }).join("\n");
      return sendWaifuMessage(m, sock, waifu,
        `${head}📜 *MISI HARIAN*\n\n${lines}\n\n🏅 Bonus semua misi: 💰 3.000 + 🍫 Coklat\n_🟡 = selesai, belum diklaim • reset tiap hari_`,
        [mk("✅ Klaim Misi", "waifuaction misi_klaim"), mk("📋 Menu Waifu", "waifuaction menu")]);
    }

    if (action === "toko") {
      const lines = GIFT_IDS.map((id) => {
        const g = GIFTS[id];
        return `${g.emoji} *${g.label}* — 💰 ${fmt(g.price)} (💞 +${g.gain}) • punya: ${meta.inv[id] || 0}`;
      }).join("\n");
      return sendWaifuMessage(m, sock, waifu,
        `🛒 *TOKO KADO WAIFU*\n\n${lines}\n\n💰 Koinmu: ${fmt(user.koin)}\n💡 Tiap waifu punya *kado favorit*: bonus 2x lipat!`,
        [...GIFT_IDS.map((id) => mk(`${GIFTS[id].emoji} Beli ${GIFTS[id].label}`, `waifuaction beli_${id}`)), mk("🎀 Kasih Kado", "waifuaction kado")]);
    }

    if (action.startsWith("beli_")) {
      const g = GIFTS[action.slice(5)];
      if (!g) return m.reply("⚠️ Barang tidak dikenali.");
      if ((user.koin || 0) < g.price) {
        return sendWaifuMessage(m, sock, waifu,
          `⚠️ Koinmu kurang! Butuh 💰 ${fmt(g.price)}, kamu punya 💰 ${fmt(user.koin)}.`,
          [mk("🎁 Hadiah Harian", "waifuaction daily"), mk("🛒 Kembali ke Toko", "waifuaction toko")]);
      }
      const id = action.slice(5);
      user.koin -= g.price;
      meta.inv[id] = (meta.inv[id] || 0) + 1;
      meta.quest.buy += 1;
      saveUser();
      return sendWaifuMessage(m, sock, waifu,
        `✅ Kamu membeli ${g.emoji} *${g.label}*!\nSisa koin: 💰 ${fmt(user.koin)} • Punya: ${meta.inv[id]}`,
        [mk(`🎀 Kasih ${g.label}`, `waifuaction kasih_${id}`), mk("🛒 Beli Lagi", "waifuaction toko")]);
    }

    if (action === "kado") {
      const owned = GIFT_IDS.filter((id) => (meta.inv[id] || 0) > 0);
      const fav = GIFTS[favGift(waifu.name)];
      if (!owned.length) {
        return sendWaifuMessage(m, sock, waifu,
          `🎀 Inventaris kadomu kosong.\n\n💝 Kado favorit *${waifu.name}*: ${fav.emoji} ${fav.label}\nBeli dulu di toko ya!`,
          [mk("🛒 Toko Kado", "waifuaction toko"), mk("📋 Menu Waifu", "waifuaction menu")]);
      }
      const lines = owned.map((id) => `${GIFTS[id].emoji} ${GIFTS[id].label} x${meta.inv[id]}`).join("\n");
      return sendWaifuMessage(m, sock, waifu,
        `🎀 *KASIH KADO*\n\n${lines}\n\n💝 Kado favorit *${waifu.name}*: ${fav.emoji} ${fav.label} (bonus 2x)\nPilih kado untuk diberikan:`,
        owned.map((id) => mk(`${GIFTS[id].emoji} Kasih ${GIFTS[id].label}`, `waifuaction kasih_${id}`)));
    }

    if (action.startsWith("kasih_")) {
      const id = action.slice(6);
      const g = GIFTS[id];
      if (!g || (meta.inv[id] || 0) <= 0) {
        return m.reply(`⚠️ Kamu tidak punya kado itu. Beli dulu lewat *${P}tokowaifu*.`);
      }
      meta.inv[id] -= 1;
      meta.quest.gift += 1;
      const isFav = favGift(waifu.name) === id;
      const wasNgambek = waifu.mood === "ngambek";
      waifu.mood = "senang";
      affectionChange = waifu.married ? 0 : g.gain * (isFav ? 2 : 1);
      let txt = isFav
        ? `💝 ${g.emoji} *${g.label}* adalah kado FAVORIT *${waifu.name}*! Dia terharu dan memelukmu erat! (bonus 2x)`
        : `🎀 *${waifu.name}* menerima ${g.emoji} ${g.label} darimu dengan malu-malu.`;
      if (wasNgambek) txt += `\n😊 Ngambeknya langsung hilang!`;
      if (waifu.married) {
        const back = Math.floor(g.price * (isFav ? 0.8 : 0.4));
        user.koin = (user.koin || 0) + back;
        txt += `\n💰 Dia membalas dengan uang jajan +${fmt(back)} koin.`;
      }
      return await processAffection(txt, null, { noEvent: true, noMood: true });
    }

    if (action === "bujuk") {
      if (waifu.mood !== "ngambek") {
        return sendWaifuMessage(m, sock, waifu, `😌 *${waifu.name}* sedang tidak ngambek, kok.`, null);
      }
      const now = Date.now();
      if (waifu.lastBujuk && now - waifu.lastBujuk < 60000) {
        return m.reply(`⏳ Tunggu ${Math.ceil((60000 - (now - waifu.lastBujuk)) / 1000)} detik lagi sebelum membujuk lagi.`);
      }
      waifu.lastBujuk = now;
      if (Math.random() < 0.6) {
        waifu.mood = "biasa";
        affectionChange = waifu.married ? 0 : 3;
        return await processAffection(`🥺 Kamu membujuk dengan tulus... *${waifu.name}* akhirnya luluh dan tersenyum. Ngambeknya hilang!`, null, { noEvent: true, noMood: true });
      }
      affectionChange = waifu.married ? 0 : -Math.min(3, Math.max(0, waifu.affection - 1));
      return await processAffection(`😤 Bujukanmu belum mempan... *${waifu.name}* membuang muka. Coba lagi atau beri dia kado!`, null, { noEvent: true, noMood: true });
    }

    if (action === "mesra" || action === "rayu") {
      if (!waifu.married) return m.reply(`Aksi ini hanya untuk pasangan suami istri!`);
      if (waifu.mood === "ngambek") {
        return sendWaifuMessage(m, sock, waifu, `😤 *${waifu.name}* masih ngambek dan menolak bermesraan. Bujuk dulu!`,
          [mk("🥺 Bujuk", "waifuaction bujuk"), mk("🎀 Kasih Kado", "waifuaction kado")]);
      }
      const now = Date.now();
      if (waifu.lastMesra && now - waifu.lastMesra < 600000) {
        return m.reply(`⏳ *${waifu.name}* masih lelah. Coba lagi ${Math.ceil((600000 - (now - waifu.lastMesra)) / 60000)} menit lagi.`);
      }
      waifu.lastMesra = now;
      const k = rand(300, 900);
      user.koin = (user.koin || 0) + k;
      affectionChange = 0;
      const lead = action === "mesra"
        ? `👨‍👩‍👦 Kalian berdua menikmati hari-hari manis yang damai sebagai pasangan suami istri yang harmonis.`
        : `💌 Kamu merayunya dengan gombalan maut. *${waifu.name}* tersipu malu dan menyembunyikan wajahnya.`;
      return await processAffection(`${lead}\n💰 Uang jajan dari istri: +${fmt(k)} koin`, null, {});
    }

    const rejectIntimate = async () => {
      waifu.affection -= (Math.floor(Math.random() * 30) + 30);
      if (waifu.affection < 0) waifu.affection = 0;
      let outText = `💢 *PLAKK!!* Kamu mencoba bersikap mesum kepada *${waifu.name}*, namun dia merasa kalian belum sedekat itu! Dia menamparmu dengan keras dan memarahimu!`;
      await processAffection(outText, waifu.affection, { noEvent: true, noMood: true });
    };

    if (["peluk", "cium", "tidur", "mandi"].includes(action) && waifu.affection < 80) {
      return await rejectIntimate();
    }

    if (action === "peluk") {
      return sendWaifuMessage(m, sock, waifu, `Kamu menatap *${waifu.name}* yang sedang lengah. Bagaimana caramu memeluknya?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🤗 Dari Belakang", id: `${m.prefix}waifuaction intim_belakang` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💑 Berhadapan", id: `${m.prefix}waifuaction intim_depan` }) }
      ]);
    }
    if (action === "cium") {
      return sendWaifuMessage(m, sock, waifu, `Wajah kalian kini sangat dekat, nafasnya terasa di wajahmu. Cium di bagian mana?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "😚 Kening", id: `${m.prefix}waifuaction intim_kening` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "💋 Bibir", id: `${m.prefix}waifuaction intim_bibir` }) }
      ]);
    }
    if (action === "tidur") {
      return sendWaifuMessage(m, sock, waifu, `Kalian merebahkan diri di atas ranjang yang empuk. Jantungmu berdebar kencang. Apa yang akan kamu lakukan?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🫂 Peluk Pulas", id: `${m.prefix}waifuaction intim_kelon` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🔥 Pemanasan", id: `${m.prefix}waifuaction intim_panas` }) }
      ]);
    }
    if (action === "mandi") {
      return sendWaifuMessage(m, sock, waifu, `*${waifu.name}* sedang berendam di bathtub. Kamu ikut masuk ke dalamnya. Kamu ingin menggosok bagian mana?`, [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🛁 Punggung", id: `${m.prefix}waifuaction intim_punggung` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🧼 Bahu Depan", id: `${m.prefix}waifuaction intim_bahu` }) }
      ]);
    }
    if (action === "kencan_taman") {
      affectionChange = Math.floor(Math.random() * 10) + 10;
      responseText = `🌳 Suasana taman sangat sejuk. *${waifu.name}* sangat menikmati pemandangan dan ia tersenyum riang sambil menggandeng erat lenganmu!`;
    }
    else if (action === "kencan_mall") {
      affectionChange = Math.floor(Math.random() * 5) + 5;
      responseText = `🏢 Suasana mall cukup bising dan ramai. Kalian hanya berkeliling melihat barang-barang, namun dia tetap menghargai waktu bersamamu.`;
    }
    else if (action === "kencan_kopi") {
      affectionChange = -(Math.floor(Math.random() * 10) + 5);
      responseText = `☕ Ups, *${waifu.name}* ternyata tidak terlalu suka kopi hitam yang pahit! Wajahnya meringis saat meminumnya. Mood-nya sedikit turun.`;
    }
    else if (action === "kencan_matcha") {
      affectionChange = Math.floor(Math.random() * 15) + 10;
      responseText = `🍵 *${waifu.name}* sangat menyukai Matcha Latte manis pesananmu! Dia terlihat sangat gembira dan terus tersenyum manis padamu. Pilihan yang tepat!`;
    }
    else if (action === "kencan_romantis") {
      affectionChange = Math.floor(Math.random() * 15) + 5;
      responseText = `💞 Menonton film romantis membuat suasana hati kalian berdua mencair. Sepanjang film, dia diam-diam menyenderkan kepalanya di bahumu.`;
    }
    else if (action === "kencan_horor") {
      affectionChange = Math.floor(Math.random() * 10) + 15;
      responseText = `👻 *JUMPSCARE!* Karena ketakutan, *${waifu.name}* menjerit dan otomatis memeluk lenganmu dengan sangat kuat sepanjang film. Kalian jadi semakin dekat!`;
    }
    else if (action === "kencan_baju") {
      affectionChange = Math.floor(Math.random() * 15) + 5;
      responseText = `👗 Kamu membelikannya gaun yang sangat cantik. Ia langsung memakainya dan memamerkannya padamu dengan pipi merona!`;
    }
    else if (action === "kencan_perhiasan") {
      affectionChange = Math.floor(Math.random() * 20) + 10;
      responseText = `💎 Kamu membelikannya perhiasan mahal! Matanya berbinar bahagia dan ia sangat menghargai hadiah mewah darimu!`;
    }
    else if (action === "intim_belakang") {
      affectionChange = Math.floor(Math.random() * 10) + 10;
      responseText = `🤗 Kamu memeluknya erat dari belakang. *${waifu.name}* sedikit terkejut, namun ia merasa aman dan nyaman berada dalam dekapanmu.`;
    }
    else if (action === "intim_depan") {
      affectionChange = Math.floor(Math.random() * 15) + 5;
      responseText = `💑 Kalian saling berhadapan. Kamu menarik pinggangnya dengan pelan dan kalian saling menatap dengan penuh kasih sayang.`;
    }
    else if (action === "intim_kening") {
      affectionChange = Math.floor(Math.random() * 10) + 5;
      responseText = `😚 Kamu mengecup keningnya dengan penuh kelembutan. Itu adalah ciuman yang tulus dan membuatnya merasa sangat disayangi.`;
    }
    else if (action === "intim_bibir") {
      affectionChange = Math.floor(Math.random() * 15) + 15;
      responseText = `💋 Kamu melumat bibirnya dengan lembut namun penuh gairah. Ia membalas ciumanmu dengan desahan kecil. Malam terasa sangat panjang.`;
    }
    else if (action === "intim_kelon") {
      affectionChange = Math.floor(Math.random() * 10) + 10;
      responseText = `🫂 Kamu hanya memeluknya dan menepuk punggungnya hingga ia tertidur pulas. Senyum damai terlukis di wajah cantiknya.`;
    }
    else if (action === "intim_panas") {
      affectionChange = Math.floor(Math.random() * 20) + 15;
      responseText = `🔥 Kamu memulai pemanasan lembut, mencium lehernya, dan membuat wajahnya merah merona. Ia berbisik, "Tolong lembut ya malam ini..."`;
    }
    else if (action === "intim_punggung") {
      affectionChange = Math.floor(Math.random() * 10) + 10;
      responseText = `🛁 Kamu menggosok punggungnya yang mulus dengan lembut. Ia mendesah lega karena merasa rileks setelah hari yang panjang.`;
    }
    else if (action === "intim_bahu") {
      affectionChange = Math.floor(Math.random() * 15) + 15;
      responseText = `🧼 Kamu menggosok bahu dan area sensitifnya. *${waifu.name}* merintih pelan, merasa malu tapi sangat menikmati sentuhanmu di dalam air hangat.`;
    }
    else if (action === "nikah") {
      if (waifu.affection < 100) return m.reply(`⚠️ Poin affection belum mencapai 100! Jangan terburu-buru melamar!`);
      if (waifu.married) return m.reply(`⚠️ Kalian kan sudah menikah!`);

      waifu.married = true;
      user.limit = (user.limit || 0) + 5000;
      user.koin = (user.koin || 0) + 100000;

      if (!user.fun) user.fun = {};
      const waifuJid = 'waifu_' + waifu.name.replace(/\s+/g, '') + '@s.whatsapp.net';
      user.fun.pasangan = waifuJid;
      db.setUser(waifuJid, { fun: { pasangan: m.sender }, name: waifu.name });

      responseText = `💍 *KAMU RESMI MENIKAH DENGAN ${waifu.name.toUpperCase()}!* 💍\n\nKamu berlutut di bawah bintang-bintang dan memberikan cincin berlian kepadanya. Dia menangis terharu dan berkata "Iya, aku mau menjadi milikmu selamanya!"\n\nSebagai hadiah pernikahan (Dowry), kamu mendapatkan:\n- ⚡ 5000 Limit/Energi\n- 💰 100,000 Saldo/Koin\n\nStatus kamu di fitur \`.cekpacar\` kini resmi berpasangan dengannya!`;
      affectionChange = 0;
    }
    else if (action === "hadiah") {
      if (waifu.affection < 100) return m.reply(`⚠️ Dia belum cukup mencintaimu untuk memberikan hadiah!`);
      affectionChange = 0;
      user.limit = (user.limit || 0) + 500;
      responseText = `💝 *${waifu.name}* dengan senyum bahagia membawakanmu sebuah bekal cinta yang lezat!\nKamu mendapatkan ⚡ 500 Limit/Energi!`;
    }
    else if (["mesra", "rayu"].includes(action)) {
      if (!waifu.married) return m.reply(`Aksi ini hanya untuk pasangan suami istri!`);
      affectionChange = 0;
      responseText = `👨‍👩‍👦 Kalian berdua menikmati hari-hari manis yang damai sebagai pasangan suami istri yang harmonis. Cintanya padamu akan bertahan selamanya!`;
    }
    else {
      m.react("❓");
      return m.reply(`Aksi tidak dikenali. Silakan gunakan interaksi pada tombol waifu.`);
    }

    async function processAffection(customResponseText, currentAffectionVal, opts = {}) {
      let finalResponseText = customResponseText || responseText;
      const notes = [];
      if (!opts.noMood && affectionChange > 0 && !waifu.married) {
        if (waifu.mood === "ngambek") {
          affectionChange = Math.max(1, Math.ceil(affectionChange / 2));
          notes.push("😤 Dia sedang ngambek, kenaikan affection hanya separuh. Bujuk dulu!");
        } else if (waifu.mood === "senang") {
          affectionChange = Math.ceil(affectionChange * 1.5);
          notes.push("😊 Mood-nya sedang senang, bonus affection x1.5!");
        }
      }
      waifu.affection += affectionChange;
      if (waifu.affection > 100) waifu.affection = 100;
      if (waifu.affection < 0) waifu.affection = 0;

      getMeta(user).quest.act += 1;
      if (!opts.noMood && waifu.mood === "senang" && Math.random() < 0.4) waifu.mood = "biasa";
      if (!opts.noEvent && waifu.affection > 0 && Math.random() < 0.25) {
        notes.push(rollEvent(waifu, user));
      }

      let sign = affectionChange > 0 ? "+" : "";
      let affectionText = `💞 *Affection berubah:* ${sign}${affectionChange} (Total: ${waifu.affection}/100)`;
      if (waifu.affection === 100) affectionText = `💞 *Affection MAKSIMAL! (100/100)*`;
      if (affectionChange === 0) affectionText = `💞 *Affection:* ${waifu.affection}/100`;

      if (waifu.affection <= 0) {
        const leavingText = `💔 *${waifu.name.toUpperCase()} MENGHILANG DARI KEHIDUPANMU!* 💔\n\n${finalResponseText}\n\n${affectionText}\n\nKarena kasih sayangnya padamu telah benar-benar habis (mencapai 0), dia mengemasi seluruh barang-barangnya secara diam-diam. Saat kamu bangun, dia sudah pergi dan meninggalkan sebuah surat yang basah oleh air matanya. Kamu telah kehilangan waifumu! Silakan cari waifu lain jika hatimu sudah siap.\n*(Ketik ${m.prefix}gachawaifu untuk memulai ulang)*`;

        if (waifu.married) {
          const waifuJid = 'waifu_' + waifu.name.replace(/\s+/g, '') + '@s.whatsapp.net';
          if (user.fun && user.fun.pasangan === waifuJid) user.fun.pasangan = "";
          db.setUser(waifuJid, { fun: { pasangan: "" } });
        }

        delete user.waifu;
        db.setUser(m.sender, user);

        m.react("💔");
        return m.reply(leavingText);
      }

      user.waifu = waifu;
      db.setUser(m.sender, user);

      const updatedText = `${finalResponseText}\n\n${affectionText}` + (notes.length ? `\n\n${notes.join("\n\n")}` : "");
      m.react(waifu.affection === 100 ? "💍" : "✨");
      await sendWaifuMessage(m, sock, waifu, updatedText, null);
    }

    await processAffection();
  }
}

export { pluginConfig as config, handler };