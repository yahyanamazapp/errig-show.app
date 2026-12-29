/* ЕРРИГ ШОУ — юридические документы: переключение темы. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';

  function $(id) {
    return document.getElementById(id);
  }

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

  initTheme();
})();
