# Laporan Migrasi Fitur — sumber v2.4.8 ke bot ini

Laporan ini mencatat pemindahan seluruh fitur dari arsip plugin v2.4.8 ke bot WhatsApp ini (`akszyn-Md`, Node.js ESM, Baileys `^7.3.1`).

Prinsip kerja: aditif dan non-destruktif. Perintah bot lama selalu menang saat nama atau alias bentrok. Identitas, menu, nomor, tautan, kredensial, sesi, database, aset, font, dan audio sumber tidak disalin. Atribusi upstream ada di `CREDITS.md`.

## 1. Ringkasan

- Total file plugin sumber yang diport: **1201** file (1 file alat abuse dilewati).
- Total entri manifest: **1140** (aktif **947**, nonaktif **193**, di antaranya **3** entri NSFW yang nonaktif default).
- Alias aktif unik: **2106**; total perintah + alias aktif kurang lebih **3053**.
- Data statis JSON: **46** file di `src/migrasi/data/` (state autoanime milik sumber tidak disalin).
- Scraper: **82** file di `src/migrasi/scraper/` dengan import yang sudah diarahkan ke compat/vendor.
- Tidak ada dependency npm baru yang ditambahkan. Semua paket eksternal sumber dilayani shim di `src/migrasi/compat/vendor/`; fitur yang butuh paket native/opsional gagal lembut dengan pesan yang jelas.
- Menu: perintah aktif digabung ke baris menu bot ini yang sudah ada (`tools`, `media`, `fun`, `group`, `owner`, `admin`, `jpm`). Tidak ada baris menu baru bernama migrasi.
- NSFW: 3 entri (`ainsfw`, `mywaifu`, `fake-xnxx`) bertanda `nsfw: true`, tidak dimuat default, tidak tampil di menu publik, dan hanya untuk owner bila `MIGRASI_NSFW=true`.

## 2. Arsitektur

| File | Fungsi |
|---|---|
| `src/migrasi/loader.js` | Memuat manifest, melewati entri `disabled`/NSFW, menormalkan export plugin, mencegah perintah ganda, mencatat kegagalan tanpa menghentikan bot, memetakan kategori ke grup menu lama, dan memaksa plugin ownerOnly/NSFW hanya untuk owner. |
| `src/migrasi/plugin-manifest.json` | Sumber kebenaran daftar perintah aktif/nonaktif, alias final, kategori, flag NSFW, dan alasan nonaktif. |
| `src/migrasi/adapters/message.js` | Objek `m` gaya sumber di atas ctx bot ini: `reply`, `react`, `quoted`, `download`, media, group metadata, admin/owner, `sendPreview` fallback. |
| `src/migrasi/adapters/config.js` | Config kompatibel dengan fallback aman; membaca config bot ini, bukan config sumber. |
| `src/migrasi/adapters/store.js` | Penyimpanan JSON terisolasi per scope (`data/migrasi-store-<scope>.json`). |
| `src/plugins/migrasi.js` | Jembatan perintah: parsing prefix, cooldown, gerbang owner, try/catch dengan balasan ramah, dan penerusan jawaban game ke `answerHandler`. Dimuat di bot utama dan bot instance. |
| `src/migrasi/compat/lib/*` | Lapisan kompatibel netral untuk modul internal sumber (database, error, level, context, builder, games, uploader, canvas, lazy, dll.) di atas API bot ini. |
| `src/migrasi/compat/vendor/*` | Shim paket eksternal (axios, form-data, node-fetch, undici, moment-timezone, ms, file-type, mime-types, baileys, logger, dll.). |
| `src/migrasi/compat/connection.js`, `case.js`, `spr.js` | Stub netral untuk connection/case/relay sumber. |
| `src/migrasi/plugins/<kategori>/` | Plugin hasil port (nama file dan isi branding sudah dibersihkan). |
| `src/migrasi/scraper/` | Scraper hasil port; `wikipedia.js` diganti implementasi API Wikipedia karena file sumber terpotong. |
| `src/migrasi/data/` | Data statis JSON yang boleh diport. |
| `scripts/port-migrasi.js` | Alat port ulang dari arsip lokal; tidak dijalankan saat runtime. |
| `scripts/overrides/` | Override manual untuk file sumber yang rusak (mis. scraper wikipedia). |

## 3. Status per kategori

| Kategori | File | Aktif | Nonaktif | NSFW | Catatan |
|---|---:|---:|---:|---:|---|
| ai | 69 | 67 | 2 | 1 | Aktif; butuh API key Gemini/AI di env atau config bot ini, tanpa key gagal lembut. |
| anime | 5 | 5 | 0 | 1 | Aktif; sebagian butuh scraper/API eksternal; 1 entri NSFW nonaktif default. |
| berita | 2 | 2 | 0 | 0 | Aktif; butuh akses internet ke sumber berita. |
| canvas | 44 | 42 | 2 | 1 | Aktif; butuh @napi-rs/canvas bila ingin render gambar; tanpa paket itu gagal lembut. 1 NSFW. |
| cecan | 1 | 1 | 0 | 0 | Aktif; butuh API eksternal. |
| cek | 48 | 47 | 1 | 0 | Aktif; cekjodoh bentrok dengan bot ini sehingga nonaktif. |
| clan | 9 | 9 | 0 | 0 | Aktif; memakai penyimpanan migrasi terisolasi. |
| converter | 1 | 1 | 0 | 0 | Aktif; butuh ffmpeg untuk konversi media. |
| download | 24 | 23 | 1 | 0 | Aktif; butuh scraper/API pihak ketiga; 1 duplikat/perintah lama. |
| downloader | 8 | 8 | 0 | 0 | Aktif; butuh scraper/cookie dari pihak ketiga. |
| economy | 1 | 1 | 0 | 0 | Aktif; memakai adapter database migrasi terisolasi. |
| entertainment | 1 | 1 | 0 | 0 | Aktif; butuh socket/API. |
| fun | 41 | 38 | 3 | 0 | Aktif; sebagian butuh API; duplikat dan perintah lama dinonaktifkan. |
| game | 51 | 44 | 7 | 0 | Aktif; mesin kuis data statis sudah port; jawaban game diteruskan lewat answerHandler; sebagian butuh canvas/media. |
| games | 10 | 9 | 1 | 0 | Aktif; mesin game data statis; jawaban lewat answerHandler. |
| group | 116 | 73 | 43 | 0 | Aktif; 43 entri nonaktif karena bentrok perintah grup bot ini/duplikat/helper; butuh admin grup. |
| image | 2 | 1 | 1 | 0 | Aktif; butuh API upscale eksternal. |
| info | 19 | 19 | 0 | 0 | Aktif; sebagian butuh API/scraper. |
| information | 1 | 1 | 0 | 0 | Aktif; butuh API. |
| islamic | 2 | 2 | 0 | 0 | Aktif; butuh API jadwal/audio. |
| jpm | 1 | 0 | 1 | 0 | Nonaktif; bot ini sudah punya !jpm. |
| main | 39 | 7 | 32 | 0 | Sebagian besar menu/identitas/aset sumber dinonaktifkan; 7 utilitas netral aktif. |
| maker | 21 | 17 | 4 | 0 | Aktif; sebagian butuh canvas/API. |
| media | 1 | 1 | 0 | 0 | Aktif; butuh socket/API. |
| musik | 1 | 1 | 0 | 0 | Aktif; butuh scraper. |
| other | 4 | 2 | 2 | 0 | Aktif; sebagian helper/duplikat nonaktif. |
| owner | 221 | 205 | 16 | 0 | Aktif dengan pembatasan owner; banyak perintah beririsan dengan ownerTools bot ini sehingga dinonaktifkan. |
| panel | 13 | 11 | 2 | 0 | Aktif tapi butuh kredensial panel; kosong = gagal lembut; 2 nonaktif. |
| pushkontak | 1 | 0 | 1 | 0 | Nonaktif; rawan spam, gunakan !jpm. |
| random | 11 | 10 | 1 | 0 | Aktif; sebagian butuh scraper/API. |
| religi | 4 | 2 | 2 | 0 | Aktif; butuh API jadwal/audio; 2 duplikat/perintah lama. |
| rpg | 74 | 68 | 6 | 0 | Aktif; memakai database migrasi terisolasi; butuh adapter media untuk sebagian fitur. |
| search | 58 | 50 | 8 | 0 | Aktif; butuh scraper/API; 8 nonaktif karena bentrok/duplikat. |
| stalker | 20 | 19 | 1 | 0 | Aktif; butuh API/scraper publik. |
| sticker | 23 | 18 | 5 | 0 | Aktif; sebagian butuh ffmpeg/webpmux/canvas; fitur stiker bot ini tetap menang. |
| store | 22 | 0 | 22 | 0 | Nonaktif; bot ini sudah punya toko sendiri (22 file). |
| tools | 138 | 116 | 22 | 0 | Aktif; sebagian butuh API/dependency eksternal; perintah lama dan duplikat dinonaktifkan. |
| tts | 6 | 5 | 1 | 0 | Aktif; butuh layanan TTS/API. |
| user | 21 | 16 | 5 | 0 | Aktif; memakai database migrasi terisolasi. |
| utility | 6 | 5 | 1 | 0 | Aktif; sebagian butuh API/socket. |

Ringkasan alasan nonaktif:

