import config from '../../adapters/config.js'
import { generateWAMessage } from '../../compat/vendor/baileys.js'
import * as Z from '../../compat/lib/zanspiw.js'
import sPR from '../../compat/spr.js'

const pluginConfig = {
    name: 'belipanel',
    alias: ['zp', 'zanspiwapi', 'panelapi'],
    category: 'store',
    description: 'Reseller API ZansPiw: saldo, produk, order panel, perpanjang, cek pembayaran',
    usage: '.belipanel <produk|order|saldo|cek|batal|detail|riwayat|renew ...>',
    example: '.belipanel order 3 bot',
    isOwner: true,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 3,
    energi: 0,
    isEnabled: true
}

const POLL_INTERVAL_MS = 10 * 1000
const POLL_MAX_MS = 20 * 60 * 1000
const POLL_MAX_FAILS = 8
const pollers = new Map()

const SUB = {
    saldo: 'saldo', balance: 'saldo',
    produk: 'produk', products: 'produk', list: 'produk',
    voucher: 'voucher', cekvoucher: 'voucher',
    order: 'order', beli: 'order', create: 'order',
    cek: 'cek', status: 'cek', cekbayar: 'cek',
    batal: 'batal', cancel: 'batal',
    detail: 'detail', info: 'detail',
    garansi: 'garansi', warranty: 'garansi',
    riwayat: 'riwayat', orders: 'riwayat', history: 'riwayat',
    server: 'server', cekserver: 'server',
    renew: 'renew', perpanjang: 'renew',
    cekrenew: 'cekrenew', statusrenew: 'cekrenew'
}

// subcommand yang memuat / menampilkan data login.
// Di grup: command langsung dihapus (kalau berisi password) dan semua balasan
// dikirim privat lewat sPR v2 ke pengirim + tag, member lain tidak melihat apa pun.
const PRIVATE_ONLY = new Set(['order', 'cek', 'detail'])
const HAS_CREDENTIAL = new Set(['order'])

const TZ = config.timezone || 'Asia/Makassar'
const rp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID')

function fmtDate(v) {
    if (!v) return ''
    const d = new Date(v)
    if (isNaN(d)) return String(v)
    return d.toLocaleString('id-ID', { timeZone: TZ, hour12: false })
}

function statusLabel(s) {
    const v = String(s || '-')
    if (v.startsWith('completed')) return `✅ ${v}`
    if (v.includes('refund')) return `↩️ ${v}`
    if (v.includes('pending')) return `⏳ ${v}`
    if (['cancel', 'expire', 'fail'].some((x) => v.includes(x))) return `⛔ ${v}`
    return v
}

const LABELS = {
    orderId: 'Order ID', renewalId: 'Renewal ID', status: 'Status', price: 'Harga',
    amount: 'Total bayar', originalPrice: 'Harga awal', discount: 'Diskon', finalPrice: 'Harga akhir',
    createdAt: 'Dibuat', expiresAt: 'Kedaluwarsa', paymentUrl: 'Link bayar', warrantyLink: 'Link garansi',
    remainingBalance: 'Sisa saldo', paymentType: 'Metode', serverId: 'Server ID', serverName: 'Nama server',
    username: 'Username', password: 'Password', email: 'Email', 'product.name': 'Produk', 'product.type': 'Tipe'
}
const MONEY_KEY = /(^|\.)(price|amount|originalPrice|discount|discountAmount|finalPrice|remainingBalance|balance|basePrice|renewPrice)$/
const DATE_KEY = /(At|Date)$/
const HIDDEN_KEY = /(^|\.)(qr_?image|qr_?string)$/i
// field teknis payment gateway yang tidak berguna buat pembeli
const NOISE_KEY = /(^|\.)(fee|fee_?bearer|merchant|merchant_?fee|credited_?amount|payment_?amount|unique_?code|unique_?code_?fee|collision_?offset|total_?deduction|payment_?method|transaction_?id|ref_?no|reference_?id)$/i

// nilai yang enak di-copy sekali tap (ditaruh di dalam monospace)
const COPY_KEY = /(^|\.)(orderId|renewalId|serverId|username|password|email|paymentUrl|warrantyLink|panelUrl|domain|url|link)$/i

