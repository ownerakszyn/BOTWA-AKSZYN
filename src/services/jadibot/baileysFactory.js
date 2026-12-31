/**
 * Socket instance jadibot (Baileys). Dipisah agar manager bisa diuji dengan socket tiruan.
 * Kontrak adapter: { sendMessage, requestPairingCode, close, on(event, handler) }
 * Event: 'qr' (string), 'open', 'close' ({ statusCode, error }), 'message' (satu pesan).
 */
import {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
  makeWASocket,
  useMultiFileAuthState
} from 'baileys';

export async function createBaileysSocket({ number, sessionDir, logger }) {
  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  let version;
  try {
    const result = await fetchLatestWaWebVersion();
    if (result?.version?.length === 3) version = result.version;
  } catch {
    // Pakai versi bawaan Baileys.
  }

  const socket = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    logger,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: true
  });

  const handlers = {};
  const emit = (event, payload) => {
    for (const handler of handlers[event] || []) {
      try {
        handler(payload);
      } catch (error) {
        logger?.error?.({ number, event, error: error.message }, 'jadibot: handler socket error');
      }
    }
  };

  socket.ev.on('creds.update', saveCreds);
  socket.ev.on('connection.update', ({ qr, connection, lastDisconnect }) => {
    if (qr) emit('qr', qr);
    if (connection === 'open') emit('open');
    if (connection === 'close') {
      const error = lastDisconnect?.error;
      const statusCode = error?.output?.statusCode;
      emit('close', {
        statusCode,
        loggedOut: statusCode === DisconnectReason.loggedOut,
        detail: error?.data?.attrs || error?.data?.content || error?.data,
        error
      });
    }
  });
  socket.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const message of messages || []) emit('message', message);
  });
  socket.ev.on('group-participants.update', (event) => emit('group-participants', event));

  return {
    sendMessage: (jid, content, options) => socket.sendMessage(jid, content, options),
    requestPairingCode: (phone, code) => socket.requestPairingCode(phone, code),
    isRegistered: () => Boolean(state.creds?.registered),
    async close() {
      try {
        socket.ev.removeAllListeners('connection.update');
        socket.ev.removeAllListeners('messages.upsert');
        socket.ev.removeAllListeners('group-participants.update');
        socket.ev.removeAllListeners('creds.update');
      } catch {
        // Abaikan.
      }
      try {
        await socket.end?.(undefined);
      } catch {
        // Abaikan.
      }
      try {
        socket.ws?.close?.();
      } catch {
        // Abaikan.
      }
    },
    on(event, handler) {
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(handler);
    }
  };
}