- 68 entri: bentrok dengan perintah bot ini.
- 67 entri: duplikat perintah.
- 22 entri: bot ini sudah punya toko sendiri.
- 7 entri: dimatikan di sumber.
- 4 entri: identitas owner sumber; owner bot ini sudah ada.
- 2 entri: info benefit sumber.
- 2 entri: pencarian fitur berbasis menu sumber.
- 2 entri: jadibot bot ini sudah ada di !jadibot.
- 2 entri: menu sumber tidak dipakai; menu bot ini sudah ada.
- 2 entri: daftar fitur sumber; menu bot ini sudah ada.
- 1 entri: bot ini sudah punya fitur jpm.
- 1 entri: tampilan semua menu sumber tidak dipakai di bot ini.
- 1 entri: komunitas sumber.
- 1 entri: kontak sumber.
- 1 entri: gacha bergaya menu sumber; tampilan menu bot ini dipakai.
- 1 entri: panduan tampilan sumber tidak dipakai; pakai menu bot ini.
- 1 entri: tampilan menu kategori sumber tidak dipakai di bot ini.
- 1 entri: portal milik bot sumber.
- 1 entri: menu RSS sumber.
- 1 entri: aturan milik bot sumber tidak cocok.
- 1 entri: daftar perintah sumber; perintah bot ini sudah ada.
- 1 entri: tautan skrip sumber.
- 1 entri: info sistem sumber.
- 1 entri: kredit sumber; lihat CREDITS.md.
- 1 entri: rawan spam; gunakan fitur jpm bot ini.

File yang dilewati total:
- `bug/fcios.js`: alat abuse/eksploit yang melanggar kebijakan platform.

## 4. Aturan konflik, duplikat, dan NSFW

1. Daftar perintah bot lama dibaca dari ekstraksi perintah plugin lama (204 nama). Nama yang sama tidak pernah didaftarkan oleh plugin migrasi; entri migrasi ditandai nonaktif dengan alasan bentrok.
2. Nama yang sudah dipakai plugin migrasi lain dianggap duplikat; entri berikutnya nonaktif. Alias yang bentrok dibuang, alias unik tetap didaftarkan.
3. Plugin toko, JPM, pushkontak, dan tampilan menu/identitas sumber dinonaktifkan dengan alasan masing-masing.
4. Plugin NSFW hanya dimuat bila `MIGRASI_NSFW=true`, selalu diperlakukan ownerOnly, dan tidak pernah didaftarkan ke menu publik.
5. Plugin dengan dependency opsional yang tidak terpasang, API key kosong, atau fitur belum diadaptasi melempar error yang ditangkap jembatan menjadi balasan singkat, bukan stacktrace.

## 5. Perbaikan dan penyesuaian teknis

- Branding sumber dibersihkan dari kode, nama file, domain, nomor kontak, tautan kanal, dan manifest. Sisa nama sumber hanya ada di atribusi `CREDITS.md`.
- Tampilan kotak/dekorasi khas menu sumber diganti pemisah netral; menu bot ini tidak diubah.
- Contoh prefix diubah: string biasa memakai prefix bot, template literal memakai `${m.prefix}`.
- Import relatif diarahkan ke adapter/compat; import paket diarahkan ke vendor shim.
- Modul CJS pendamping (`rstc-core.cjs`, `bot-saudio2.cjs`) disalin dengan pembersihan branding dan shim axios CJS lokal.
- Scraper `wikipedia.js` sumber terpotong; diganti implementasi berbasis API Wikipedia Indonesia.
- Mesin game memakai data JSON lokal dan sesi jawaban lewat `answerHandler`; tidak ada `setInterval` pembersih global.
- Hardcoded API key dari sumber tidak disalin; shim `cFC`/API manager menolak dengan pesan belum dikonfigurasi.
- File `bug/fcios.js` dilewati karena alat abuse.

## 6. Dependency, API key, dan konfigurasi

Tidak ada paket npm baru di `package.json`. Shim vendor memakai `fetch`, `Intl`, dan modul bawaan Node.

Dependency opsional yang belum terpasang dan perilakunya:

- `@napi-rs/canvas`/`canvas`: fitur canvas/maker gambar gagal lembut dengan pesan dependensi canvas belum terpasang.
- `sharp`, `archiver`, `ssh2`: fitur terkait gagal lembut.
- `fluent-ffmpeg`/ffmpeg native, `node-webpmux`: konversi/stiker tingkat lanjut gagal lembut.
- `gtts`, `qrcode`, `cheerio`, `better-sqlite3`, dan paket scraper lain: dimock ramah; fitur yang memerlukannya gagal lembut sampai pemilik memasang paket sendiri.

Konfigurasi yang dipakai:

- Config bot ini: `config.bot` (nama, prefix), `config.owner` (nama, nomor), `config.channel`, `config.features`.
- Env yang sudah ada di bot ini tetap berlaku: `BOT_NAME`, `BOT_PREFIX`, `OWNER_NAME`, `OWNER_NUMBERS`, `DATABASE_FILE`, `LOG_LEVEL`, dll.
- `MIGRASI_NSFW=true`: membuka plugin NSFW untuk owner (tidak masuk menu publik). Default mati.
- `MIGRASI_SECRET_KEY`: kunci opsional untuk helper enkripsi compat; default lokal.
- API key layanan pihak ketiga harus diisi sendiri oleh pemilik melalui config/env bot ini; tidak ada kredensial sumber yang disertakan.

## 7. Daftar perintah aktif + alias

Format: `nama` — alias. Semua perintah memakai prefix bot ini (default `!`). Perintah yang nonaktif tidak dicantumkan di sini; daftar lengkap status ada di `src/migrasi/plugin-manifest.json`.

### ai

- `ai-rewriter` — `airewriter`, `rewriteai`
- `ai4chat`
- `aicard` — `aiportfolio`, `a2ui`, `cardai`
- `aiedit` — `imageedit`, `aiedit3`
- `aiedit2` — `edit2`, `aieditv2`
- `ainsfw` — `nsfwai`, `aiimage18` (NSFW default mati, owner)
- `aiv2` — `geminiai`, `gv2`
- `anime-gen` — `animegen`, `aianimegen`, `genai-anime`
- `bot-ai` — `botai`, `bot`
- `botbanana`
- `botbanana2`
- `bugalert` — `alertbug`
- `character-ai` — `cai`, `charai`
- `chatgptv2` — `gptv2`, `chatgpt2`, `gpt2`
- `claudehaiku` — `claude`, `haiku`, `chiku`
- `colorize` — `warnai`
- `deepseek` — `ds`, `dsv4`, `deepthink`
- `dolphin` — `dolphinai`, `dphn`
- `dpsteai` — `dpste`, `dipasteai`
- `faceswap` — `fs`, `swapface`
- `feelbetter` — `fb`, `feelbetterbot`, `healing`
- `flux-pro` — `fluxpro`, `flux`
- `gita` — `gitagpt`, `bhagavadgita`
- `gpt4o` — `gpt4`
- `gpt5` — `gpt5nano`, `gpt41`
- `image2prompt` — `img2prompt`, `i2p`
- `img2img` — `editimg`, `nanobanana`, `nano`, `imgedit`
- `jokowi-ai` — `jokowiai`, `jokowi`, `pakjokowi`
- `kobo-ai` — `koboai`, `kobo`
- `matematika` — `mathgpt`, `math`, `mathsolver`
- `musicmaker` — `bikinlagu`, `suno`
- `musicseed` — `seedmusic`, `buatlagu`, `aimusic`
- `muslimai` — `islamai`, `quranai`
- `nanobanana2` — `nb2`, `nanobanana-2`, `banana2`
- `pluginexample` — `botchat`, `botgila`
- `prabowo-ai` — `prabowoi`, `prabowo`, `pakprabowo`
- `quilbot` — `quillbot`, `parafrase`
- `qwen3` — `qwen`, `qw3`
- `seedream`
- `simi` — `simisimi`
- `sologo` — `ailogo`, `bikinlogo`
- `text2img`
- `text2img2` — `t2i2`, `genimg`
- `text2img3`
- `to3d` — `3d`, `3dfy`, `to3dmodel`
- `toalbino` — `albino`, `albinostyle`
- `toanime` — `anime`, `animefy`, `ghibli`
- `toblack` — `black`, `hitamkan`, `hitam`, `tohitam`
- `toblackv2` — `blackv2`, `hitamv2`, `tohitamv2`
- `tocartoon` — `cartoon`, `cartoonify`, `tooncartoon`
- `tocermin` — `mirror`, `tomirror`
- `tochibi` — `chibi`, `chibistyle`
- `toemotebatu` — `emotebatu`, `moai`, `tomoai`
- `tofigure` — `figure`, `figurestyle`
- `tofigure3` — `figurine3`, `bandai3`, `actionfigure3`
- `tofigurev2` — `figurev2`, `figure2`
- `toghibli` — `ghiblistyle`
- `tohijab` — `hijab`, `hijabstyle`, `addhijab`
- `toisland` — `island`, `tropical`
- `tojapanese` — `japanese`, `japanesestyle`
- `tomanga` — `manga`, `mangafy`, `mangastyle`
- `tomekah` — `mekah`, `mecca`, `tomecca`
- `tooilpainting` — `oilpainting`, `tooil`, `oil`
- `txt2img` — `texttoimage`, `t2i`, `imagine`
- `txt2img2` — `imggen2`
- `waguri-ai` — `waguriai`, `waguri`
- `wormgpt` — `worm`

### anime