// urutan tampil: yang tidak terdaftar ikut di bagian "lainnya" (field baru dari API tetap muncul)
const GROUPS = [
    ['Order', /^(orderId|renewalId|status|product\.|paymentType|type)/],
    ['Akun Panel', /(^|\.)(username|password|email|domain|panelUrl|url|link)$/i],
    ['Server', /(^|\.)(server|memory|disk|cpu|ram)/i],
    ['Tagihan', /(^|\.)(price|amount|originalPrice|discount|discountAmount|finalPrice|remainingBalance|paymentUrl)$/i],
    ['Waktu', /(At|Date)$/]
]

// ratakan objek bersarang jadi baris [label, nilai, key]
function flatRows(obj, prefix = '') {
    const rows = []
    for (const [k, v] of Object.entries(obj || {})) {
        const key = prefix + k
        if (v === null || v === undefined || v === '' || HIDDEN_KEY.test(key) || NOISE_KEY.test(key) || key.startsWith('pakasir')) continue
        if (typeof v === 'object' && !Array.isArray(v)) {
            rows.push(...flatRows(v, key + '.'))
            continue
        }
        let val = Array.isArray(v) ? v.join(', ') : v
        if (key.endsWith('status')) val = statusLabel(val)
        else if (typeof v === 'number' && MONEY_KEY.test(key)) val = rp(v)
        else if (typeof v === 'string' && DATE_KEY.test(key)) val = fmtDate(v)
        else if (COPY_KEY.test(key)) val = `\`${val}\``
        rows.push([LABELS[key] || key, val, key])
    }
    return rows
}

function groupRows(rows) {
    const buckets = new Map(GROUPS.map(([n]) => [n, []]))
    const rest = []
    for (const r of rows) {
        const key = r[2] || ''
        const g = GROUPS.find(([, re]) => re.test(key))
        if (g) buckets.get(g[0]).push(r)
        else rest.push(r)
    }
    const out = []
    for (const [name, list] of buckets) if (list.length) out.push([name, list])
    if (rest.length) out.push(['Lainnya', rest])
    return out
}

// kotak rapi: judul, lalu tiap grup punya sub-judul sendiri
function box(title, rows = []) {
    const clean = rows.filter((r) => r && r[1] !== undefined && r[1] !== null && r[1] !== '')
    const line = ([k, v]) => `┃ ◦ ${k}: ${v}`
    const grouped = clean.some((r) => r[2])
    let body
    if (grouped && clean.length > 5) {
        body = groupRows(clean)
            .map(([name, list]) => `┃ *${name}*\n${list.map(line).join('\n')}`)
            .join('\n┃\n')
    } else {
        body = clean.map(line).join('\n')
    }
    return `╭⬡「 *${title}*\n${body}\n⬡`
}

function chunkText(parts, max = 3500) {
    const out = []
    let cur = ''
    for (const p of parts) {
        if (cur && (cur.length + p.length + 2) > max) {
            out.push(cur)
            cur = ''
        }
        cur += (cur ? '\n\n' : '') + p
    }
    if (cur) out.push(cur)
    return out
}

function menu(prefix = '.', cmd = 'belipanel') {
    const p = (prefix || '.') + cmd
    return (
        `🧩 *BELI PANEL*\n\n` +
        `*Cara beli (3 langkah)*\n` +
        `1. \`${p} produk\` — lihat daftar, ingat nomornya\n` +
        `2. \`${p} order <nomor> <username>\`\n` +
        `3. Scan QRIS, selesai. Data login dikirim otomatis.\n\n` +
        `Contoh: \`${p} order 3 bot\`\n` +
        `Password otomatis dibuatkan kalau tidak diisi. Mau isi sendiri / email / voucher:\n` +
        `\`${p} order 3 bot Pass123 a@gmail.com v:DISKON50\`\n` +
        `🎟 *Voucher:* tambah \`v:KODE\` di akhir order, atau cek dulu: \`${p} voucher KODE 3\`\n` +
        `❌ *Batal:* \`${p} batal\` (otomatis order terakhirmu)\n` +
        `Urutan email, \`v:KODE\`, \`qris\`/\`balance\` bebas. Nama produk juga bisa (\`5gb\`).\n\n` +
        `*Lainnya*\n` +
        `> \`${p} saldo\` — cek saldo\n` +
        `> \`${p} voucher <kode> [produk]\` — cek voucher\n` +
        `> \`${p} cek [orderId]\` — status bayar\n` +
        `> \`${p} batal [orderId]\` — batalkan QRIS\n` +
        `> \`${p} detail [orderId]\` — detail server\n` +
        `> \`${p} riwayat [jumlah]\` — riwayat order\n` +
        `> \`${p} garansi\` — link grup garansi\n` +
        `> \`${p} server <serverId> <panelUrl>\` — cek server\n` +
        `> \`${p} renew <serverId> <panelUrl> [qris|balance]\` — perpanjang\n` +
        `> \`${p} cekrenew <renewalId>\` — status perpanjangan\n\n` +
        `Di grup, command order otomatis dihapus & hasilnya dikirim privat ke kamu.`
    )
}

