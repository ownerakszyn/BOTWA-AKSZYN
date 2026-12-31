const plugins = new Map();

function register(name, data = {}) {
  if (!name) return null;
  const key = String(name).toLowerCase();
  plugins.set(key, { ...(plugins.get(key) || {}), ...data, name: key });
  return plugins.get(key);
}
function unregister(name) {
  return plugins.delete(String(name || '').toLowerCase());
}
function get(name) {
  return plugins.get(String(name || '').toLowerCase()) || null;
}
function has(name) {
  return plugins.has(String(name || '').toLowerCase());
}
function getAll() {
  return [...plugins.values()];
}
function getNames() {
  return [...plugins.keys()];
}
function getByCategory(category) {
  return getAll().filter((item) => item.category === category);
}

function getCommandsByCategory(category) {
  return getByCategory(category).map((item) => item.name);
}
const getCategories = () => [...new Set(getAll().map((item) => item.category).filter(Boolean))];
const getPluginCount = () => plugins.size;
const getPluginsByCategory = getByCategory;
const hotReloadPlugin = () => false;
const unloadPlugin = unregister;
const pluginStore = plugins;

const pluginManager = {
  register,
  unregister,
  get,
  has,
  getAll,
  getNames,
  getByCategory,
  getPlugin: get,
  getPlugins: getAll,
  getAllPlugins: getAll
};

export default pluginManager;
const getPlugin = get;
const getAllPlugins = getAll;
export { register, unregister, get, has, getAll, getNames, getByCategory, getCommandsByCategory, getCategories, getPluginCount, getPluginsByCategory, hotReloadPlugin, unloadPlugin, pluginStore, pluginManager, getPlugin, getAllPlugins };