- `autoanimewinbu` — `aaw`, `autoanime` (owner)
- `jadwalanime` — `animeschedule`, `animetayang`
- `konachan` — `konasearch`, `kona`
- `mywaifu` — `waifuim`, `waifu`, `waifus` (NSFW default mati, owner)
- `topanime` — `top-anime`, `waifutop`

### berita

- `ffnews` — `beritaff`, `freefirenews`
- `mlbbnews` — `beritaml`, `mobilelegendsnews`

### canvas

- `applemusic-canvas` — `applemusic`, `applecanvas`
- `auralys` — `auralysv2`, `auralys-v2`, `spotifyposter`
- `balogo` — `bluearchivelogo`, `ba`
- `bratlocal` — `bratgojo`, `bratgojovid`, `bratvermeil`, `bratvermeilvid`
- `buatquotes` — `bq`, `quoteanime`, `animequote`
- `fake-tweet` — `ftweet`, `tweetfake`
- `fake-xnxx` — `fxnxx`, `xnxxfake` (NSFW default mati, owner)
- `fakebankjago`
- `fakecall` — `fcall`
- `fakechannel` — `fakesaluran`, `fchannel`
- `fakedana` — `danafake`
- `fakeff`
- `fakeff2`
- `fakeffduo`
- `fakegopay`
- `fakeml` — `mlbbfake`, `mlcard`, `mlfake`
- `fakeovo` — `fake-ovo`
- `fakestory` — `fstory`, `fakeinsta`, `igstory`
- `fakestory2` — `fstory2`, `igstory2`
- `fakestory3` — `fstory3`, `igstory3`, `quotestory`
- `fakestory4` — `fstory4`, `igstory4`, `albumstory`
- `fakewa`
- `fmeme` — `polisimeme`
- `gura` — `gawr`
- `igc` — `igchat`, `instagramchat`
- `igstoryimg` — `igstoryimage`
- `iqc2` — `qc3`
- `iqcpink`
- `iqcv2` — `iqchatv2`, `iphonechatv2`
- `kalender` — `calendar`, `tanggalan`
- `katatimothy` — `timothy`, `kata-timothy`
- `ketagihan` — `ketagihanmaker`, `addicted`
- `ktp-maker` — `ktp`, `makektp`
- `posterlagu` — `auvalys`, `auvalys-poster`, `songposter`
- `profileig` — `igprofile`
- `quotecard` — `qcard`, `kartuquote`, `quotecanvas`
- `starboy` — `canvasstarboy`, `efekstarboy`
- `tiktokchat` — `tiktok-chat`, `ttchat`
- `topixel` — `pixelate`, `pixelart`
- `ttqc` — `tiktokquote`, `ttq`
- `ustadz` — `ustad`, `quoteustadz`, `canvasustadz`
- `watercolortext` — `watercolor`, `wctext`

### cecan

- `cecan` — `cewek`, `girl`, `nona`

### cek

- `cekbaik` — `baik`, `kind`
- `cekberat` — `berat`, `weight`
- `cekbucin` — `bucin`
- `cekcantik` — `cantik`, `beautiful`
- `cekcreative` — `creative`, `kreatif`
- `cekcupu` — `cupu`, `noob`
- `cekfemboy` — `femboy`
- `cekgabut` — `gabut`, `bored`
- `cekgacha` — `gacha`, `luck`
- `cekgamer` — `gamer`, `pro`
- `cekganteng` — `ganteng`, `handsome`
- `cekgila` — `gila`, `crazy`
- `cekhoki` — `hoki`, `lucky`
- `cekimut` — `imut`, `cute`
- `cekintrovert` — `introvert`
- `cekjahat` — `jahat`, `evil`
- `cekjomblo` — `jomblo`, `single`
- `cekkarma` — `karma`
- `cekkaya` — `kaya`, `rich`
- `cekkece` — `kece`, `cool`
- `cekkepribadian` — `kepribadian`, `personality`
- `cekkpopers` — `kpopers`, `kpop`
- `ceklapar` — `lapar`, `hungry`
- `cekmalas` — `malas`, `lazy`
- `cekmesum` — `mesum`
- `cekngantuk` — `ngantuk`, `sleepy`
- `cekotaku` — `otaku`
- `cekoverpower` — `overpower`, `op`
- `cekowner` — `ownerinfo`
- `cekpartner` — `partnerinfo`
- `cekpelit` — `pelit`, `kikir`
- `cekpintar` — `pintar`, `iq`, `smart`
- `cekprem` — `cekpremium`, `preminfo`, `cekvip`
- `cekprocastinator` — `procrastinator`, `nunda`
- `cekpsikopat` — `psikopat`, `psycho`
- `cekrezeki` — `rezeki`, `fortune`
- `ceksabar` — `sabar`, `patience`
- `ceksetia` — `setia`, `loyal`
- `ceksexy` — `sexy`, `hot`
- `ceksial` — `sial`, `apes`
- `ceksisaumur` — `sisaumur`, `umur`
- `ceksocmed` — `sosmed`, `medsos`
- `cektinggi` — `tinggi`, `tall`
- `cektsundere` — `tsundere`
- `cekumur` — `age`
- `cekwibu` — `wibu`, `weeb`
- `cekyandere` — `yandere`

### clan

- `clancreate` — `createclan`, `guildcreate`
- `claninfo` — `infoclan`, `myclan`, `guildinfo`
- `claninvite` — `inviteclan`
- `clanjoin` — `joinclan`, `guildjoin`
- `clankick` — `kickclan`
- `clanleaderboard` — `clanlb`, `topclan`, `guildrank`
- `clanleave` — `leaveclan`, `guildleave`
- `clanmembers` — `clanmember`, `guildmembers`
- `clanwar` — `war`, `guildwar`

### converter

- `tokvid` — `imagetovideo`, `phototovideo`, `itv`

### download

- `aio` — `allinone`, `download`, `dl`
- `capcutdl` — `ccdl`, `capcut`, `cc`
- `cocofundl` — `cfdl`, `cocofun`, `cf`
- `dailymotiondl` — `dailymotion`, `dmdl`
- `douyindl` — `douyin`, `dydl`
- `facebookdl` — `fbdown`, `facebook`, `fbdl`
- `githubdl` — `gitdl`, `gitclone`, `repodownload`
- `likeedl` — `lkdl`, `likee`, `lk`
- `mediafiredl` — `mfdl`, `mediafire`, `mf`
- `otakudesu` — `odesu`
- `pindl` — `pinterestdl`, `pindownload`, `pintdl`
- `pixeldraindl` — `pddl`, `pixeldrain`, `pddownload`
- `redditdl` — `reddit`, `reddl`
- `rednotedl` — `rednote`, `xhsdl`, `xiaohongshu`
- `sfiledl` — `sfile`, `sfiledownload`
- `snackvideodl` — `svdl`, `snackvideo`, `sv`
- `spotifydl` — `spdl`, `spotify-dl`, `spotdl`
- `terabox` — `tb`, `tera`, `teraboxdl`, `tbdl`
- `threaddl` — `tdl`, `threads`, `threadsdl`
- `unduhmedia` — `udm`
- `videy` — `vdl`, `videydownload`, `videydl`
- `ytmp3` — `youtubemp3`, `ytaudio`
- `ytmp4` — `youtubemp4`, `ytvideo`

### downloader

- `aio2`
- `pinterest` — `pindown`, `pinsearch`
- `play2` — `ytplay2`, `music2`
- `soundcloud` — `scdl`, `sc`
- `stickerly2` — `sly2`, `stickersly2`
- `tiktok4` — `tt4`, `vt4`
- `tiktokslide` — `tts`, `ttslide`, `slidetok`
- `tiktokstiker` — `ttstiker`, `ttsticker`, `tiktoksticker`, `stikertt`

### economy

- `fish` — `mancing`, `fishing`, `pancing`

### entertainment

- `musicplayer` — `mp3player`, `playermp3`

### fun

- `akankah` — `akan`, `will`
- `apakah` — `apa`
- `bagaimana` — `gimana`, `how`
- `berapa` — `howmuch`, `howmany`
- `bisakah` — `bisa`
- `cekkhodam` — `khodam`
- `cekpacar` — `pacar`, `pasangan`, `gebetan`
- `coba` — `try`
- `confess` — `confession`, `menfess`, `anonim`
- `couple` — `jodoh`
- `dare` — `dareq`, `tantang`
- `dimana` — `where`, `mana`
- `fakemsg` — `fakereply`, `fq`, `fakequote`
- `fakta` — `randomfakta`, `fact`
- `fuckmylife` — `fml`
- `gay` — `howgay`
- `haruskah` — `harus`, `should`
- `kapan` — `when`
- `mengapa` — `kenapa`, `why`
- `mimpi` — `dream`, `dreamworld`
- `ngising` — `ngeden`, `boker`, `pup`
- `papayang` — `papa`, `papay`
- `puisi` — `puisiku`, `sajak`
- `putus` — `breakup`, `cerai`
- `rate` — `nilai`, `rating`
- `renungan` — `motivasi`, `mutiara`
- `roast` — `bully`, `hina`, `ejek`
- `senja` — `katacinta`, `romanticquotes`
- `sertifikat2` — `sertif2`, `sertifikattolol2`, `sertolol2`
- `soulmatch`
- `stickerly` — `randomsticker`, `stickerrandom`
- `sulap` — `magic`, `magictrick`
- `tembak` — `nembak`, `propose`
- `terima` — `accept`, `yes`
- `tolak` — `reject`, `no`, `gaktau`
- `top` — `top5`, `toplist`
- `truth` — `truthq`
- `whisper` — `bisik`, `rahasia`

