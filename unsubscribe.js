/* ЕРРИГ ШОУ — отписка от уведомлений по ссылке из письма. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------- Тема ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var label = $('themeToggleLabel');
    if (label) label.textContent = theme === 'dark' ? 'Чёрная тема' : 'Белая тема';
    var btn = $('themeToggle');
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  function initTheme() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    var btn = $('themeToggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try {
          localStorage.setItem(LS_THEME, next);
        } catch (e) {
          /* ignore */
        }
      });
    }
  }

  /* ---------- Отписка ---------- */

  function setState(title, text) {
    var titleEl = $('unsubTitle');
    if (titleEl) titleEl.textContent = title;
    var leadEl = $('unsubLead');
    if (leadEl) leadEl.textContent = text;
    var actions = $('unsubActions');
    if (actions) actions.hidden = false;
  }

  function showExpired() {
    setState('Ссылка устарела', 'Возможно, ссылка скопирована не полностью или уже недействительна.');
  }

  function initUnsubscribe() {
    var params = new URLSearchParams(window.location.search);
    var token = (params.get('token') || '').trim();
    if (!token || typeof fetch !== 'function') {
      showExpired();
      return;
    }
    fetch('/api/notifications/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ token: token })
    }).then(function (resp) {
      return resp.json().catch(function () { return null; }).then(function (data) {
        return { ok: resp.ok, status: resp.status, data: data };
      });
    }).then(function (result) {
      if (result.ok && result.data) {
        if (result.data.status === 'already') {
          setState('Уведомления отключены', 'Уведомления уже отключены — повторно ничего делать не нужно.');
        } else {
          setState('Уведомления отключены', 'Письма о новых сборах, достижении целей, отчётах и новостях больше не будут приходить на вашу почту.');
        }
        return;
      }
      if (result.status === 404) {
        showExpired();
        return;
      }
      setState('Не удалось отключить уведомления', 'Попробуйте обновить страницу чуть позже.');
    }).catch(function () {
      setState('Не удалось отключить уведомления', 'Проверьте подключение и обновите страницу.');
    });
  }

  function init() {
    initTheme();
    initUnsubscribe();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
