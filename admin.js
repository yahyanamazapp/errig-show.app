/* ЕРРИГ ШОУ — панель команды: публикация отчётов и анонсы сборов. */

(function () {
  'use strict';

  var LS_THEME = 'errig_show_theme_v1';
  var SS_ADMIN = 'errig_admin_token_v1';
  var DATA = window.ERRIG_DATA || { campaigns: [] };
  var rubFmt = new Intl.NumberFormat('ru-RU');

  var MAX_FILES = 4;
  var MAX_FILE_SIZE = 4 * 1024 * 1024;
  var ALLOWED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

  var adminToken = '';
  var selectedFiles = [];
  var reportSubmitting = false;

  function $(id) {
    return document.getElementById(id);
  }

  function formatMoney(n) {
    return rubFmt.format(Math.round(Number(n) || 0)) + ' ₽';
  }

  function formatFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return String(Math.round(n / 1024 / 102.4) / 10).replace('.', ',') + ' МБ';
    if (n >= 1024) return Math.round(n / 1024) + ' КБ';
    return n + ' Б';
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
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

  /* ---------- Запросы к панели ---------- */

  function adminRequest(method, url, body) {
    var headers = { Accept: 'application/json', 'X-Admin-Token': adminToken };
    var options = { method: method, headers: headers, cache: 'no-store' };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return fetch(url, options).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (data) {
        return { ok: resp.ok, status: resp.status, data: data };
      });
    });
  }

  function handleAuthFailure(result) {
    if (result && result.status === 401) {
      logout();
      setText('adminLoginError', (result.data && result.data.error) || 'Неверный пароль панели');
      show('adminLoginError', true);
      return true;
    }
    return false;
  }

  function logout() {
    adminToken = '';
    try {
      sessionStorage.removeItem(SS_ADMIN);
    } catch (e) {
      /* ignore */
    }
    show('adminPanel', false);
    show('adminLogin', true);
  }

  /* ---------- Заполнение списков ---------- */

  function fillCampaignSelects() {
    var list = adminCampaignsLoaded ? adminCampaigns : (DATA.campaigns || []);
    var allOpts = ['<option value="general">На усмотрение проекта</option>'];
    list.forEach(function (c) {
      allOpts.push('<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.title) + (c.hidden ? ' (скрыт)' : '') + '</option>');
    });
    var reportSel = $('reportCampaign');
    if (reportSel) {
      var prev = reportSel.value;
      reportSel.innerHTML = allOpts.join('');
      if (prev) {
        reportSel.value = prev;
        if (reportSel.selectedIndex < 0) reportSel.selectedIndex = 0;
      }
    }
    var announceSel = $('announceCampaign');
    if (announceSel) {
      announceSel.innerHTML = list.filter(function (c) { return !c.hidden; }).map(function (c) {
        return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.title) + '</option>';
      }).join('');
    }
    var donSel = $('donCampaign');
    if (donSel) {
      var dprev = donSel.value;
      donSel.innerHTML = '<option value="all">Все направления</option>' + allOpts.join('');
      if (dprev) {
        donSel.value = dprev;
        if (donSel.selectedIndex < 0) donSel.selectedIndex = 0;
      }
    }
  }

  /* ---------- Состояние ---------- */

  function formatShare(share) {
    var n = Math.round((Number(share) || 0) * 10) / 10;
    return String(n).replace('.', ',') + '%';
  }

  function renderPaymentMethods(summary) {
    var wrap = $('adminMethods');
    if (!wrap) return;
    if (!summary || !summary.all || !summary.month) {
      wrap.innerHTML = '';
      show('adminMethods', false);
      return;
    }
    var methods = [
      ['sbp', 'СБП'],
      ['card', 'Банковская карта'],
      ['requisites', 'Перевод по реквизитам']
    ];
    function cell(row, isTotal) {
      var share = isTotal ? (row.amount > 0 ? 100 : 0) : row.share;
      return '<td class="method-cell">' +
        '<strong>' + escapeHtml(formatMoney(row.amount)) + '</strong>' +
        '<span>' + escapeHtml(String(row.count || 0)) + ' шт. · ' + escapeHtml(formatShare(share)) + '</span>' +
        '</td>';
    }
    function methodRow(key) {
      return (summary.all.methods && summary.all.methods[key]) || { count: 0, amount: 0, share: 0 };
    }
    function monthRow(key) {
      return (summary.month.methods && summary.month.methods[key]) || { count: 0, amount: 0, share: 0 };
    }
    var rows = methods.map(function (item) {
      return '<tr>' +
        '<td>' + escapeHtml(item[1]) + '</td>' +
        cell(methodRow(item[0]), false) +
        cell(monthRow(item[0]), false) +
        '</tr>';
    });
    rows.push('<tr class="total-row">' +
      '<td>Всего</td>' +
      cell(summary.all.total, true) +
      cell(summary.month.total, true) +
      '</tr>');
    wrap.innerHTML =
      '<h3 class="admin-methods-title">Успешные пожертвования по способам оплаты</h3>' +
      '<div class="donations-table-wrap">' +
      '<table class="methods-table" aria-label="Пожертвования по способам оплаты">' +
        '<thead><tr>' +
          '<th>Способ оплаты</th>' +
          '<th class="num">За всё время</th>' +
          '<th class="num">За текущий месяц</th>' +
        '</tr></thead>' +
        '<tbody>' + rows.join('') + '</tbody>' +
      '</table>' +
      '</div>';
    show('adminMethods', true);
  }

  function loadOverview() {
    return adminRequest('GET', '/api/admin/overview').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('adminOverview', (result.data && result.data.error) || 'Не удалось загрузить состояние');
        return;
      }
      var d = result.data;
      var text = 'Каналы уведомлений: e-mail — ' + (d.channels.email ? 'настроен' : 'не настроен') +
        ', Telegram — ' + (d.channels.telegram ? 'настроен' : 'не настроен') + '. ' +
        'Подписчиков: по e-mail — ' + d.subscribers.email + ', в Telegram — ' + d.subscribers.telegram + '. ' +
        'Отчётов: ' + d.reports + '. Пожертвований в базе: ' + d.donations + '.';
      setText('adminOverview', text);
      renderPaymentMethods(d.paymentMethods);
    }).catch(function () {
      setText('adminOverview', 'Сервер недоступен. Проверьте подключение.');
    });
  }

  /* ---------- Опубликованные отчёты ---------- */

  function loadReportsList() {
    fetch('/api/reports', { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (resp) { return resp.ok ? resp.json() : null; })
      .then(function (data) {
        if (!data) return;
        renderAdminReports(data.reports || []);
      })
      .catch(function () { /* ignore */ });
  }

  function renderAdminReports(list) {
    var wrap = $('adminReports');
    if (!wrap) return;
    if (!list.length) {
      wrap.innerHTML = '';
      show('adminReportsEmpty', true);
      return;
    }
    show('adminReportsEmpty', false);
    wrap.innerHTML = list.map(function (r) {
      return '<div class="admin-report-item">' +
        '<div class="admin-report-head">' +
          '<strong>' + escapeHtml(r.title) + '</strong>' +
          '<span class="tag">' + escapeHtml(r.campaignTitle || 'На усмотрение проекта') + '</span>' +
        '</div>' +
        '<div class="admin-report-meta">' + escapeHtml(formatDateTime(r.createdAt)) +
          (r.period ? ' · ' + escapeHtml(r.period) : '') +
          ' · поступления ' + formatMoney(r.income) +
          ' · расходы ' + formatMoney(r.expensesTotal) +
          ' · остаток ' + formatMoney(r.balance) +
          ' · документов: ' + (r.documents ? r.documents.length : 0) + '</div>' +
        '<div class="admin-report-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-delete-report="' + escapeHtml(r.id) + '">Удалить</button>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function deleteReport(id, btn) {
    if (!window.confirm('Удалить отчёт и его документы?')) return;
    btn.disabled = true;
    adminRequest('DELETE', '/api/admin/reports/' + encodeURIComponent(id)).then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        btn.disabled = false;
        window.alert((result.data && result.data.error) || 'Не удалось удалить отчёт');
        return;
      }
      loadReportsList();
      loadOverview();
    }).catch(function () {
      btn.disabled = false;
      window.alert('Не удалось связаться с сервером');
    });
  }

  /* ---------- Форма отчёта ---------- */

  function addExpenseRow(label, amount) {
    var wrap = $('expenseRows');
    if (!wrap) return;
    var row = document.createElement('div');
    row.className = 'expense-row-input';
    row.innerHTML =
      '<input class="input expense-label" type="text" maxlength="120" placeholder="Назначение расхода" aria-label="Назначение расхода">' +
      '<input class="input expense-amount" type="number" inputmode="numeric" min="0" step="1" placeholder="Сумма, ₽" aria-label="Сумма расхода">' +
      '<button type="button" class="btn btn-ghost btn-sm expense-remove" aria-label="Убрать расход">×</button>';
    if (label) row.querySelector('.expense-label').value = label;
    if (amount) row.querySelector('.expense-amount').value = String(amount);
    wrap.appendChild(row);
    updateReportTotals();
  }

  function collectExpenses() {
    var rows = Array.prototype.slice.call(document.querySelectorAll('#expenseRows .expense-row-input'));
    return rows.map(function (row) {
      var label = row.querySelector('.expense-label').value.trim();
      var amountRaw = row.querySelector('.expense-amount').value;
      var amount = Number(amountRaw);
      return { label: label, amount: amountRaw === '' ? 0 : (isFinite(amount) ? amount : NaN) };
    });
  }

  function updateReportTotals() {
    var incomeEl = $('reportIncome');
    var income = Number(incomeEl && incomeEl.value ? incomeEl.value : 0) || 0;
    var expenses = collectExpenses().reduce(function (sum, e) {
      return sum + (isFinite(e.amount) ? e.amount : 0);
    }, 0);
    setText('reportTotals', 'Итого расходов: ' + formatMoney(expenses) + ' · Остаток: ' + formatMoney(income - expenses));
  }

  function renderFileList() {
    var wrap = $('reportFilesList');
    if (!wrap) return;
    wrap.innerHTML = selectedFiles.map(function (f, i) {
      return '<div class="file-item"><span>' + escapeHtml(f.name) + ' · ' + escapeHtml(formatFileSize(f.size)) + '</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-remove-file="' + i + '" aria-label="Убрать файл">×</button></div>';
    }).join('');
  }

  function handleFilesChange() {
    var input = $('reportFiles');
    if (!input || !input.files) return;
    var files = Array.prototype.slice.call(input.files);
    selectedFiles = [];
    var error = '';
    files.forEach(function (file) {
      if (selectedFiles.length >= MAX_FILES) {
        if (!error) error = 'Можно приложить не больше ' + MAX_FILES + ' документов';
        return;
      }
      if (ALLOWED_TYPES.indexOf(file.type) === -1) {
        if (!error) error = 'Поддерживаются только PDF, JPG, PNG и WebP: ' + file.name;
        return;
      }
      if (file.size > MAX_FILE_SIZE) {
        if (!error) error = 'Файл больше 4 МБ: ' + file.name;
        return;
      }
      selectedFiles.push(file);
    });
    renderFileList();
    if (error) {
      setText('reportError', error);
      show('reportError', true);
    } else {
      show('reportError', false);
    }
    input.value = '';
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || '');
        var comma = result.indexOf(',');
        resolve({
          name: file.name,
          type: file.type,
          data: comma >= 0 ? result.slice(comma + 1) : result
        });
      };
      reader.onerror = function () {
        reject(new Error('Не удалось прочитать файл ' + file.name));
      };
      reader.readAsDataURL(file);
    });
  }

  function resetReportForm() {
    var title = $('reportTitle');
    if (title) title.value = '';
    var period = $('reportPeriod');
    if (period) period.value = '';
    var income = $('reportIncome');
    if (income) income.value = '';
    var note = $('reportNote');
    if (note) note.value = '';
    var rows = $('expenseRows');
    if (rows) rows.innerHTML = '';
    addExpenseRow();
    selectedFiles = [];
    renderFileList();
    updateReportTotals();
  }

  function submitReport() {
    if (reportSubmitting) return;
    show('reportError', false);
    show('reportResult', false);

    var campaignId = $('reportCampaign').value;
    var title = $('reportTitle').value.trim();
    var period = $('reportPeriod').value.trim();
    var incomeRaw = $('reportIncome').value;
    var income = Number(incomeRaw);
    var note = $('reportNote').value.trim();
    var expenses = collectExpenses().filter(function (e) {
      return e.label || e.amount > 0;
    });

    if (!title) {
      setText('reportError', 'Укажите заголовок отчёта');
      show('reportError', true);
      return;
    }
    if (incomeRaw === '' || !isFinite(income) || income < 0) {
      setText('reportError', 'Укажите сумму поступлений (можно 0)');
      show('reportError', true);
      return;
    }
    for (var i = 0; i < expenses.length; i++) {
      if (!expenses[i].label) {
        setText('reportError', 'Укажите назначение каждого расхода');
        show('reportError', true);
        return;
      }
      if (!isFinite(expenses[i].amount) || expenses[i].amount < 0) {
        setText('reportError', 'Проверьте суммы расходов');
        show('reportError', true);
        return;
      }
    }

    reportSubmitting = true;
    var btn = $('reportSubmit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Публикуем…';
    }

    Promise.all(selectedFiles.map(readFileAsBase64))
      .then(function (documents) {
        return adminRequest('POST', '/api/admin/reports', {
          campaignId: campaignId,
          title: title,
          period: period,
          income: income,
          expenses: expenses,
          note: note,
          documents: documents
        });
      })
      .then(function (result) {
        reportSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Опубликовать отчёт';
        }
        if (handleAuthFailure(result)) return;
        if (!result.ok) {
          setText('reportError', (result.data && result.data.error) || 'Не удалось опубликовать отчёт');
          show('reportError', true);
          return;
        }
        setText('reportResult', 'Отчёт опубликован. Он уже виден на сайте в разделе «Прозрачность».');
        show('reportResult', true);
        resetReportForm();
        loadReportsList();
        loadOverview();
      })
      .catch(function (err) {
        reportSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Опубликовать отчёт';
        }
        setText('reportError', (err && err.message) || 'Не удалось связаться с сервером');
        show('reportError', true);
      });
  }

  /* ---------- Анонс сбора ---------- */

  function announceCampaign() {
    show('announceError', false);
    show('announceResult', false);
    var campaignId = $('announceCampaign').value;
    if (!campaignId) {
      setText('announceError', 'Выберите сбор');
      show('announceError', true);
      return;
    }
    var btn = $('announceBtn');
    if (btn) btn.disabled = true;
    adminRequest('POST', '/api/admin/announce', { campaignId: campaignId }).then(function (result) {
      if (btn) btn.disabled = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('announceError', (result.data && result.data.error) || 'Не удалось разослать уведомление');
        show('announceError', true);
        return;
      }
      setText('announceResult', 'Анонс отправлен подписчикам. Если каналы уведомлений не настроены, сообщение будет пропущено.');
      show('announceResult', true);
    }).catch(function () {
      if (btn) btn.disabled = false;
      setText('announceError', 'Не удалось связаться с сервером');
      show('announceError', true);
    });
  }

  /* ---------- Банковские реквизиты для перевода ---------- */

  function fillRequisitesForm(r) {
    if (!r) return;
    var acc = $('reqAccount');
    if (acc) acc.value = r.account || '';
    var bik = $('reqBik');
    if (bik) bik.value = r.bik || '';
    var bank = $('reqBank');
    if (bank) bank.value = r.bank || '';
    var corr = $('reqCorr');
    if (corr) corr.value = r.corrAccount || '';
  }

  function loadRequisites() {
    adminRequest('GET', '/api/admin/requisites').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) return;
      fillRequisitesForm(result.data);
    }).catch(function () {
      /* ignore */
    });
  }

  function saveRequisites() {
    show('reqError', false);
    show('reqResult', false);
    var accountEl = $('reqAccount');
    var bikEl = $('reqBik');
    var bankEl = $('reqBank');
    var corrEl = $('reqCorr');
    var btn = $('reqSave');
    if (btn) btn.disabled = true;
    adminRequest('POST', '/api/admin/requisites', {
      account: accountEl ? accountEl.value : '',
      bik: bikEl ? bikEl.value : '',
      bank: bankEl ? bankEl.value : '',
      corrAccount: corrEl ? corrEl.value : ''
    }).then(function (result) {
      if (btn) btn.disabled = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('reqError', (result.data && result.data.error) || 'Не удалось сохранить реквизиты');
        show('reqError', true);
        return;
      }
      fillRequisitesForm(result.data && result.data.requisites);
      setText('reqResult', 'Реквизиты сохранены — они уже показываются в форме пожертвования и на странице статуса.');
      show('reqResult', true);
    }).catch(function () {
      if (btn) btn.disabled = false;
      setText('reqError', 'Не удалось связаться с сервером');
      show('reqError', true);
    });
  }

  /* ---------- Сборы ---------- */

  var adminCampaigns = [];
  var adminCampaignsLoaded = false;
  var editingCampaignId = null;
  var campaignSaving = false;

  function loadAdminCampaigns() {
    return adminRequest('GET', '/api/admin/campaigns').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) return;
      adminCampaigns = (result.data && result.data.campaigns) || [];
      adminCampaignsLoaded = true;
      renderAdminCampaigns();
      fillCampaignSelects();
    }).catch(function () {
      /* ignore */
    });
  }

  function renderAdminCampaigns() {
    var wrap = $('adminCampaigns');
    if (!wrap) return;
    if (!adminCampaigns.length) {
      wrap.innerHTML = '';
      show('adminCampaignsEmpty', true);
      return;
    }
    show('adminCampaignsEmpty', false);
    wrap.innerHTML = adminCampaigns.map(function (c) {
      var pct = c.goal > 0 ? Math.min(100, Math.round((c.raised / c.goal) * 100)) : 0;
      return '<div class="admin-report-item">' +
        '<div class="admin-report-head">' +
          '<strong>' + escapeHtml(c.title) + '</strong>' +
          '<span class="tag">' + escapeHtml(c.category) + '</span>' +
        '</div>' +
        '<div class="admin-report-meta">Собрано ' + formatMoney(c.raised) + ' из ' + formatMoney(c.goal) + ' · ' + pct +
          '% · сторонников: ' + c.donors + (c.endsAt ? ' · до ' + formatNewsDate(c.endsAt) : '') +
          (c.completed ? ' · завершён' : '') + (c.hidden ? ' · скрыт' : '') + '</div>' +
        '<div class="admin-report-actions">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-edit-campaign="' + escapeHtml(c.id) + '">Редактировать</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-widget-campaign="' + escapeHtml(c.id) + '">Код виджета</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm" data-toggle-campaign="' + escapeHtml(c.id) + '" data-hidden="' + (c.hidden ? '1' : '0') + '">' +
            (c.hidden ? 'Показать' : 'Скрыть') + '</button>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function resetCampaignForm() {
    editingCampaignId = null;
    var title = $('campTitle');
    if (title) title.value = '';
    var cat = $('campCategory');
    if (cat) cat.value = '';
    var desc = $('campDescription');
    if (desc) desc.value = '';
    var goal = $('campGoal');
    if (goal) goal.value = '';
    var endsAt = $('campEndsAt');
    if (endsAt) endsAt.value = '';
    show('campResetBtn', false);
    var btn = $('campSaveBtn');
    if (btn) btn.textContent = 'Создать сбор';
    show('campError', false);
  }

  function startEditCampaign(id) {
    var camp = null;
    for (var i = 0; i < adminCampaigns.length; i++) {
      if (adminCampaigns[i].id === id) {
        camp = adminCampaigns[i];
        break;
      }
    }
    if (!camp) return;
    editingCampaignId = camp.id;
    var title = $('campTitle');
    if (title) title.value = camp.title || '';
    var cat = $('campCategory');
    if (cat) cat.value = camp.category || '';
    var desc = $('campDescription');
    if (desc) desc.value = camp.description || '';
    var goal = $('campGoal');
    if (goal) goal.value = camp.goal ? String(camp.goal) : '';
    var endsAt = $('campEndsAt');
    if (endsAt) endsAt.value = camp.endsAt || '';
    var btn = $('campSaveBtn');
    if (btn) btn.textContent = 'Сохранить изменения';
    show('campResetBtn', true);
    show('campResult', false);
    show('campError', false);
    if (title && title.scrollIntoView) {
      try {
        title.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        /* ignore */
      }
    }
  }

  function saveCampaign() {
    if (campaignSaving) return;
    show('campError', false);
    show('campResult', false);
    var titleEl = $('campTitle');
    var catEl = $('campCategory');
    var descEl = $('campDescription');
    var goalEl = $('campGoal');
    var endsAtEl = $('campEndsAt');
    var title = titleEl ? titleEl.value.trim() : '';
    var category = catEl ? catEl.value.trim() : '';
    var description = descEl ? descEl.value.trim() : '';
    var goalRaw = goalEl ? goalEl.value.trim() : '';
    var goal = Math.round(Number(goalRaw));
    var endsAt = endsAtEl ? endsAtEl.value.trim() : '';

    if (!title) {
      setText('campError', 'Укажите название сбора');
      show('campError', true);
      return;
    }
    if (!description) {
      setText('campError', 'Добавьте описание сбора');
      show('campError', true);
      return;
    }
    if (!goalRaw || !isFinite(goal) || goal < 1) {
      setText('campError', 'Укажите цель сбора в рублях');
      show('campError', true);
      return;
    }
    if (endsAt && !/^\d{4}-\d{2}-\d{2}$/.test(endsAt)) {
      setText('campError', 'Укажите дату окончания в формате ГГГГ-ММ-ДД');
      show('campError', true);
      return;
    }

    campaignSaving = true;
    var btn = $('campSaveBtn');
    if (btn) btn.disabled = true;

    var wasEditing = Boolean(editingCampaignId);
    var payload = { title: title, category: category, description: description, goal: goal, endsAt: endsAt || null };
    if (editingCampaignId) payload.id = editingCampaignId;

    adminRequest('POST', '/api/admin/campaigns', payload).then(function (result) {
      campaignSaving = false;
      if (btn) btn.disabled = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('campError', (result.data && result.data.error) || 'Не удалось сохранить сбор');
        show('campError', true);
        return;
      }
      setText('campResult', wasEditing ? 'Изменения сохранены — они уже видны на сайте.' : 'Сбор создан — он уже доступен на главной и в форме пожертвования.');
      show('campResult', true);
      resetCampaignForm();
      loadAdminCampaigns();
      loadOverview();
    }).catch(function () {
      campaignSaving = false;
      if (btn) btn.disabled = false;
      setText('campError', 'Не удалось связаться с сервером');
      show('campError', true);
    });
  }

  function toggleCampaignVisibility(id, hidden, btn) {
    btn.disabled = true;
    adminRequest('POST', '/api/admin/campaigns/' + encodeURIComponent(id) + '/visibility', { hidden: hidden }).then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        btn.disabled = false;
        setText('campError', (result.data && result.data.error) || 'Не удалось изменить видимость сбора');
        show('campError', true);
        return;
      }
      setText('campResult', hidden ? 'Сбор скрыт с сайта и из формы пожертвования.' : 'Сбор снова виден на сайте.');
      show('campResult', true);
      loadAdminCampaigns();
    }).catch(function () {
      btn.disabled = false;
      setText('campError', 'Не удалось связаться с сервером');
      show('campError', true);
    });
  }

  /* ---------- Код виджета сбора ---------- */

  function copyPlainText(text) {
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

  function widgetFeedback(btn, text) {
    if (!btn) return;
    if (!btn.getAttribute('data-label')) {
      btn.setAttribute('data-label', btn.textContent);
    }
    btn.textContent = text;
    window.clearTimeout(btn._widgetTimer);
    btn._widgetTimer = window.setTimeout(function () {
      btn.textContent = btn.getAttribute('data-label');
    }, 2200);
  }

  function copyWidgetCode(id, btn) {
    if (!btn) return;
    var base = window.location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
    var src = base + 'widget.html?id=' + encodeURIComponent(id);
    var code = '<iframe src="' + escapeHtml(src) + '" width="100%" height="240" style="border:0;max-width:420px" loading="lazy" title="Сбор «Ерриг Шоу»"></iframe>';
    copyPlainText(code).then(function () {
      widgetFeedback(btn, 'Код скопирован');
    }).catch(function () {
      widgetFeedback(btn, 'Не удалось скопировать');
    });
  }

  /* ---------- Уведомления команде ---------- */

  function fillTeamNotifyForm(data) {
    if (!data) return;
    var email = $('teamEmail');
    if (email) email.value = data.email || '';
    var chat = $('teamChat');
    if (chat) chat.value = data.chatId || '';
  }

  function loadTeamNotify() {
    adminRequest('GET', '/api/admin/team-notify').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) return;
      fillTeamNotifyForm(result.data);
    }).catch(function () {
      /* ignore */
    });
  }

  function saveTeamNotify() {
    show('teamNotifyError', false);
    show('teamNotifyResult', false);
    var emailEl = $('teamEmail');
    var chatEl = $('teamChat');
    var btn = $('teamNotifySave');
    if (btn) btn.disabled = true;
    adminRequest('POST', '/api/admin/team-notify', {
      email: emailEl ? emailEl.value.trim() : '',
      chatId: chatEl ? chatEl.value.trim() : ''
    }).then(function (result) {
      if (btn) btn.disabled = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('teamNotifyError', (result.data && result.data.error) || 'Не удалось сохранить настройки');
        show('teamNotifyError', true);
        return;
      }
      fillTeamNotifyForm(result.data);
      setText('teamNotifyResult', 'Настройки сохранены. Уведомления приходят, когда канал настроен: e-mail — через Resend, Telegram — через подключённого бота.');
      show('teamNotifyResult', true);
    }).catch(function () {
      if (btn) btn.disabled = false;
      setText('teamNotifyError', 'Не удалось связаться с сервером');
      show('teamNotifyError', true);
    });
  }

  /* ---------- Журнал пожертвований ---------- */

  var donationsSearchTimer = null;
  var donationsLoading = false;

  function donationStatusLabel(status) {
    if (status === 'succeeded') return 'Оплачено';
    if (status === 'pending') return 'Ожидает оплаты';
    if (status === 'pending_transfer') return 'Ожидает перевода';
    if (status === 'canceled') return 'Отменён';
    return status || '';
  }

  function donationMethodLabel(d) {
    if (d.method === 'requisites') return 'Перевод по реквизитам';
    if (d.method === 'sbp') return 'СБП';
    if (d.method === 'card') return 'Банковская карта';
    return d.methodTitle || d.method || '';
  }

  function renderDonations(data) {
    var body = $('donationsBody');
    if (!body) return;
    var list = (data && data.donations) || [];
    var totals = (data && data.totals) || { count: 0, amount: 0, paid: 0, awaiting: 0 };
    setText('donTotals', 'Найдено: ' + totals.count + ' · Сумма: ' + formatMoney(totals.amount) +
      ' · Оплачено: ' + formatMoney(totals.paid) + ' · Ожидает: ' + formatMoney(totals.awaiting));
    if (!list.length) {
      body.innerHTML = '';
      show('donationsEmpty', true);
      return;
    }
    show('donationsEmpty', false);
    body.innerHTML = list.map(function (d) {
      var statusClass = 'donation-status' + (d.status === 'succeeded' ? ' is-success' : '');
      var nameCell = d.anonymous ? 'Анонимно' : (d.name ? d.name : '—');
      var emailCell = d.email ? d.email : '—';
      var action = '';
      if (d.method === 'requisites' && d.status === 'pending_transfer') {
        action = '<button type="button" class="btn btn-solid btn-sm" data-confirm-donation="' + escapeHtml(d.id) + '">Отметить полученным</button>';
      }
      return '<tr>' +
        '<td>' + escapeHtml(d.number || '') + '</td>' +
        '<td>' + escapeHtml(formatDateTime(d.createdAt)) + '</td>' +
        '<td class="num">' + formatMoney(d.amount) + (d.monthly ? ' / мес.' : '') + '</td>' +
        '<td>' + escapeHtml(d.campaignTitle || '') + '</td>' +
        '<td>' + escapeHtml(donationMethodLabel(d)) + '</td>' +
        '<td><span class="' + statusClass + '">' + escapeHtml(donationStatusLabel(d.status)) + '</span></td>' +
        '<td>' + escapeHtml(nameCell) + '</td>' +
        '<td>' + escapeHtml(emailCell) + '</td>' +
        '<td>' + action + '</td>' +
        '</tr>';
    }).join('');
  }

  function buildDonationsQuery() {
    var qEl = $('donSearch');
    var campEl = $('donCampaign');
    var statusEl = $('donStatus');
    var params = [];
    var q = qEl ? qEl.value.trim() : '';
    if (q) params.push('q=' + encodeURIComponent(q));
    if (campEl && campEl.value && campEl.value !== 'all') params.push('campaign=' + encodeURIComponent(campEl.value));
    if (statusEl && statusEl.value && statusEl.value !== 'all') params.push('status=' + encodeURIComponent(statusEl.value));
    return params.join('&');
  }

  function loadDonations() {
    if (donationsLoading) return;
    var qs = buildDonationsQuery();
    var url = '/api/admin/donations' + (qs ? '?' + qs : '');
    donationsLoading = true;
    show('donationsError', false);
    adminRequest('GET', url).then(function (result) {
      donationsLoading = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('donationsError', (result.data && result.data.error) || 'Не удалось загрузить пожертвования');
        show('donationsError', true);
        return;
      }
      renderDonations(result.data);
    }).catch(function () {
      donationsLoading = false;
      setText('donationsError', 'Не удалось связаться с сервером');
      show('donationsError', true);
    });
  }

  function confirmDonation(id, btn) {
    if (!window.confirm('Отметить перевод полученным? Запись станет оплаченной и зачислится в выбранный сбор.')) return;
    btn.disabled = true;
    adminRequest('POST', '/api/admin/donations/' + encodeURIComponent(id) + '/confirm').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        btn.disabled = false;
        setText('donationsError', (result.data && result.data.error) || 'Не удалось подтвердить перевод');
        show('donationsError', true);
        return;
      }
      loadDonations();
      loadOverview();
    }).catch(function () {
      btn.disabled = false;
      setText('donationsError', 'Не удалось связаться с сервером');
      show('donationsError', true);
    });
  }

  /* ---------- Новости ---------- */

  var newsSubmitting = false;
  var MAX_NEWS_IMAGE = 2 * 1024 * 1024;
  var NEWS_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  function todayInputValue() {
    var d = new Date();
    var m = d.getMonth() + 1;
    var day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  function formatNewsDate(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      var parts = value.split('-');
      return parts[2] + '.' + parts[1] + '.' + parts[0];
    }
    return formatDateTime(value);
  }

  function loadAdminNews() {
    return adminRequest('GET', '/api/admin/news').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) return;
      renderAdminNews((result.data && result.data.news) || []);
    }).catch(function () {
      /* ignore */
    });
  }

  function renderAdminNews(list) {
    var wrap = $('adminNews');
    if (!wrap) return;
    if (!list.length) {
      wrap.innerHTML = '';
      show('adminNewsEmpty', true);
      return;
    }
    show('adminNewsEmpty', false);
    wrap.innerHTML = list.map(function (n) {
      var excerpt = String(n.text || '').replace(/\s+/g, ' ').trim();
      if (excerpt.length > 160) excerpt = excerpt.slice(0, 160) + '…';
      var mailLine = '';
      if (n.notifySent) {
        var ns = n.notifySent;
        mailLine = '<div class="admin-report-meta">Рассылка подписчикам: получили ' + (ns.subscribers || 0) +
          (ns.email ? ' · e-mail: ' + ns.email : '') +
          (ns.telegram ? ' · Telegram: ' + ns.telegram : '') +
          (ns.failed ? ' · не доставлено: ' + ns.failed : '') +
          (ns.at ? ' · ' + formatDateTime(ns.at) : '') + '</div>';
      }
      return '<div class="admin-report-item">' +
        '<div class="admin-report-head">' +
          '<strong>' + escapeHtml(n.title) + '</strong>' +
          '<span class="tag">' + escapeHtml(formatNewsDate(n.date)) + '</span>' +
          (n.draft ? '<span class="tag tag-strong">Черновик</span>' : '') +
        '</div>' +
        (n.imageUrl ? '<div class="admin-report-meta">С изображением</div>' : '') +
        '<div class="admin-report-meta">' + escapeHtml(excerpt) + '</div>' +
        mailLine +
        '<div class="admin-report-actions">' +
          (n.draft
            ? '<button type="button" class="btn btn-solid btn-sm" data-publish-news="' + escapeHtml(n.id) + '">Опубликовать</button> '
            : '') +
          '<button type="button" class="btn btn-ghost btn-sm" data-delete-news="' + escapeHtml(n.id) + '">Удалить</button>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function resetNewsForm() {
    var title = $('newsTitle');
    if (title) title.value = '';
    var text = $('newsText');
    if (text) text.value = '';
    var date = $('newsDate');
    if (date) date.value = todayInputValue();
    var image = $('newsImage');
    if (image) image.value = '';
    var notify = $('newsNotify');
    if (notify) notify.checked = false;
    var draft = $('newsDraft');
    if (draft) draft.checked = false;
    show('newsImageName', false);
  }

  function submitNews() {
    if (newsSubmitting) return;
    show('newsError', false);
    show('newsResult', false);

    var titleEl = $('newsTitle');
    var textEl = $('newsText');
    var dateEl = $('newsDate');
    var imageEl = $('newsImage');
    var notifyEl = $('newsNotify');
    var draftEl = $('newsDraft');
    var title = titleEl ? titleEl.value.trim() : '';
    var text = textEl ? textEl.value.trim() : '';
    var date = dateEl ? dateEl.value : '';
    var file = imageEl && imageEl.files && imageEl.files[0] ? imageEl.files[0] : null;
    var notifySubscribers = Boolean(notifyEl && notifyEl.checked);
    var isDraft = Boolean(draftEl && draftEl.checked);

    if (!title) {
      setText('newsError', 'Укажите заголовок новости');
      show('newsError', true);
      return;
    }
    if (!text) {
      setText('newsError', 'Напишите текст новости');
      show('newsError', true);
      return;
    }
    if (file) {
      if (NEWS_IMAGE_TYPES.indexOf(file.type) === -1) {
        setText('newsError', 'Изображение должно быть JPG, PNG или WebP');
        show('newsError', true);
        return;
      }
      if (file.size > MAX_NEWS_IMAGE) {
        setText('newsError', 'Изображение больше 2 МБ');
        show('newsError', true);
        return;
      }
    }

    newsSubmitting = true;
    var btn = $('newsSubmit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = isDraft ? 'Сохраняем черновик…' : (notifySubscribers ? 'Публикуем и рассылаем…' : 'Публикуем…');
    }

    var imagePromise = file
      ? readFileAsBase64(file).then(function (doc) {
          return { name: doc.name, type: doc.type, data: doc.data };
        })
      : Promise.resolve(null);

    imagePromise
      .then(function (image) {
        return adminRequest('POST', '/api/admin/news', {
          title: title,
          text: text,
          date: date,
          image: image,
          notify: notifySubscribers,
          draft: isDraft
        });
      })
      .then(function (result) {
        newsSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Опубликовать новость';
        }
        if (handleAuthFailure(result)) return;
        if (!result.ok) {
          setText('newsError', (result.data && result.data.error) || 'Не удалось опубликовать новость');
          show('newsError', true);
          return;
        }
        var saved = result.data && result.data.news ? result.data.news : null;
        var sent = saved ? saved.notifySent : null;
        if (saved && saved.draft) {
          setText('newsResult', 'Черновик сохранён — на сайте он появится после нажатия «Опубликовать».');
        } else if (sent && sent.subscribers > 0) {
          setText('newsResult', 'Новость опубликована и разослана подписчикам: получили ' + sent.subscribers + '.');
        } else if (sent) {
          setText('newsResult', 'Новость опубликована, но рассылка никому не дошла: нет активных подписчиков или не настроены e-mail и Telegram.');
        } else {
          setText('newsResult', 'Новость опубликована — она уже видна в разделе «Новости» на главной.');
        }
        show('newsResult', true);
        resetNewsForm();
        loadAdminNews();
      })
      .catch(function (err) {
        newsSubmitting = false;
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Опубликовать новость';
        }
        setText('newsError', (err && err.message) || 'Не удалось связаться с сервером');
        show('newsError', true);
      });
  }

  function publishNews(id, btn) {
    if (!window.confirm('Опубликовать новость? Она появится на сайте, а если при создании был отмечен флажок «Отправить подписчикам» — уйдёт подписчикам.')) return;
    btn.disabled = true;
    adminRequest('POST', '/api/admin/news/' + encodeURIComponent(id) + '/publish').then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        btn.disabled = false;
        setText('newsError', (result.data && result.data.error) || 'Не удалось опубликовать новость');
        show('newsError', true);
        return;
      }
      var saved = result.data && result.data.news ? result.data.news : null;
      var sent = saved ? saved.notifySent : null;
      if (sent && sent.subscribers > 0) {
        setText('newsResult', 'Новость опубликована и разослана подписчикам: получили ' + sent.subscribers + '.');
      } else if (sent) {
        setText('newsResult', 'Новость опубликована, но рассылка никому не дошла: нет активных подписчиков или не настроены e-mail и Telegram.');
      } else {
        setText('newsResult', 'Новость опубликована — она уже видна в разделе «Новости» на главной.');
      }
      show('newsResult', true);
      loadAdminNews();
    }).catch(function () {
      btn.disabled = false;
      window.alert('Не удалось связаться с сервером');
    });
  }

  function deleteNews(id, btn) {
    if (!window.confirm('Удалить новость?')) return;
    btn.disabled = true;
    adminRequest('DELETE', '/api/admin/news/' + encodeURIComponent(id)).then(function (result) {
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        btn.disabled = false;
        setText('newsError', (result.data && result.data.error) || 'Не удалось удалить новость');
        show('newsError', true);
        return;
      }
      loadAdminNews();
    }).catch(function () {
      btn.disabled = false;
      window.alert('Не удалось связаться с сервером');
    });
  }

  function exportDonationsCsv() {
    var btn = $('donExport');
    var qs = buildDonationsQuery();
    var url = '/api/admin/donations/export.csv' + (qs ? '?' + qs : '');
    show('donationsError', false);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Готовим файл…';
    }
    fetch(url, {
      headers: { Accept: 'text/csv', 'X-Admin-Token': adminToken },
      cache: 'no-store'
    })
      .then(function (resp) {
        if (resp.status === 401) {
          logout();
          setText('adminLoginError', 'Неверный пароль панели');
          show('adminLoginError', true);
          return null;
        }
        if (!resp.ok) {
          return resp.json().catch(function () { return {}; }).then(function (data) {
            setText('donationsError', (data && data.error) || 'Не удалось выгрузить CSV');
            show('donationsError', true);
            return null;
          });
        }
        return resp.blob().then(function (blob) {
          return { blob: blob };
        });
      })
      .then(function (result) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Скачать CSV';
        }
        if (!result) return;
        var d = new Date();
        var name = 'errig-show-donations-' + d.getFullYear() + '-' +
          ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.csv';
        var objectUrl = URL.createObjectURL(result.blob);
        var link = document.createElement('a');
        link.href = objectUrl;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 2000);
      })
      .catch(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Скачать CSV';
        }
        setText('donationsError', 'Не удалось связаться с сервером');
        show('donationsError', true);
      });
  }

  /* ---------- Резервная копия данных ---------- */

  var backupRestoring = false;

  function downloadBackup() {
    var btn = $('backupDownload');
    show('backupError', false);
    show('backupResult', false);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Готовим копию…';
    }
    fetch('/api/admin/backup', {
      headers: { Accept: 'application/json', 'X-Admin-Token': adminToken },
      cache: 'no-store'
    })
      .then(function (resp) {
        if (resp.status === 401) {
          logout();
          setText('adminLoginError', 'Неверный пароль панели');
          show('adminLoginError', true);
          return null;
        }
        if (!resp.ok) {
          return resp.json().catch(function () { return {}; }).then(function (data) {
            setText('backupError', (data && data.error) || 'Не удалось скачать копию');
            show('backupError', true);
            return null;
          });
        }
        return resp.blob().then(function (blob) {
          return { blob: blob };
        });
      })
      .then(function (result) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Скачать копию';
        }
        if (!result) return;
        var d = new Date();
        var name = 'errig-show-backup-' + d.getFullYear() + '-' +
          ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.json';
        var objectUrl = URL.createObjectURL(result.blob);
        var link = document.createElement('a');
        link.href = objectUrl;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 2000);
      })
      .catch(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Скачать копию';
        }
        setText('backupError', 'Не удалось связаться с сервером');
        show('backupError', true);
      });
  }

  function restoreBackup(parsed, input) {
    if (backupRestoring) return;
    backupRestoring = true;
    var btn = $('backupUploadBtn');
    if (btn) btn.disabled = true;
    adminRequest('POST', '/api/admin/restore', parsed).then(function (result) {
      backupRestoring = false;
      if (input) input.value = '';
      if (btn) btn.disabled = false;
      if (handleAuthFailure(result)) return;
      if (!result.ok) {
        setText('backupError', (result.data && result.data.error) || 'Не удалось восстановить данные');
        show('backupError', true);
        return;
      }
      var r = (result.data && result.data.restored) || {};
      setText('backupResult', 'Данные восстановлены: пожертвований — ' + (r.donations || 0) +
        ', подписок — ' + (r.subscriptions || 0) +
        ', отчётов — ' + (r.reports || 0) +
        ', новостей — ' + (r.news || 0) +
        ', сборов — ' + (r.campaigns || 0) +
        ', файлов — ' + (r.files || 0) + '.');
      show('backupResult', true);
      loadOverview();
      loadAdminCampaigns();
      loadReportsList();
      loadRequisites();
      loadDonations();
      loadAdminNews();
      loadTeamNotify();
    }).catch(function () {
      backupRestoring = false;
      if (input) input.value = '';
      if (btn) btn.disabled = false;
      setText('backupError', 'Не удалось связаться с сервером');
      show('backupError', true);
    });
  }

  function handleBackupFileChoose() {
    var input = $('backupFile');
    if (!input || !input.files || !input.files[0]) return;
    var file = input.files[0];
    show('backupError', false);
    show('backupResult', false);
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || '');
      var parsed;
      try {
        parsed = JSON.parse(text);
      } catch (e) {
        setText('backupError', 'Файл не похож на JSON — выберите файл резервной копии');
        show('backupError', true);
        input.value = '';
        return;
      }
      if (!parsed || typeof parsed !== 'object' || parsed.format !== 'errig-show-backup') {
        setText('backupError', 'Файл не похож на резервную копию платформы');
        show('backupError', true);
        input.value = '';
        return;
      }
      if (!window.confirm('Восстановить данные из файла? Все текущие данные платформы (пожертвования, отчёты, новости, сборы и настройки) будут заменены.')) {
        input.value = '';
        return;
      }
      restoreBackup(parsed, input);
    };
    reader.onerror = function () {
      setText('backupError', 'Не удалось прочитать файл');
      show('backupError', true);
      input.value = '';
    };
    reader.readAsText(file);
  }

  /* ---------- Вход ---------- */

  function enterPanel() {
    show('adminLogin', false);
    show('adminPanel', true);
    loadOverview();
    loadAdminCampaigns();
    loadReportsList();
    loadRequisites();
    loadDonations();
    loadAdminNews();
    loadTeamNotify();
  }

  function login() {
    show('adminLoginError', false);
    var passEl = $('adminPassword');
    var password = passEl ? passEl.value : '';
    if (!password) {
      setText('adminLoginError', 'Введите пароль панели');
      show('adminLoginError', true);
      return;
    }
    var btn = $('adminLoginBtn');
    if (btn) btn.disabled = true;
    fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: password })
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          return { ok: resp.ok, data: data };
        });
      })
      .then(function (result) {
        if (btn) btn.disabled = false;
        if (!result.ok) {
          setText('adminLoginError', (result.data && result.data.error) || 'Неверный пароль панели');
          show('adminLoginError', true);
          return;
        }
        adminToken = password;
        try {
          sessionStorage.setItem(SS_ADMIN, password);
        } catch (e) {
          /* ignore */
        }
        if (passEl) passEl.value = '';
        enterPanel();
      })
      .catch(function () {
        if (btn) btn.disabled = false;
        setText('adminLoginError', 'Не удалось связаться с сервером');
        show('adminLoginError', true);
      });
  }

  function init() {
    initTheme();
    fillCampaignSelects();

    try {
      adminToken = sessionStorage.getItem(SS_ADMIN) || '';
    } catch (e) {
      adminToken = '';
    }

    var loginBtn = $('adminLoginBtn');
    if (loginBtn) loginBtn.addEventListener('click', login);
    var passEl = $('adminPassword');
    if (passEl) {
      passEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') login();
      });
    }

    var addExpenseBtn = $('addExpense');
    if (addExpenseBtn) addExpenseBtn.addEventListener('click', function () { addExpenseRow(); });

    var expenseRows = $('expenseRows');
    if (expenseRows) {
      expenseRows.addEventListener('input', updateReportTotals);
      expenseRows.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var removeBtn = target.closest('.expense-remove');
        if (!removeBtn) return;
        var row = removeBtn.closest('.expense-row-input');
        if (row) row.parentNode.removeChild(row);
        updateReportTotals();
      });
    }

    var income = $('reportIncome');
    if (income) income.addEventListener('input', updateReportTotals);

    var filesInput = $('reportFiles');
    if (filesInput) filesInput.addEventListener('change', handleFilesChange);

    var filesList = $('reportFilesList');
    if (filesList) {
      filesList.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var btn = target.closest('[data-remove-file]');
        if (!btn) return;
        var idx = Number(btn.getAttribute('data-remove-file'));
        if (isFinite(idx) && idx >= 0 && idx < selectedFiles.length) {
          selectedFiles.splice(idx, 1);
          renderFileList();
        }
      });
    }

    var reportSubmit = $('reportSubmit');
    if (reportSubmit) reportSubmit.addEventListener('click', submitReport);

    var reportForm = $('reportForm');
    if (reportForm) {
      reportForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitReport();
      });
    }

    var adminReports = $('adminReports');
    if (adminReports) {
      adminReports.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var delBtn = target.closest('[data-delete-report]');
        if (!delBtn) return;
        deleteReport(delBtn.getAttribute('data-delete-report'), delBtn);
      });
    }

    var announceBtn = $('announceBtn');
    if (announceBtn) announceBtn.addEventListener('click', announceCampaign);

    var reqSaveBtn = $('reqSave');
    if (reqSaveBtn) reqSaveBtn.addEventListener('click', saveRequisites);

    var teamNotifySave = $('teamNotifySave');
    if (teamNotifySave) teamNotifySave.addEventListener('click', saveTeamNotify);

    var campSaveBtn = $('campSaveBtn');
    if (campSaveBtn) campSaveBtn.addEventListener('click', saveCampaign);
    var campResetBtn = $('campResetBtn');
    if (campResetBtn) campResetBtn.addEventListener('click', resetCampaignForm);
    var adminCampaignsEl = $('adminCampaigns');
    if (adminCampaignsEl) {
      adminCampaignsEl.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var editBtn = target.closest('[data-edit-campaign]');
        if (editBtn) {
          startEditCampaign(editBtn.getAttribute('data-edit-campaign'));
          return;
        }
        var widgetBtn = target.closest('[data-widget-campaign]');
        if (widgetBtn) {
          copyWidgetCode(widgetBtn.getAttribute('data-widget-campaign'), widgetBtn);
          return;
        }
        var toggleBtn = target.closest('[data-toggle-campaign]');
        if (toggleBtn) {
          var isHidden = toggleBtn.getAttribute('data-hidden') === '1';
          toggleCampaignVisibility(toggleBtn.getAttribute('data-toggle-campaign'), !isHidden, toggleBtn);
        }
      });
    }

    var backupDownload = $('backupDownload');
    if (backupDownload) backupDownload.addEventListener('click', downloadBackup);
    var backupUploadBtn = $('backupUploadBtn');
    var backupFile = $('backupFile');
    if (backupUploadBtn && backupFile) {
      backupUploadBtn.addEventListener('click', function () { backupFile.click(); });
      backupFile.addEventListener('change', handleBackupFileChoose);
    }

    var donSearch = $('donSearch');
    if (donSearch) {
      donSearch.addEventListener('input', function () {
        if (donationsSearchTimer) window.clearTimeout(donationsSearchTimer);
        donationsSearchTimer = window.setTimeout(function () {
          donationsSearchTimer = null;
          loadDonations();
        }, 350);
      });
    }
    var donCampaign = $('donCampaign');
    if (donCampaign) donCampaign.addEventListener('change', loadDonations);
    var donStatus = $('donStatus');
    if (donStatus) donStatus.addEventListener('change', loadDonations);
    var donExport = $('donExport');
    if (donExport) donExport.addEventListener('click', exportDonationsCsv);
    var donBody = $('donationsBody');
    if (donBody) {
      donBody.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var btn = target.closest('[data-confirm-donation]');
        if (!btn) return;
        confirmDonation(btn.getAttribute('data-confirm-donation'), btn);
      });
    }

    var newsDate = $('newsDate');
    if (newsDate && !newsDate.value) newsDate.value = todayInputValue();
    var newsImage = $('newsImage');
    if (newsImage) {
      newsImage.addEventListener('change', function () {
        var file = newsImage.files && newsImage.files[0] ? newsImage.files[0] : null;
        if (file) {
          setText('newsImageName', 'Выбрано: ' + file.name + ' · ' + formatFileSize(file.size));
          show('newsImageName', true);
        } else {
          show('newsImageName', false);
        }
      });
    }
    var newsSubmit = $('newsSubmit');
    if (newsSubmit) newsSubmit.addEventListener('click', submitNews);
    var adminNews = $('adminNews');
    if (adminNews) {
      adminNews.addEventListener('click', function (e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var pubBtn = target.closest('[data-publish-news]');
        if (pubBtn) {
          publishNews(pubBtn.getAttribute('data-publish-news'), pubBtn);
          return;
        }
        var delBtn = target.closest('[data-delete-news]');
        if (!delBtn) return;
        deleteNews(delBtn.getAttribute('data-delete-news'), delBtn);
      });
    }

    addExpenseRow();
    updateReportTotals();

    if (adminToken) {
      enterPanel();
    } else {
      show('adminLogin', true);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