function formatError(e) {
    let text = `❌ *Panel:* ${e?.message || e}`
    const d = e?.data
    if (d && typeof d === 'object' && d.orderId) {
        text += `\n\nOrder ID: ${d.orderId}${d.status ? `\nStatus: ${statusLabel(d.status)}` : ''}`
    }
    return text
}

async function liveSock(fallback) {
    try {
        const mod = await import('../../compat/connection.js')
        return mod.getSocket?.() || fallback
    } catch {
        return fallback
    }
}

// ---------- pengiriman privat (sPR v2) ----------
// ctx = { chat, sender, priv, targets, tag }
async function buildCtx(m, sock, priv) {
    const targets = [m.sender]
    if (priv) {
        try {
            const s = await liveSock(sock)
            const lid = await s.signalRepository?.lidMapping?.getLIDForPN(m.sender)
            if (lid) targets.push(lid)
        } catch {}
    }
    return {
        chat: m.chat,
        sender: m.sender,
        number: String(m.sender || '').replace(/@.+/g, ''),
        priv,
        targets,
        // tag cuma ada artinya di grup
        tag: !!m.isGroup
    }
}

// kirim teks / gambar. priv=true -> sPR mode include (hanya target yang bisa baca)
async function deliver(ctx, sock, { text, image, caption }) {
    const s = await liveSock(sock)
    const mention = ctx.tag ? [ctx.sender] : []
    const head = ctx.tag ? `@${ctx.number}\n` : ''

    const content = image
        ? { image, caption: head + (caption || ''), mentions: mention }
        : { text: head + (text || ''), mentions: mention }

    if (!ctx.priv) return s.sendMessage(ctx.chat, content)

    const full = await generateWAMessage(ctx.chat, content, {
        userJid: s.authState?.creds?.me?.id,
        upload: s.waUploadToServer
    })
    await sPR(s, ctx.chat, full.message, {
        mode: 'include',
        target: ctx.targets,
        messageId: full.key.id,
        useCachedGroupMetadata: true
    })
    return full
}

async function notify(ctx, text, fallbackSock) {
    try {
        await deliver(ctx, fallbackSock, { text })
    } catch (e) {
        console.error('[belipanel] notify gagal:', e?.message || e)
    }
}

function stopPoll(id) {
    const t = pollers.get(id)
    if (t) clearTimeout(t)
    pollers.delete(id)
}