### game

- `1v1` — `tantang1v1`
- `allgame` — `games`
- `asahotak` — `asah`, `quiz`
- `blockblast` — `blockgame`, `blockpuzzle`, `block`
- `caklontong` — `cak`, `lontong`
- `catur` — `chess`, `caturai`
- `dungeon` — `dg`, `explore`, `labirin`
- `family100` — `f100`, `survei`
- `fisht` — `fishit`
- `kataacak` — `ka`, `acakkata`
- `kyubigame` — `kyubi`, `naruto`, `shinobi`
- `mafia` — `mafiagame`, `mafgame`
- `mct` — `minecraft`
- `mobastrategi` — `moba`, `battlestrategi`, `mobastra`
- `riddle` — `rd`, `tebaktebak`, `riddles`
- `sambungkata` — `sambkata`, `sw`, `wordchain`
- `siapakahaku` — `siapa`, `whoami`
- `suitpvp` — `rps`, `janken`
- `susunkata` — `susun`, `scramble`
- `tebakanime` — `tkanime`, `guessanime`, `ta`
- `tebakbendera` — `tbendera`, `flag`
- `tebakdrakor` — `drakor`, `kdrama`
- `tebakepep` — `tebakff`, `tebakfreefire`
- `tebakfilm` — `tf`, `guessmovie`
- `tebakgambar` — `tg`, `guessimage`
- `tebakgame` — `tgame`, `guesgame`, `tebakvideogame`
- `tebakhewan` — `th`, `guessanimal`
- `tebakjkt48` — `jkt48`, `jkt`
- `tebakkalimat` — `tkl`, `peribahasa`
- `tebakkata` — `tk`, `guessword`
- `tebakkimia` — `kimia`, `chemistry`, `unsur`
- `tebaklagu` — `tl`, `guesssong`
- `tebaklirik`
- `tebaklogo` — `tlogo`, `guesslogo`
- `tebakmakanan` — `makanan`, `food`
- `tebakml` — `tebakmobalegends`, `tebakhero`
- `tebaknegara` — `tn`, `guesscountry`
- `tebakprofesi` — `tp`, `guessjob`
- `tekateki` — `teka`
- `tetris` — `tetrisgame`, `game`, `ttris`
- `tictactoe` — `ntah`, `xo`
- `ulartangga` — `ut`, `snakeladder`, `sl`
- `wwsee` — `seer`, `vision`, `wse`
- `yumakinator` — `hutao`

### games

- `dino` — `playdino`, `dinorunner`
- `flappybird` — `flappy`, `burung`
- `geometrydash` — `gdmini`, `gd`, `geometrygame`
- `islami` — `islamigame`, `tebakislami`
- `slot` — `playslot`, `fruitbonanza`
- `slot2`
- `tictactoe1`
- `tictactoe2` — `ttt2`, `tictactoehtml`
- `tictactoe3` — `ttt3`, `tictactoehtml3`

### group

- `addantilink` — `addalink`, `addblocklink`
- `addcmdsticker` — `addstickercmd`, `setsticker`, `stickeradd`
- `anticulik` — `antikidnap`, `antiileng`, `anticulikgc` (owner)
- `anticustom` — `antiaddcustom`, `customanti`
- `antijudol` — `antijudi`, `nojudi`, `antislot`
- `antilinkall` — `alall`, `antialllink`
- `antilinkgc` — `algc`, `antilinkgrup`
- `antilinkwa` — `alwa`, `antilinkwhatsapp`
- `antiphising` — `antiphishing`, `antiscamlink`, `nophising`
- `antiremove` — `antihapus`, `ar`
- `antispam` — `antispamgc`
- `antiswgc` — `antiswgroup`, `antiswmentiongc`, `antiswtaggc`
- `antitagsw` — `antitag`, `antistatustag`
- `autoai` — `aai`
- `autoaivn2` — `aivn2`, `avn2`
- `autoforward` — `autofw`, `autofwd`
- `automedia` — `automedi`, `am`
- `autoreply` — `smarttrigger`, `smarttriggers`
- `autosticker` — `autostiker`, `as`
- `banchat` — `bangroup`, `bangrup`, `unbanchat`, `unbangroup` (owner)
- `botmode` — `setmode`
- `cekabsen` — `daftarabsen`, `lihathadir`
- `cekidgc` — `idgc`, `idgrup`, `groupid`
- `ceklimitgrup` — `limitgrup`, `ceklimitgroup`, `limitgroup`
- `cekonline` — `checkonline`, `online`, `siapayangonline`, `whosonline`
- `cfc` — `customhistory`, `cch` (owner)
- `cfcsetuju` — `cfcayanokoji` (owner)
- `checksewa` — `ceksewa`, `sisasewa`
- `delantilink` — `delalink`, `delblocklink`, `remantilink`
- `delete` — `del`, `hapus`, `d`
- `delppgc` — `delprofilegc`, `delppgroup`, `hapusppgc`
- `delstickercmd` — `delcmdsticker`, `removesticker`, `unsticker`
- `fullpp` — `setppfull`, `ppfull`
- `getpp` — `pp`, `profilepic`, `avatar`
- `groupreact` — `memberreact`
- `hapusabsen` — `deleteabsen`, `tutupabsen`, `closeabsen`
- `hidetag2` — `h2`, `ht2`
- `intro` — `perkenalan`, `selamatdatang`
- `jadwalgroup` — `schedulegroup`, `jdwlgrup`, `autoopenclose`
- `kudeta` — `coup`, `rebut`, `demoteall`, `rodok`
- `kudetakick` (owner)
- `listantilink` — `antilinklist`, `cekantilink`
- `mulaiabsen` — `startabsen`, `bukaabsen`, `openabsen`
- `mutegc` — `mutegrup`, `mutebot`, `blockbot`, `lockbot`
- `mutemember` — `mutmember`, `silentmember`, `bisukanmember`
- `notifclosegroup` — `notifclose`
- `notifdemote`
- `notifgantitag` — `notiflabel`, `notiftag`, `labeltag`
- `notifopengroup` — `notifopen`
- `notifpromote`
- `notifsholat` — `notifsolat`
- `pinchat` — `pinmsg`, `pinpesan`
- `private` — `privmode`, `botprivat`, `modeprivat`
- `publicthisgc` — `publicgc`, `publicgroup`, `publicthisgroup` (owner)
- `quick_reply`
- `resetgoodbye` — `delgoodbye`, `cleargoodbye`
- `resetintro` — `delintro`, `clearintro`
- `resetwelcome` — `delwelcome`, `clearwelcome`
- `rpg` — `togglerpg`
- `selfthisgc` — `selfgc`, `selfgroup`, `selfthisgroup` (owner)
- `selfthismember` — `selfmember`, `adminonlythisgc`, `onlyadmingc`
- `setintro` — `setperkenalan`, `introset`
- `setreact` — `reactmember`
- `spammessage` — `spambot`, `spamtext`
- `statsgc` — `statsgroup`, `groupstats`, `gcstats`
- `tam` — `topactive`, `topmember`
- `tema` — `settema`, `theme`, `settemagc`
- `tesgoodbye` — `testgoodbye`, `tesgb`, `cekgoodbye`
- `teswelcome` — `testwelcome`, `teswc`, `cekwelcome`
- `topchat` — `chatstat`, `chatstats`, `totalchat`
- `totag` — `tagall2`, `mentionall`
- `unmutegc` — `unmutegrup`, `unmutebot`, `unblockbot`, `unlockbot`
- `unmutemember` — `unmutmember`, `unsilentmember`, `unbisukanmember`, `listmutemember`

### image

- `upscale` — `hd`, `enhance`, `upscaler`

### info

- `benefitpartner` — `partnerbenefits`, `keuntunganpartner`
- `bluearchive-char` — `bachar`
- `build` — `buildkarakter`, `buildchar`, `karakter`
- `buildml`
- `ceksession` — `session`, `ceksesi`, `botstatus`, `botinfo` (owner)
- `cuaca` — `weather`, `cuacahari`
- `fiturpremium` — `listprem`, `listpremium`, `fiturprem`
- `gag` — `growagarden`, `gaginfo`
- `gag2` — `growagarden2`
- `gempa` — `bmkg`, `infogempa`, `earthquake`
- `harilibur` — `libur`, `harinasional`
- `howmuchenergy` — `cekenergi`
- `infotourney` — `tourney`, `turnamen`, `mltourney`
- `jadwalbola` — `bola`, `football`, `soccer`, `jadwalsepakbola`
- `livescore` — `skorbola`, `livebola`, `skor`
- `matilampu` — `pln`, `gangguan`, `listrik`
- `pinglive` — `ping`, `serverlive`, `status`
- `speed` — `os`, `ping2`
- `whatrolethis` — `whatrole`, `cekrole`, `cekakses`

### information

- `infogempa1` — `gempa1`, `bmkg1`

### islamic

- `murrotal` — `murottal`, `audioquran`, `quraudio`
- `quran` — `surah`, `alquran`, `bacaquran`

### main

- `cekpingbot` — `info`
- `donasi` — `donate`, `donation`, `support`, `saweria`, `trakteer`
- `ping3` — `speed3`, `p3`, `status3`, `sysstat`
- `ping4` — `speed4`, `p4`, `latency4`, `sys4`, `status4`
- `ping5` — `speed5`, `p5`, `latency5`, `sys5`, `status5`
- `pingstatus` — `pings`, `stat`, `cekstatus`
- `toprole` — `topperan`, `rankrole`

