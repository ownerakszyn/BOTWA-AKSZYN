// Digabung ke plugins/tools/rvo.js (alias: openvo). File ini sengaja dinonaktifkan
// agar tidak ada dua plugin dengan nama "rvo" yang saling bentrok.
const pluginConfig = {
    name: 'openvo-legacy',
    alias: [],
    category: 'group',
    description: 'Digabung ke .rvo',
    usage: '.rvo',
    example: '.rvo',
    isOwner: false,
    isPremium: false,
    isGroup: false,
    isPrivate: false,
    cooldown: 5,
    energi: 0,
    isEnabled: false
}

async function handler() {}

export { pluginConfig as config, handler }
