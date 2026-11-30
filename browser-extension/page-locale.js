// Translate packaged UI before populating any page or user data.
import './messages.js';
import './i18n.js';

const i18n = globalThis.openBrowserI18n;
let settings, page, receivedChange = false;
function apply(value) {
  settings = value;
  i18n.setLocale(value?.locale);
  i18n.applyDocument(document);
  page?.updateLanguage(settings);
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || !changes.interfaceLanguage) return;
  receivedChange = true;
  apply(changes.interfaceLanguage.newValue);
});

const { interfaceLanguage } = await chrome.storage.session.get('interfaceLanguage');
if (!receivedChange) apply(interfaceLanguage);
await import('./workspace-title.js');
page = location.pathname === '/popup.html' ? await import('./popup.js') : await import('./newtab.js');
page.updateLanguage(settings);
