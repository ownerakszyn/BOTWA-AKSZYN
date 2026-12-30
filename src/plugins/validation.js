import config from '../../config.js';
import { getSession, setSession, updateSession, clearSession } from '../state.js';
import { toUserMessage, isValidationInputError } from '../errors.js';
import { truncate, userJidOf } from '../helpers.js';

const keyFor = (jid) => `validate:${jid}`;
const validatedKeyFor = (jid, itemId) => `validated:${jid}:${itemId}`;

const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;

export default {
  name: 'validation',
  description: 'Cek ID akun game/e-wallet sebelum order (POST /v1/item/validate).',

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (id === 'validate:cancel') {
      clearSession(keyFor(userJidOf(ctx)));
      await ctx.sendText('Cek ID dibatalkan.');
      return true;
    }

    if (!id.startsWith('validate:')) return false;

    const itemId = id.slice('validate:'.length);
    const row = await findItem(ctx, itemId);
    if (!row) {
      await ctx.sendText('Produk tidak ditemukan atau katalog sudah berubah.');
      return true;
    }

    if (!row.validation?.available) {
      await ctx.sendText('Produk ini tidak mendukung cek ID.');
      return true;
    }

    const req = getValidationLabels(row);
    setSession(keyFor(userJidOf(ctx)), {
      step: 'customer_id',
      itemId: String(row.id),
      customerId: '',
      zoneId: '',
      requiresZone: Boolean(row.validation?.requiresZoneId),
      customerLabel: req.customerLabel,
      zoneLabel: req.zoneLabel
    });

    await ctx.sendButtons({
      title: `🔍 Cek ID — ${truncate(row.displayName, 40)}`,
      body: `Kirim *${req.customerLabel}* terlebih dahulu.\nKetik *batal* untuk membatalkan.`,
      buttons: [{ id: 'validate:cancel', text: '❌ Batal' }]
    });
    return true;
  },

  async onMessage(ctx, { text }) {
    const key = keyFor(userJidOf(ctx));
    const session = getSession(key);
    if (!session) return false;

    const value = text.trim();
    const lower = value.toLowerCase();

    if (CANCEL_TEXT.test(lower)) {
      clearSession(key);
      await ctx.sendText('Cek ID dibatalkan.');
      return true;
    }

    if (['menu', 'start', `${config.bot.prefix}menu`, `${config.bot.prefix}start`, '/menu', '/start'].includes(lower)) {
      clearSession(key);
      return false;
    }

    if (value.startsWith(config.bot.prefix) || value.startsWith('/')) return false;

    if (session.step === 'customer_id') {
      if (!value || value.length > 64 || /\s/.test(value)) {
        await ctx.sendText('ID tidak valid. Kirim ID tanpa spasi, maksimal 64 karakter.');
        return true;
      }
      session.customerId = value;
      updateSession(key, { customerId: value });

      if (session.requiresZone) {
        updateSession(key, { step: 'zone_id' });
        await ctx.sendButtons({
          title: '🔍 Cek ID',
          body: `Sekarang kirim *${session.zoneLabel || 'Zone / Server ID'}*.\nKetik *batal* untuk membatalkan.`,
          buttons: [{ id: 'validate:cancel', text: '❌ Batal' }]
        });
        return true;
      }

      await submitValidation(ctx, key, session);
      return true;
    }

    if (session.step === 'zone_id') {
      if (!/^[A-Za-z0-9._-]{1,20}$/.test(value)) {
        await ctx.sendText('Zone atau Server ID tidak valid. Kirim huruf/angka saja, maksimal 20 karakter.');
        return true;
      }
      session.zoneId = value;
      updateSession(key, { zoneId: value });
      await submitValidation(ctx, key, session);
      return true;
    }

    // Sedang submit: abaikan input teks.
    if (session.step === 'submitting') {
      await ctx.sendText('Sedang memeriksa ID, mohon tunggu...');
      return true;
    }

    return false;
  }
};

async function submitValidation(ctx, key, session) {
  updateSession(key, { step: 'submitting' });

  try {
    const response = await ctx.api.validateAccount({
      itemId: session.itemId,
      customerId: session.customerId,
      zoneId: session.requiresZone ? session.zoneId : undefined
    });

    const data = response.data && typeof response.data === 'object' ? response.data : response;
    const name = data.display_name || data.account_name || data.name || '-';
    const region = data.region ? `${data.region}${data.region_code ? ` (${data.region_code})` : ''}` : '-';

    // Simpan hasil untuk dipakai saat order (prefill target & zone).
    setSession(validatedKeyFor(userJidOf(ctx), session.itemId), {
      itemId: String(session.itemId),
      customerId: session.customerId,
      zoneId: session.zoneId || '',
      result: { name, region, accountName: data.account_name || null }
    });

    clearSession(key);

    await ctx.sendText(
      [
        '✅ *ID ditemukan*',
        '',
        `Nama: *${name}*`,
        `Region: ${region}`,
        `ID: ${session.customerId}${session.zoneId ? ` (${session.zoneId})` : ''}`,
        '',
        'Hasil ini akan dipakai otomatis saat kamu order produk ini.'
      ].join('\n')
    );

    await ctx.sendButtons({
      title: 'Lanjut Order?',
      body: 'Data ID sudah tersimpan untuk produk ini.',
      footer: config.bot.footer.replace('{name}', config.bot.name),
      buttons: [
        { id: `buy:${session.itemId}`, text: '🛒 Lanjut Beli' },
        { id: `validate:${session.itemId}`, text: '🔄 Cek Ulang' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code, status: error.status }, 'Validasi ID gagal');

    if (isValidationInputError(error)) {
      // Akun tidak ditemukan / zone kurang: biarkan user mencoba lagi.
      const needsZone = error.code === 'ZONE_ID_REQUIRED';
      updateSession(key, { step: needsZone ? 'zone_id' : 'customer_id' });
      await ctx.sendText(`${toUserMessage(error)}\n\nKirim ${needsZone ? 'Zone / Server ID' : 'ID'} lagi, atau ketik *batal*.`);
      return;
    }

    clearSession(key);
    await ctx.sendButtons({
      title: 'Cek ID Gagal',
      body: toUserMessage(error),
      buttons: [
        { id: `validate:${session.itemId}`, text: '🔄 Coba Lagi' },
        { id: 'menu:home', text: '🏠 Menu' }
      ]
    });
  }
}

async function findItem(ctx, itemId) {
  try {
    const items = await ctx.api.items();
    return items.find((row) => String(row.id) === String(itemId)) || null;
  } catch (error) {
    ctx.logger?.warn?.({ code: error.code }, 'Gagal memuat katalog untuk validasi');
    return null;
  }
}

function getValidationLabels(row) {
  const fields = Array.isArray(row.validation?.fields) ? row.validation.fields : [];
  const customer = fields.find((field) => ['customer_id', 'user_id', 'target'].includes(String(field.key).toLowerCase()));
  const zone = fields.find((field) => String(field.key).toLowerCase() === 'zone_id');
  return {
    customerLabel: customer?.label || 'User ID / Nomor tujuan',
    zoneLabel: zone?.label || 'Zone / Server ID'
  };
}