### maker

- `bratvid3` — `bratv3`, `sbratvid3`, `sbrat3`
- `duarviral` — `duar`, `viralduar`
- `fakecallandro` — `fcallandro`, `fcalla`
- `fakeprofff` — `fakeprof`, `fakeprofile`, `fprof`
- `gchat` — `gstatusbar`, `statusbarmaker`
- `igqc` — `igquote`
- `iqc4` — `quote4`, `fakequote4`
- `iqcmaker` — `iqcm`
- `iqcsticker` — `iqc`
- `kompascanvas` — `kompas`
- `lquote` — `quote`
- `memejarvis`
- `musiccard` — `mcard`, `spotifycard`
- `photolive` — `livephoto`, `fotolive`
- `redbluememe`
- `textmatch` — `matchcut`, `textmatchcut`, `tmc`
- `ttp` — `texttopicture`

### media

- `music`

### musik

- `chords` — `chord`, `kunci`, `gitar`

### other

- `cekram` — `ram`, `memory`
- `image-tools`

### owner

- `addcmdreact` — `delcmdreact`, `listcmdreact`, `cmdreact` (owner)
- `addenergi` — `tambahenergi`, `giveenergi`, `addenergy` (owner)
- `addenergiall` — `addenergianall`, `bonusenergiall` (owner)
- `addexp` — `tambahexp`, `giveexp`, `addxp` (owner)
- `addfile` — `addf`, `uploadfile`, `tambahfile` (owner)
- `addkoin` — `tambahkoin`, `givekoin`, `addcoin`, `adddcoin` (owner)
- `addlevel` — `tambahlevel`, `givelevel`, `addlvl` (owner)
- `addowner` — `addown`, `setowner`, `delowner`, `dedown`, `ownerlist`, `listowner` (owner)
- `addpartner` — `delpartner`, `listpartner` (owner)
- `addplugin` — `addpl`, `tambahplugin` (owner)
- `addprem` — `addpremium`, `setprem`, `delprem`, `delpremium`, `premlist` (owner)
- `addpremall` — `addpremiumall`, `setpremall` (owner)
- `addpremgc` — `addgcprem`, `premgc`, `addpremiumgc` (owner)
- `addreselleram` — `delreselleram`, `listreselleram`, `cekreselleram` (owner)
- `addvip` — `setvip`, `gibbvip` (owner)
- `aiplugin` — `buatplugin`, `genplugin`, `botplugin` (owner)
- `akses` — `addakses`, `delakses`, `listakses`, `addaccess`, `delaccess`, `listaccess` (owner)
- `aktifaudiomenu` — `audiomenu`, `setaudiomenu`, `toggleaudiomenu` (owner)
- `antibug` — `anchorguard` (owner)
- `applypatch` — `patch`, `terapkanpatch`, `updatezip` (owner)
- `audioallmenu` — `aam`, `setaudioallmenu` (owner)
- `autobackup` — `ab` (owner)
- `autoclearsession` — `acs` (owner)
- `autojoingc` — `autojoin`, `autojoingroup` (owner)
- `autoreactsw` — `autoreaksi`, `reactsw`, `autoreactstory` (owner)
- `autoreadsw` — `autoreadstory`, `readstory`, `bacasw` (owner)
- `autorestart` — `setrestart`, `jadwalrestart` (owner)
- `autosholat` — `sholat`, `autoadzan` (owner)
- `backupdb` — `dbbackup`, `backupstore`, `storebackup` (owner)
- `backupkappa` — `backupasset`, `cadangkappa` (owner)
- `backupsc` — `backupscript`, `backupsource` (owner)
- `ban` — `addban` (owner)
- `bcgc` — `broadcastgc`, `bcgroup`, `jedabcgc`, `delaybcgc`, `setjedabcgc`, `stopbcgc`, `stopbroadcastgc` (owner)
- `bcpc` — `broadcastpc`, `bcprivate` (owner)
- `bcpcjeda` — `delaybcpc`, `jedabcpc`, `setjedabcpc` (owner)
- `bot-large` — `setbotlarge`, `gantibotlarge` (owner)
- `botafk` — `afkbot`, `afkmode` (owner)
- `bpr` — `batchrelay`, `batchprivate` (owner)
- `bprswgc` — `bprgc`, `bprgrup` (owner)
- `cachemanager` — `cacheinfo`, `clearcache`, `cachegc`, `cachestats`, `cacherefresh` (owner)
- `capenergi` — `setenergi` (owner)
- `capfree` — `capgratis`, `setfree` (owner)
- `capprem` — `cappremium` (owner)
- `cekapi` — `cekpluginerror`, `apierror`, `pluginerror`, `cekapierror` (owner)
- `cekdb` — `cekgcdb`, `dbgc`, `cekdatabasegc` (owner)
- `ceklimit` — `limitall`, `ceklimitall`, `alllimit` (owner)
- `cekplugin` — `pluginbaru`, `newplugin`, `recentplugin`, `cekpl` (owner)
- `cekschedule` — `cekscheduler`, `schedulerstatus`, `schedstatus` (owner)
- `cekvocache` — `vocache`, `cekvo` (owner)
- `checkban` (owner)
- `checkplugins` — `checkplugin`, `scanplugins` (owner)
- `cleanjunk` — `bersihsampah`, `cleansampah`, `cleantrash` (owner)
- `clearcrm` — `cleancrm`, `bersihcrm`, `crmclean`, `crmstatus` (owner)
- `clearsession` — `resetsession`, `fixmac`, `fixsession`, `sessionfix` (owner)
- `clearsessions` — `delsession`, `delsessions` (owner)
- `clearspouse` — `clearmarry`, `resetspouse`, `resetmarry` (owner)
- `cmdvn` — `voicecommand`, `vncmd` (owner)
- `colongpp` — `stealpp`, `malingpp`, `ambilpp` (owner)
- `cpu2` — `cek cpu`, `cekcpu`, `ramcheck`, `sysinfo` (owner)
- `crmdb` — `hapuscrmdb`, `delcrmdb`, `crmdbstatus` (owner)
- `custompayment` — `setpayment`, `setpaytext` (owner)
- `dbstats` — `dbstat`, `dbfull`, `dbdetail`, `statdb`, `fulldbstats` (owner)
- `debugenergi` — `deenergi`, `debugenergy` (owner)
- `delallowner` — `hapusallowner`, `delownerall`, `clearowner`, `resetowner` (owner)
- `delenergi` — `kurangenergi`, `removeenergi`, `hapusenergi`, `delenergy` (owner)
- `delexp` — `kurangexp`, `removeexp`, `delxp` (owner)
- `delfile` — `hapusfile`, `removefile`, `rmfile` (owner)
- `delgcprem` — `delpremgc`, `hapusgcprem`, `removegcprem` (owner)
- `delkoin` — `kurangkoin`, `removekoin`, `delcoin`, `delmoney` (owner)
- `dellevel` — `kuranglevel`, `removelevel`, `dellvl` (owner)
- `delplugin` — `delpl`, `hapusplugin`, `removeplugin` (owner)
- `delpluginerror` — `delplugerror`, `delerrorplugin`, `clearpluginerror` (owner)
- `delpremall` — `delpremiumall`, `removepremall` (owner)
- `delvip` — `removevip`, `hapusvip` (owner)
- `detailsewa` — `sewadetail`, `infosewa` (owner)
- `disableplugin` — `dplugin`, `plugindisable`, `offplugin` (owner)
- `dmsg` — `deletemsg`, `delmsg` (owner)
- `dmsg2` — `delmsg2`, `delother2` (owner)
- `editmsg` — `edit`, `editpesan` (owner)
- `enableplugin` — `eplugin`, `pluginenable`, `onplugin` (owner)
- `eval` — `$`, `ev`, `evaluate`, `=>` (owner)
- `eventnotif` — `notif`, `notifuser` (owner)
- `exec` — `js`, `>` (owner)
- `fakemsg1` — `fake1` (owner)
- `fakemsg2` (owner)
- `faketag` — `ftag` (owner)
- `faketyping` — `faketype`, `ftyping` (owner)
- `fixpluginerror` — `fixplugerror`, `fixerrorplugin` (owner)
- `fixstats` — `fixrpg` (owner)
- `ganti-asset` — `gantiasset`, `setasset` (owner)
- `ganti-bot-allmenu.jpg` — `gantiallemenu`, `setbotallmenu` (owner)
- `ganti-bot-demote.jpg` — `gantibotdemote`, `setbotdemote` (owner)
- `ganti-bot-games.jpg` — `gantigames`, `setbotgames` (owner)
- `ganti-bot-goodbye.jpg` — `gantigoodbye`, `setbotgoodbye` (owner)
- `ganti-bot-levelup.jpg` — `gantibotlevelup`, `setbotlevelup` (owner)
- `ganti-bot-otp.jpg` — `gantibototp`, `setbototp` (owner)
- `ganti-bot-promote.jpg` — `gantibotpromote`, `setbotpromote` (owner)
- `ganti-bot-rpg.jpg` — `gantirpg`, `setbotrpg` (owner)
- `ganti-bot-rules.jpg` — `gantirules`, `setbotrules` (owner)
- `ganti-bot-store.jpg` — `gantistore`, `setbotstore` (owner)
- `ganti-bot-v11.jpg` — `gantibotv11`, `setbotv11` (owner)
- `ganti-bot-v7.jpg` — `gantibotv7`, `setbotv7` (owner)
- `ganti-bot-v8.jpg` — `gantibotv8`, `setbotv8` (owner)
- `ganti-bot-v9.jpg` — `gantibotv9`, `setbotv9` (owner)
- `ganti-bot-welcome.jpg` — `gantiwelcome`, `setbotwelcome` (owner)
- `ganti-bot-winner.jpg` — `gantibotwinner`, `setbotwinner` (owner)
- `ganti-bot.jpg` — `gantibot`, `setbot` (owner)
- `ganti-bot.mp3` — `gantibotaudio`, `setbotaudio` (owner)
- `ganti-bot.mp4` — `gantibotvideo`, `setbotvideo` (owner)
- `ganti-bot2.jpg` — `gantibot2`, `setbot2` (owner)
- `ganti-bot3.jpg` — `gantibot3`, `setbot3` (owner)
- `ganti-namabot` — `setnamabot`, `setnamebot` (owner)
- `ganti-namadev` — `setnamadev`, `setnamedev`, `gantideveloper` (owner)
- `ganti-namaowner` — `setnamaowner`, `setnameowner`, `setownername` (owner)
- `ganti-pp-kosong.jpg` — `gantippkosong`, `setppkosong` (owner)
- `ganticode` — `replaceplugin`, `updateplugin`, `gantiplugin` (owner)
- `gantifile` — `replacefile`, `editfile`, `updatefile` (owner)
- `gantiscraper` — `replacescraper`, `updatescraper`, `gantiscrape` (owner)
- `get` — `fetch`, `http`, `request`, `curl` (owner)
- `getfile` — `cat`, `readfile`, `viewfile` (owner)
- `getplugin` — `gp`, `getcode`, `plugincode`, `sourcecode` (owner)
- `gf` (owner)
- `goodbyeall` — `gball`, `globalgoodbye`, `leaveall` (owner)
- `hapusdata` — `resetdata`, `cleardata`, `wipedata` (owner)
- `hapusvocache` — `delvocache`, `clearvocache`, `hapusvo` (owner)
- `ipleak` (owner)
- `jadibotplan` — `setjadibotplan`, `aturjadibot` (owner)
- `join` — `joingrup`, `joingroup`, `gabung` (owner)
- `leave` — `leavegrup`, `leavegroup`, `keluar`, `bye` (owner)
- `listban` — `listbanned`, `banlist` (owner)
- `listgcprem` — `listpremgc`, `gcpremlist`, `daftargcprem` (owner)
- `listjadibotaktif` — `jadibotaktif`, `activejadibots` (owner)
- `listplugincategory` — `lpc`, `plugincategory`, `listcategory` (owner)
- `listvip` — `viplist`, `daftarvip` (owner)
- `mediapoll` — `pollimage`, `polinggambar` (owner)
- `mem` — `memori`, `memusage` (owner)
- `migrasiasset` — `assetkelink`, `asset2link` (owner)
- `notiflimit` — `notifenergi` (owner)
- `onlyadmin` — `selfadmin`, `publicadmin`, `adminonly` (owner)
- `onlygc` — `onlygroup`, `grouponly` (owner)
- `onlypc` — `onlyprivate`, `privateonly` (owner)
- `onlythisgrup` — `onlythisgroup`, `lockgrup`, `lockgroup` (owner)
- `payment` — `pay`
- `pmnotif` — `notifpm` (owner)
- `ptvch` — `ptvchanel`, `ptvstory` (owner)
- `public` — `publicmode` (owner)
- `pv` — `privatemsg`, `sbpr` (owner)
- `q` — `quoted`, `inspect` (owner)
- `reload` — `rl` (owner)
- `renewsewa` — `perpanjangsewa`, `extendsewa` (owner)
- `resetdb` — `cleardb`, `wipedb` (owner)
- `resetlevel` — `resetlvl`, `rstlevel`, `rstlvl` (owner)
- `resetlimitdefault` — `defaultlimitreset` (owner)
- `resetrules` — `resetbotrules` (owner)
- `resetstats` — `resetstat`, `clearstats` (owner)
- `restart` — `reset`, `reboot`, `restartbot` (owner)
- `rstc` — `reactstc`, `unrstc`, `rstcundo`, `hapusrstc`, `delrstc` (owner)
- `run` — `crun`, `runcrm` (owner)
- `sampah` — `clearsampah`, `cleartemp`, `deltemp` (owner)
- `sampahv2` — `sampah2`, `cleartempv2`, `deltempv2` (owner)
- `savedb` — `downloaddb`, `getdb` (owner)
- `schedule` — `sched`, `jadwal`, `timer` (owner)
- `searchplugin` — `splugin`, `findplugin`, `infoplugin` (owner)
- `self` — `selfmode`, `private-mode` (owner)
- `sessionstats` — `sizesession`, `ukuransession`, `cekukuransession` (owner)
- `setallmenu` — `allmenuvariant`, `allmenustyle` (owner)
- `setaudiocase` — `audiocase`, `audiomenustyle` (owner)
- `setbgwelcome` — `bgwelcome`, `changebgwelcome` (owner)
- `setgoodbyetype` — `goodbyetype`, `goodbyevariant`, `goodbyestyle` (owner)
- `setidgcbackup` — `setidgc`, `setgcbackup` (owner)
- `setidgcjadibot` — `setidgcinfobot`, `setgcjadibot`, `setidgcinfo`, `setgcinfojadibot` (owner)
- `setlimitdefault` — `setdefaultlimit`, `limitdefault` (owner)
- `setmenu` — `menuvariant`, `menustyle` (owner)
- `setmenucat` — `menucatvariant`, `menucatstyle` (owner)
- `setnativeflow` — `nativeflow`, `nfcompat` (owner)
- `setreply` — `replyvariant`, `replystyle` (owner)
- `setrules` — `setaturanbot` (owner)
- `setwelcometype` — `welcometype`, `welcomevariant`, `welcomestyle` (owner)
- `sharpmode` — `sharpringan`, `sharplight` (owner)
- `similarity` — `setsimilarity`, `sim` (owner)
- `sistemdaftar` — `regmode`, `wajibdaftar`, `togglereg` (owner)
- `sistemenergi` — `sistemlimit`, `energimode`, `limitmode` (owner)
- `sp2` (owner)
- `srt` — `shufflereplythumb`, `shufflereply` (owner)
- `startschedule` — `startscheduler`, `schedstart`, `resumeschedule` (owner)
- `stopalljadibot` — `stopsemuajadibot`, `killalljadibots` (owner)
- `stopbcpc` — `stopbroadcastpc` (owner)
- `stopdandeletejadibot` — `deletejadibot`, `removejadibot`, `hapusjadibot` (owner)
- `stopschedule` — `stopscheduler`, `schedstop`, `pauseschedule` (owner)
- `swch` — `statuschannel`, `swchannel`, `channelstory`, `toswch` (owner)
- `swgc` — `statusgrup`, `swgroup`, `groupstory`, `toswgc`
- `swgcall` — `statusgrupall`, `swgroupall`, `groupstoryall`, `storyall` (owner)
- `swgcv2` — `statusgrupv2` (owner)
- `swgcv2all` — `statusgrupv2all` (owner)
- `swgcv3` — `statusgrupv3`
- `swgcv3all` — `statusgrupv3all` (owner)
- `swmusik` — `statusmusik`, `swmusic` (owner)
- `systemstats` — `sysstats`, `healthbot`, `cekbersih` (owner)
- `templateplugin` — `tplplugin`, `plugin-template` (owner)
- `testai` — `cekai`, `checkai`
- `unban` — `delban`, `unblock` (owner)
- `upch` — `uploadch`, `uploadsaluran`, `uch` (owner)
- `updatescript` — `updatebot`, `updatesc` (owner)
- `vcall` — `voipcall`, `telpon`, `callvoip` (owner)
- `welcomeall` — `wcall`, `globalwelcome` (owner)

