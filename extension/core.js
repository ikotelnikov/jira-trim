/* Shared, dependency-free policy and rule helpers. */
(function (root) {
  'use strict';
  function normalizeBase(value) {
    const raw=String(value).trim();
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /[?#]/.test(raw) || /^https?:\/\/[^/]*@/i.test(raw) || url.hostname.includes('*')) throw new Error('Укажите http(s) URL без логина, параметров и #.');
    return url.origin + url.pathname.replace(/\/+$/, '');
  }
  function matchesSite(site, value) {
    if (!site || !site.enabled) return false;
    try {
      const base = new URL(site.baseUrl), url = new URL(value);
      const prefix = base.pathname.replace(/\/+$/, '');
      if (base.origin !== url.origin || !(url.pathname === prefix || url.pathname.startsWith(prefix + '/'))) return false;
      if (site.scope === 'all') return true;
      return /\/(?:browse|issues)\/[A-Z][A-Z0-9_]*-\d+(?:\/|$)/i.test(url.pathname) || /\/issues\/?$/.test(url.pathname) && /^[A-Z][A-Z0-9_]*-\d+$/i.test(url.searchParams.get('selectedIssue') || '') || /^[A-Z][A-Z0-9_]*-\d+$/i.test(url.searchParams.get('selectedIssue') || '') && /\/projects\//.test(url.pathname);
    } catch { return false; }
  }
  const emptyConfig = () => ({ version: 1, sites: [] });
  const text = (value, max = 240) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
  function locatorSelector(locator) {
    if (!locator || !text(locator.value, 700)) throw new Error('Некорректный указатель блока.');
    const escaped = locator.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    if (locator.kind === 'testid') return '[data-testid="' + escaped + '"]';
    if (locator.kind === 'id') return '[id="' + escaped + '"]';
    if (locator.kind === 'path' && /^(?:main|div|section|article|aside|li|dl|dt|dd|p|h[1-6]|span|label):nth-of-type\([1-9]\d{0,3}\)(?:>(?:main|div|section|article|aside|li|dl|dt|dd|p|h[1-6]|span|label):nth-of-type\([1-9]\d{0,3}\)){0,7}$/.test(locator.value)) return locator.value;
    throw new Error('Небезопасный указатель блока.');
  }
  function validateRules(rules) {
    if (!Array.isArray(rules) || rules.length > 300) throw new Error('Слишком много правил.');
    const ids = new Set();
    return rules.map(rule => {
      if (!rule || !text(rule.id, 100) || ids.has(rule.id) || !text(rule.label) || typeof rule.enabled !== 'boolean' || !['block', 'heading'].includes(rule.mode) || !Number.isInteger(rule.ancestors) || rule.ancestors < 0 || rule.ancestors > 3) throw new Error('Некорректное правило.');
      ids.add(rule.id);
      locatorSelector(rule.locator);
      if(rule.boundary!==undefined && !text(rule.boundary,24000))throw new Error('Некорректная граница блока.');
      return {id:rule.id, enabled:rule.enabled, label:rule.label, mode:rule.mode, locator:{kind:rule.locator.kind,value:rule.locator.value}, ancestors:rule.ancestors,...(rule.boundary===undefined?{}:{boundary:rule.boundary})};
    });
  }
  function validateConfig(config) {
    if (!config || config.version !== 1 || !Array.isArray(config.sites) || config.sites.length > 100) throw new Error('Некорректная версия настроек.');
    const ids = new Set(), bases = new Set();
    return {version:1, sites:config.sites.map(site => {
      if (!site || !text(site.id,100) || ids.has(site.id) || typeof site.enabled !== 'boolean' || !['issues','all'].includes(site.scope)) throw new Error('Некорректный сайт.');
      const baseUrl = normalizeBase(site.baseUrl);
      if (baseUrl !== site.baseUrl || bases.has(baseUrl)) throw new Error('Сайт уже существует или URL не нормализован.');
      ids.add(site.id); bases.add(baseUrl);
      return {id:site.id,baseUrl,enabled:site.enabled,scope:site.scope,rules:validateRules(site.rules)};
    })};
  }
  const api = { normalizeBase, matchesSite, emptyConfig, locatorSelector, validateRules, validateConfig };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.JiraTrimCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
