import {
  getRandomItem,
  loadData,
  createSession,
  getSession,
  endSession,
  checkAnswerAdvanced,
  getHint,
  hasActiveSession,
  setSessionTimer,
  getRemainingTime,
  formatRemainingTime,
  isSurrender,
  isReplyToGame,
  getRandomReward,
  getProgressiveHint
} from './game-data.js';
import { getDatabase } from './database.js';
import { addExpWithLevelCheck } from './level.js';
import { sendGamePreview, checkFastAnswer } from './context.js';

class Games {
  constructor() {
    this.registry = new Map();
  }

  register(gameType, cfg = {}) {
    const defaults = {
      mode: 'qa',
      dataFile: `${gameType}.json`,
      questionField: 'soal',
      answerField: 'jawaban',
      emoji: '🎮',
      title: String(gameType || 'game').toUpperCase(),
      description: `Game ${gameType}`,
      timeout: 60000,
      cooldown: 5,
      hasImage: false,
      imageField: 'img',
      alias: [],
      hintCount: 2,
      turnTimeout: 30000,
      minWordLength: 3,
      allowConsecutiveSamePlayer: false,
      rewardDivisor: 4
    };
    this.registry.set(gameType, { ...defaults, ...cfg, gameType });
  }

  get(gameType) {
    return this.registry.get(gameType) || null;
  }

  _question(fileName) {
    const data = loadData(fileName);
    const list = Array.isArray(data) ? data : data?.data || [];
    if (!list.length) return null;
    return getRandomItem(fileName);
  }