// pantau pembayaran QRIS di latar belakang; berhenti saat selesai / gagal / kedaluwarsa
function startPoll({ id, kind, ctx, sock, expiresAt }) {
    if (!id || pollers.has(id)) return
    const started = Date.now()
    const exp = expiresAt ? new Date(expiresAt).getTime() : NaN
    const deadline = !isNaN(exp) ? exp + 60 * 1000 : started + POLL_MAX_MS
    let fails = 0

    const schedule = () => {
        const t = setTimeout(tick, POLL_INTERVAL_MS)
        t.unref?.()
        pollers.set(id, t)
    }

    const tick = async () => {
        let d
        try {
            d = kind === 'renew' ? await Z.checkRenewalPayment(id) : await Z.checkPayment(id)
            fails = 0
        } catch (e) {
            fails++
            if (fails >= POLL_MAX_FAILS) {
                stopPoll(id)
                await notify(ctx, `⚠️ Pemantauan *${id}* dihentikan (gagal cek ${POLL_MAX_FAILS}x: ${e.message}).\nCek manual: .belipanel ${kind === 'renew' ? 'cekrenew' : 'cek'} ${id}`, sock)
                return
            }
            return schedule()
        }

        const st = String(d?.status || '')
        if (st.startsWith('completed')) {
            stopPoll(id)
            if (kind === 'renew') {
                await notify(ctx, '✅ ' + box('PERPANJANGAN BERHASIL', flatRows(d)), sock)
            } else {
                await notify(ctx, '✅ ' + box('PEMBAYARAN DITERIMA', flatRows(d)), sock)
                try {
                    const det = await Z.getOrderDetail(id)
                    await notify(ctx, box('DETAIL SERVER', flatRows(det)), sock)
                } catch (e) {
                    await notify(ctx, `⚠️ Bayar sukses tapi detail belum bisa diambil: ${e.message}\nCoba: .belipanel detail ${id}`, sock)
                }
            }
            return
        }
        if (['cancel', 'expire', 'fail', 'refund'].some((x) => st.includes(x))) {
            stopPoll(id)
            await notify(ctx, box('PEMBAYARAN TIDAK BERHASIL', flatRows(d)), sock)
            return
        }
        if (Date.now() > deadline) {
            stopPoll(id)
            await notify(ctx, `⌛ Pemantauan *${id}* selesai (waktu habis, status terakhir: ${statusLabel(st)}).\nCek manual: .belipanel ${kind === 'renew' ? 'cekrenew' : 'cek'} ${id}`, sock)
            return
        }
        schedule()
    }

    pollers.set(id, null)
    schedule()
}

// hanya field yang dibutuhkan pembeli; sisanya (teknis gateway) disembunyikan
const QRIS_KEYS = ['orderId', 'renewalId', 'product.name', 'originalPrice', 'discount', 'discountAmount', 'voucherCode', 'amount', 'expiresAt', 'paymentUrl']

function qrisRows(d, extra = []) {
    const all = flatRows(d)
    const pick = (k) => all.find((r) => r[2] === k)
    const rows = []
    for (const k of QRIS_KEYS) {
        const r = pick(k)
        if (!r) continue
        if ((k === 'discount' || k === 'discountAmount') && !Number(String(d[k] ?? d.discount ?? 0))) continue
        rows.push(r)
    }
    return [...extra, ...rows]
}

async function sendQris(o, title, d, { extra = [], cancelCmd = '' } = {}) {
    const caption =
        box(title, qrisRows(d, extra)) +
        `\n\n⏳ Scan QRIS di atas, status dicek otomatis tiap ${POLL_INTERVAL_MS / 1000} detik.` +
        (cancelCmd ? `\n❌ Batal: \`${cancelCmd}\`` : '')
    const buf = Z.qrBuffer(d.qrImage || d.qr_image)
    if (buf) return o.image(buf, caption)
    return o.text(caption)
}

async function sendOrderDetail(o, orderId) {
    const det = await Z.getOrderDetail(orderId)
    return o.text(box('DETAIL SERVER', flatRows(det)))
}

// satu pesan saja: dikelompokkan per tipe, 2 baris per produk, nomor tetap berurutan global
function productText(list, m) {
    const gb = (mb) => {
        const n = Number(mb) || 0
        return n >= 1024 ? `${+(n / 1024).toFixed(1)}GB` : `${n}MB`
    }
    const byType = new Map()
    list.forEach((p, i) => {
        const t = String(p.type || 'lainnya').toUpperCase()
        if (!byType.has(t)) byType.set(t, [])
        byType.get(t).push([p, i + 1])
    })
    const cmd = `${m.prefix}${m.command}`
    const sections = [...byType].map(([type, items]) => {
        const rows = items.map(([p, n]) => {
            const renew = p.renewPrice != null && p.renewPrice !== p.price ? ` · perpanjang ${rp(p.renewPrice)}` : ''
            const note = p.note ? ` · ${p.note}` : ''
            return (
                `*${n}.* ${p.name} — ${rp(p.price)} ${p.available === false ? '❌ habis' : '✅'}\n` +
                `    ${gb(p.memory)} RAM · ${gb(p.disk)} Disk · CPU ${p.cpu}%${renew}${note}`
            )
        })
        return `*${type}*\n${rows.join('\n')}`
    })
    return (
        `📦 *DAFTAR PRODUK*\n` +
        `Beli: \`${cmd} order <nomor> <username>\`\n` +
        `Contoh: \`${cmd} order 3 bot\`\n\n` +
        sections.join('\n\n')
    )
}