### panel

- `addseller` — `addreseller`, `delseller`, `delreseller`, `listseller`, `listreseller`
- `autodelete` — `autodel`, `checkinactive` (owner)
- `cekjeda` — `jedastatus`, `statusjeda`
- `cpanel` — `panelmenu`, `menupanel`
- `delpanel` — `hapuspanel`, `deletepanel` (owner)
- `installtemabilling` — `installthemabilling`, `temabilling` (owner)
- `installtemaenigma` — `installthemaenigma`, `temaenigma` (owner)
- `installtemanebula` — `installthemanebula`, `temanebula`, `nebulatheme` (owner)
- `installtemastellar` — `installthemastellar`, `temastellar` (owner)
- `jedacreate` — `setjeda`, `paneljeda`, `jedapanel` (owner)
- `mypanel` — `panelku`

### random

- `barandom` — `bluearchive`
- `cecanchina` — `cewekchina`, `cewekcina`
- `cecanindo` — `cewekindo`, `cewekindonesia`
- `cecankorea` — `cewekkorea`, `cewekkor`
- `cecanthai` — `cewekthai`, `cewekthailand`
- `cecanvietnam` — `cewekvietnam`, `cewekvn`
- `lahelu` — `randommeme`
- `meme` — `memes`
- `ppcouple` — `cp`, `ppcp`
- `quotesimage` — `quoteimg`, `quotes-image`, `qimg`

### religi

