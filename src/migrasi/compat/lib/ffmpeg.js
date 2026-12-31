function missing() {
  throw new Error('Dependensi opsional ffmpeg belum terpasang.');
}

async function toVideo() {
  return missing();
}
async function queueFFmpeg(task) {
  if (typeof task !== 'function') throw new Error('Fitur ffmpeg belum tersedia di bot ini.');
  return task();
}
function ffmpeg() {
  return missing();
}
function setFfmpegPath() {
  return false;
}
function setFfprobePath() {
  return false;
}
function getFfmpegPath() {
  return '';
}

export { toVideo, ffmpeg, setFfmpegPath, setFfprobePath, getFfmpegPath, queueFFmpeg };
export default { toVideo, ffmpeg, setFfmpegPath, setFfprobePath, getFfmpegPath, queueFFmpeg };