// ---------- bantuan order cepat ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const lastEmail = new Map() // sender -> email terakhir yang dipakai
const lastOrder = new Map() // sender -> orderId terakhir (untuk batal/cek tanpa ID)
let productCache = { at: 0, list: [] }

async function getProductsCached() {
    if (Date.now() - productCache.at < 60 * 1000 && productCache.list.length) return productCache.list
    const list = await Z.getProducts()
    productCache = { at: Date.now(), list }
    return list
}

const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')

// cocokkan produk dari nomor urut, ID persis, atau potongan nama/ID ("5gb", "private5")
async function resolveProduct(query, cmd) {
    const list = await getProductsCached()
    if (!list.length) throw new Error('Belum ada produk.')

    const q = String(query || '').trim()
    if (/^\d+$/.test(q) && Number(q) >= 1 && Number(q) <= list.length) return list[Number(q) - 1]

    const exact = list.find((p) => String(p.productId).toLowerCase() === q.toLowerCase())
    if (exact) return exact

    const nq = norm(q)
    let hits = list.filter((p) => norm(p.productId) === nq || norm(p.name) === nq)
    if (!hits.length) hits = list.filter((p) => norm(p.productId).includes(nq) || norm(p.name).includes(nq))
    const avail = hits.filter((p) => p.available !== false)
    if (avail.length) hits = avail

    if (hits.length === 1) return hits[0]
    if (!hits.length) throw new Error(`Produk "${q}" tidak ketemu. Lihat nomor di *.${cmd} produk*`)
    const opts = hits.slice(0, 6).map((p) => `${list.indexOf(p) + 1}. ${p.name} (${rp(p.price)})`).join('\n')
    throw new Error(`"${q}" cocok ke beberapa produk, pakai nomornya:\n${opts}`)
}

function randomPass(len = 10) {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let out = ''
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)]
    return out
}

// urutan bebas: email, qris/balance, v:KODE dikenali otomatis; sisanya posisi (produk, username, password)
function parseOrderArgs(args) {
    let email, type = 'qris', voucher
    const pos = []
    for (const t of args) {
        const l = String(t).toLowerCase()
        if (EMAIL_RE.test(t)) email = t
        else if (l === 'qris') type = 'qris'
        else if (l === 'balance' || l === 'saldo') type = 'balance'
        else if (/^v(oucher)?[:=]./i.test(t)) voucher = t.replace(/^v(oucher)?[:=]/i, '')
        else pos.push(t)
    }
    const [product, username, password, ...extra] = pos
    // format lama: <produk> <user> <pass> <email> <voucher> -> token ke-4 non-email = voucher
    if (!voucher && extra.length) voucher = extra[0]
    return { product, username, password, email, type, voucher }
}

function parseType(tokens) {
    let type = 'qris'
    const rest = []
    for (const t of tokens) {
        const l = String(t).toLowerCase()
        if (l === 'qris') type = 'qris'
        else if (l === 'balance' || l === 'saldo') type = 'balance'
        else rest.push(t)
    }
    return { type, rest }
}