- `asmaulhusna` — `asmaul`, `husna`, `99names`
- `jadwalsholat` — `prayertime`, `jadwalsolat`, `waktusolat`, `waktusholat`

### rpg

- `acceptmarry` — `terima-marry`, `terimanikah`
- `addstamina` — `stamina`, `addstm`, `stm`
- `adventure` — `adv`, `petualangan`
- `alchemy` — `potion`, `brew`, `ramuan`
- `arena` — `pvp`, `battle`, `fight`
- `bank` — `atm`, `nabung`, `deposit`, `tarik`, `withdraw`
- `beg` — `ngemis`, `minta`
- `berburu` — `huntanimal`, `buru`
- `berladang` — `farm`, `tanam`, `berkebun`
- `blacksmith` — `tempa`, `forge`, `pandai`
- `boss` — `raidboss`, `bigboss`
- `breeding` — `breed`, `kawin`, `petbreed`
- `buykoin` — `belikoin`, `belicoin`, `exptokoin`, `exptocoin`
- `casino` — `judi`, `gamble`
- `cekkorupsi` — `korupsistats`, `statkorupsi`, `riwayatkorupsi`
- `challenge` — `daily`, `dailychallenge`, `tantangan`
- `coinflip` — `flip`, `toss`
- `cook` — `masak`
- `cooking` — `chef`
- `craft` — `buat`, `create`
- `crime` — `curi`
- `dice` — `dadu`, `roll`
- `divorce` — `pisah`
- `duel`
- `enchant` — `upgrade`, `tingkatkan`
- `expedition` — `ekspedisi`, `exp`
- `freelance` — `desain`, `koding`
- `garden` — `kebun`
- `gift` — `kasih`, `hadiah`
- `guild` — `clan`, `team`, `kelompok`
- `heal` — `sembuh`, `recover`
- `hourly` — `jam`, `perjam`
- `hunt` — `hunting`
- `inventory` — `inv`, `tas`, `bag`
- `jualan` — `dagang`, `pedagang`
- `korupsi` — `corrupt`, `suap`
- `kurir` — `antar`, `paket`
- `lelang` — `auction`, `ah`, `market`, `balailelang`
- `leveluprpg` — `lvluprpg`, `rpglevelup`
- `lottery` — `spin`, `undian`
- `maling` — `copet`, `pickpocket`
- `marry` — `nikah`, `wedding`
- `meditation` — `rest`, `istirahat`, `tidur`, `sleep`
- `merchant` — `npc`, `toko`, `tokoku`
- `mining` — `mine`, `tambang`
- `mulung` — `scavenge`, `kumpulsampah`
- `nambalban` — `tambal`, `bengkel`
- `ngamen` — `nyanyi`, `konser`
- `ngojek` — `ojek`, `gojek`, `ojol`
- `nulis` — `author`, `wattpad`
- `nyapu` — `cleaning`, `bersih`
- `parkir` — `kangparkir`, `markir`
- `pet` — `mypet`, `hewanku`, `peliharaan`
- `petshop` — `tokopet`, `buypet`, `belipet`
- `quest` — `misi`, `mission`, `bounty`
- `rejectmarry` — `tolak-marry`, `tolaknikah`
- `rob` — `rampok`, `mug`
- `sellall` — `jualsemua`, `quicksell`
- `shop` — `beli`, `jual`, `store`, `buy`, `sell`
- `steal` — `mencuri`
- `streamer` — `live`, `vtuber`
- `training` — `train`, `latihan`, `workout`
- `transfer` — `kirim`
- `treasure` — `chest`, `peti`, `openbox`
- `use` — `pake`, `makan`
- `weekly` — `mingguan`
- `woodcut` — `chop`, `nebang`, `kayu`
- `work` — `kerja`, `job`

### search

- `android1` — `an1`
- `android1-get` — `an1get`, `an1dl`
- `animeapaini` — `whatanime`, `animesearch`, `sauceanime`, `searchanime`
- `apkmod` — `modapk2`, `apkpremium`
- `apkmod-get` — `apkmodget`, `getapkmod`
- `bingimage` — `imagesearch`, `carigambar`, `bingimg`
- `carigrup` — `searchgrup`, `findgrup`, `grupwa`
- `dafont` — `nerdfont`, `font`
- `film` — `movie`, `nonton`, `lk21`
- `filmget` — `getfilm`, `filmdetail`, `filminfo`
- `google` — `gsearch`, `googlenews`
- `gsmarena` — `gsm`, `phonespec`, `spesifikasi`
- `lirik` — `lyric`, `lyrics`, `liriklagu`
- `mangatoon` — `mtoon`, `mangatoonsearch`, `searchmangatoon`
- `mcpedl` — `mcpe`, `mcpesearch`, `searchmcpe`
- `melolo` — `melolodrama`, `dramamelolo`
- `movieku` — `carifilm`, `carimovie`
- `negara` — `country`, `countryinfo`, `infonegara`
- `nerdfont-ambil` — `dafont-ambil`, `fontambil`
- `npm` — `npmsearch`, `npmjs`, `npmfind`
- `pap` — `papcewe`, `papcowo`, `papfemboy`
- `pddikti` — `dikti`, `carimahasiswa`
- `pin2` — `pinterest2`
- `pins` — `pinterestsearch`
- `pins2` — `pinsearch2`, `pinterestsearch2`
- `pinvid` — `pinvideo`, `pinterestv`, `pinv`
- `pixiv` — `pxiv`, `pixivsearch`, `searchpixiv`
- `play3` — `play3dl`
- `play4` — `playcarousel`, `vplay4`
- `play5` — `ytplay5`
- `play6` — `p6`, `ytplay6`
- `playcall` — `telepon`, `call`
- `playch` — `pch`, `playsaluran`
- `playsoundcloud` — `playsc`
- `playtiktok` — `ttplay`, `tiktokplay`
- `playvid` — `playvideo`, `playmp4`
- `ptvsearch` — `ptvs`
- `samehadaku` — `carianime`
- `searchthatsong` — `sts`, `carilagu`
- `spekhp` — `spek`
- `splaych` — `spch`, `spotifysaluran`, `spoplaych`
- `spotify` — `spotifysearch`, `spsearch`
- `spotplay` — `splay`, `sp`
- `tikgrub` — `tiktokgrub`, `tikgrup`
- `tiktokfoto` — `ttfoto`, `ttphotosearch`, `searchtiktokfoto`
- `tiktoksearch2` — `ttsearch2`, `carittv2`, `searchtiktok2`
- `tiktoksearch3` — `ttsearch3`, `carittv3`, `searchtiktok3`
- `ttsearch` — `tiktoksearch`, `searchtiktok`
- `wikipedia` — `wiki`, `wk`
- `yts` — `ytsearch`, `youtubesearch`

### stalker

- `countrystalk` — `stalknegara`
- `discordstalk` — `dcstalk`, `dsstalk`, `stalkdc`, `stalkdiscord`
- `ffstalk` — `freefireid`, `stalkff`
- `ffstalk2` — `freefireid2`, `stalkff2`, `freefirestalk2`
- `genshinstalk` — `genshin`, `stalkgenshin`, `gi`
- `githubstalk` — `ghstalk`, `stalkgh`
- `igstalk` — `instalookup`, `instalookupai`
- `igstalk2` — `instagramstalk2`, `stalkig2`, `stalkinstagram2`
- `mlbbstalk` — `stalkmlbb`, `mlbbcard`, `mlbbprofile`, `profilml`
- `npmstalk` — `stalknpm`, `npms`
- `pintereststalk` — `pinterestid`, `stalkpinterest`, `stalkpin`
- `robloxplayer` — `robloxsearch`, `searchroblox`, `robloxfind`
- `robloxstalk` — `rblxstalk`, `rbxstalk`, `stalkroblox`, `stalkrbx`
- `stalkml` — `mlstalk`, `ceknickml`, `nickml`
- `tiktokposts` — `ttposts`, `ttpost`, `tiktokpost`, `stalkttposts`
- `tiktokreposts` — `ttreposts`, `ttrepost`, `tiktokrepost`
- `tiktokstalk` — `ttstalk`, `stalktiktok`, `stalktt`
- `wastalk` — `whatsappstalk`, `stalkwa`
- `ytstalk` — `youtubestalk`, `stalkyt`

### sticker

- `albumpack` — `albumtopack`, `apack`
- `attp` — `attp2`, `attp3`
- `audiosticker` — `audiostiker`, `cstiker`, `stikeraudio`, `stickeraudio`, `figurinhasom`, `saudio`
- `brat` — `bratmenu`, `bratimg`, `brattext`, `bratcewek`, `bratvid`, `bratvid2`, `bratgreen`, `bratmika`, `bratvidhd`
- `emojimix` — `mixemoji`, `emix`
- `linesticker` — `linepack`, `line`
- `mixpack` — `emojimixpack`
- `pinpack` — `ppack`, `pinsticker`, `pinsearchpack`
- `rcs` — `reactstiker`, `reactsticker`, `rcs${i + 1}`
- `reverse` — `rev`, `terbalik`
- `saudio2`
- `smeme` — `memesticker`
- `smeme-animated` — `smemevid`
- `spack`
- `stickerpack`
- `stickerreply` — `stcreply`, `sreply`, `replysticker`, `stickerannot`
- `volume` — `vol`, `volumeup`, `volumedown`
- `watermark` — `wm`

### tools

