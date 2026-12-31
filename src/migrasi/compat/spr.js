function unavailable() {
  throw new Error('Fitur relay pesan massal belum tersedia di bot ini.');
}
const sendBatchPrivateRelayUnified = unavailable;
const sendBatchPrivateRelay = unavailable;
const sendBatchPrivate = unavailable;
const sPR = unavailable;
const sBpr = unavailable;
const sBprv2 = unavailable;

export { sendBatchPrivateRelayUnified, sendBatchPrivateRelay, sendBatchPrivate, sPR, sBpr, sBprv2 };
export default sendBatchPrivateRelayUnified;
