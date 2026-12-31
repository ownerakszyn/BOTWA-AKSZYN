function makeChain() {
  return new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === 'then') return undefined;
      if (prop === 'setFfmpegPath' || prop === 'setFfprobePath') return () => {};
      return () => makeChain();
    },
    apply() {
      return makeChain();
    }
  });
}
function ffmpeg() {
  return makeChain();
}
ffmpeg.setFfmpegPath = () => {};
ffmpeg.setFfprobePath = () => {};
export default ffmpeg;
export { ffmpeg };
