import ui from './locales/ja.json' with { type: 'json' };
import errors from './locales/errors/ja.json' with { type: 'json' };
const ja = { ...ui, text: { ...ui.text, ...errors } };
const catalogs = new Map([[ja.locale, ja]]);
const listeners = new Set();
let language = ja.locale;
export const locale = () => language;
export const languages = () =>
  Array.from(catalogs.values(), ({ locale, name }) => ({ locale, name }));

export function registerCatalogs(files) {
  catalogs.clear();
  catalogs.set(ja.locale, ja);
  for (const file of files) catalogs.set(file.locale, file);
}
export function subscribeLocale(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLocale(value) {
  language = catalogs.has(value) ? value : ja.locale;
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  for (const listener of listeners) listener();
}

/** @param {keyof typeof ja.text} key @param {unknown[]} args */
export function tr(key, ...args) {
  const message = catalogs.get(language)?.text[key] ?? ja.text[key];
  return message.replace(/\{(\d+)\}/g, (_, index) => String(args[index]));
}

/** @param {keyof typeof ja.help} key */
export function helpText(key) {
  return catalogs.get(language)?.help[key] ?? ja.help[key];
}

/** @returns {keyof typeof ja.help} */
export function advancedTopic(key) {
  return Object.hasOwn(ja.help, key) ? key : 'advanced';
}
