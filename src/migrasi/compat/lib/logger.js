const logger = {
  info: (...args) => console.log(...args),
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args),
  success: (...args) => console.log(...args),
  debug: (...args) => {
    if (process.env.DEBUG) console.debug(...args);
  }
};
const theme = {};
const chalk = new Proxy({}, { get: () => (text) => String(text) });
export { logger, theme, chalk };
export default logger;