const actions = {
    async saldo(m, sock, args, o) {
        const d = await Z.getBalance()
        const margin = d.marginType === 'flat' ? rp(d.marginAmount) : `${d.marginAmount}%`
        return o.text(box('SALDO ZANSPIW', [
            ['Username', d.username],
            ['Saldo', d.formattedBalance || rp(d.balance)],
            ['Margin', `${margin} (${d.marginType})`],
            ['Developer ID', d.developerId]
        ]))
    },

    async produk(m, sock, args, o) {
        const list = await getProductsCached()
        if (!list.length) return o.text('📦 Belum ada produk.')
        return o.text(productText(list, m))
    },

    async voucher(m, sock, args, o, ctx) {
        const [code, productQuery] = args
        if (!code) return o.text(`Format: ${m.prefix}${m.command} voucher <kode> [nomor produk]\nContoh: ${m.prefix}${m.command} voucher DISKON50 3`)
        const prod = productQuery ? await resolveProduct(productQuery, m.command) : null
        const r = await Z.checkVoucher(code, prod?.productId)
        if (!r.valid) {
            return o.text(box('VOUCHER TIDAK VALID', [['Kode', code], ['Pesan', r.message]]))
        }
        const d = r.data || {}
        return o.text(box('VOUCHER VALID', [
            ['Kode', d.code || code],
            ['Produk', prod?.name],
            ['Tipe', d.type],
            ['Diskon', d.discountFormatted || d.discount],
            ['Sisa pakai', d.maxUsage != null ? `${d.remainingUsage}/${d.maxUsage}` : ''],
            ['Harga awal', d.originalPrice != null ? rp(d.originalPrice) : ''],
            ['Potongan', d.discountAmount != null ? rp(d.discountAmount) : ''],
            ['Harga akhir', d.finalPrice != null ? rp(d.finalPrice) : '']
        ]) + (prod ? `\n\nPakai: \`${m.prefix}${m.command} order ${productQuery} <username> v:${d.code || code}\`` : ''))
    },

    async order(m, sock, args, o, ctx) {
        const a = parseOrderArgs(args)
        if (!a.product || !a.username) {
            const list = await getProductsCached()
            return o.text(`Pilih nomor produk lalu isi username:\n\n` + productText(list, m))
        }

        const prod = await resolveProduct(a.product, m.command)
        if (prod.available === false) throw new Error(`Produk *${prod.name}* sedang habis.`)

        const email = a.email || lastEmail.get(m.sender) || config.zanspiw?.defaultEmail
        if (!email) {
            throw new Error(`Email belum ada. Sertakan sekali saja, nanti diingat:\n${m.prefix}${m.command} order ${a.product} ${a.username} email@gmail.com`)
        }
        lastEmail.set(m.sender, email)

        const generated = !a.password
        const password = a.password || randomPass()

        const d = await Z.createOrder({
            productId: prod.productId,
            username: a.username,
            password,
            email,
            voucherCode: a.voucher,
            type: a.type
        })

        // ringkasan akun dulu (termasuk password hasil generate) supaya tidak kelewat
        await o.text(box('ORDER DIBUAT', [
            ['Produk', `${prod.name} (${rp(prod.price)})`],
            ['Username', `\`${a.username}\``],
            ['Password', `\`${password}\`${generated ? ' _(otomatis)_' : ''}`],
            ['Email', `\`${email}\``],
            ['Voucher', a.voucher],
            ['Metode', a.type === 'balance' ? 'Saldo' : 'QRIS']
        ]))

        if (a.type === 'balance') {
            await o.text(box('ORDER SALDO BERHASIL', flatRows(d)))
            if (d.orderId) {
                try { await sendOrderDetail(o, d.orderId) } catch {}
            }
            return
        }
        if (d.orderId) lastOrder.set(m.sender, d.orderId)
        await sendQris(o, 'TAGIHAN QRIS', d, {
            extra: [['Produk', prod.name], ...(a.voucher ? [['Voucher', a.voucher]] : [])],
            cancelCmd: `${m.prefix}${m.command} batal`
        })
        startPoll({ id: d.orderId, kind: 'order', ctx, sock })
    },

    async cek(m, sock, args, o, ctx) {
        const id = args[0] || lastOrder.get(m.sender)
        if (!id) return o.text(`Format: ${m.prefix}${m.command} cek <orderId>`)
        const d = await Z.checkPayment(id)
        await o.text(box('STATUS PEMBAYARAN', flatRows(d)))
        if (String(d.status).startsWith('completed')) {
            stopPoll(id)
            try { await sendOrderDetail(o, id) } catch {}
        }
    },

    async batal(m, sock, args, o, ctx) {
        const id = args[0] || lastOrder.get(m.sender)
        if (!id) return o.text(`Format: ${m.prefix}${m.command} batal <orderId>`)
        const d = await Z.cancelOrder(id)
        stopPoll(id)
        return o.text(box('ORDER DIBATALKAN', [
            ['Order ID', d.orderId || id],
            ['Status', statusLabel(d.status)],
            ['Pesan', d.message]
        ]))
    },

    async detail(m, sock, args, o, ctx) {
        const id = args[0] || lastOrder.get(m.sender)
        if (!id) return o.text(`Format: ${m.prefix}${m.command} detail <orderId>`)
        return sendOrderDetail(o, id)
    },

    async garansi(m, sock, args, o) {
        const d = await Z.getWarrantyLink()
        return o.text(box('LINK GARANSI', [['Link', d.warrantyLink]]))
    },

    async riwayat(m, sock, args, o, ctx) {
        const n = Math.min(Math.max(parseInt(args[0], 10) || 10, 1), 30)
        const list = (await Z.getOrders())
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
            .slice(0, n)
        if (!list.length) return o.text('🧾 Belum ada riwayat order.')
        const parts = list.map((o, i) =>
            `${i + 1}. \`${o.orderId}\`\n` +
            `   ${o.product?.name || '-'} (${o.product?.type || '-'}) · ${rp(o.price)}\n` +
            `   ${statusLabel(o.status)}${o.serverDetails?.serverId ? ` · server #${o.serverDetails.serverId}` : ''}\n` +
            `   ${o.username || '-'} · ${fmtDate(o.createdAt)}`
        )
        parts[0] = `🧾 *RIWAYAT ORDER* (${list.length} terbaru)\n\n` + parts[0]
        for (const c of chunkText(parts)) await o.text(c)
    },

    async server(m, sock, args, o, ctx) {
        const [serverId, panelUrl] = args
        if (!serverId || !panelUrl) return o.text(`Format: ${m.prefix}${m.command} server <serverId> <panelUrl>`)
        const d = await Z.checkServer(serverId, panelUrl)
        return o.text(box('INFO SERVER', flatRows(d.mapped || d)))
    },

    async renew(m, sock, args, o, ctx) {
        const [serverId, panelUrl, ...tail] = args
        if (!serverId || !panelUrl) {
            return o.text(`Format: ${m.prefix}${m.command} renew <serverId> <panelUrl> [qris|balance]`)
        }
        const { type } = parseType(tail)
        const d = await Z.createRenewal({ serverId, panelUrl, type })

        if (type === 'balance' || String(d.status).startsWith('completed')) {
            return o.text(box('PERPANJANGAN SALDO', flatRows(d)))
        }
        await sendQris(o, 'TAGIHAN PERPANJANGAN', d)
        startPoll({ id: d.renewalId, kind: 'renew', ctx, sock, expiresAt: d.expiresAt })
    },

    async cekrenew(m, sock, args, o, ctx) {
        const id = args[0]
        if (!id) return o.text(`Format: ${m.prefix}${m.command} cekrenew <renewalId>`)
        const d = await Z.checkRenewalPayment(id)
        if (String(d.status).startsWith('completed')) stopPoll(id)
        return o.text(box('STATUS PERPANJANGAN', flatRows(d)))
    }
}

