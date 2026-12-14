import ja from './locales/ja.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };

const catalogs = { ja, en };
const listeners = new Set();
/** @type {'ja' | 'en'} */
let language = 'ja';
export const locale = () => language;
export function subscribeLocale(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLocale(value) {
  language = value === 'en' ? 'en' : 'ja';
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  for (const listener of listeners) listener();
}

/** @param {keyof typeof ja.text} key @param {unknown[]} args */
export function tr(key, ...args) {
  return catalogs[language].text[key].replace(/\{(\d+)\}/g, (_, index) => String(args[index]));
}

/** @param {keyof typeof ja.help} key */
export function helpText(key) {
  return catalogs[language].help[key];
}

/** @returns {keyof typeof ja.help} */
export function advancedTopic(key) {
  return Object.hasOwn(ja.help, key) ? key : 'advanced';
}
