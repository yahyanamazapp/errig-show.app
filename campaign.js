/* ЕРРИГ ШОУ — страница отдельного сбора. */

(function () {
  'use strict';

  var DATA = window.ERRIG_DATA || { campaigns: [] };
  var campaigns = Array.isArray(DATA.campaigns) ? DATA.campaigns.slice() : [];
  var LS_THEME = 'errig_show_theme_v1';
  var rubFmt = new Intl.NumberFormat('ru-RU');
  var liveState = null;
  var current = null;

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function formatNumber(n) {
    return rubFmt.format(Math.round(Number(n) || 0));
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function plural(n, forms) {
    var abs = Math.abs(n) % 100;
    var d = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (d > 1 && d < 5) return forms[1];
    if (d === 1) return forms[0];
    return forms[2];
  }

  function clampPct(value) {
    if (!isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value)));
  }

  function formatDateTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return String(Math.round(n / 1024 / 102.4) / 10).replace('.', ',') + ' МБ';
    if (n >= 1024) return Math.round(n / 1024) + ' КБ';
    return n + ' Б';
  }

  function show(id, visible) {
    var el = $(id);
    if (el) el.hidden = !visible;
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  /* ---------- Тема ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    setText('themeToggleLabel', theme === 'dark' ? 'Чёрная тема' : 'Белая тема');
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

  /* ---------- Данные сбора ---------- */

  function findCampaign(id) {
    for (var i = 0; i < campaigns.length; i++) {
      if (campaigns[i].id === id) return campaigns[i];
    }
    return null;
  }

  function campaignStats(c) {
    var live = liveState && liveState.campaigns ? liveState.campaigns[c.id] : null;
    var raised = live && typeof live.raised === 'number' ? live.raised : c.raised;
    var donors = live && typeof live.donors === 'number' ? live.donors : c.donors;
    var pct = c.goal > 0 ? clampPct((raised / c.goal) * 100) : 0;
    return { raised: raised, donors: donors, pct: pct };
  }

  function todayIsoDate() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function isCampaignCompleted(c) {
    if (!c) return false;
    if (typeof c.completed === 'boolean') return c.completed;
    return Boolean(c.endsAt) && todayIsoDate() > String(c.endsAt);
  }

  function validEndsAt(value) {
    var raw = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    var d = new Date(raw + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw;
  }

  function nextIsoDate(isoDate) {
    var d = new Date(isoDate + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  function utf8Bytes(text) {
    try {
      if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length;
    } catch (e) {
      /* ниже — подсчёт через encodeURIComponent */
    }
    return encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, 'x').length;
  }

  function icsEscape(text) {
    return String(text || '')
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  }

  function icsFold(line) {
    var parts = [];
    var current = '';
    var bytes = 0;
    var chars = Array.from(String(line));
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var size = utf8Bytes(ch);
      var limit = parts.length ? 74 : 75;
      if (current && bytes + size > limit) {
        parts.push(current);
        current = ' ' + ch;
        bytes = 1 + size;
      } else {
        current += ch;
        bytes += size;
      }
    }
    parts.push(current);
    return parts.join('\r\n');
  }

  function campaignPageUrl(c) {
    try {
      return new URL('campaign.html?id=' + encodeURIComponent(c.id), window.location.href).href;
    } catch (e) {
      return 'campaign.html?id=' + encodeURIComponent(c.id);
    }
  }

  function buildCampaignIcs(c) {
    var url = campaignPageUrl(c);
    var endDate = String(c.endsAt);
    var stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    var description = (c.description ? c.description + '\n\n' : '') + 'Страница сбора: ' + url;
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Errig Show//Support Platform//RU',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:' + icsEscape('campaign-' + c.id + '-' + endDate) + '@errig-show',
      'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + endDate.replace(/-/g, ''),
      'DTEND;VALUE=DATE:' + nextIsoDate(endDate).replace(/-/g, ''),
      'SUMMARY:' + icsEscape('Завершение сбора «' + (c.title || 'Сбор') + '»'),
      'DESCRIPTION:' + icsEscape(description),
      'URL:' + url,
      'END:VEVENT',
      'END:VCALENDAR'
    ];
    return lines.map(icsFold).join('\r\n') + '\r\n';
  }

  function downloadCampaignIcs() {
    if (!current || !validEndsAt(current.endsAt) || isCampaignCompleted(current)) return;
    var button = $('campCalendarBtn');
    var blob = new Blob([buildCampaignIcs(current)], { type: 'text/calendar;charset=utf-8' });
    var objectUrl = URL.createObjectURL(blob);
    var safeId = String(current.id || 'campaign').replace(/[^a-zA-Z0-9_-]/g, '') || 'campaign';
    var link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'zavershenie-sbora-' + safeId + '.ics';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
    if (button) shareFeedback(button, 'Файл скачан');
  }

  function renderMain(c) {
    var s = campaignStats(c);
    var done = isCampaignCompleted(c);
    document.title = c.title + ' — Ерриг Шоу';

    setText('campaignCategory', c.category || 'Сбор');
    setText('campaignTitle', c.title || 'Сбор');
    setText('campaignDescription', c.description || '');
    setText('campCollected', formatMoney(s.raised));
    setText('campGoal', formatMoney(c.goal));
    setText('campPercent', s.pct + '%');
    setText('campDonors', formatNumber(s.donors) + ' ' + plural(s.donors, ['сторонник', 'сторонника', 'сторонников']));

    var statusTag = $('campaignStatus');
    if (statusTag) statusTag.hidden = !done;

    var fill = $('campProgressFill');
    if (fill) fill.style.width = s.pct + '%';
    var bar = $('campProgressBar');
    if (bar) {
      bar.setAttribute('aria-valuenow', String(s.pct));
      bar.setAttribute('aria-label', 'Сбор «' + (c.title || '') + '»');
    }
    var donateBtn = $('campDonateBtn');
    if (donateBtn) {
      if (done) {
        donateBtn.textContent = 'Сбор завершён';
        donateBtn.removeAttribute('href');
        donateBtn.setAttribute('aria-disabled', 'true');
      } else {
        donateBtn.textContent = 'Поддержать';
        donateBtn.setAttribute('href', 'index.html?donate=1&campaign=' + encodeURIComponent(c.id) + '#campaigns');
        donateBtn.removeAttribute('aria-disabled');
      }
    }
    var calBtn = $('campCalendarBtn');
    if (calBtn) calBtn.hidden = done || !validEndsAt(c.endsAt);
  }

  function renderOtherCampaigns(c) {
    var wrap = $('otherCampaignsList');
    if (!wrap) return;
    var others = campaigns.filter(function (x) { return x.id !== c.id; });
    if (!others.length) {
      show('otherCampaigns', false);
      return;
    }
    wrap.innerHTML = others.map(function (o) {
      var s = campaignStats(o);
      return '<a class="other-campaign" href="campaign.html?id=' + encodeURIComponent(o.id) + '">' +
        '<span class="tag">' + escapeHtml(o.category) + '</span>' +
        '<strong class="other-campaign-title">' + escapeHtml(o.title) + '</strong>' +
        '<span class="other-campaign-meta">' + formatMoney(s.raised) + ' из ' + formatMoney(o.goal) + ' · ' + s.pct + '%</span>' +
        '<div class="campaign-progress" aria-hidden="true"><div class="campaign-progress-fill" style="width:' + s.pct + '%"></div></div>' +
        '</a>';
    }).join('');
  }

  function renderCampReports(reports) {
    var wrap = $('campReportsList');
    var empty = $('campReportsEmpty');
    if (!wrap) return;
    var list = (reports || []).filter(function (r) {
      return r && current && r.campaignId === current.id;
    });
    if (!list.length) {
      wrap.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    wrap.innerHTML = list.map(function (r) {
      var expenses = (r.expenses || []).map(function (e) {
        return '<li><span>' + escapeHtml(e.label) + '</span><span>' + formatMoney(e.amount) + '</span></li>';
      }).join('');
      var docs = (r.documents || []).map(function (doc) {
        var docUrl = window.errigApiUrl ? window.errigApiUrl(doc.url) : doc.url;
        return '<a class="report-doc" href="' + escapeHtml(docUrl) + '" target="_blank" rel="noopener">' +
          escapeHtml(doc.name) + ' · ' + escapeHtml(formatFileSize(doc.size)) + '</a>';
      }).join('');
      return '<article class="report-card">' +
        '<div class="report-top">' +
          '<span class="tag">' + escapeHtml(r.campaignTitle || 'Сбор') + '</span>' +
          '<span class="report-date">' + escapeHtml(formatDateTime(r.createdAt)) + '</span>' +
        '</div>' +
        '<h4 class="report-title"><a class="report-title-link" href="report.html?id=' + encodeURIComponent(r.id) + '">' + escapeHtml(r.title) + '</a></h4>' +
        (r.period ? '<p class="report-period">Период: ' + escapeHtml(r.period) + '</p>' : '') +
        '<dl class="report-figures">' +
          '<div><dt>Поступления</dt><dd>' + formatMoney(r.income) + '</dd></div>' +
          '<div><dt>Расходы</dt><dd>' + formatMoney(r.expensesTotal) + '</dd></div>' +
          '<div><dt>Остаток</dt><dd>' + formatMoney(r.balance) + '</dd></div>' +
        '</dl>' +
        (expenses ? '<ul class="report-expenses">' + expenses + '</ul>' : '') +
        (r.note ? '<p class="report-note">' + escapeHtml(r.note) + '</p>' : '') +
        (docs ? '<div class="report-docs">' + docs + '</div>' : '') +
        '<a class="report-open" href="report.html?id=' + encodeURIComponent(r.id) + '">Открыть отчёт →</a>' +
        '</article>';
    }).join('');
  }

  function renderCampFeed(recent) {
    var feed = $('campFeed');
    var empty = $('campFeedEmpty');
    if (!feed) return;
    if (!recent || !recent.length) {
      feed.innerHTML = '';
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    feed.innerHTML = recent.map(function (item) {
      return '<li class="wall-item">' +
        '<div class="wall-item-head"><strong class="wall-name">' + escapeHtml(item.name) + '</strong>' +
        '<span class="wall-amount">' + formatMoney(item.amount) + (item.monthly ? ' / мес.' : '') + '</span></div>' +
        '<div class="wall-item-meta">' + escapeHtml(formatDateTime(item.createdAt)) + '</div>' +
        (item.comment ? '<p class="wall-comment">«' + escapeHtml(item.comment) + '»</p>' : '') +
        '</li>';
    }).join('');
  }

  function refreshLive() {
    if (typeof fetch !== 'function' || !current) return;
    fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) { return resp.ok ? resp.json() : null; })
      .then(function (data) {
        if (data && data.campaigns) {
          liveState = data;
          renderMain(current);
          renderOtherCampaigns(current);
        }
      })
      .catch(function () { /* базовые значения из data.js остаются */ });
  }

  function loadInitial() {
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();

    if (typeof fetch !== 'function') {
      showCampaignById(id);
      return;
    }

    fetch('/api/campaigns', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) { return resp.ok ? resp.json() : null; })
      .then(function (data) {
        if (data && Array.isArray(data.campaigns)) campaigns = data.campaigns;
      })
      .catch(function () { /* остаются сборы из data.js */ })
      .then(function () {
        showCampaignById(id);
      });
  }

  function showCampaignById(id) {
    current = findCampaign(id);

    if (!current) {
      show('campContent', false);
      show('campSections', false);
      show('campNotFound', true);
      return;
    }

    renderMain(current);
    renderOtherCampaigns(current);

    if (typeof fetch !== 'function') {
      renderCampReports([]);
      renderCampFeed([]);
      return;
    }

    refreshLive();

    fetch('/api/reports', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) { return resp.ok ? resp.json() : null; })
      .then(function (data) {
        renderCampReports(data && data.reports ? data.reports : []);
      })
      .catch(function () {
        renderCampReports([]);
      });

    fetch('/api/wall?campaign=' + encodeURIComponent(current.id) + '&limit=20', {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
      .then(function (resp) { return resp.ok ? resp.json() : null; })
      .then(function (data) {
        renderCampFeed(data && data.recent ? data.recent : []);
      })
      .catch(function () {
        renderCampFeed([]);
      });
  }

  /* ---------- Поделиться сбором ---------- */

  function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error('copy failed'));
      } catch (e) {
        reject(e);
      }
    });
  }

  function shareFeedback(button, text, restoreAfter) {
    if (!button) return;
    if (!button.getAttribute('data-label')) {
      button.setAttribute('data-label', button.textContent);
    }
    button.textContent = text;
    window.clearTimeout(button._shareTimer);
    button._shareTimer = window.setTimeout(function () {
      button.textContent = button.getAttribute('data-label');
    }, restoreAfter || 2200);
  }

  function shareCampaign() {
    if (!current) return;
    var button = $('campShareBtn');
    var url;
    try {
      url = new URL('campaign.html?id=' + encodeURIComponent(current.id), window.location.href).href;
    } catch (e) {
      url = 'campaign.html?id=' + encodeURIComponent(current.id);
    }
    var text = (isCampaignCompleted(current)
      ? 'Посмотрите сбор «'
      : 'Поддержите сбор «') + (current.title || 'Сбор') + '» на платформе «Ерриг Шоу»';

    function copyFallback() {
      copyTextToClipboard(text + ' ' + url).then(function () {
        shareFeedback(button, 'Ссылка скопирована');
      }).catch(function () {
        shareFeedback(button, 'Не удалось скопировать');
      });
    }

    if (navigator.share) {
      navigator.share({ title: current.title || 'Ерриг Шоу', text: text, url: url }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyFallback();
      });
      return;
    }
    copyFallback();
  }

  function init() {
    initTheme();
    loadInitial();
    var shareBtn = $('campShareBtn');
    if (shareBtn) shareBtn.addEventListener('click', shareCampaign);
    var calendarBtn = $('campCalendarBtn');
    if (calendarBtn) calendarBtn.addEventListener('click', downloadCampaignIcs);
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) refreshLive();
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshLive();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
