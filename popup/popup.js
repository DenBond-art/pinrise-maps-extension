'use strict';
// Popup: static text + links. No permissions, no storage, no network.
const SITE = 'https://pinrise.me';
const SITE_LANGS = ['es', 'de', 'it', 'pl', 'uk', 'ru'];
const UTM_SOURCE = 'chrome-extension'; // rewritten per store by tools/build.mjs
const UTM = `utm_source=${UTM_SOURCE}&utm_medium=extension&utm_campaign=popup`;

const lang = (chrome.i18n.getUILanguage() || 'en').slice(0, 2).toLowerCase();
document.documentElement.lang = lang;

document.querySelectorAll('[data-i18n]').forEach((el) => {
  const msg = chrome.i18n.getMessage(el.dataset.i18n);
  if (msg) el.textContent = msg;
});

const home = SITE + (SITE_LANGS.includes(lang) ? `/${lang}/` : '/');
document.getElementById('audit').href = `${home}?${UTM}`;
document.getElementById('tools').href = `${SITE}/free-tools?${UTM}`;