  createHandler(gameType) {
    const cfg = this.registry.get(gameType) || this.register(gameType, {});
    const config = this.registry.get(gameType);

    const handler = async (m, { sock } = {}) => {
      const activeSock = sock || m.sock;
      const chatId = m.chat;
      if (hasActiveSession(chatId)) {
        const session = getSession(chatId);
        if (session?.gameType === gameType) {
          const remaining = getRemainingTime(chatId);
          const answer = session.question?.[config.answerField] || '';
          const questionText = config.questionField ? session.question?.[config.questionField] || '' : '';
          const text = [
            '⚠️ Masih ada game yang berjalan. Jawab dulu pertanyaannya.',
            questionText,
            `💡 Hint: ${getHint(answer, config.hintCount)}`,
            `⏱️ Sisa: ${formatRemainingTime(remaining)}`,
            'Ketik "nyerah" untuk menyerah.'
          ]
            .filter(Boolean)
            .join('\n');
          await m.reply(text);
          return;
        }
      }
      const question = this._question(config.dataFile);
      if (!question) {
        await m.reply('❌ Data game tidak tersedia.');
        return;
      }
      const answer = question?.[config.answerField];
      const questionText = config.questionField ? question?.[config.questionField] || '' : '';
      let sent;
      const text = [
        `${config.emoji} *${config.title}*`,
        questionText,
        `💡 Hint: ${getHint(answer, config.hintCount)}`,
        `⏱️ Waktu: ${Math.round(config.timeout / 1000)} detik`,
        '🎁 Hadiah: Limit, Koin, EXP (random)',
        'Jawab langsung atau ketik "nyerah".'
      ]
        .filter(Boolean)
        .join('\n\n');
      try {
        sent = await sendGamePreview(activeSock, chatId, text, `${config.emoji} ${config.title}`, 'Jawab pertanyaan!', {
          quoted: m
        });
      } catch {
        sent = await m.reply(text);
      }
      createSession(chatId, gameType, question, sent?.key || null, config.timeout);
      setSessionTimer(chatId, async () => {
        await m.reply(`⏱️ Waktu habis!\nJawaban: *${answer}*`).catch(() => {});
      });
    };

    const answerHandler = async (m, sock) => {
      const chatId = m.chat;
      const session = getSession(chatId);
      if (!session || session.gameType !== gameType) return false;
      const userAnswer = String(m.body || '').trim();
      if (!userAnswer || userAnswer.startsWith('.')) return false;
      if (isSurrender(userAnswer)) {
        endSession(chatId);
        await m.reply(`🏳️ Menyerah!\nJawaban: *${session.question?.[config.answerField] || ''}*`, {
          mentions: m.sender ? [m.sender] : undefined
        });
        return true;
      }
      if (!isReplyToGame(m, session)) return false;
      session.attempts = (session.attempts || 0) + 1;
      const answer = session.question?.[config.answerField];
      const result = checkAnswerAdvanced(answer, userAnswer);
      if (result.status === 'correct') {
        endSession(chatId);
        const db = getDatabase();
        const user = db.getUser(m.sender) || db.setUser(m.sender, {});
        let limit = 0;
        let koin = 0;
        let exp = 0;
        if (config.rewards === false || config.rewards === null) {
          // tanpa hadiah
        } else if (config.rewards) {
          limit = config.rewards.limit || config.rewards.energi || 0;
          koin = config.rewards.koin || config.rewards.balance || 0;
          exp = config.rewards.exp || 0;
        } else {
          const reward = getRandomReward();
          limit = reward.limit;
          koin = reward.koin;
          exp = reward.exp;
        }
        const fast = checkFastAnswer(session);
        if (fast?.isFast && config.rewards !== false && config.rewards !== null) {
          limit += fast.bonus?.limit || 0;
          koin += fast.bonus?.koin || 0;
          exp += fast.bonus?.exp || 0;
        }
        if (limit > 0) db.updateEnergi(m.sender, limit);
        if (koin > 0) db.updateKoin(m.sender, koin);
        if (exp > 0) await addExpWithLevelCheck(m.sock || sock, m, db, user, exp);
        db.save();
        const rewardParts = [];
        if (limit > 0) rewardParts.push(`+${limit} Limit`);
        if (koin > 0) rewardParts.push(`+${koin} Koin`);
        if (exp > 0) rewardParts.push(`+${exp} EXP`);
        await m.reply(
          `🎉 Benar! Jawaban: *${answer}*\nPemenang: *@${m.sender?.split('@')[0] || 'user'}*${rewardParts.length ? `\n🎁 ${rewardParts.join(', ')}` : ''}`,
          { mentions: m.sender ? [m.sender] : undefined }
        );
        return true;
      }
      if (result.status === 'close') {
        await m.reply(`🔥 Hampir! Jawabanmu ${Math.round(result.similarity * 100)}% mirip.`);
        return false;
      }
      if (session.attempts < 10) {
        await m.reply(`❌ Belum benar! Hint: *${getProgressiveHint(answer, session.attempts)}*`);
      }
      return false;
    };

    return { handler, answerHandler };
  }

