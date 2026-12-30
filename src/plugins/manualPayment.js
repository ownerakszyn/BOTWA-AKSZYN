import config from '../../config.js';
import { getSession } from '../state.js';
import { isOwner, userJidOf } from '../helpers.js';
import { orderKey } from '../services/paymentService.js';
import {
  approveManualOrder,
  rejectManualOrder,
  submitProof
} from '../services/manualOrderService.js';

const CANCEL_TEXT = /^(batal|cancel|batalkan)$/i;

export default {
  name: 'manualPayment',
  description: 'Pembayaran manual: terima bukti transfer dan approval owner (Approve/Reject).',

  async onMessage(ctx, { text, message }) {
    const key = orderKey(userJidOf(ctx));
    const order = getSession(key);
    if (!order || order.step !== 'manual_waiting_payment') return false;

    const trimmed = String(text || '').trim();
    const lower = trimmed.toLowerCase();

    // Batal dan menu ditangani plugin store/menu.
    if (CANCEL_TEXT.test(lower)) return false;
    if (trimmed.startsWith(config.bot.prefix) || trimmed.startsWith('/')) return false;

    const hasImage = Boolean(message?.message?.imageMessage || message?.message?.documentMessage);
    if (!hasImage && config.payment.manual.requirePaymentProof) {
      await ctx.sendText('Kirim screenshot/foto bukti transfer ke chat ini. Ketik *batal* untuk membatalkan.');
      return true;
    }

    await submitProof(ctx, order, message, trimmed);
    return true;
  },

  async onButton(ctx, interaction) {
    const id = interaction.id;

    if (!id.startsWith('admin:approve:') && !id.startsWith('admin:reject:')) return false;

    if (!isOwner(ctx)) {
      await ctx.sendText('🛠️ Aksi ini khusus owner/admin.');
      return true;
    }

    if (id.startsWith('admin:approve:')) {
      const refId = id.slice('admin:approve:'.length);
      await approveManualOrder(ctx, refId);
      return true;
    }

    const refId = id.slice('admin:reject:'.length);
    await rejectManualOrder(ctx, refId);
    return true;
  }
};
