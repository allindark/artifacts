import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../locales/', import.meta.url);
export const catalogs = Object.fromEntries(readdirSync(dir)
  .filter(file => /^[a-z]{2,3}\.json$/.test(file))
  .map(file => [file.split('.')[0], JSON.parse(readFileSync(new URL(file, dir), 'utf8'))]));

export const isLanguage = value => typeof value === 'string' && Object.hasOwn(catalogs, value);
export const isPreference = value => value === 'auto' || isLanguage(value);

export function languageFor(req, preference) {
  if (isLanguage(preference)) return preference;
  for (const tag of req.acceptsLanguages()) {
    if (tag === '*') break;
    const language = tag.toLowerCase().split('-')[0];
    if (isLanguage(language)) return language;
  }
  return 'en';
}

export function translate(language, key, values = {}) {
  const messages = catalogs[language].messages;
  const message = Object.hasOwn(messages, key) ? messages[key] : catalogs.en.messages[key] ?? key;
  return message.replace(/\{(\w+)\}/g, (slot, name) => Object.hasOwn(values, name) ? values[name] : slot);
}

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const htmlText = language => (key, values) => escape(translate(language, key, values));

export function languageOptions(language, preference) {
  const labels = { auto: translate(language, 'Use browser language'), ...Object.fromEntries(
    Object.entries(catalogs).map(([code, catalog]) => [code, catalog.name])) };
  return Object.entries(labels).map(([code, name]) =>
    `<option value="${code}"${code === preference ? ' selected' : ''}>${escape(name)}</option>`).join('');
}

// Only the static template, before branding, usernames or any file data are filled in.
export function dashboardTemplate(template, language, preference) {
  const messages = catalogs[language].messages;
  const text = value => {
    const key = value.trim();
    return Object.hasOwn(messages, key) ? value.replace(key, () => escape(messages[key])) : value;
  };
  return template.replace(/<!--[^]*?-->|<script\b[^]*?<\/script>|<style\b[^]*?<\/style>|<[^>]+>|[^<]+/gi, part => {
    if (!part.startsWith('<')) return text(part);
    if (/^<(?:script|style|!)/i.test(part)) return part;
    return part.replace(/\b(title|placeholder|aria-label|alt|data-busy)="([^"]+)"/g,
      (_, name, value) => `${name}="${text(value)}"`);
  }).replace('<html lang="en">', `<html lang="${language}">`)
    .replace('<!--languages-->', () => languageOptions(language, preference));
}
