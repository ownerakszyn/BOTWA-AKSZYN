/**
 * Contoh plugin baru.
 *
 * Cara menambah fitur:
 * 1. Salin file ini ke src/plugins/nama-fitur.js.
 * 2. Ubah `name`, `description`, dan handler.
 * 3. Tambahkan flag di config.js -> features jika ingin bisa diaktifkan/dinonaktifkan.
 * 4. Plugin otomatis dimuat oleh pluginLoader.
 */
export default {
  name: 'example',
  description: 'Contoh plugin perintah dan tombol.',

  async init(ctx) {
    // Dipanggil sekali setelah plugin dimuat.
    ctx.logger?.info?.('Plugin example siap.');
  },

  async onMessage(ctx, { text }) {
    if (text.toLowerCase() === '!halo') {
      await ctx.sendText('Halo dari plugin contoh!');
      return true;
    }
    return false;
  },

  async onButton(ctx, interaction) {
    if (interaction.id !== 'example:hello') return false;
    await ctx.sendText('Tombol contoh ditekan.');
    return true;
  }
};
