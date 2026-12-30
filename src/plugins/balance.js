import { formatRupiah, isOwner } from '../helpers.js';
import { toUserMessage } from '../errors.js';

export default {
  name: 'balance',
  description: 'Cek saldo reseller.',

  async onMessage(ctx, { text }) {
    const command = text.trim().toLowerCase();
    const prefix = ctx.config.bot.prefix;
    if ([`${prefix}saldo`, '/saldo', 'saldo', `${prefix}balance`].includes(command)) {
      await this.showBalance(ctx);
      return true;
    }
    return false;
  },

  async onButton(ctx, interaction) {
    if (interaction.id === 'menu:balance' || interaction.id === 'balance:refresh') {
      await this.showBalance(ctx);
      return true;
    }
    return false;
  },

  async showBalance(ctx) {
    if (ctx.config.balance.ownerOnly && !isOwner(ctx)) {
      await ctx.sendText('💰 Saldo hanya bisa dilihat admin.');
      return;
    }

    try {
      const response = await ctx.api.balance();
      const balance = response.data?.balance ?? response.balance ?? response.data?.amount;
      await ctx.sendText(`💰 *Saldo Reseller*\n\n${formatRupiah(balance)}`);
    } catch (error) {
      ctx.logger?.warn?.(
        { code: error.code, status: error.status, apiMessage: error.message, apiResponse: error.data },
        'Gagal cek saldo'
      );
      await ctx.sendText(`Gagal cek saldo: ${toUserMessage(error)}`);
    }
  }
};
