/** Data dan logika hiburan lokal (tanpa API). Semua hasil hanya untuk hiburan. */

export const KERANG_ANSWERS = [
  'Ya, pasti!',
  'Sepertinya iya.',
  'Mungkin, tapi jangan berharap banyak.',
  'Bisa jadi, coba lagi nanti.',
  'Tidak, sepertinya bukan.',
  'Tidak sama sekali.',
  'Coba tanya lagi besok.',
  'Tidak bisa dipastikan sekarang.',
  'Ya, asal kamu serius.',
  'Hmm, jawabannya ada di hatimu.'
];

export const HODAM_LIST = [
  'macan putih', 'kucing oren', 'naga terbang', 'batu akik', 'kipas angin',
  'pocong santuy', 'roti bakar', 'tuyul magang', 'kura-kura ninja', 'angin lalu',
  'burung hantu', 'ikan cupang', 'sapu terbang', 'tandu kerajaan', 'kue lapis'
];

export const RAMALAN_LIST = [
  'Hari ini keberuntunganmu sedang bagus. Manfaatkan untuk hal bermanfaat.',
  'Ada kabar baik yang datang dari orang yang kamu kenal.',
  'Sabar sebentar, usaha yang kamu jalankan mulai menunjukkan hasil.',
  'Jangan lupa istirahat. Energimu sedang perlu diisi ulang.',
  'Satu hal kecil hari ini bisa membuat suasana hatimu membaik.',
  'Hati-hati membelanjakan uang hari ini. Utamakan kebutuhan.',
  'Kesempatan baru akan datang dari arah yang tidak kamu duga.',
  'Komunikasi dengan keluarga bisa membawa kabar menyenangkan.',
  'Waktu yang tepat untuk menyelesaikan tugas yang tertunda.',
  'Senyum dan sapa orang lain hari ini; itu bisa membawa hal baik.'
];

export const QUOTES = [
  'Mulai dari yang bisa, lalu kembangkan yang belum bisa.',
  'Kesalahan adalah bukti bahwa kamu sudah mencoba.',
  'Kerja keras yang konsisten mengalahkan bakat yang malas.',
  'Jangan bandingkan prosesmu dengan proses orang lain.',
  'Hal besar dimulai dari langkah kecil yang dikerjakan hari ini.',
  'Istirahat itu bagian dari kerja, bukan lawannya.',
  'Ilmu yang dibagikan tidak akan berkurang.',
  'Fokus pada satu hal sampai selesai, baru pindah.',
  'Rezeki tidak selalu datang cepat, tapi jangan berhenti berusaha.',
  'Menjaga amanah lebih berat daripada mendapat kepercayaan.'
];

export const GOMBALAN = [
  'Kamu itu seperti sinyal: susah ditangkap, tapi kalau muncul bikin senang.',
  'Aku bukan fotografer, tapi senyummu selalu berhasil bikin fokus.',
  'Kamu itu seperti nasi goreng: sederhana, tapi selalu dicari.',
  'Kalau kamu jadi soal ujian, aku rela belajar seharian.',
  'Kamu mirip tombol simpan: bikin semua momen pengen disimpan.',
  'Aku tidak pandai merangkai kata, tapi kamu selalu berhasil bikin hari cerah.',
  'Kalau kamu jadi aplikasi, aku pilih install versi premium.',
  'Kamu itu seperti wifi di rumah: kehadirannya bikin tenang.',
  'Aku bukan pujangga, tapi namamu selalu nyangkut di pikiran.',
  'Kamu seperti pagi: datangnya bikin semangat.'
];

export const TEBAK_LIST = [
  { q: 'Apa yang punya banyak gigi tapi tidak bisa menggigit?', a: 'sisir' },
  { q: 'Apa yang makin diambil makin besar?', a: 'lubang' },
  { q: 'Apa yang memiliki leher tapi tidak punya kepala?', a: 'botol' },
  { q: 'Apa yang selalu di depanmu tapi tidak bisa kamu lihat?', a: 'masa depan' },
  { q: 'Apa yang naik tapi tidak pernah turun?', a: 'umur' },
  { q: 'Apa yang basah saat mengeringkan?', a: 'handuk' },
  { q: 'Apa yang punya banyak kunci tapi tidak bisa membuka pintu?', a: 'piano' },
  { q: 'Apa yang bisa dipecahkan tanpa disentuh?', a: 'janji' }
];

export const KUIS_LIST = [
  { q: 'Ibu kota Indonesia adalah?', a: 'jakarta' },
  { q: 'Planet terdekat dengan Matahari adalah?', a: 'merkurius' },
  { q: 'Hasil 15 x 4 adalah?', a: '60' },
  { q: 'Lambang unsur emas adalah?', a: 'au' },
  { q: 'Pulau terbesar di Indonesia adalah?', a: 'kalimantan' },
  { q: 'Berapa jumlah provinsi di Pulau Jawa?', a: '6' },
  { q: 'Sungai terpanjang di dunia adalah?', a: 'nil' },
  { q: 'Siapa penemu bola lampu pijar modern?', a: 'thomas alva edison' }
];

export function pickRandom(list, rng = Math.random) {
  return list[Math.floor(rng() * list.length)];
}

// Persentase kapal/jodoh deterministik dari dua nama (urut abjad agar simetris).
export function shipPercent(a = '', b = '') {
  const names = [String(a).trim().toLowerCase(), String(b).trim().toLowerCase()].sort();
  const text = names.join('+');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 1000003;
  }
  return hash % 101;
}

export function shipLabel(percent) {
  if (percent >= 90) return 'Jodoh banget! 💞';
  if (percent >= 70) return 'Cocok banget! 💘';
  if (percent >= 50) return 'Lumayan cocok. 💕';
  if (percent >= 30) return 'Perlu usaha lebih. 💪';
  return 'Sepertinya biasa saja. 🙏';
}

const SUIT_ALIASES = {
  batu: 'batu', rock: 'batu', r: 'batu',
  gunting: 'gunting', scissors: 'gunting', s: 'gunting',
  kertas: 'kertas', paper: 'kertas', p: 'kertas'
};

export function normalizeSuit(value = '') {
  return SUIT_ALIASES[String(value || '').trim().toLowerCase()] || '';
}

export function suitOutcome(user, bot) {
  if (user === bot) return 'draw';
  if (
    (user === 'batu' && bot === 'gunting') ||
    (user === 'gunting' && bot === 'kertas') ||
    (user === 'kertas' && bot === 'batu')
  ) {
    return 'win';
  }
  return 'lose';
}

export function normalizeAnswer(value = '') {
  return String(value || '').trim().toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim();
}
