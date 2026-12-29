/* ЕРРИГ ШОУ — публичная страница договора пожертвования. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var rubFmt = new Intl.NumberFormat('ru-RU');

  var ORG_FALLBACK = {
    recipient: 'АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)',
    inn: '0600021267',
    kpp: '060001001',
    ogrn: '1250600002839',
    address: '386230, Республика Ингушетия, г. Карабулак, ул. Чапаева, двлд. 12',
    account: '',
    bank: '',
    bik: '',
    corrAccount: ''
  };

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatDateRu(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch (e) {
      return '';
    }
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

  /* ---------- Сумма прописью ---------- */

  function pluralForm(n, forms) {
    var abs = Math.abs(n) % 100;
    var d = abs % 10;
    if (abs > 10 && abs < 20) return forms[2];
    if (d > 1 && d < 5) return forms[1];
    if (d === 1) return forms[0];
    return forms[2];
  }

  var WORDS_ONES_M = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  var WORDS_ONES_F = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  var WORDS_TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
  var WORDS_TENS = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
  var WORDS_HUNDREDS = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
  var GROUP_FORMS = [
    ['', '', ''],
    ['тысяча', 'тысячи', 'тысяч'],
    ['миллион', 'миллиона', 'миллионов'],
    ['миллиард', 'миллиарда', 'миллиардов']
  ];

  function triadToWords(n, feminine) {
    var words = [];
    var h = Math.floor(n / 100);
    var t = Math.floor((n % 100) / 10);
    var o = n % 10;
    if (h) words.push(WORDS_HUNDREDS[h]);
    if (t === 1) {
      words.push(WORDS_TEENS[o]);
    } else {
      if (t) words.push(WORDS_TENS[t]);
      if (o) words.push((feminine ? WORDS_ONES_F : WORDS_ONES_M)[o]);
    }
    return words.join(' ');
  }

  function amountInWords(amount) {
    var total = Math.max(0, Math.round(Number(amount) || 0));
    var groups = [];
    var rest = total;
    while (rest > 0) {
      groups.push(rest % 1000);
      rest = Math.floor(rest / 1000);
    }
    var parts = [];
    for (var i = groups.length - 1; i >= 0; i--) {
      var g = groups[i];
      if (!g) continue;
      var forms = GROUP_FORMS[i] || ['', '', ''];
      parts.push(triadToWords(g, i === 1) + ' ' + pluralForm(g, forms));
    }
    if (!parts.length) parts.push('ноль');
    var words = parts.join(' ') + ' ' + pluralForm(total, ['рубль', 'рубля', 'рублей']);
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  /* ---------- Отрисовка договора ---------- */

  function recipientHtml(org) {
    var lines = [];
    lines.push('<strong>' + escapeHtml(org.recipient) + '</strong>');
    lines.push('<span class="dogovor-party-line">ИНН ' + escapeHtml(org.inn) +
      ' · КПП ' + escapeHtml(org.kpp) + ' · ОГРН ' + escapeHtml(org.ogrn) + '</span>');
    if (org.address) {
      lines.push('<span class="dogovor-party-line">' + escapeHtml(org.address) + '</span>');
    }
    if (org.account && org.bank) {
      lines.push('<span class="dogovor-party-line">Р/с ' + escapeHtml(org.account) + ' в ' + escapeHtml(org.bank) + '</span>');
    } else if (org.bank) {
      lines.push('<span class="dogovor-party-line">Банк: ' + escapeHtml(org.bank) + '</span>');
    }
    if (org.bik || org.corrAccount) {
      lines.push('<span class="dogovor-party-line">' +
        (org.bik ? 'БИК ' + escapeHtml(org.bik) : '') +
        (org.bik && org.corrAccount ? ' · ' : '') +
        (org.corrAccount ? 'к/с ' + escapeHtml(org.corrAccount) : '') + '</span>');
    }
    return lines.join('');
  }

  function renderDogovor(data, requisites) {
    var org = {};
    var key;
    for (key in ORG_FALLBACK) {
      if (Object.prototype.hasOwnProperty.call(ORG_FALLBACK, key)) org[key] = ORG_FALLBACK[key];
    }
    if (requisites && typeof requisites === 'object') {
      for (key in requisites) {
        if (Object.prototype.hasOwnProperty.call(requisites, key) && requisites[key]) org[key] = requisites[key];
      }
    }

    var number = data.number || '—';
    var dateStr = formatDateRu(data.paidAt || data.createdAt);
    var donorName = data.anonymous || !data.name ? 'Анонимный жертвователь' : data.name;
    var purpose = data.campaignId && data.campaignId !== 'general'
      ? 'Сбор «' + (data.campaignTitle || 'Сбор') + '»'
      : 'Уставная деятельность организации';

    document.title = 'Договор пожертвования № ' + number + ' — Ерриг Шоу';
    setText('dogovorNumber', '№ ' + number);
    setText('dogovorDate', dateStr ? 'от ' + dateStr : '');

    var donorEl = $('dogovorDonor');
    if (donorEl) donorEl.textContent = donorName;
    var recipientEl = $('dogovorRecipient');
    if (recipientEl) recipientEl.innerHTML = recipientHtml(org);

    setText('dogovorNumberRow', number);
    setText('dogovorDateRow', dateStr || '—');
    setText('dogovorAmount', formatMoney(data.amount));
    setText('dogovorAmountWords', '(' + amountInWords(data.amount) + ')');
    setText('dogovorPurpose', purpose);
    setText('dogovorSignDonor', donorName);
  }

  function showNotFound() {
    show('dogovorContent', false);
    show('dogovorNotFound', true);
  }

  function loadDogovor() {
    var params = new URLSearchParams(window.location.search);
    var id = (params.get('id') || '').trim();
    if (!id || typeof fetch !== 'function') {
      showNotFound();
      return;
    }

    var back = $('dogovorBack');
    if (back) back.setAttribute('href', 'payment.html?id=' + encodeURIComponent(id));
    var notPaidLink = $('dogovorNotPaidLink');
    if (notPaidLink) notPaidLink.setAttribute('href', 'payment.html?id=' + encodeURIComponent(id));

    var donationPromise = fetch('/api/donations/' + encodeURIComponent(id), {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (data) {
        return { ok: resp.ok, data: data };
      });
    });
    var requisitesPromise = fetch('/api/requisites', {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }).then(function (resp) {
      return resp.ok ? resp.json() : null;
    }).catch(function () {
      return null;
    });

    Promise.all([donationPromise, requisitesPromise])
      .then(function (results) {
        var result = results[0];
        var requisites = results[1];
        if (!result.ok || !result.data || !result.data.id) {
          showNotFound();
          return;
        }
        var donation = result.data;
        if (donation.status !== 'succeeded') {
          show('dogovorContent', false);
          show('dogovorNotPaid', true);
          return;
        }
        renderDogovor(donation, requisites);
      })
      .catch(function () {
        showNotFound();
      });
  }

  function init() {
    initTheme();
    var printBtn = $('printDogovorBtn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        try {
          window.print();
        } catch (e) {
          /* ignore */
        }
      });
    }
    loadDogovor();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