- `a2uidemo` — `uidemo`, `a2ui-demo`
- `afterread`
- `alert2` — `reminder`
- `alultimate` — `purestatus`
- `am-data` — `alightmotion-data`
- `amfind` — `amlink`, `findpreset`, `cariam`, `amsearch`
- `amprem` — `alightpremium`, `am-prem`
- `amprem-login` — `amplogin`, `amlogin`
- `amprem-verif` — `ampverif`, `amverif`
- `amprem2` — `alightpremium2`, `am-prem2`
- `ampremv2` — `am2`, `amprem4`, `alightmotion`
- `ampremv3` — `ampv3`, `amprem3`
- `antide` — `ad`, `recall`
- `baileys` — `infobaileys`, `whatbaileys`, `aboutbaileys`
- `bandingkan-hp` — `bandingkanhp`, `comparehp`
- `botactive` — `aktif`
- `botcalc` — `ccalc`, `calchtml`
- `bypass` — `bypasslink`, `bypassurl`
- `caribug` — `debug`, `findbug`
- `cekidch` — `idch`, `channelid`, `infoch`, `channelinfo`
- `cekidch2` — `idch2`, `channelinfo2`, `infoch2`
- `cekidgc2` — `idgc2`, `groupinfo2`, `infogc2`
- `ceknomor` — `cekwa`, `cekno`, `isnomor`
- `cekplat` — `plat`, `cekplatnomor`, `platnomor`
- `cekpolusi` — `airquality`, `polusi`, `aqi`
- `ceksuhu` — `suhu`
- `cjstoesm` — `cjs2esm`, `cjsconvert`
- `colongsw` — `ambilsw`
- `compressvid` — `cvid`, `compress`
- `converter` — `cvt`
- `crm` — `crm2`, `insp`, `adn`, `relay`, `lastchat` (owner)
- `crypto` — `coin`, `bitcoin`, `btc`, `eth`
- `delpp` — `delprofilebot`, `delppbot`, `hapusppbot` (owner)
- `deploy` — `vercel`
- `emas` — `gold`, `hargaemas`, `antam`
- `emojitoanimasi` — `emoji2sticker`, `emojisticker`, `e2s`
- `emojitoimage` — `emoji2img`, `emojiimg`, `e2i`
- `encfile` — `encrypt`, `enfile`, `encript`
- `esmtocjs` — `esm2cjs`, `esmconvert`
- `fcnew` — `forceclosenew`, `forceclose`
- `getpaste` — `pastebin`, `getpb`
- `getsw` — `getstory`
- `hd2` — `enhance2`, `upscale2`, `aienhancer`
- `hd3` — `enhance3`, `upscale3`, `unblur`
- `hdapi` — `hdcloud`, `hd2cloud`
- `hdvid` — `hdvideo`, `enhancevid`, `hdv`
- `hitungwrmlbb` — `wrml`, `wrmlbb`, `winrate`
- `hostmedia` — `serverhostmedia`, `hostmed`
- `ihsg` — `saham`, `idx`, `bursa`
- `iloveimg` — `ilove`, `iloveupscale`
- `imagepoll` — `pollimg`, `imgpoll`
- `imagepollch` — `pollch`, `imgpollch` (owner)
- `imgtoprompt` — `imagetoprompt`
- `inflasi` — `inflasiindo`, `datainflasi`
- `invoicemaker` — `invoice`, `faktur`, `nota`
- `ipwho` — `iplookup`, `ipinfo`
- `iqc3`
- `izen` — `skiplink`
- `kalkulatormbg` — `kkmbg`
- `keripto` — `yumkripto`
- `kurs` — `currency`
- `latex` — `rumus`
- `lookup` — `dnslookup`, `dns`, `whois`
- `lottie`
- `musikapaini` — `whatmusic`, `shazam`, `recognizemusic`, `mai`
- `nikparser` — `nik`, `ceknik`
- `npmsearch-dl` — `npmdl`, `npmtgz`
- `npmsearch-get` — `npmget`, `getnpm`
- `ocr` — `totext`, `imagetotext`, `readtext`
- `otp` — `nokos`, `sewanom`
- `ownerwelcome` (owner)
- `pairedmedia` — `pmedia`, `sendalbum`
- `phisingataubukan` — `cekphising`, `checkphishing`, `webphishing`
- `piano` — `htmlpiano`, `pianowidget`, `virtualpiano`
- `portofolio` — `porto`, `portfolio`, `investasi`
- `preset2xml` — `presetxml`, `preset5mb`, `amxml`
- `ptv` — `pvideo`, `circlevideo`
- `qwa` — `quotewa`, `fakeqwa`
- `rch` — `frch`, `reactch`, `fakereactch`, `fakerch`
- `remini`
- `remini2`
- `remix` — `loadfrom`, `rebuild`
- `removebg` — `rmbg`, `nobg`, `hapusbg`
- `removebg2` — `rmbg2`, `nobg2`
- `scanslop` — `slopscan`, `cekslop`
- `scraper` — `autoscraper`, `scrapeai`, `genscraper`
- `sendngl`
- `setname` — `setbotnama` (owner)
- `setpp` — `setprofilebot`, `setppbot`, `setfotobot` (owner)
- `shazam2` — `shz`, `shazamcloud`, `kenallagu`
- `smmorder` — `smmbuy`, `ordermm`
- `smmservices` — `smmlist`, `smservices`, `layananmm`
- `smmstatus` — `smmcek`, `ceksmm`, `orderstatus`
- `spamngl`
- `ssweb` — `screenshot`, `ss`, `webss`
- `ssweb-3hasil` — `ssweb3`, `ss3`, `screenshot3`, `screenshotweb3`
- `stalkig` — `iginfo`, `profilig`
- `stikertele` — `spiderman`
- `swhd` — `tovn`, `unwrapdoc`, `doc2media`
- `tempmail` — `tmpmail`, `tmp`, `trashmail`
- `testselect`
- `testselect2`
- `toaudio` — `tomp3`, `videotoaudio`, `extractaudio`
- `tofile` — `totxt`, `txt2file`, `text2file`
- `tourl` — `upload`, `catbox`, `url`
- `transkrip` — `stt`, `speechtotext`, `transcribe`
- `translate` — `tr`, `terjemah`
- `truecaller` — `tc`, `cekidentitas`, `ceknama`
- `ttsanime` — `ttsiko`, `umamusume`, `ttsanime-pick`
- `txt2qr` — `texttoqr`, `qrcreate`
- `typewriter` — `stream`, `streamtext`, `ngetik`
- `videotranscribe` — `video-transcribe`, `transkripvideo`
- `vocalremover` — `vocal`, `removevocal`, `karaoke`, `instrumental`, `novocal`
- `weather2` — `cuaca2`, `forecast`
- `web2apk` — `website2apk`, `webtoapk`
- `yumnf` — `nf`, `netflix`, `nftoken`

### tts

- `ttselon` — `elontts`, `ttselonmusk`
- `ttseminem` — `eminemtts`
- `ttsgoku` — `gokutts`
- `ttsmickey` — `mickeytts`, `ttsmickeymouse`
- `ttsnahida` — `nahidatts`

### user

- `bataldaftar` — `cancelreg`, `canceldaftar`, `regcancel`
- `birthday` — `bday`, `ultah`, `ulangtahun`
- `birthdaylist` — `bdaylist`, `listultah`, `ultahlist`
- `buyenergi` — `belienergi`, `purchaseenergi`, `buyenergy`
- `buyfitur` — `belifitur`, `purchasefeature`, `buyfeature`
- `cekpremgc` — `cekgcprem`, `statuspremgc`, `limitgc`, `energigc`, `cekpremiumgc`
- `daftar` — `register`, `reg`
- `energi` — `myenergi`, `energy`, `limit`
- `koin` — `money`, `cash`, `coins`
- `level` — `lvl`, `ceklevel`
- `levelup` — `lvlup`, `levelnotif`
- `listdaftar` — `listuser`, `registeredusers`, `daftarlist` (owner)
- `profile` — `me`, `profil`, `myprofile`, `my`
- `setbirthday` — `setbday`, `setultah`, `settgl`
- `unreg` — `unregister`, `hapusdaftar`
- `yumprofile` — `yumprofil`, `yumme`, `yumstats`, `yumyp`

### utility

- `frieren` — `frierenmd`, `frierenbot`
- `notifmakan` — `jadwalmakan`, `makanreminder`
- `notiftidur` — `jadwaltidur`, `tidurreminder`, `sleepreminder`
- `yumiela` — `yumielamd`, `yumielabot`, `ymd`
- `yumielavid` — `alayyy`

## 8. Batasan dan yang belum diverifikasi

- Tidak ada akses WhatsApp/Termux asli di lingkungan ini. Alur nyata pairing/QR, pengiriman pesan nyata, dan fitur yang memanggil API eksternal tidak dapat dijalankan.
- Login beberapa API pihak ketiga, kredensial panel/VPS, dan layanan scraper tidak tersedia; fitur tersebut sudah dipastikan gagal lembut, bukan diuji hasil akhirnya.
- Fitur yang membutuhkan dependency native (canvas, sharp, ffmpeg, webpmux, sqlite, ssh2) belum diuji fungsional penuh.
- Menu sumber, aset gambar/font/audio, dan tema visual sumber tidak dibuat ulang; bot memakai menu dan tampilan bot ini.
- Verifikasi yang dijalankan: `npm run check` (1494/1494 file lolos sintaks) dan `npm run smoke` (180 test lulus, 0 gagal).
