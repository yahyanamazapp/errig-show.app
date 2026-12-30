/* ЕРРИГ ШОУ — платформа поддержки: логика страницы и формы пожертвования. */

(function () {
  'use strict';

  var DATA = window.ERRIG_DATA || { campaigns: [], stats: [], expenses: [], presets: [], minAmount: 100, maxAmount: 10000000 };
  var campaigns = Array.isArray(DATA.campaigns) ? DATA.campaigns.slice() : [];
  var LS_THEME = 'errig_show_theme_v1';
  var LS_DONOR = 'errig_show_donor_token_v1';
  var LS_PROFILE = 'errig_show_profile_v1';
  var liveState = null;

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  var rubFmt = new Intl.NumberFormat('ru-RU');

  function formatMoney(n) {
    return rubFmt.format(Math.round(n)) + ' ₽';
  }

  function formatNumber(n) {
    return rubFmt.format(Math.round(n));
  }

  function plural(n, forms) {
    var abs = Math.abs(n) % 100;
    var d = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (d > 1 && d < 5) return forms[1];
    if (d === 1) return forms[0];
    return forms[2];
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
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

  function getDonorToken() {
    try {
      return localStorage.getItem(LS_DONOR) || '';
    } catch (e) {
      return '';
    }
  }

  function saveDonorToken(token) {
    if (!token) return;
    try {
      localStorage.setItem(LS_DONOR, token);
    } catch (e) {
      /* ignore */
    }
  }

  /* ---------- Тема ---------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    var label = $('#themeToggleLabel');
    if (label) label.textContent = theme === 'dark' ? 'Чёрная тема' : 'Белая тема';
    var btn = $('#themeToggle');
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  function initTheme() {
    var stored = null;
    try {
      stored = localStorage.getItem(LS_THEME);
    } catch (e) {
      stored = null;
    }
    if (stored !== 'dark' && stored !== 'light') {
      stored = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    applyTheme(stored);

    var btn = $('#themeToggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var current = document.documentElement.getAttribute('data-theme');
        var next = current === 'dark' ? 'light' : 'dark';
        applyTheme(next);
        try {
          localStorage.setItem(LS_THEME, next);
        } catch (e) {
          /* хранилище недоступно — тема просто не запомнится */
        }
      });
    }
  }

  /* ---------- Состояние сборов с сервера ---------- */

  function fetchState() {
    if (typeof fetch !== 'function') return Promise.resolve();
    return fetch('/api/state', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        if (data && data.campaigns && data.totals) {
          liveState = data;
          updateAll();
        }
      })
      .catch(function () {
        /* сервер недоступен — остаются базовые значения из data.js */
      });
  }

  function findCampaign(id) {
    for (var i = 0; i < campaigns.length; i++) {
      if (campaigns[i].id === id) return campaigns[i];
    }
    return null;
  }

  function campaignTitle(id) {
    if (id === 'general' || !id) return 'На усмотрение проекта';
    var c = findCampaign(id);
    return c ? c.title : 'На усмотрение проекта';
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

  function campaignsForMain() {
    var active = [];
    var finished = [];
    campaigns.forEach(function (c) {
      if (isCampaignCompleted(c)) finished.push(c);
      else active.push(c);
    });
    return active.concat(finished);
  }

  function campaignStats(c) {
    var live = liveState && liveState.campaigns ? liveState.campaigns[c.id] : null;
    var raised = live && typeof live.raised === 'number' ? live.raised : c.raised;
    var donors = live && typeof live.donors === 'number' ? live.donors : c.donors;
    var pct = c.goal > 0 ? clampPct((raised / c.goal) * 100) : 0;
    return { raised: raised, donors: donors, pct: pct };
  }

  function totals() {
    if (liveState && liveState.totals) return liveState.totals;
    var raised = 0;
    var goals = 0;
    var donors = 0;
    campaigns.forEach(function (c) {
      raised += c.raised;
      goals += c.goal;
      donors += c.donors;
    });
    return { raised: raised, goals: goals, donors: donors, count: campaigns.length };
  }

  /* ---------- Рендер ---------- */

  function renderStats() {
    var band = $('#statsBand');
    if (!band) return;
    band.innerHTML = DATA.stats.map(function (s) {
      return '<div class="stat"><div class="stat-value">' + escapeHtml(s.value) + '</div><div class="stat-label">' + escapeHtml(s.label) + '</div></div>';
    }).join('');
  }

  function renderExpenses() {
    var wrap = $('#expensesList');
    if (!wrap) return;
    wrap.innerHTML = DATA.expenses.map(function (e) {
      var share = clampPct(e.share);
      return '<div class="expense-row">' +
        '<div class="expense-head"><span>' + escapeHtml(e.label) + '</span><span class="expense-share">' + share + '%</span></div>' +
        '<div class="expense-bar" aria-hidden="true"><span style="width:' + share + '%"></span></div>' +
        '</div>';
    }).join('');
  }

  function renderTotals() {
    var t = totals();
    var totalEl = $('#totalRaised');
    if (totalEl) totalEl.textContent = formatMoney(t.raised);
    var bar = $('#totalBar');
    if (bar) bar.style.width = (t.goals > 0 ? clampPct((t.raised / t.goals) * 100) : 0) + '%';
    var count = typeof t.count === 'number' ? t.count : campaigns.length;
    var countEl = $('#totalCount');
    if (countEl) countEl.textContent = formatNumber(count);
    var countLabel = $('#totalCountLabel');
    if (countLabel) countLabel.textContent = plural(count, ['активный сбор', 'активных сбора', 'активных сборов']);
    var donorsEl = $('#totalDonors');
    if (donorsEl) donorsEl.textContent = formatNumber(t.donors);
    var donorsLabel = $('#totalDonorsLabel');
    if (donorsLabel) donorsLabel.textContent = plural(t.donors, ['сторонник', 'сторонника', 'сторонников']);
  }

  function renderCampaigns() {
    var grid = $('#campaignsGrid');
    if (!grid) return;
    var emptyEl = $('#campaignsEmpty');
    if (emptyEl) emptyEl.hidden = campaigns.length > 0;
    grid.innerHTML = campaignsForMain().map(function (c) {
      var s = campaignStats(c);
      var done = isCampaignCompleted(c);
      var status = done ? 'Сбор завершён' : (s.pct >= 100 ? 'Цель достигнута' : (s.pct >= 75 ? 'Почти цель' : 'Идёт сбор'));
      return '<article class="campaign-card" data-id="' + escapeHtml(c.id) + '">' +
        '<div class="campaign-top">' +
          '<span class="tag">' + escapeHtml(c.category) + '</span>' +
          '<span class="tag tag-strong">' + escapeHtml(status) + '</span>' +
        '</div>' +
        '<h3 class="campaign-title"><a class="campaign-title-link" href="campaign.html?id=' + encodeURIComponent(c.id) + '">' + escapeHtml(c.title) + '</a></h3>' +
        '<p class="campaign-desc">' + escapeHtml(c.description) + '</p>' +
        '<div class="campaign-progress" role="progressbar" aria-label="Сбор «' + escapeHtml(c.title) + '»" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + s.pct + '">' +
          '<div class="campaign-progress-fill" style="width:' + s.pct + '%"></div>' +
        '</div>' +
        '<div class="campaign-amounts">' +
          '<div class="amount-block"><span class="amount-main">' + formatMoney(s.raised) + '</span><span class="amount-cap">собрано</span></div>' +
          '<div class="amount-block amount-right"><span class="amount-main">' + formatMoney(c.goal) + '</span><span class="amount-cap">цель · ' + s.pct + '%</span></div>' +
        '</div>' +
        '<div class="campaign-foot">' +
          '<span class="campaign-donors">' + formatNumber(s.donors) + ' ' + plural(s.donors, ['сторонник', 'сторонника', 'сторонников']) + '</span>' +
          '<div class="campaign-actions">' +
            '<a class="btn btn-ghost btn-sm" href="campaign.html?id=' + encodeURIComponent(c.id) + '">Подробнее</a>' +
            (done
              ? '<button type="button" class="btn btn-solid btn-sm" disabled>Сбор завершён</button>'
              : '<button type="button" class="btn btn-solid btn-sm" data-donate="' + escapeHtml(c.id) + '">Поддержать</button>') +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function renderReports() {
    var body = $('#reportsBody');
    if (!body) return;
    var t = totals();
    var rows = campaignsForMain().map(function (c) {
      var s = campaignStats(c);
      return '<tr>' +
        '<td>' + escapeHtml(c.title) + '</td>' +
        '<td class="num">' + formatMoney(c.goal) + '</td>' +
        '<td class="num">' + formatMoney(s.raised) + '</td>' +
        '<td class="num">' + s.pct + '%</td>' +
        '</tr>';
    });
    rows.push('<tr class="total-row">' +
      '<td>Итого по всем направлениям</td>' +
      '<td class="num">' + formatMoney(t.goals) + '</td>' +
      '<td class="num">' + formatMoney(t.raised) + '</td>' +
      '<td class="num">' + (t.goals > 0 ? clampPct((t.raised / t.goals) * 100) : 0) + '%</td>' +
      '</tr>');
    body.innerHTML = rows.join('');
  }

  function updateAll() {
    renderTotals();
    renderCampaigns();
    renderReports();
    renderMonthly();
  }

  /* ---------- Поступления по месяцам ---------- */

  var MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

  function monthParts(monthKey) {
    var match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;
    var month = Number(match[2]);
    if (month < 1 || month > 12) return null;
    return { year: Number(match[1]), month: month };
  }

  function monthShortLabel(monthKey) {
    var p = monthParts(monthKey);
    if (!p) return '';
    var label = MONTHS_SHORT[p.month - 1];
    if (p.year !== new Date().getFullYear()) label += ' ' + String(p.year).slice(2);
    return label;
  }

  function monthFullLabel(monthKey) {
    var p = monthParts(monthKey);
    if (!p) return '';
    return MONTHS_FULL[p.month - 1] + ' ' + p.year;
  }

  function formatCompactMoney(n) {
    var v = Math.round(Number(n) || 0);
    if (v <= 0) return '0 ₽';
    if (v < 1000) return formatNumber(v) + ' ₽';
    if (v < 1000000) return String(Math.round(v / 100) / 10).replace('.', ',') + ' тыс. ₽';
    return String(Math.round(v / 100000) / 10).replace('.', ',') + ' млн ₽';
  }

  function renderMonthly() {
    var block = $('#monthlyBlock');
    var chart = $('#monthlyChart');
    if (!block || !chart) return;
    var list = liveState && Array.isArray(liveState.monthly) ? liveState.monthly : null;
    if (!list || !list.length) return;
    var max = 0;
    list.forEach(function (item) {
      var amount = Number(item && item.amount) || 0;
      if (amount > max) max = amount;
    });
    chart.innerHTML = list.map(function (item) {
      var amount = Math.round(Number(item && item.amount) || 0);
      var key = item && item.month;
      var pct = max > 0 ? clampPct((amount / max) * 100) : 0;
      var full = monthFullLabel(key) + ' — ' + formatMoney(amount);
      return '<div class="monthly-col" title="' + escapeHtml(full) + '">' +
        '<div class="monthly-bar" aria-label="' + escapeHtml(full) + '">' +
          '<span class="monthly-fill" style="height:' + pct + '%"></span>' +
        '</div>' +
        '<span class="monthly-month">' + escapeHtml(monthShortLabel(key)) + '</span>' +
        '<span class="monthly-sum">' +
          '<span class="monthly-sum-full">' + escapeHtml(formatMoney(amount)) + '</span>' +
          '<span class="monthly-sum-short">' + escapeHtml(formatCompactMoney(amount)) + '</span>' +
        '</span>' +
        '</div>';
    }).join('');
    block.hidden = false;
  }

  /* ---------- Отчёты команды ---------- */

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return String(Math.round(n / 1024 / 102.4) / 10).replace('.', ',') + ' МБ';
    if (n >= 1024) return Math.round(n / 1024) + ' КБ';
    return n + ' Б';
  }

  function renderReportsList(list) {
    var wrap = $('#reportsList');
    var empty = $('#reportsEmpty');
    if (!wrap) return;
    if (!list || !list.length) {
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
          '<span class="tag">' + escapeHtml(r.campaignTitle || 'На усмотрение проекта') + '</span>' +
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

  function fetchReports() {
    if (typeof fetch !== 'function') return Promise.resolve();
    return fetch('/api/reports', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        renderReportsList(data && data.reports ? data.reports : []);
      })
      .catch(function () {
        renderReportsList([]);
      });
  }

  /* ---------- Стена благодарности ---------- */

  var wallCampaign = 'all';

  function renderWallFilters() {
    var wrap = $('#wallFilters');
    if (!wrap) return;
    var exists = wallCampaign === 'all';
    if (!exists) {
      for (var i = 0; i < campaigns.length; i++) {
        if (campaigns[i].id === wallCampaign) {
          exists = true;
          break;
        }
      }
      if (!exists) wallCampaign = 'all';
    }
    var html = ['<button type="button" class="chip' + (wallCampaign === 'all' ? ' is-active' : '') +
      '" data-wall-campaign="all" aria-pressed="' + (wallCampaign === 'all' ? 'true' : 'false') + '">Все</button>'];
    campaigns.forEach(function (c) {
      var active = wallCampaign === c.id;
      html.push('<button type="button" class="chip' + (active ? ' is-active' : '') +
        '" data-wall-campaign="' + escapeHtml(c.id) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        escapeHtml(c.title) + '</button>');
    });
    wrap.innerHTML = html.join('');
  }

  function renderWall(data) {
    var feed = $('#wallFeed');
    var supportersEl = $('#wallSupporters');
    if (!feed || !supportersEl) return;
    var recent = (data && data.recent) || [];
    var supporters = (data && data.supporters) || [];

    var feedEmpty = $('#wallFeedEmpty');
    if (!recent.length) {
      feed.innerHTML = '';
      if (feedEmpty) feedEmpty.hidden = false;
    } else {
      if (feedEmpty) feedEmpty.hidden = true;
      feed.innerHTML = recent.map(function (item) {
        return '<li class="wall-item">' +
          '<div class="wall-item-head"><strong class="wall-name">' + escapeHtml(item.name) + '</strong>' +
          '<span class="wall-amount">' + formatMoney(item.amount) + (item.monthly ? ' / мес.' : '') + '</span></div>' +
          '<div class="wall-item-meta">' + escapeHtml(item.campaignTitle) + ' · ' + escapeHtml(formatDateTime(item.createdAt)) + '</div>' +
          (item.comment ? '<p class="wall-comment">«' + escapeHtml(item.comment) + '»</p>' : '') +
          '</li>';
      }).join('');
    }

    var supEmpty = $('#wallSupportersEmpty');
    if (!supporters.length) {
      supportersEl.innerHTML = '';
      if (supEmpty) supEmpty.hidden = false;
    } else {
      if (supEmpty) supEmpty.hidden = true;
      supportersEl.innerHTML = supporters.map(function (s, i) {
        var rank = String(i + 1);
        if (rank.length < 2) rank = '0' + rank;
        var count = Number(s.count) || 0;
        var badge = count >= 3
          ? '<span class="wall-supporter-badge">Постоянный сторонник · ' +
            escapeHtml(String(count)) + ' ' + plural(count, ['пожертвование', 'пожертвования', 'пожертвований']) + '</span>'
          : '';
        return '<li class="wall-supporter">' +
          '<span class="wall-rank">' + rank + '</span>' +
          '<span class="wall-supporter-name">' + escapeHtml(s.name) + badge + '</span>' +
          '<span class="wall-supporter-total">' + formatMoney(s.total) + '</span>' +
          '</li>';
      }).join('');
    }
  }

  function fetchWall() {
    if (typeof fetch !== 'function') return Promise.resolve();
    var url = '/api/wall';
    if (wallCampaign && wallCampaign !== 'all') {
      url += '?campaign=' + encodeURIComponent(wallCampaign);
    }
    return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        renderWall(data || { recent: [], supporters: [] });
      })
      .catch(function () {
        renderWall({ recent: [], supporters: [] });
      });
  }

  /* ---------- Новости проекта ---------- */

  function formatNewsDate(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      var parts = value.split('-');
      return parts[2] + '.' + parts[1] + '.' + parts[0];
    }
    return formatDateTime(value);
  }

  var NEWS_PAGE = 3;
  var newsAll = [];
  var newsShown = 0;

  function renderNewsList(list) {
    var wrap = $('#newsList');
    var empty = $('#newsEmpty');
    var moreWrap = $('#newsMoreWrap');
    if (!wrap) return;
    newsAll = Array.isArray(list) ? list : [];
    newsShown = 0;
    wrap.innerHTML = '';
    if (moreWrap) moreWrap.hidden = true;
    if (!newsAll.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    showMoreNews();
  }

  function showMoreNews() {
    var wrap = $('#newsList');
    var moreWrap = $('#newsMoreWrap');
    if (!wrap) return;
    var next = newsAll.slice(newsShown, newsShown + NEWS_PAGE);
    if (!next.length) {
      if (moreWrap) moreWrap.hidden = true;
      return;
    }
    var html = next.map(function (n) {
      var imageUrl = n.imageUrl && window.errigApiUrl ? window.errigApiUrl(n.imageUrl) : n.imageUrl;
      return '<article class="news-card">' +
        (imageUrl ? '<img class="news-image" src="' + escapeHtml(imageUrl) + '" alt="" loading="lazy">' : '') +
        '<div class="news-body">' +
          '<span class="news-date">' + escapeHtml(formatNewsDate(n.date)) + '</span>' +
          '<h3 class="news-title">' + escapeHtml(n.title) + '</h3>' +
          '<p class="news-text">' + escapeHtml(n.text) + '</p>' +
        '</div>' +
        '</article>';
    }).join('');
    wrap.insertAdjacentHTML('beforeend', html);
    newsShown += next.length;
    if (moreWrap) moreWrap.hidden = newsShown >= newsAll.length;
  }

  function fetchNews() {
    if (typeof fetch !== 'function') return Promise.resolve();
    return fetch('/api/news', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        renderNewsList(data && data.news ? data.news : []);
      })
      .catch(function () {
        renderNewsList([]);
      });
  }

  /* ---------- Форма пожертвования ---------- */

  var overlay = $('#donateOverlay');
  var modal = overlay ? $('.modal', overlay) : null;
  var form = $('#donateForm');
  var currentStep = 1;
  var modalState = { campaignId: 'general', monthly: false, amount: 1000, name: '', email: '', comment: '', anonymous: false, notify: false };
  var lastOpener = null;

  function showError(sel, message) {
    var el = $(sel);
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function hideError(sel) {
    var el = $(sel);
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
  }

  function fillCampaignSelect() {
    var sel = $('#donateCampaign');
    if (!sel) return;
    var prev = sel.value;
    var opts = ['<option value="general">На усмотрение проекта</option>'];
    campaigns.forEach(function (c) {
      if (isCampaignCompleted(c)) return;
      opts.push('<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.title) + '</option>');
    });
    sel.innerHTML = opts.join('');
    if (prev) {
      sel.value = prev;
      if (sel.selectedIndex < 0) sel.selectedIndex = 0;
    }
  }

  function renderChips() {
    var wrap = $('#amountChips');
    if (!wrap) return;
    wrap.innerHTML = DATA.presets.map(function (v) {
      return '<button type="button" class="chip" data-amount="' + v + '">' + formatNumber(v) + ' ₽</button>';
    }).join('');
  }

  function syncChips() {
    var input = $('#donateAmount');
    var current = input ? String(Math.round(Number(input.value))) : '';
    $$('#amountChips .chip').forEach(function (chip) {
      chip.classList.toggle('is-active', chip.getAttribute('data-amount') === current);
    });
  }

  function syncMonthly() {
    $$('.seg-btn').forEach(function (btn) {
      var active = (btn.getAttribute('data-monthly') === '1') === !!modalState.monthly;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function selectedMethod() {
    var checked = form ? $('input[name="method"]:checked', form) : null;
    return checked ? checked.value : 'sbp';
  }

  function syncMethods() {
    $$('.method-option', form).forEach(function (label) {
      var radio = $('input[type="radio"]', label);
      label.classList.toggle('is-checked', !!(radio && radio.checked));
    });
    var isRequisites = selectedMethod() === 'requisites';
    var note = $('#requisitesNote');
    if (note) note.hidden = !isRequisites;
    if (isRequisites) ensureDonateRequisites();
  }

  function renderSummary(el, rows, totalIndex) {
    if (!el) return;
    el.innerHTML = rows.map(function (row, i) {
      var cls = 'summary-row' + (i === totalIndex ? ' summary-total' : '');
      return '<div class="' + cls + '"><dt>' + escapeHtml(row[0]) + '</dt><dd>' + escapeHtml(row[1]) + '</dd></div>';
    }).join('');
  }

  function effectiveMonthly() {
    return !!modalState.monthly && selectedMethod() !== 'requisites';
  }

  function renderDonateSummary() {
    var monthly = effectiveMonthly();
    renderSummary($('#donateSummary'), [
      ['Сумма', formatMoney(modalState.amount) + (monthly ? ' / месяц' : '')],
      ['Направление', campaignTitle(modalState.campaignId)],
      ['От кого', modalState.anonymous ? 'Анонимно' : (modalState.name || 'Без имени')]
    ], 0);
    var note = $('#monthlyNote');
    if (note) note.hidden = !monthly;
  }

  function setStep(n) {
    currentStep = n;
    $$('.step', form).forEach(function (sec) {
      sec.hidden = Number(sec.getAttribute('data-step')) !== n;
    });
    $$('#donateSteps li').forEach(function (li) {
      var ind = Number(li.getAttribute('data-step-ind'));
      li.classList.toggle('is-active', ind === n);
      li.classList.toggle('is-done', ind < n);
    });
    var back = $('#donateBack');
    if (back) back.hidden = n === 1;
    var next = $('#donateNext');
    if (next) {
      next.disabled = false;
      next.textContent = n === 1 ? 'Продолжить' : (n === 2 ? 'К оплате' : 'Подтвердить пожертвование');
    }
    hideError('#step1Error');
    hideError('#step2Error');
    hideError('#step3Error');
    if (n === 3) renderDonateSummary();
  }

  /* ---------- Память имени и e-mail ---------- */

  function readDonorProfile() {
    try {
      var raw = localStorage.getItem(LS_PROFILE);
      if (!raw) return { name: '', email: '' };
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return { name: '', email: '' };
      return {
        name: typeof parsed.name === 'string' ? parsed.name : '',
        email: typeof parsed.email === 'string' ? parsed.email : ''
      };
    } catch (e) {
      return { name: '', email: '' };
    }
  }

  function writeDonorProfile(name, email) {
    try {
      var n = String(name || '').trim();
      var m = String(email || '').trim();
      if (!n && !m) {
        localStorage.removeItem(LS_PROFILE);
        return;
      }
      localStorage.setItem(LS_PROFILE, JSON.stringify({ name: n, email: m }));
    } catch (e) {
      /* ignore */
    }
  }

  function forgetDonorField(field) {
    var profile = readDonorProfile();
    if (!profile[field]) return;
    profile[field] = '';
    writeDonorProfile(profile.name, profile.email);
  }

  function resetForm(campaignId) {
    var picked = findCampaign(campaignId);
    modalState = {
      campaignId: picked && !isCampaignCompleted(picked) ? picked.id : 'general',
      monthly: false,
      amount: 1000,
      name: '',
      email: '',
      comment: '',
      anonymous: false,
      notify: false
    };
    var sel = $('#donateCampaign');
    if (sel) sel.value = modalState.campaignId;
    var amount = $('#donateAmount');
    if (amount) amount.value = String(modalState.amount);
    syncChips();
    syncMonthly();
    var profile = readDonorProfile();
    var nameField = $('#donateName');
    if (nameField) nameField.value = profile.name;
    var emailField = $('#donateEmail');
    if (emailField) emailField.value = profile.email;
    var commentField = $('#donateComment');
    if (commentField) commentField.value = '';
    var anon = $('#donateAnonymous');
    if (anon) anon.checked = false;
    var notify = $('#donateNotify');
    if (notify) notify.checked = false;
    var consent = $('#donateConsent');
    if (consent) consent.checked = false;
    $$('input[name="method"]', form).forEach(function (r) {
      r.checked = r.value === 'sbp';
    });
    syncMethods();
    submitting = false;
    if (form) form.hidden = false;
  }

  function openDonate(campaignId) {
    if (!overlay || !modal) return;
    lastOpener = document.activeElement;
    resetForm(campaignId);
    overlay.hidden = false;
    document.body.classList.add('modal-open');
    setStep(1);
    try {
      modal.focus({ preventScroll: true });
    } catch (e) {
      modal.focus();
    }
  }

  function closeDonate() {
    if (!overlay) return;
    overlay.hidden = true;
    document.body.classList.remove('modal-open');
    if (lastOpener && typeof lastOpener.focus === 'function') {
      try {
        lastOpener.focus({ preventScroll: true });
      } catch (e) {
        /* ignore */
      }
    }
  }

  var submitting = false;

  function setSubmitting(on) {
    submitting = on;
    var next = $('#donateNext');
    if (!next) return;
    next.disabled = on;
    next.textContent = on ? 'Создаём платёж…' : (currentStep === 1 ? 'Продолжить' : (currentStep === 2 ? 'К оплате' : 'Подтвердить пожертвование'));
  }

  function submitDonation() {
    if (submitting) return;
    hideError('#step3Error');
    setSubmitting(true);

    var payload = {
      campaignId: modalState.campaignId,
      amount: modalState.amount,
      monthly: !!modalState.monthly,
      method: selectedMethod(),
      name: modalState.anonymous ? '' : (modalState.name || ''),
      email: modalState.email || '',
      comment: modalState.comment || '',
      anonymous: !!modalState.anonymous,
      notify: !!modalState.notify,
      donorToken: getDonorToken()
    };

    fetch('/api/donations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          var message = (result.data && result.data.error) || 'Не удалось создать платёж. Попробуйте ещё раз.';
          if (result.data && result.data.detail) message += ' (' + result.data.detail + ')';
          setSubmitting(false);
          showError('#step3Error', message);
          return;
        }
        var data = result.data || {};
        if (data.donorToken) saveDonorToken(data.donorToken);
        writeDonorProfile(modalState.name, modalState.email);
        if (data.confirmationUrl) {
          window.location.assign(data.confirmationUrl);
          return;
        }
        if (data.paymentPageUrl) {
          window.location.assign(window.errigPageUrl ? window.errigPageUrl(data.paymentPageUrl) : data.paymentPageUrl);
          return;
        }
        setSubmitting(false);
        showError('#step3Error', 'Сервер не вернул ссылку на оплату. Попробуйте ещё раз.');
      })
      .catch(function () {
        setSubmitting(false);
        showError('#step3Error', 'Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.');
      });
  }

  function handleNext() {
    if (currentStep === 1) {
      var input = $('#donateAmount');
      var raw = input ? String(input.value).replace(',', '.').trim() : '';
      var amount = Math.round(Number(raw));
      if (!raw || !isFinite(amount) || amount < DATA.minAmount) {
        showError('#step1Error', 'Укажите сумму от ' + formatNumber(DATA.minAmount) + ' ₽');
        return;
      }
      if (amount > DATA.maxAmount) {
        showError('#step1Error', 'Сумма не должна превышать ' + formatNumber(DATA.maxAmount) + ' ₽');
        return;
      }
      modalState.amount = amount;
      var sel = $('#donateCampaign');
      modalState.campaignId = sel && findCampaign(sel.value) ? sel.value : 'general';
      hideError('#step1Error');
      setStep(2);
    } else if (currentStep === 2) {
      var emailEl = $('#donateEmail');
      var email = emailEl ? emailEl.value.trim() : '';
      if (!email) {
        showError('#step2Error', 'Укажите e-mail — на него придёт электронный чек');
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        showError('#step2Error', 'Проверьте адрес электронной почты');
        return;
      }
      var consentEl = $('#donateConsent');
      if (consentEl && !consentEl.checked) {
        showError('#step2Error', 'Отметьте согласие на обработку персональных данных');
        return;
      }
      var nameEl = $('#donateName');
      var commentEl = $('#donateComment');
      var anonEl = $('#donateAnonymous');
      var notifyEl = $('#donateNotify');
      modalState.name = nameEl ? nameEl.value.trim() : '';
      modalState.email = email;
      modalState.comment = commentEl ? commentEl.value.trim() : '';
      modalState.anonymous = !!(anonEl && anonEl.checked);
      modalState.notify = !!(notifyEl && notifyEl.checked);
      hideError('#step2Error');
      setStep(3);
    } else if (currentStep === 3) {
      submitDonation();
    }
  }

  function handleBack() {
    if (currentStep > 1) {
      if (currentStep === 2) {
        /* сохраняем введённые данные, чтобы не потерять их при возврате */
        var nameEl = $('#donateName');
        var emailEl = $('#donateEmail');
        var commentEl = $('#donateComment');
        var anonEl = $('#donateAnonymous');
        if (nameEl) modalState.name = nameEl.value.trim();
        if (emailEl) modalState.email = emailEl.value.trim();
        if (commentEl) modalState.comment = commentEl.value.trim();
        if (anonEl) modalState.anonymous = anonEl.checked;
      }
      setStep(currentStep - 1);
    }
  }

  /* ---------- Копирование реквизитов ---------- */

  function copyText(text) {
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

  function flashButton(btn, text) {
    var original = btn.getAttribute('data-original') || btn.textContent;
    btn.setAttribute('data-original', original);
    btn.textContent = text;
    window.setTimeout(function () {
      btn.textContent = original;
    }, 2000);
  }

  function initCopy() {
    var btn = $('#copyRequisites');
    var card = $('#legalDetails');
    if (!btn || !card) return;
    btn.addEventListener('click', function () {
      var lines = $$('.legal-row', card).map(function (row) {
        var dt = $('dt', row);
        var dd = $('dd', row);
        return (dt ? dt.textContent.trim() : '') + ': ' + (dd ? dd.textContent.trim() : '');
      });
      copyText(lines.join('\n')).then(function () {
        flashButton(btn, 'Скопировано ✓');
      }).catch(function () {
        flashButton(btn, 'Не удалось скопировать');
      });
    });
  }

  /* ---------- Реквизиты для перевода по реквизитам ---------- */

  var publicRequisites = null;
  var donateRequisitesText = '';
  var donateRequisitesLoading = false;

  function requisitesFallbackText() {
    return 'Получатель: АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)\n' +
      'ИНН 0600021267 · КПП 060001001 · ОГРН 1250600002839\n' +
      'Назначение платежа: Пожертвование на уставную деятельность';
  }

  function requisitesToText(req, purpose) {
    if (!req) return requisitesFallbackText();
    var lines = [
      'Получатель: ' + req.recipient,
      'ИНН: ' + req.inn + ' · КПП: ' + req.kpp + ' · ОГРН: ' + req.ogrn,
      'Расчётный счёт: ' + req.account,
      'Банк: ' + req.bank,
      'БИК: ' + req.bik,
      'Корреспондентский счёт: ' + req.corrAccount
    ];
    if (req.address) lines.push('Адрес: ' + req.address);
    lines.push('Назначение платежа: ' + purpose);
    return lines.join('\n');
  }

  function paintDonateRequisites() {
    var content = $('#requisitesNoteContent');
    if (!content) return;
    if (!publicRequisites) {
      content.innerHTML =
        '<p><span class="req-cap">Получатель</span>АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)</p>' +
        '<p><span class="req-cap">ИНН · КПП · ОГРН</span>0600021267 · 060001001 · 1250600002839</p>' +
        '<p><span class="req-cap">Назначение платежа</span>Пожертвование на уставную деятельность</p>' +
        '<p class="field-hint">Полные банковские реквизиты появятся, когда команда проекта заполнит их в панели.</p>';
      donateRequisitesText = requisitesFallbackText();
      return;
    }
    var r = publicRequisites;
    content.innerHTML =
      '<p><span class="req-cap">Получатель</span>' + escapeHtml(r.recipient) + '</p>' +
      '<p><span class="req-cap">ИНН · КПП · ОГРН</span>' + escapeHtml(r.inn + ' · ' + r.kpp + ' · ' + r.ogrn) + '</p>' +
      '<p><span class="req-cap">Расчётный счёт</span>' + escapeHtml(r.account) + '</p>' +
      '<p><span class="req-cap">Банк</span>' + escapeHtml(r.bank) + '</p>' +
      '<p><span class="req-cap">БИК</span>' + escapeHtml(r.bik) + '</p>' +
      '<p><span class="req-cap">Корреспондентский счёт</span>' + escapeHtml(r.corrAccount) + '</p>' +
      '<p><span class="req-cap">Назначение платежа</span>Пожертвование на уставную деятельность <span class="req-note">(номер пожертвования присвоится после подтверждения)</span></p>';
    donateRequisitesText = requisitesToText(r, 'Пожертвование на уставную деятельность (номер присваивается после подтверждения)');
  }

  function ensureDonateRequisites() {
    var content = $('#requisitesNoteContent');
    if (!content) return;
    if (publicRequisites) {
      paintDonateRequisites();
      return;
    }
    if (donateRequisitesLoading) return;
    if (typeof fetch !== 'function') {
      paintDonateRequisites();
      return;
    }
    donateRequisitesLoading = true;
    fetch('/api/requisites', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        donateRequisitesLoading = false;
        if (data && data.account && data.bik && data.bank && data.corrAccount) {
          publicRequisites = data;
        }
        paintDonateRequisites();
      })
      .catch(function () {
        donateRequisitesLoading = false;
        paintDonateRequisites();
      });
  }

  function initDonateRequisitesCopy() {
    var btn = $('#copyRequisitesNote');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var text = donateRequisitesText || requisitesFallbackText();
      copyText(text).then(function () {
        flashButton(btn, 'Скопировано ✓');
      }).catch(function () {
        flashButton(btn, 'Не удалось скопировать');
      });
    });
  }

  /* ---------- События ---------- */

  function bindEvents() {
    document.addEventListener('click', function (e) {
      var target = e.target;
      if (!target || !target.closest) return;

      var openBtn = target.closest('[data-open-donate]');
      if (openBtn) {
        e.preventDefault();
        openDonate('general');
        return;
      }

      var donateBtn = target.closest('[data-donate]');
      if (donateBtn) {
        e.preventDefault();
        openDonate(donateBtn.getAttribute('data-donate'));
        return;
      }

      var chip = target.closest('#amountChips .chip');
      if (chip) {
        var input = $('#donateAmount');
        if (input) input.value = chip.getAttribute('data-amount');
        syncChips();
        hideError('#step1Error');
        return;
      }

      var wallFilter = target.closest('[data-wall-campaign]');
      if (wallFilter) {
        var nextCampaign = wallFilter.getAttribute('data-wall-campaign') || 'all';
        if (nextCampaign !== wallCampaign) {
          wallCampaign = nextCampaign;
          renderWallFilters();
          fetchWall();
        }
        return;
      }

      var newsMore = target.closest('#newsMoreBtn');
      if (newsMore) {
        e.preventDefault();
        showMoreNews();
        return;
      }

      var seg = target.closest('.seg-btn');
      if (seg) {
        modalState.monthly = seg.getAttribute('data-monthly') === '1';
        syncMonthly();
        return;
      }

      var methodOpt = target.closest('.method-option');
      if (methodOpt && form) {
        var radio = $('input[type="radio"]', methodOpt);
        if (radio) {
          radio.checked = true;
          syncMethods();
          if (currentStep === 3) renderDonateSummary();
        }
        return;
      }
    });

    var amountInput = $('#donateAmount');
    if (amountInput) {
      amountInput.addEventListener('input', function () {
        syncChips();
        hideError('#step1Error');
      });
    }

    var donorNameInput = $('#donateName');
    if (donorNameInput) {
      donorNameInput.addEventListener('input', function () {
        if (!donorNameInput.value.trim()) forgetDonorField('name');
      });
    }
    var donorEmailInput = $('#donateEmail');
    if (donorEmailInput) {
      donorEmailInput.addEventListener('input', function () {
        if (!donorEmailInput.value.trim()) forgetDonorField('email');
      });
    }

    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
      });
      form.addEventListener('change', function (e) {
        if (e.target && e.target.name === 'method') {
          syncMethods();
          if (currentStep === 3) renderDonateSummary();
        }
        if (e.target && e.target.id === 'donateConsent') hideError('#step2Error');
      });
      form.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var t = e.target;
        if (!t || t.tagName !== 'INPUT') return;
        if (t.type === 'checkbox' || t.type === 'radio') return;
        e.preventDefault();
        handleNext();
      });
    }

    var nextBtn = $('#donateNext');
    if (nextBtn) nextBtn.addEventListener('click', handleNext);
    var backBtn = $('#donateBack');
    if (backBtn) backBtn.addEventListener('click', handleBack);

    var closeBtn = $('#donateClose');
    if (closeBtn) closeBtn.addEventListener('click', closeDonate);

    if (overlay) {
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) closeDonate();
      });
      overlay.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          closeDonate();
          return;
        }
        if (e.key === 'Tab' && modal) {
          var focusables = $$('button, [href], input, select, textarea', modal).filter(function (el) {
            return !el.disabled && el.offsetParent !== null;
          });
          if (!focusables.length) return;
          var first = focusables[0];
          var last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      });
    }

    initCopy();
    initDonateRequisitesCopy();
  }

  function fetchCampaigns() {
    if (typeof fetch !== 'function') return Promise.resolve();
    return fetch('/api/campaigns', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) {
        return resp.ok ? resp.json() : null;
      })
      .then(function (data) {
        if (data && Array.isArray(data.campaigns)) {
          campaigns = data.campaigns;
          var prevWallCampaign = wallCampaign;
          renderWallFilters();
          if (prevWallCampaign !== wallCampaign) fetchWall();
          fillCampaignSelect();
          updateAll();
        }
      })
      .catch(function () {
        /* сервер недоступен — остаются сборы из data.js */
      });
  }

  function openFromQuery() {
    var params = new URLSearchParams(window.location.search);
    if (params.get('donate') !== '1') return;
    var campaignId = params.get('campaign') || 'general';
    openDonate(campaignId);

    var amount = Math.round(Number(params.get('amount') || 0));
    if (isFinite(amount) && amount >= DATA.minAmount) {
      modalState.amount = Math.min(amount, DATA.maxAmount);
      var input = $('#donateAmount');
      if (input) input.value = String(modalState.amount);
      syncChips();
    }
    if (params.get('monthly') === '1') {
      modalState.monthly = true;
      syncMonthly();
    }
    var method = params.get('method');
    if (method === 'sbp' || method === 'card' || method === 'requisites') {
      $$('input[name="method"]', form).forEach(function (r) {
        r.checked = r.value === method;
      });
      syncMethods();
    }
    var name = params.get('name');
    if (name) {
      var nameInput = $('#donateName');
      if (nameInput) nameInput.value = String(name).slice(0, 80);
    }
    var email = params.get('email');
    if (email) {
      var emailInput = $('#donateEmail');
      if (emailInput) emailInput.value = String(email).slice(0, 120);
    }
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    } catch (err) {
      /* ignore */
    }
  }

  /* ---------- Кнопка «Наверх» ---------- */

  function initToTop() {
    var btn = $('#toTopBtn');
    if (!btn) return;
    var ticking = false;
    function sync() {
      ticking = false;
      var threshold = window.innerHeight || 600;
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      btn.hidden = y <= threshold;
    }
    function onScroll() {
      if (ticking) return;
      ticking = true;
      if (window.requestAnimationFrame) window.requestAnimationFrame(sync);
      else window.setTimeout(sync, 100);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) onScroll();
    });
    btn.addEventListener('click', function () {
      var smooth = false;
      try {
        smooth = 'scrollBehavior' in document.documentElement.style;
      } catch (e) {
        /* ignore */
      }
      if (smooth) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        window.scrollTo(0, 0);
      }
    });
    sync();
  }

  function init() {
    initTheme();
    renderStats();
    renderExpenses();
    fillCampaignSelect();
    renderWallFilters();
    renderChips();
    if (modal) modal.setAttribute('tabindex', '-1');
    updateAll();
    bindEvents();
    initToTop();
    fetchState();
    fetchReports();
    fetchWall();
    fetchNews();
    fetchCampaigns().then(function () {
      openFromQuery();
    });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {
        fetchState();
        fetchCampaigns();
        fetchReports();
        fetchWall();
        fetchNews();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        fetchState();
        fetchCampaigns();
        fetchReports();
        fetchWall();
        fetchNews();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
