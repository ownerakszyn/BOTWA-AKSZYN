/**
 * Pembungkus FFmpeg sistem (bukan ffmpeg-static/fluent-ffmpeg).
 * Selalu memakai execFile dengan array argumen, tanpa shell, agar aman dari command injection.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 16 * 1024 * 1024;
let availability = null;

export function ffmpegBin() {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export function resetFfmpegCache() {
  availability = null;
}

export async function isFfmpegAvailable({ force = false } = {}) {
  if (availability !== null && !force) return availability;
  availability = await new Promise((resolve) => {
    execFile(ffmpegBin(), ['-version'], { timeout: 8000 }, (error) => resolve(!error));
  });
  return availability;
}

export function runFfmpeg(args, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin(), args, { timeout, maxBuffer: MAX_OUTPUT }, (error, stdout, stderr) => {
      if (!error) {
        resolve({ stdout, stderr });
        return;
      }
      if (error.code === 'ENOENT') {
        reject(new Error('FFmpeg tidak ditemukan. Pasang dengan: pkg install ffmpeg'));
        return;
      }
      if (error.killed || error.code === 'ETIMEDOUT') {
        reject(new Error('FFmpeg melebihi batas waktu.'));
        return;
      }
      const detail = String(stderr || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3)
        .join(' | ')
        .slice(0, 300);
      reject(new Error(`FFmpeg gagal: ${detail || error.message}`));
    });
  });
}

export async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'akszyn-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