async function handler(m, { sock }) {
    const raw = (m.args?.[0] || '').toLowerCase()
    if (!raw) return m.reply(menu(m.prefix, m.command))

    const sub = SUB[raw]
    if (!sub) return m.reply(`❌ Sub-perintah *${raw}* tidak dikenal.\n\n` + menu(m.prefix, m.command))

    // di grup, sub-perintah yang menyentuh data login dikirim privat
    const priv = !!m.isGroup && PRIVATE_ONLY.has(sub)
    const ctx = await buildCtx(m, sock, priv)

    // data login sudah terkirim di command -> hapus secepatnya, sebelum request API
    let deleted = false
    if (priv && HAS_CREDENTIAL.has(sub)) {
        try {
            const s = await liveSock(sock)
            await s.sendMessage(m.chat, { delete: m.key })
            deleted = true
        } catch (e) {
            console.error('[belipanel] gagal hapus command:', e?.message || e)
        }
    }

    // pembungkus output: privat+tag di grup, biasa di chat pribadi / sub-perintah lain
    const o = priv
        ? {
              text: (t) => deliver(ctx, sock, { text: t }),
              image: (img, caption) => deliver(ctx, sock, { image: img, caption })
          }
        : {
              text: (t) => m.reply(t),
              image: (img, caption) => m.replyImage(img, caption)
          }

    if (!deleted) await m.react('🕐')
    try {
        await actions[sub](m, sock, (m.args || []).slice(1), o, ctx)
        if (!deleted) await m.react('✅')
    } catch (e) {
        if (!deleted) await m.react('❌')
        await o.text(formatError(e))
    }
}

export { pluginConfig as config, handler }