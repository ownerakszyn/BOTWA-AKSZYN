const SECRET_KEY = process.env.MIGRASI_SECRET_KEY || 'bot-migrasi';

function encrypt(plain) {
  const text = String(plain ?? '');
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    out += String.fromCharCode(text.charCodeAt(i) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length));
  }
  return Buffer.from(out, 'binary').toString('base64');
}
function decrypt(cipher) {
  try {
    const text = Buffer.from(String(cipher ?? ''), 'base64').toString('binary');
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
      out += String.fromCharCode(text.charCodeAt(i) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length));
    }
    return out;
  } catch {
    return '';
  }
}
const enc = encrypt;
const dec = decrypt;
function hashSecret(value) {
  return Buffer.from(String(value ?? '')).toString('base64');
}
function saveSecretToEnv() {
  throw new Error('Menyimpan secret ke .env belum didukung');
}

export { encrypt, decrypt, enc, dec, hashSecret, saveSecretToEnv };
export default { encrypt, decrypt, enc, dec, hashSecret, saveSecretToEnv };
