import * as baileys from 'baileys';

class VoipClientFallback {
  constructor() {
    throw new Error('Fitur panggilan VoIP belum tersedia di bot ini.');
  }
}
const VoipClient = baileys.VoipClient || VoipClientFallback;

const defaultExport = baileys.default || baileys;
export * from 'baileys';
export { VoipClient };
export default defaultExport;
