import { translate } from '../../lib/i18n.js';

// Functions extracted from the dashboard normally share the language helpers from base.js.
export function dashboardFunction(...args) {
  return new Function('tr', 'uiLanguage', ...args).bind(null, translate.bind(null, 'en'), 'en');
}
