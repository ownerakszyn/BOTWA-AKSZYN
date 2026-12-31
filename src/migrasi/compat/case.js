import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedCases = null;

function loadCases() {
  if (cachedCases) return cachedCases;
  const file = path.join(__dirname, '../../data/cases.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    cachedCases = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cases) ? parsed.cases : [];
  } catch {
    cachedCases = [];
  }
  return cachedCases;
}

function getCasesByCategory(category) {
  return loadCases().filter((item) => !category || item.category === category);
}
function getCaseCommands() {
  return loadCases().map((item) => item.command || item.cmd).filter(Boolean);
}
function getCaseCount() {
  return loadCases().length;
}
function getCaseCategories() {
  return [...new Set(loadCases().map((item) => item.category).filter(Boolean))];
}

export { getCasesByCategory, getCaseCommands, getCaseCount, getCaseCategories, loadCases };
export default { getCasesByCategory, getCaseCommands, getCaseCount, getCaseCategories };
