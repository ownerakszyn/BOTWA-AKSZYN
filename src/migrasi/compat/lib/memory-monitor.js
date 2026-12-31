export function registerMemoryTrimmer() { return () => {}; }
export function unregisterMemoryTrimmer() { return false; }
export function getMemoryNow() { return { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed }; }
export function getMemoryStats() { return { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed }; }
export function startMemoryMonitor() { return null; }
export function stopMemoryMonitor() { return false; }
export default { registerMemoryTrimmer, unregisterMemoryTrimmer, getMemoryStats, startMemoryMonitor, stopMemoryMonitor };
