'use strict';

// Loaded as a classic script by extension pages and the MV3 worker, and as a
// side-effect module by the local service. It never processes external pages.
globalThis.openBrowserI18n = (() => {
  const chinese = globalThis.openBrowserChinese;

  function resolveLocale(...preferences) {
    for (const preference of preferences.flat()) {
      const language = String(preference || '').trim().toLowerCase().split(/[-_.@]/)[0];
      if (language === 'zh') return 'zh-CN';
      if (['en', 'c', 'posix'].includes(language)) return 'en';
    }
    return 'en';
  }

  const browserLocale = globalThis.chrome?.i18n?.getUILanguage?.();
  const preferences = globalThis.navigator?.languages || [];
  const systemLocale = resolveLocale(browserLocale, preferences, Intl.DateTimeFormat().resolvedOptions().locale);
  let locale = systemLocale;

  function format(message, args) {
    return args.length ? message.replace(/\{(\d+)\}/g, (field, i) => i < args.length ? String(args[i]) : field) : message;
  }

  function translate(language, source, ...args) {
    const message = language === 'zh-CN' && Object.hasOwn(chinese, source) ? chinese[source] : source;
    return format(message, args);
  }

  function t(source, ...args) { return translate(locale, source, ...args); }

  function messageLabels(sources, localize = t) {
    const labels = Object.create(null);
    for (const [key, source] of Object.entries(sources))
      Object.defineProperty(labels, key, { enumerable: true, get: () => localize(source) });
    return Object.freeze(labels);
  }

  // Bind only the template's initial nodes. Runtime content, including user
  // data that happens to match a message, must never enter the catalogue.
  const templates = new WeakMap();
  function applyDocument(doc) {
    doc.documentElement.lang = locale;
    if (!templates.has(doc)) {
      const bindings = [];
      for (const element of doc.querySelectorAll('[data-i18n]')) {
        for (const node of element.childNodes) {
          if (node.nodeType === 3 && node.data.trim()) bindings.push({node, raw:node.data});
        }
      }
      for (const node of doc.querySelectorAll('[data-i18n-attrs]')) {
        for (const name of node.dataset.i18nAttrs.split(/\s+/)) bindings.push({node, name, raw:node.getAttribute(name)});
      }
      templates.set(doc, bindings);
    }
    for (const { node, name, raw } of templates.get(doc)) {
      if (!node.isConnected) continue;
      if (name) node.setAttribute(name, t(raw));
      else node.data = raw.replace(raw.trim(), () => t(raw.trim()));
    }
  }

  function bindLanguageSelect(select, save, reportError) {
    let settings, saving = false;
    function show(current) {
      settings = current;
      select.value = current?.overridden ? current.locale : current?.preference || 'system';
      select.disabled = !current || current.overridden || saving;
      select.title = current?.overridden ? t('Language is set by OPEN_BROWSER_LOCALE.') : '';
    }
    select.onchange = async () => {
      const choice = select.value;
      saving = select.disabled = true;
      try { settings = await save(choice); }
      catch { reportError(t('Could not save the language setting.')); }
      finally { saving = false; show(settings); }
    };
    return show;
  }

  return { resolveLocale, format, translate, t, messageLabels, applyDocument, bindLanguageSelect, get locale() { return locale; },
    setLocale(value) { locale = value ? resolveLocale(value) : systemLocale; } };
})();