  createChainHandler(gameType) {
    const cfg = this.registry.get(gameType);
    const schedule = (chatId, sock) => {
      const session = getSession(chatId);
      if (!session || session.gameType !== gameType) return;
      session.endTime = Date.now() + cfg.turnTimeout;
      setSessionTimer(chatId, async () => {
        const current = getSession(chatId);
        if (!current) return;
        endSession(chatId);
        try {
          await sock.sendMessage(chatId, { text: `⏱️ Waktu habis! Kata terakhir: *${current.currentWord}*` });
        } catch {}
      }, cfg.turnTimeout);
    };
    const handler = async (m, { sock } = {}) => {
      const activeSock = sock || m.sock;
      const chatId = m.chat;
      const args = String(m.body || '').trim().split(/\s+/).slice(1);
      const action = (args[0] || 'start').toLowerCase();
      if (action === 'stop' || action === 'berhenti') {
        const session = getSession(chatId);
        if (!session || session.gameType !== gameType) return m.reply(`❌ Tidak ada sesi ${cfg.title}.`);
        endSession(chatId);
        return m.reply(`🏳️ ${cfg.title} dihentikan. Kata terakhir: *${session.currentWord}*`);
      }
      if (hasActiveSession(chatId)) {
        const session = getSession(chatId);
        if (session?.gameType === gameType) {
          return m.reply(`⚠️ ${cfg.title} masih berjalan. Kata terakhir: *${session.currentWord}*`);
        }
      }
      const rawStart = getRandomItem(cfg.dataFile);
      const startWord = String(
        typeof rawStart === 'string' ? rawStart : rawStart?.kata || rawStart?.[cfg.questionField] || rawStart?.jawaban || ''
      )
        .toLowerCase()
        .replace(/[^a-z]/g, '');
      if (!startWord) return m.reply(`❌ Data ${cfg.title} tidak tersedia.`);
      const text = `${cfg.emoji} *${cfg.title} DIMULAI!*\nKata pertama: *${startWord}*\nBalas pesan ini dengan kata berawalan *${startWord.slice(-1).toUpperCase()}*.`;
      const sent = await sendGamePreview(activeSock, chatId, text, `${cfg.emoji} ${cfg.title}`, 'Balas untuk main', {
        quoted: m
      });
      const session = createSession(chatId, gameType, { word: startWord }, sent?.key || null, cfg.turnTimeout);
      session.currentWord = startWord;
      session.usedWords = [startWord];
      session.lastPlayer = null;
      session.scores = {};
      schedule(chatId, activeSock);
    };
    const answerHandler = async (m, sock) => {
      const chatId = m.chat;
      const session = getSession(chatId);
      if (!session || session.gameType !== gameType) return false;
      if (!isReplyToGame(m, session)) return false;
      const rawInput = String(m.body || '').trim();
      if (!rawInput || rawInput.startsWith('.')) return false;
      if (isSurrender(rawInput)) {
        endSession(chatId);
        await m.reply(`🏳️ Menyerah! Kata terakhir: *${session.currentWord}*`);
        return true;
      }
      const word = rawInput.toLowerCase().replace(/[^a-z]/g, '');
      if (!word || word !== rawInput.toLowerCase().trim()) {
        await m.reply('Cuma boleh satu kata huruf saja.');
        return true;
      }
      if (word.length < cfg.minWordLength) {
        await m.reply(`Kata minimal ${cfg.minWordLength} huruf.`);
        return true;
      }
      if (word[0] !== session.currentWord.slice(-1)) {
        await m.reply(`Kata harus diawali huruf *${session.currentWord.slice(-1).toUpperCase()}*.`);
        return true;
      }
      if (session.usedWords.includes(word)) {
        await m.reply(`Kata *${word}* sudah dipakai.`);
        return true;
      }
      session.usedWords.push(word);
      session.currentWord = word;
      session.lastPlayer = m.sender;
      session.scores[m.sender] = (session.scores[m.sender] || 0) + 1;
      await m.reply(`✅ *${word}*\nLanjut, awali dengan *${word.slice(-1).toUpperCase()}*.`, {
        mentions: m.sender ? [m.sender] : undefined
      });
      schedule(chatId, m.sock || sock);
      return true;
    };
    return { handler, answerHandler };
  }

  createPlugin(gameType, overrides = {}) {
    if (!this.registry.has(gameType)) this.register(gameType, {});
    const cfg = this.registry.get(gameType);
    const { handler, answerHandler } =
      cfg.mode === 'chain' ? this.createChainHandler(gameType) : this.createHandler(gameType);
    return {
      config: {
        name: gameType,
        alias: cfg.alias,
        category: 'game',
        description: cfg.description,
        usage: `.${gameType}`,
        example: `.${gameType}`,
        isOwner: false,
        isPremium: false,
        isGroup: cfg.mode === 'chain',
        isPrivate: false,
        cooldown: cfg.cooldown,
        energi: 0,
        isEnabled: true,
        ...overrides
      },
      handler,
      answerHandler
    };
  }
}

const games = new Games();

export { Games, games };
export default games;
