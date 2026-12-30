/* ЕРРИГ ШОУ — работа статической версии на GitHub Pages с серверным API.
   На github.io запросы к /api/… уходят на опубликованный сервер, а ссылки
   на страницы и документы остаются на домене github.io. */

(function () {
  'use strict';

  var host = String(window.location.hostname || '').toLowerCase();
  var isGithubPages = /\.github\.io$/.test(host);
  var API_BASE = isGithubPages ? 'https://site-o846.freemilk.app' : '';
  var pageDir = String(window.location.pathname || '/').replace(/[^/]*$/, '');
  var PUBLIC_BASE = isGithubPages ? window.location.origin + pageDir.replace(/\/+$/, '') : '';

  window.errigApiUrl = function (path) {
    var value = String(path || '');
    if (!value || !API_BASE) return value;
    if (value.charAt(0) === '/') return API_BASE + value;
    return value;
  };

  window.errigPageUrl = function (path) {
    var value = String(path || '');
    if (!value || !API_BASE) return value;
    if (value.charAt(0) === '/' && value.indexOf('/api/') !== 0) return value.replace(/^\/+/, '');
    return value;
  };

  if (!API_BASE || typeof window.fetch !== 'function') return;

  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') !== 0) return nativeFetch(input, init);
    var options = {};
    if (init) {
      for (var key in init) {
        if (Object.prototype.hasOwnProperty.call(init, key)) options[key] = init[key];
      }
    }
    var headers;
    try {
      headers = new Headers(init && init.headers ? init.headers : undefined);
    } catch (e) {
      headers = new Headers();
    }
    if (PUBLIC_BASE) headers.set('X-Public-Base', PUBLIC_BASE);
    options.headers = headers;
    return nativeFetch(API_BASE + url, options);
  };
})();
