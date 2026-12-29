/* ЕРРИГ ШОУ — виджет прогресса сбора для вставки в iframe. */

(function () {
  'use strict';

  var rubFmt = new Intl.NumberFormat('ru-RU');

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function show(id, visible) {
    var el = $(id);
    if (el) el.hidden = !visible;
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function clampPct(value) {
    if (!isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  function render(c) {
    var goal = Number(c.goal) || 0;
    var raised = Number(c.raised) || 0;
    var pct = goal > 0 ? clampPct((raised / goal) * 100) : 0;
    var done = Boolean(c.completed);

    document.title = (c.title || 'Сбор') + ' — Ерриг Шоу';
    setText('widgetCategory', c.category || 'Сбор');
    show('widgetCategory', true);
    show('widgetStatus', done);
    setText('widgetTitle', c.title || 'Сбор');

    var fill = $('widgetFill');
    if (fill) fill.style.width = pct + '%';
    var bar = $('widgetBar');
    if (bar) {
      bar.setAttribute('aria-valuenow', String(pct));
      bar.setAttribute('aria-label', 'Сбор «' + (c.title || '') + '»');
    }

    setText('widgetRaised', formatMoney(raised));
    setText('widgetGoalLabel', 'Цель · ' + pct + '%');
    setText('widgetGoal', formatMoney(goal));

    var btn = $('widgetDonate');
    if (btn) {
      btn.setAttribute('href', 'campaign.html?id=' + encodeURIComponent(c.id));
      btn.hidden = done;
    }

    show('widgetCard', true);
    show('widgetNotFound', false);
  }

  function renderNotFound() {
    show('widgetCard', false);
    show('widgetNotFound', true);
  }

  function load() {
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();
    if (!id || typeof fetch !== 'function') {
      renderNotFound();
      return;
    }
    fetch('/api/campaigns', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        var list = data && Array.isArray(data.campaigns) ? data.campaigns : [];
        var found = null;
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].id === id) {
            found = list[i];
            break;
          }
        }
        if (!found) {
          renderNotFound();
          return;
        }
        render(found);
      })
      .catch(function () {
        renderNotFound();
      });
  }

  function init() {
    load();
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) load();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
