'use strict';

/*
 * ЕРРИГ ШОУ — платформа поддержки.
 * Сервер без внешних зависимостей: статические файлы, сводка сборов, приём
 * пожертвований через ЮKassa (СБП и банковские карты), чеки, статусы,
 * ежемесячные подписки, кабинет жертвователя, публичные отчёты, стена
 * благодарности и уведомления (e-mail через Resend, Telegram-бот).
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = __dirname;
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT || 8080);

const DATA_DIR = path.join(ROOT, 'data');
const DONATIONS_FILE = path.join(DATA_DIR, 'donations.json');
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'subscriptions.json');
const REPORTS_FILE = path.join(DATA_DIR, 'reports.json');
const NOTIFICATIONS_FILE = path.join(DATA_DIR, 'notifications.json');
const META_FILE = path.join(DATA_DIR, 'meta.json');
const REQUISITES_FILE = path.join(DATA_DIR, 'requisites.json');
const NEWS_FILE = path.join(DATA_DIR, 'news.json');
const CAMPAIGNS_FILE = path.join(DATA_DIR, 'campaigns.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const NEWS_IMAGES_DIR = path.join(UPLOADS_DIR, 'news');

const YOOKASSA_BASE = String(process.env.YOOKASSA_API_URL || 'https://api.yookassa.ru/v3').replace(/\/+$/, '');
const RESEND_API_URL = 'https://api.resend.com/emails';

const ORG = {
  recipient: 'АНО РКТС «ЕРРИГ ШОУ» (ВСЕ ШОУ)',
  inn: '0600021267',
  kpp: '060001001',
  ogrn: '1250600002839',
  address: '386230, Республика Ингушетия, г. Карабулак, ул. Чапаева, двлд. 12'
};

/* Реквизиты для перевода по реквизитам по умолчанию; меняются в панели команды. */
const DEFAULT_REQUISITES = {
  account: '40703810260510000067',
  bik: '040702615',
  bank: 'СТАВРОПОЛЬСКОЕ ОТДЕЛЕНИЕ N5230 ПАО СБЕРБАНК',
  corrAccount: '30101810907020000615'
};

const DOC_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};
const MAX_DOC_SIZE = 4 * 1024 * 1024;
const MAX_DOCS_PER_REPORT = 4;
const NEWS_IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_NEWS_IMAGE = 2 * 1024 * 1024;

function loadProjectData() {
  try {
    const code = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(code, sandbox, { timeout: 1000 });
    const data = sandbox.window.ERRIG_DATA;
    if (data && Array.isArray(data.campaigns)) return data;
  } catch (err) {
    console.error('Не удалось прочитать data.js:', err.message);
  }
  return { campaigns: [], minAmount: 100, maxAmount: 10000000 };
}

const PROJECT_DATA = loadProjectData();
const MIN_AMOUNT = Number(PROJECT_DATA.minAmount) > 0 ? Number(PROJECT_DATA.minAmount) : 100;
const MAX_AMOUNT = Number(PROJECT_DATA.maxAmount) > 0 ? Number(PROJECT_DATA.maxAmount) : 10000000;
const rubFmt = new Intl.NumberFormat('ru-RU');

function formatRub(value) {
  return rubFmt.format(Math.round(Number(value) || 0));
}

/* ---------- Хранилище (файлы в data/; в контейнере живут до перезапуска) ---------- */

function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function writeJsonFile(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error('Ошибка сохранения ' + path.basename(file) + ':', err.message);
  }
}

let donations = readJsonFile(DONATIONS_FILE, []);
if (!Array.isArray(donations)) donations = [];
let subscriptions = readJsonFile(SUBSCRIPTIONS_FILE, []);
if (!Array.isArray(subscriptions)) subscriptions = [];
let reports = readJsonFile(REPORTS_FILE, []);
if (!Array.isArray(reports)) reports = [];
let notifications = readJsonFile(NOTIFICATIONS_FILE, []);
if (!Array.isArray(notifications)) notifications = [];
let meta = readJsonFile(META_FILE, {});
if (!meta || typeof meta !== 'object' || Array.isArray(meta)) meta = {};

function persistDonations() {
  writeJsonFile(DONATIONS_FILE, donations);
}

function persistSubscriptions() {
  writeJsonFile(SUBSCRIPTIONS_FILE, subscriptions);
}

function persistReports() {
  writeJsonFile(REPORTS_FILE, reports);
}

function persistNotifications() {
  writeJsonFile(NOTIFICATIONS_FILE, notifications);
}

function persistMeta() {
  writeJsonFile(META_FILE, meta);
}

function digits(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[^0-9]/g, '');
}

function normalizeRequisites(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const account = digits(src.account);
  const bik = digits(src.bik);
  const corrAccount = digits(src.corrAccount);
  const bank = cleanText(String(src.bank || ''), 200);
  return {
    account: account.length === 20 ? account : DEFAULT_REQUISITES.account,
    bik: bik.length === 9 ? bik : DEFAULT_REQUISITES.bik,
    bank: bank || DEFAULT_REQUISITES.bank,
    corrAccount: corrAccount.length === 20 ? corrAccount : DEFAULT_REQUISITES.corrAccount
  };
}

let requisites = normalizeRequisites(readJsonFile(REQUISITES_FILE, null));

function persistRequisites() {
  writeJsonFile(REQUISITES_FILE, requisites);
}

let news = readJsonFile(NEWS_FILE, []);
if (!Array.isArray(news)) news = [];

function persistNews() {
  writeJsonFile(NEWS_FILE, news);
}

function seedCampaignsFromData() {
  const source = Array.isArray(PROJECT_DATA.campaigns) ? PROJECT_DATA.campaigns : [];
  return source.map(function (c) {
    const title = cleanText(String(c.title || ''), 160);
    return {
      id: String(c.id || ''),
      category: cleanText(String(c.category || ''), 80) || 'Сбор',
      title: title,
      description: cleanMultiline(String(c.description || ''), 2000),
      goal: Number(c.goal) > 0 ? Math.round(Number(c.goal)) : 0,
      raised: Number(c.raised) > 0 ? Math.round(Number(c.raised)) : 0,
      donors: Number(c.donors) > 0 ? Math.round(Number(c.donors)) : 0,
      hidden: false,
      endsAt: null,
      createdAt: new Date().toISOString()
    };
  }).filter(function (c) {
    return c.id && c.title;
  });
}

let campaigns = readJsonFile(CAMPAIGNS_FILE, null);
if (!Array.isArray(campaigns)) campaigns = seedCampaignsFromData();

function persistCampaigns() {
  writeJsonFile(CAMPAIGNS_FILE, campaigns);
}

/* ---------- Вспомогательные функции ---------- */

function json(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readBody(req, limitBytes) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', function (chunk) {
      if (failed) return;
      size += chunk.length;
      if (size > limitBytes) {
        failed = true;
        reject(new Error('BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (!failed) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', function (err) {
      if (!failed) {
        failed = true;
        reject(err);
      }
    });
  });
}

async function readJsonBody(req, limitBytes) {
  let raw;
  try {
    raw = await readBody(req, limitBytes);
  } catch (err) {
    const tooLarge = new Error('BODY_TOO_LARGE');
    tooLarge.code = 'BODY_TOO_LARGE';
    throw tooLarge;
  }
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    const bad = new Error('BAD_JSON');
    bad.code = 'BAD_JSON';
    throw bad;
  }
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function cleanMultiline(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return s;
  return s[0] + '***' + s.slice(at);
}

function findCampaign(id) {
  for (const c of campaigns) {
    if (c.id === id) return c;
  }
  return null;
}

function campaignTitle(id) {
  if (!id || id === 'general') return 'На усмотрение проекта';
  const campaign = findCampaign(id);
  return campaign ? campaign.title : 'На усмотрение проекта';
}

function campaignExists(id) {
  return id === 'general' || Boolean(findCampaign(id));
}

function newId(prefix) {
  return prefix + crypto.randomBytes(12).toString('hex');
}

function newDonorToken() {
  return crypto.randomBytes(16).toString('hex');
}

function isValidDonorToken(value) {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

function genDonationNumber() {
  const year = new Date().getUTCFullYear();
  for (let i = 0; i < 5; i++) {
    const number = 'ЕШ-' + year + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!donations.some(function (d) { return d.number === number; })) return number;
  }
  return 'ЕШ-' + year + '-' + Date.now().toString(36).toUpperCase();
}

function addMonths(date, months) {
  const result = new Date(date.getTime());
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, lastDay));
  return result;
}

function findSubscription(id) {
  for (const sub of subscriptions) {
    if (sub.id === id) return sub;
  }
  return null;
}

function findDonationById(id) {
  for (const d of donations) {
    if (d.id === id) return d;
  }
  return null;
}

function findDonationByPaymentId(paymentId) {
  for (const d of donations) {
    if (d.providerPaymentId === paymentId) return d;
  }
  return null;
}

function findNotification(id) {
  for (const n of notifications) {
    if (n.id === id) return n;
  }
  return null;
}

/* ---------- Сводка по сборам ---------- */

function isVisibleCampaign(c) {
  return Boolean(c) && !c.hidden;
}

function normalizeCampaignEndsAt(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(raw + 'T00:00:00Z');
  if (isNaN(parsed.getTime())) return null;
  if (parsed.toISOString().slice(0, 10) !== raw) return null;
  return raw;
}

function todayDateString() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(new Date());
  } catch (err) {
    const now = new Date();
    return now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-' + ('0' + now.getDate()).slice(-2);
  }
}

function isCampaignCompleted(c) {
  if (!c || !c.endsAt) return false;
  return String(c.endsAt) < todayDateString();
}

function moscowMonthKey(value) {
  const date = new Date(value);
  if (isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit' }).formatToParts(date);
    let year = '';
    let month = '';
    parts.forEach(function (part) {
      if (part.type === 'year') year = part.value;
      if (part.type === 'month') month = part.value;
    });
    if (year && month) return year + '-' + month;
  } catch (err) {
    /* ниже — локальное время сервера */
  }
  return date.getFullYear() + '-' + ('0' + (date.getMonth() + 1)).slice(-2);
}

function monthlyIncome(count) {
  const today = todayDateString();
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const keys = [];
  for (let i = 0; i < count; i++) {
    keys.unshift(year + '-' + (month < 10 ? '0' + month : String(month)));
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
  }
  const totals = {};
  keys.forEach(function (key) { totals[key] = 0; });
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    const key = moscowMonthKey(d.paidAt || d.createdAt);
    if (!key || !Object.prototype.hasOwnProperty.call(totals, key)) return;
    totals[key] += Number(d.amount) || 0;
  });
  return keys.map(function (key) {
    return { month: key, amount: Math.round(totals[key]) };
  });
}

function moscowYear(value) {
  const key = moscowMonthKey(value);
  return key ? key.slice(0, 4) : '';
}

function yearReportData(yearParam) {
  const currentYear = todayDateString().slice(0, 4);
  const yearsSet = {};
  yearsSet[currentYear] = true;
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    const y = moscowYear(d.paidAt || d.createdAt);
    if (y) yearsSet[y] = true;
  });
  reports.forEach(function (r) {
    if (!r) return;
    const y = moscowYear(r.createdAt);
    if (y) yearsSet[y] = true;
  });
  const years = Object.keys(yearsSet).sort(function (a, b) {
    return b.localeCompare(a);
  });
  const requested = String(yearParam || '').trim();
  const year = /^\d{4}$/.test(requested) && yearsSet[requested] ? requested : currentYear;

  const monthly = [];
  const monthIndex = {};
  for (let m = 1; m <= 12; m++) {
    const key = year + '-' + (m < 10 ? '0' + m : String(m));
    monthIndex[key] = monthly.length;
    monthly.push({ month: key, amount: 0, count: 0 });
  }

  let raised = 0;
  let donationsCount = 0;
  const donorsMap = {};
  const byCampaign = {};
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    const key = moscowMonthKey(d.paidAt || d.createdAt);
    if (!key || key.slice(0, 4) !== year) return;
    const amount = Number(d.amount) || 0;
    raised += amount;
    donationsCount += 1;
    const idx = monthIndex[key];
    if (idx !== undefined) {
      monthly[idx].amount += amount;
      monthly[idx].count += 1;
    }
    const name = cleanText(d.anonymous ? '' : (d.name || ''), 60);
    if (name) donorsMap[name.toLowerCase()] = true;
    const campKey = d.campaignId && d.campaignId !== 'general' ? d.campaignId : 'general';
    const entry = byCampaign[campKey] || { amount: 0, count: 0 };
    entry.amount += amount;
    entry.count += 1;
    byCampaign[campKey] = entry;
  });

  const campaignsList = Object.keys(byCampaign).map(function (id) {
    const camp = id !== 'general' ? findCampaign(id) : null;
    return {
      id: id,
      title: id === 'general' ? 'На усмотрение проекта' : (camp ? camp.title : 'Сбор'),
      amount: Math.round(byCampaign[id].amount),
      count: byCampaign[id].count
    };
  }).sort(function (a, b) {
    return b.amount - a.amount;
  });

  const yearReports = publicReports()
    .filter(function (r) {
      return r && moscowYear(r.createdAt) === year;
    })
    .map(function (r) {
      return {
        id: r.id,
        title: r.title,
        campaignTitle: r.campaignTitle,
        period: r.period || '',
        income: r.income,
        expensesTotal: r.expensesTotal,
        balance: r.balance,
        createdAt: r.createdAt
      };
    });

  return {
    year: year,
    years: years,
    totals: {
      raised: Math.round(raised),
      donations: donationsCount,
      donors: Object.keys(donorsMap).length
    },
    monthly: monthly.map(function (item) {
      return { month: item.month, amount: Math.round(item.amount), count: item.count };
    }),
    campaigns: campaignsList,
    reports: yearReports
  };
}

function campaignStatsAll() {
  const stats = {};
  campaigns.forEach(function (c) {
    if (!c) return;
    stats[c.id] = { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
  });
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    if (d.campaignId === 'general') return;
    const entry = stats[d.campaignId];
    if (!entry) return;
    entry.raised += d.amount;
    if (!d.parentDonationId) entry.donors += 1;
  });
  return stats;
}

function computeState() {
  const allStats = campaignStatsAll();
  const visible = campaigns.filter(isVisibleCampaign);
  const stateCampaigns = {};
  let totalGoals = 0;
  let totalRaised = 0;
  let totalDonors = 0;

  let generalRaised = 0;
  donations.forEach(function (d) {
    if (d && d.status === 'succeeded' && d.campaignId === 'general') {
      generalRaised += Number(d.amount) || 0;
    }
  });

  visible.forEach(function (c) {
    const s = allStats[c.id] || { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
    stateCampaigns[c.id] = { raised: s.raised, donors: s.donors };
    totalGoals += Number(c.goal) || 0;
    totalRaised += s.raised;
    totalDonors += s.donors;
  });

  totalRaised += generalRaised;

  return {
    campaigns: stateCampaigns,
    general: { raised: generalRaised },
    totals: {
      raised: totalRaised,
      goals: totalGoals,
      donors: totalDonors,
      count: visible.length
    },
    monthly: monthlyIncome(6),
    updatedAt: new Date().toISOString()
  };
}

function publicCampaignsList() {
  const allStats = campaignStatsAll();
  return campaigns.filter(isVisibleCampaign).map(function (c) {
    const s = allStats[c.id] || { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
    return {
      id: c.id,
      category: c.category || 'Сбор',
      title: c.title,
      description: c.description || '',
      goal: Number(c.goal) || 0,
      raised: s.raised,
      donors: s.donors,
      endsAt: c.endsAt || null,
      completed: isCampaignCompleted(c)
    };
  });
}

/* ---------- ЮKassa ---------- */

function providerConfig() {
  return {
    shopId: String(process.env.YOOKASSA_SHOP_ID || '').trim(),
    secretKey: String(process.env.YOOKASSA_SECRET_KEY || '').trim()
  };
}

function providerConfigured() {
  const cfg = providerConfig();
  return Boolean(cfg.shopId && cfg.secretKey);
}

async function providerRequest(method, endpoint, options) {
  const cfg = providerConfig();
  if (!cfg.shopId || !cfg.secretKey) {
    const notConfigured = new Error('PROVIDER_NOT_CONFIGURED');
    notConfigured.code = 'PROVIDER_NOT_CONFIGURED';
    throw notConfigured;
  }
  const opts = options || {};
  const headers = {
    Authorization: 'Basic ' + Buffer.from(cfg.shopId + ':' + cfg.secretKey).toString('base64'),
    Accept: 'application/json'
  };
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (opts.idempotenceKey) headers['Idempotence-Key'] = opts.idempotenceKey;

  const response = await fetch(YOOKASSA_BASE + endpoint, {
    method: method,
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  if (!response.ok) {
    let detail = 'HTTP ' + response.status;
    if (data && (data.description || data.code)) {
      detail = [data.code, data.description].filter(Boolean).join(': ');
    }
    const providerError = new Error(detail);
    providerError.providerStatus = response.status;
    providerError.providerData = data;
    throw providerError;
  }
  return data;
}

function receiptEnabled() {
  const raw = process.env.RECEIPT_ENABLED === undefined ? '1' : String(process.env.RECEIPT_ENABLED);
  const value = raw.trim().toLowerCase();
  return !(value === '0' || value === 'false' || value === 'off' || value === 'no');
}

function buildReceipt(donation) {
  if (!receiptEnabled()) return null;
  const email = typeof donation.email === 'string' ? donation.email.trim() : '';
  if (!email) return null;
  let vatCode = Math.round(Number(process.env.RECEIPT_VAT_CODE || 1));
  if (!isFinite(vatCode) || vatCode < 1 || vatCode > 12) vatCode = 1;
  const itemName = String(process.env.RECEIPT_ITEM_NAME || 'Пожертвование на уставную деятельность').slice(0, 128);
  return {
    customer: { email: email },
    items: [
      {
        description: itemName,
        quantity: 1,
        amount: { value: Number(donation.amount).toFixed(2), currency: 'RUB' },
        vat_code: vatCode,
        payment_subject: String(process.env.RECEIPT_PAYMENT_SUBJECT || 'service'),
        payment_mode: String(process.env.RECEIPT_PAYMENT_MODE || 'full_payment')
      }
    ],
    internet: 'true'
  };
}

function paymentDescription(donation) {
  const text = 'Пожертвование «ЕРРИГ ШОУ» №' + donation.number;
  return text.length > 128 ? text.slice(0, 128) : text;
}

function buildPaymentBody(donation, returnUrl, variant) {
  const body = {
    amount: { value: Number(donation.amount).toFixed(2), currency: 'RUB' },
    capture: true,
    confirmation: { type: 'redirect', return_url: returnUrl },
    description: paymentDescription(donation),
    metadata: {
      donation_id: donation.id,
      donation_number: donation.number,
      campaign_id: donation.campaignId
    },
    payment_method_data: { type: donation.method === 'sbp' ? 'sbp' : 'bank_card' }
  };
  if (variant.save) body.save_payment_method = true;
  if (variant.receipt) body.receipt = variant.receipt;
  return body;
}

/*
 * Создаёт платёж в ЮKassa. Если магазин ещё не настроен под чеки или
 * автоплатежи (ответ 400), платёж повторяется без соответствующего параметра,
 * чтобы пожертвование всё равно прошло.
 */
async function createProviderPayment(donation, returnUrl) {
  const receipt = buildReceipt(donation);
  const variants = [];
  function addVariant(save, rec) {
    if (rec && !receipt) return;
    for (let i = 0; i < variants.length; i++) {
      if (variants[i].save === save && variants[i].receipt === rec) return;
    }
    variants.push({ save: save, receipt: rec });
  }
  addVariant(Boolean(donation.monthly), receipt);
  if (donation.monthly) addVariant(true, null);
  addVariant(false, receipt);
  addVariant(false, null);

  let lastError = null;
  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];
    try {
      const payment = await providerRequest('POST', '/payments', {
        body: buildPaymentBody(donation, returnUrl, variant),
        idempotenceKey: i === 0 ? donation.id : donation.id + '-v' + i
      });
      if (donation.monthly && !variant.save) donation.monthlyFallback = true;
      if (!variant.receipt && receipt) donation.receiptSkipped = true;
      return payment;
    } catch (err) {
      if (err.code === 'PROVIDER_NOT_CONFIGURED') throw err;
      lastError = err;
      if (err.providerStatus !== 400) throw err;
      console.error('ЮKassa: попытка ' + (i + 1) + ' не удалась: ' + err.message);
    }
  }
  throw lastError || new Error('Не удалось создать платёж');
}

/* ---------- Подписки (ежемесячная поддержка) ---------- */

function createSubscriptionFromDonation(donation, paymentMethod) {
  const now = new Date();
  const sub = {
    id: newId('sub_'),
    createdAt: now.toISOString(),
    active: true,
    paymentMethodId: paymentMethod.id,
    methodType: paymentMethod.type || donation.method,
    title: paymentMethod.title || 'Сохранённый способ оплаты',
    amount: donation.amount,
    campaignId: donation.campaignId,
    name: donation.anonymous ? '' : (donation.name || ''),
    email: donation.email || '',
    anonymous: Boolean(donation.anonymous),
    donorToken: donation.donorToken || null,
    useReceipt: !donation.receiptSkipped && receiptEnabled() && Boolean(donation.email),
    failures: 0,
    paused: false,
    lastChargeAt: donation.paidAt || now.toISOString(),
    nextChargeAt: addMonths(now, 1).toISOString(),
    firstDonationId: donation.id
  };
  subscriptions.push(sub);
  donation.subscriptionId = sub.id;
  persistSubscriptions();
  return sub;
}

function registerSubscriptionFailure(sub) {
  sub.failures = (Number(sub.failures) || 0) + 1;
  if (sub.failures >= 3) {
    sub.active = false;
  } else {
    sub.nextChargeAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  }
}

function applyProviderPayment(donation, payment) {
  if (!donation || !payment) return false;
  let changed = false;

  if (typeof payment.receipt_registration === 'string' && payment.receipt_registration !== donation.receiptRegistration) {
    donation.receiptRegistration = payment.receipt_registration;
    changed = true;
  }
  if (payment.test === true && !donation.test) {
    donation.test = true;
    changed = true;
  }

  const status = payment.status;

  if (status === 'succeeded') {
    if (donation.status !== 'succeeded') {
      donation.status = 'succeeded';
      donation.paidAt = payment.captured_at || new Date().toISOString();
      changed = true;
      notifyTeamAboutDonation(donation);
    }
    const pm = payment.payment_method;
    if (pm) {
      if (pm.title && donation.paymentMethodTitle !== pm.title) {
        donation.paymentMethodTitle = pm.title;
        changed = true;
      }
      if (donation.monthly && !donation.subscriptionId && !donation.parentDonationId && pm.saved && pm.id) {
        createSubscriptionFromDonation(donation, pm);
        changed = true;
      }
    }
    if (donation.parentDonationId && donation.subscriptionId) {
      const sub = findSubscription(donation.subscriptionId);
      if (sub && (sub.failures !== 0 || sub.lastChargeAt !== donation.paidAt)) {
        sub.failures = 0;
        sub.lastChargeAt = donation.paidAt || new Date().toISOString();
        persistSubscriptions();
        changed = true;
      }
    }
  } else if (status === 'canceled') {
    if (donation.status !== 'canceled') {
      donation.status = 'canceled';
      donation.lastError = payment.cancellation_details && payment.cancellation_details.reason
        ? String(payment.cancellation_details.reason)
        : 'canceled';
      changed = true;
      if (donation.parentDonationId && donation.subscriptionId) {
        const sub = findSubscription(donation.subscriptionId);
        if (sub && sub.active) {
          registerSubscriptionFailure(sub);
          persistSubscriptions();
          changed = true;
        }
      }
    }
  }

  return changed;
}

const lastSyncAt = new Map();

async function syncDonation(donation) {
  if (!donation || !donation.providerPaymentId) return;
  const needsSync = donation.status === 'pending' || donation.receiptRegistration === 'pending';
  if (!needsSync || !providerConfigured()) return;
  const now = Date.now();
  if (now - (lastSyncAt.get(donation.id) || 0) < 2000) return;
  lastSyncAt.set(donation.id, now);
  try {
    const payment = await providerRequest('GET', '/payments/' + encodeURIComponent(donation.providerPaymentId));
    if (applyProviderPayment(donation, payment)) persistDonations();
  } catch (err) {
    console.error('Не удалось обновить статус платежа ' + donation.providerPaymentId + ':', err.message);
  }
}

async function chargeSubscription(sub) {
  const now = new Date();
  const charge = {
    id: newId('d_'),
    number: genDonationNumber(),
    createdAt: now.toISOString(),
    campaignId: sub.campaignId,
    amount: sub.amount,
    monthly: true,
    method: sub.methodType === 'sbp' ? 'sbp' : 'card',
    status: 'pending',
    name: sub.name || '',
    email: sub.email || '',
    comment: '',
    anonymous: Boolean(sub.anonymous),
    donorToken: sub.donorToken || null,
    notify: false,
    provider: 'yookassa',
    providerPaymentId: null,
    confirmationUrl: null,
    paidAt: null,
    receiptRegistration: null,
    subscriptionId: sub.id,
    parentDonationId: sub.firstDonationId || null
  };

  const receipt = sub.useReceipt === false ? null : buildReceipt(charge);
  const receiptVariants = [receipt, null];
  let payment = null;
  let lastError = null;

  for (let i = 0; i < receiptVariants.length; i++) {
    if (i === 1 && !receipt) break;
    const body = {
      amount: { value: Number(charge.amount).toFixed(2), currency: 'RUB' },
      capture: true,
      description: paymentDescription(charge),
      metadata: {
        donation_id: charge.id,
        donation_number: charge.number,
        campaign_id: charge.campaignId,
        subscription_id: sub.id
      },
      payment_method_id: sub.paymentMethodId
    };
    if (receiptVariants[i]) body.receipt = receiptVariants[i];
    try {
      payment = await providerRequest('POST', '/payments', {
        body: body,
        idempotenceKey: charge.id + (i ? '-nr' : '')
      });
      if (!receiptVariants[i] && receipt) {
        sub.useReceipt = false;
        charge.receiptSkipped = true;
      }
      break;
    } catch (err) {
      lastError = err;
      if (err.code === 'PROVIDER_NOT_CONFIGURED') break;
      if (err.providerStatus !== 400) break;
    }
  }

  if (!payment) {
    console.error('Автоплатёж по подписке ' + sub.id + ' не создан:', lastError ? lastError.message : 'unknown error');
    registerSubscriptionFailure(sub);
    persistSubscriptions();
    return;
  }

  charge.providerPaymentId = payment.id;
  charge.receiptRegistration = typeof payment.receipt_registration === 'string' ? payment.receipt_registration : null;
  donations.push(charge);
  if (payment.status === 'succeeded' || payment.status === 'canceled') {
    applyProviderPayment(charge, payment);
    if (payment.status === 'succeeded') maybeNotifyGoal(charge);
  }
  persistDonations();
  persistSubscriptions();
}

let subscriptionsBusy = false;
let lastSubscriptionsRun = 0;
let lastRemindersRun = 0;
let lastCampaignEndRun = 0;
let lastCampaignReminderRun = 0;
let lastMonthlyReportRun = 0;

function processDueSubscriptions() {
  if (subscriptionsBusy) return;
  processSubscriptionReminders();
  processCampaignEndNotices();
  processCampaignEndingReminders();
  processMonthlyTeamReport();
  if (!providerConfigured()) return;
  const now = Date.now();
  if (now - lastSubscriptionsRun < 30000) return;
  lastSubscriptionsRun = now;
  const due = subscriptions.filter(function (sub) {
    return sub && sub.active && !sub.paused && sub.paymentMethodId && sub.nextChargeAt && new Date(sub.nextChargeAt).getTime() <= now;
  });
  if (!due.length) return;
  subscriptionsBusy = true;
  (async function () {
    try {
      for (const sub of due) {
        sub.nextChargeAt = addMonths(new Date(), 1).toISOString();
        persistSubscriptions();
        await chargeSubscription(sub);
      }
    } catch (err) {
      console.error('Ошибка обработки подписок:', err.message);
    } finally {
      subscriptionsBusy = false;
    }
  })();
}

function formatDateMoscow(value) {
  const date = new Date(value);
  if (isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).formatToParts(date);
    let day = '';
    let month = '';
    let year = '';
    parts.forEach(function (part) {
      if (part.type === 'day') day = part.value;
      if (part.type === 'month') month = part.value;
      if (part.type === 'year') year = part.value;
    });
    if (day && month && year) return day + '.' + month + '.' + year;
  } catch (err) {
    /* ниже — локальное время сервера */
  }
  return date.toLocaleDateString('ru-RU');
}

function processSubscriptionReminders() {
  const now = Date.now();
  if (now - lastRemindersRun < 30000) return;
  lastRemindersRun = now;
  const horizon = now + 3 * 24 * 60 * 60 * 1000;
  const targets = subscriptions.filter(function (sub) {
    if (!sub || !sub.active || sub.paused || !sub.paymentMethodId) return false;
    if (!sub.nextChargeAt) return false;
    const chargeAt = new Date(sub.nextChargeAt).getTime();
    if (!isFinite(chargeAt) || chargeAt <= now || chargeAt > horizon) return false;
    if (sub.remindedChargeAt && sub.remindedChargeAt === sub.nextChargeAt) return false;
    return true;
  });
  if (!targets.length) return;

  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const base = currentBaseUrl();
  targets.forEach(function (sub) {
    sub.remindedChargeAt = sub.nextChargeAt;
    const email = isValidEmail(sub.email) ? sub.email : '';
    if (!hasEmail || !email) {
      console.log('Напоминание о списании не отправлено (Resend не настроен или нет e-mail): подписка ' + sub.id);
      return;
    }
    const dateText = formatDateMoscow(sub.nextChargeAt);
    const amountText = formatRub(sub.amount) + ' ₽';
    const greeting = sub.anonymous || !sub.name ? 'Здравствуйте!' : 'Здравствуйте, ' + sub.name + '!';
    const subject = 'Напоминание о ежемесячном списании — Ерриг Шоу';
    const text = greeting + '\n\n' +
      'Напоминаем, что ' + dateText + ' с вашего сохранённого способа оплаты будет списано ' + amountText +
      ' в поддержку направления «' + campaignTitle(sub.campaignId) + '».\n\n' +
      'Приостановить или отменить подписку можно в личном кабинете' +
      (base ? ': ' + base + '/cabinet.html' : '.') + '\n\n' +
      'Спасибо за поддержку!\nКоманда «Ерриг Шоу»';
    sendResendEmail(email, subject, text).catch(function (err) {
      console.error('Напоминание о списании не отправлено (' + email + '):', err.message);
    });
  });
  persistSubscriptions();
}

/* ---------- Уведомления ---------- */

function getTelegramToken() {
  return String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

let botInfoCache = null;

async function getBotUsername() {
  const token = getTelegramToken();
  if (!token) return null;
  if (botInfoCache && botInfoCache.token === token && Date.now() - botInfoCache.fetchedAt < 60 * 60 * 1000) {
    return botInfoCache.username;
  }
  try {
    const res = await fetch('https://api.telegram.org/bot' + token + '/getMe', { signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (data && data.ok && data.result && data.result.username) {
      botInfoCache = { token: token, username: String(data.result.username), fetchedAt: Date.now() };
      return botInfoCache.username;
    }
    console.error('Telegram getMe: ' + (data && data.description ? data.description : 'нет ответа'));
  } catch (err) {
    console.error('Telegram getMe недоступен:', err.message);
  }
  return null;
}

function ensureNotificationByEmail(email) {
  const norm = String(email || '').trim().toLowerCase();
  if (!norm) return null;
  let record = null;
  for (const n of notifications) {
    if (n.email && String(n.email).toLowerCase() === norm) {
      record = n;
      break;
    }
  }
  const nowIso = new Date().toISOString();
  if (!record) {
    record = {
      id: newId('n_'),
      createdAt: nowIso,
      updatedAt: nowIso,
      email: norm,
      active: true,
      events: { campaigns: true, goals: true, reports: true },
      telegramChatId: null,
      telegramUsername: '',
      telegramLinkToken: ''
    };
    notifications.push(record);
  } else {
    record.email = norm;
    record.active = true;
    if (!record.events || typeof record.events !== 'object') {
      record.events = { campaigns: true, goals: true, reports: true };
    }
    record.updatedAt = nowIso;
  }
  persistNotifications();
  return record;
}

function attachNotificationToDonation(donation) {
  if (!donation || !donation.notify || !isValidEmail(donation.email)) return;
  const record = ensureNotificationByEmail(donation.email);
  if (record) donation.notificationId = record.id;
}

function prepareTelegramLink(record) {
  if (!record || record.telegramChatId) return null;
  if (!getTelegramToken()) return null;
  if (!record.telegramLinkToken) {
    record.telegramLinkToken = crypto.randomBytes(12).toString('hex');
    record.updatedAt = new Date().toISOString();
    persistNotifications();
  }
  return record.telegramLinkToken;
}

async function telegramUrlForDonation(donation) {
  if (!donation || !donation.notificationId) return null;
  const record = findNotification(donation.notificationId);
  if (!record || record.telegramChatId) return null;
  const linkToken = prepareTelegramLink(record);
  if (!linkToken) return null;
  const username = await getBotUsername();
  if (!username) return null;
  return 'https://t.me/' + username + '?start=' + encodeURIComponent(linkToken);
}

function ensureUnsubscribeToken(record) {
  if (!record) return '';
  if (typeof record.unsubscribeToken !== 'string' || !/^[a-f0-9]{24}$/.test(record.unsubscribeToken)) {
    record.unsubscribeToken = crypto.randomBytes(12).toString('hex');
    record.updatedAt = new Date().toISOString();
    persistNotifications();
  }
  return record.unsubscribeToken;
}

function unsubscribeLinkLine(record) {
  const token = ensureUnsubscribeToken(record);
  if (!token) return '';
  const base = currentBaseUrl();
  if (!base) return '';
  return '\n\n—\nОтписаться от уведомлений: ' + base + '/unsubscribe.html?token=' + encodeURIComponent(token);
}

async function sendResendEmail(to, subject, text) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return false;
  const from = String(process.env.NOTIFY_FROM || 'ЕРРИГ ШОУ <onboarding@resend.dev>');
  const res = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ from: from, to: [to], subject: subject, text: text }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error('Resend HTTP ' + res.status + ': ' + body.slice(0, 300));
  }
  return true;
}

async function sendTelegramMessage(chatId, text) {
  const token = getTelegramToken();
  if (!token) return false;
  const res = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error('Telegram HTTP ' + res.status + ': ' + body.slice(0, 300));
  }
  return true;
}

function notifySubscribers(eventKey, subject, text) {
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const hasTelegram = Boolean(getTelegramToken());
  const tasks = [];
  notifications.forEach(function (n) {
    if (!n || !n.active) return;
    if (n.events && n.events[eventKey] === false) return;
    if (n.email && hasEmail) {
      tasks.push(
        sendResendEmail(n.email, subject, text + unsubscribeLinkLine(n)).catch(function (err) {
          console.error('E-mail уведомление не отправлено (' + n.email + '):', err.message);
        })
      );
    }
    if (n.telegramChatId && hasTelegram) {
      tasks.push(
        sendTelegramMessage(n.telegramChatId, subject + '\n\n' + text).catch(function (err) {
          console.error('Telegram-уведомление не отправлено:', err.message);
        })
      );
    }
  });
  return Promise.all(tasks);
}

async function handleNotificationUnsubscribe(req, res) {
  let body;
  try {
    body = await readJsonBody(req, 4 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const token = cleanText(String(body.token || ''), 64).toLowerCase();
  if (!token) return json(res, 404, { error: 'Ссылка устарела', code: 'UNSUBSCRIBE_LINK_INVALID' });
  const record = notifications.find(function (n) {
    return n && typeof n.unsubscribeToken === 'string' && n.unsubscribeToken === token;
  });
  if (!record) return json(res, 404, { error: 'Ссылка устарела', code: 'UNSUBSCRIBE_LINK_INVALID' });
  if (!record.active) return json(res, 200, { ok: true, status: 'already' });
  record.active = false;
  record.updatedAt = new Date().toISOString();
  persistNotifications();
  return json(res, 200, { ok: true, status: 'unsubscribed' });
}

/* ---------- Уведомления команде о новых пожертвованиях ---------- */

function teamNotifySettings() {
  const raw = meta && meta.teamNotify && typeof meta.teamNotify === 'object' ? meta.teamNotify : {};
  return {
    email: typeof raw.email === 'string' ? raw.email.trim() : '',
    chatId: raw.chatId === undefined || raw.chatId === null ? '' : String(raw.chatId).trim()
  };
}

function donationMethodText(d) {
  if (d.method === 'requisites') return 'Перевод по реквизитам';
  if (d.method === 'sbp') return 'СБП';
  if (d.method === 'card') return 'Банковская карта';
  return d.method || '';
}

function notifyTeamAboutDonation(donation) {
  if (!donation || donation.status !== 'succeeded') return;
  const settings = teamNotifySettings();
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const hasTelegram = Boolean(getTelegramToken());
  if (!(settings.email && hasEmail) && !(settings.chatId && hasTelegram)) return;

  const donorName = donation.anonymous ? 'Анонимно' : (donation.name || 'Без имени');
  const text = [
    'Новое пожертвование',
    'Номер: ' + (donation.number || ''),
    'Сумма: ' + formatRub(donation.amount) + ' ₽',
    'Направление: ' + campaignTitle(donation.campaignId),
    'Способ: ' + donationMethodText(donation),
    'Имя: ' + donorName
  ].join('\n');
  const subject = 'Новое пожертвование ' + formatRub(donation.amount) + ' ₽ · ' + (donation.number || '');

  if (settings.email && hasEmail) {
    sendResendEmail(settings.email, subject, text).catch(function (err) {
      console.error('Уведомление команде (e-mail) не отправлено:', err.message);
    });
  }
  if (settings.chatId && hasTelegram) {
    sendTelegramMessage(settings.chatId, text).catch(function (err) {
      console.error('Уведомление команде (Telegram) не отправлено:', err.message);
    });
  }
}

function notifyDonorTransferConfirmed(donation, baseUrl) {
  if (!donation || donation.status !== 'succeeded') return Promise.resolve(false);
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  if (!hasEmail) return Promise.resolve(false);
  const email = isValidEmail(donation.email) ? donation.email : '';
  if (!email) return Promise.resolve(false);

  const greeting = donation.anonymous || !donation.name
    ? 'Здравствуйте!'
    : 'Здравствуйте, ' + donation.name + '!';
  const subject = 'Пожертвование получено — Ерриг Шоу';
  const text = greeting + '\n\n' +
    'Мы получили ваш перевод по реквизитам и зачислили его в счёт пожертвования.\n' +
    'Номер пожертвования: ' + (donation.number || '') + '\n' +
    'Сумма: ' + formatRub(donation.amount) + ' ₽\n' +
    'Направление: ' + campaignTitle(donation.campaignId) + '\n\n' +
    'Страница пожертвования: ' + baseUrl + '/payment.html?id=' + encodeURIComponent(donation.id) + '\n\n' +
    'Спасибо за поддержку!\nКоманда «Ерриг Шоу»';
  return sendResendEmail(email, subject, text).then(function () {
    return true;
  }).catch(function (err) {
    console.error('Письмо о подтверждении перевода не отправлено (' + email + '):', err.message);
    return false;
  });
}

function notifyDonorSubscriptionCancelled(sub, baseUrl) {
  if (!sub || sub.active) return Promise.resolve(false);
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  if (!hasEmail) return Promise.resolve(false);
  const email = isValidEmail(sub.email) ? sub.email : '';
  if (!email) return Promise.resolve(false);

  const greeting = sub.anonymous || !sub.name
    ? 'Здравствуйте!'
    : 'Здравствуйте, ' + sub.name + '!';
  const dateText = formatDateMoscow(sub.cancelledAt || new Date());
  const subject = 'Ежемесячная поддержка отменена — Ерриг Шоу';
  const link = baseUrl ? baseUrl + '/campaign.html?id=' + encodeURIComponent(sub.campaignId) : '';
  const text = greeting + '\n\n' +
    'Ежемесячная поддержка отменена.\n' +
    'Сумма: ' + formatRub(sub.amount) + ' ₽\n' +
    'Направление: ' + campaignTitle(sub.campaignId) + '\n' +
    'Дата отмены: ' + dateText + '\n\n' +
    (link ? 'Если захотите поддержать проект снова: ' + link + '\n\n' : '') +
    'Спасибо, что были с нами!\nКоманда «Ерриг Шоу»';
  return sendResendEmail(email, subject, text).then(function () {
    return true;
  }).catch(function (err) {
    console.error('Письмо об отмене подписки не отправлено (' + email + '):', err.message);
    return false;
  });
}

let telegramBusy = false;
let lastTelegramRun = 0;
let telegramOffset = 0;

function processTelegramUpdates() {
  const token = getTelegramToken();
  if (!token || telegramBusy) return;
  const now = Date.now();
  if (now - lastTelegramRun < 15000) return;
  lastTelegramRun = now;
  telegramBusy = true;
  (async function () {
    try {
      const url = 'https://api.telegram.org/bot' + token + '/getUpdates?timeout=0&limit=50' +
        (telegramOffset ? '&offset=' + telegramOffset : '');
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      if (!data || !data.ok || !Array.isArray(data.result)) return;
      for (const update of data.result) {
        if (typeof update.update_id === 'number') telegramOffset = Math.max(telegramOffset, update.update_id + 1);
        const message = update.message || update.edited_message;
        if (!message || !message.chat || !message.text) continue;
        const text = String(message.text).trim();
        const chatId = message.chat.id;
        if (text.indexOf('/start') === 0) {
          const parts = text.split(/\s+/);
          const linkToken = parts[1] || '';
          let record = null;
          if (linkToken) {
            for (const n of notifications) {
              if (n.telegramLinkToken === linkToken) {
                record = n;
                break;
              }
            }
          }
          if (record) {
            record.telegramChatId = chatId;
            record.telegramUsername = message.from && message.from.username ? String(message.from.username) : '';
            record.telegramLinkToken = '';
            record.active = true;
            record.updatedAt = new Date().toISOString();
            persistNotifications();
            await sendTelegramMessage(chatId, 'Готово! Вы подписаны на уведомления проекта «Ерриг Шоу»: новые сборы, достижение целей и публикация отчётов.').catch(function () {});
          } else {
            var alreadyLinked = false;
            for (const n of notifications) {
              if (n.telegramChatId === chatId) {
                alreadyLinked = true;
                break;
              }
            }
            if (alreadyLinked) {
              await sendTelegramMessage(chatId, 'Уведомления проекта «Ерриг Шоу» уже подключены. Отключить — команда /stop.').catch(function () {});
            } else {
              await sendTelegramMessage(chatId, 'Здравствуйте! Это бот проекта «Ерриг Шоу». Здесь приходят уведомления о новых сборах, достижении целей и публикации отчётов. Подключить их можно после пожертвования на сайте — на странице статуса платежа есть кнопка «Подключить Telegram». Отключить уведомления — команда /stop.').catch(function () {});
            }
          }
        } else if (text.indexOf('/stop') === 0) {
          let changed = false;
          notifications.forEach(function (n) {
            if (n.telegramChatId === chatId) {
              n.telegramChatId = null;
              n.updatedAt = new Date().toISOString();
              changed = true;
            }
          });
          if (changed) {
            persistNotifications();
            await sendTelegramMessage(chatId, 'Уведомления в Telegram отключены. Спасибо, что были с нами!').catch(function () {});
          }
        }
      }
    } catch (err) {
      console.error('Telegram updates error:', err.message);
    } finally {
      telegramBusy = false;
    }
  })();
}

/* ---------- События для уведомлений ---------- */

function maybeNotifyGoal(donation) {
  if (!donation || donation.status !== 'succeeded') return;
  if (!donation.campaignId || donation.campaignId === 'general') return;
  const campaign = findCampaign(donation.campaignId);
  if (!campaign || !(Number(campaign.goal) > 0)) return;
  const state = computeState();
  const stats = state.campaigns[campaign.id];
  if (!stats || stats.raised < Number(campaign.goal)) return;
  if (!meta.goalsNotified || typeof meta.goalsNotified !== 'object') meta.goalsNotified = {};
  if (meta.goalsNotified[campaign.id] === Number(campaign.goal)) return;
  meta.goalsNotified[campaign.id] = Number(campaign.goal);
  persistMeta();
  const subject = 'Цель сбора «' + campaign.title + '» достигнута!';
  const text = 'Сбор «' + campaign.title + '» собрал ' + formatRub(stats.raised) + ' ₽ при цели ' +
    formatRub(campaign.goal) + ' ₽. Спасибо всем, кто поддержал проект!';
  notifySubscribers('goals', subject, text).catch(function (err) {
    console.error('Рассылка о достижении цели:', err.message);
  });
}

function processCampaignEndNotices() {
  const now = Date.now();
  if (now - lastCampaignEndRun < 30000) return;
  lastCampaignEndRun = now;
  const completed = campaigns.filter(function (c) {
    return isVisibleCampaign(c) && c.endsAt && isCampaignCompleted(c);
  });
  if (!completed.length) return;
  if (!meta.campaignEndNotified || typeof meta.campaignEndNotified !== 'object') meta.campaignEndNotified = {};
  const allStats = campaignStatsAll();
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const hasTelegram = Boolean(getTelegramToken());
  const base = currentBaseUrl();
  let changed = false;
  completed.forEach(function (c) {
    if (meta.campaignEndNotified[c.id] === c.endsAt) return;
    meta.campaignEndNotified[c.id] = c.endsAt;
    changed = true;
    const stats = allStats[c.id] || { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
    const goal = Number(c.goal) || 0;
    const pct = goal > 0 ? Math.min(100, Math.round((stats.raised / goal) * 100)) : 0;
    if (!hasEmail && !hasTelegram) {
      console.log('Уведомление о завершении сбора не отправлено (каналы не настроены): ' + c.id);
      return;
    }
    const subject = 'Сбор «' + c.title + '» завершён';
    const text = 'Сбор «' + c.title + '» завершён.\n' +
      'Собрано: ' + formatRub(stats.raised) + ' ₽ из ' + formatRub(goal) + ' ₽ (' + pct + '%).\n' +
      'Спасибо всем, кто поддержал проект!' +
      (base ? '\n\nПосмотреть сбор: ' + base + '/campaign.html?id=' + encodeURIComponent(c.id) : '');
    notifySubscribers('campaigns', subject, text).catch(function (err) {
      console.error('Рассылка о завершении сбора:', err.message);
    });
  });
  if (changed) persistMeta();
}

function processCampaignEndingReminders() {
  const now = Date.now();
  if (now - lastCampaignReminderRun < 30000) return;
  lastCampaignReminderRun = now;
  const today = todayDateString();
  const todayMs = Date.parse(today + 'T00:00:00Z');
  const upcoming = campaigns.filter(function (c) {
    if (!isVisibleCampaign(c) || !c.endsAt || isCampaignCompleted(c)) return false;
    const endMs = Date.parse(c.endsAt + 'T00:00:00Z');
    if (!isFinite(endMs)) return false;
    const daysLeft = Math.round((endMs - todayMs) / (24 * 60 * 60 * 1000));
    return daysLeft === 3;
  });
  if (!upcoming.length) return;
  if (!meta.campaignReminderNotified || typeof meta.campaignReminderNotified !== 'object') meta.campaignReminderNotified = {};
  const allStats = campaignStatsAll();
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const hasTelegram = Boolean(getTelegramToken());
  const base = currentBaseUrl();
  let changed = false;
  upcoming.forEach(function (c) {
    if (meta.campaignReminderNotified[c.id] === c.endsAt) return;
    meta.campaignReminderNotified[c.id] = c.endsAt;
    changed = true;
    if (!hasEmail && !hasTelegram) {
      console.log('Напоминание о скором завершении сбора не отправлено (каналы не настроены): ' + c.id);
      return;
    }
    const stats = allStats[c.id] || { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
    const goal = Number(c.goal) || 0;
    const pct = goal > 0 ? Math.min(100, Math.round((stats.raised / goal) * 100)) : 0;
    const subject = 'До завершения сбора «' + c.title + '» осталось 3 дн.';
    const text = 'До завершения сбора «' + c.title + '» осталось 3 дн.\n' +
      'Собрано: ' + formatRub(stats.raised) + ' ₽ из ' + formatRub(goal) + ' ₽ (' + pct + '%).\n' +
      'Поддержите сбор, пока он не завершён!' +
      (base ? '\n\nПосмотреть сбор: ' + base + '/campaign.html?id=' + encodeURIComponent(c.id) : '');
    notifySubscribers('campaigns', subject, text).catch(function (err) {
      console.error('Рассылка о скором завершении сбора:', err.message);
    });
  });
  if (changed) persistMeta();
}

function previousMonthKey() {
  const today = todayDateString();
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7)) - 1;
  if (month < 1) {
    month = 12;
    year -= 1;
  }
  return year + '-' + (month < 10 ? '0' + month : String(month));
}

function monthTitleRu(monthKey) {
  const months = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const m = Number(String(monthKey).slice(5, 7));
  return (months[m - 1] || '') + ' ' + String(monthKey).slice(0, 4);
}

function processMonthlyTeamReport() {
  const now = Date.now();
  if (now - lastMonthlyReportRun < 30000) return;
  lastMonthlyReportRun = now;
  const key = previousMonthKey();
  if (!key) return;
  if (meta.monthlyTeamReport === key) return;

  const settings = teamNotifySettings();
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  if (!settings.email || !hasEmail) {
    meta.monthlyTeamReport = key;
    persistMeta();
    console.log('Итоги месяца не отправлены (не задан e-mail команды или ключ Resend): ' + key);
    return;
  }

  const methods = ['sbp', 'card', 'requisites'];
  const total = { count: 0, amount: 0 };
  const byMethod = {};
  methods.forEach(function (m) {
    byMethod[m] = { count: 0, amount: 0 };
  });
  const byCampaign = {};
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    if (moscowMonthKey(d.paidAt || d.createdAt) !== key) return;
    const amount = Number(d.amount) || 0;
    total.count += 1;
    total.amount += amount;
    if (methods.indexOf(d.method) !== -1) {
      byMethod[d.method].count += 1;
      byMethod[d.method].amount += amount;
    }
    const campKey = d.campaignId && d.campaignId !== 'general' ? d.campaignId : 'general';
    const entry = byCampaign[campKey] || { count: 0, amount: 0 };
    entry.count += 1;
    entry.amount += amount;
    byCampaign[campKey] = entry;
  });

  let newSubscribers = 0;
  notifications.forEach(function (n) {
    if (n && n.createdAt && moscowMonthKey(n.createdAt) === key) newSubscribers += 1;
  });

  const title = monthTitleRu(key);
  const subject = 'Итоги месяца «Ерриг Шоу» за ' + title;
  const lines = [
    'Итоги месяца «Ерриг Шоу» за ' + title,
    '',
    'Успешных пожертвований: ' + total.count + ' на сумму ' + formatRub(total.amount) + ' ₽.',
    '',
    'По способам оплаты:',
    '— СБП: ' + byMethod.sbp.count + ' · ' + formatRub(byMethod.sbp.amount) + ' ₽',
    '— Банковская карта: ' + byMethod.card.count + ' · ' + formatRub(byMethod.card.amount) + ' ₽',
    '— Перевод по реквизитам: ' + byMethod.requisites.count + ' · ' + formatRub(byMethod.requisites.amount) + ' ₽',
    '',
    'Новых подписчиков уведомлений: ' + newSubscribers + '.',
    '',
    'Итоги по сборам:'
  ];
  const campaignLines = [];
  campaigns.forEach(function (c) {
    if (!c) return;
    const entry = byCampaign[c.id];
    if (!entry) return;
    campaignLines.push('— ' + c.title + ': ' + entry.count + ' · ' + formatRub(entry.amount) + ' ₽');
  });
  if (byCampaign.general) {
    campaignLines.push('— На усмотрение проекта: ' + byCampaign.general.count + ' · ' + formatRub(byCampaign.general.amount) + ' ₽');
  }
  if (campaignLines.length) {
    campaignLines.forEach(function (line) {
      lines.push(line);
    });
  } else {
    lines.push('— Пожертвований в сборы не было.');
  }
  const base = currentBaseUrl();
  if (base) {
    lines.push('');
    lines.push('Панель команды: ' + base + '/admin.html');
  }

  meta.monthlyTeamReport = key;
  persistMeta();
  sendResendEmail(settings.email, subject, lines.join('\n')).catch(function (err) {
    console.error('Итоги месяца не отправлены (' + settings.email + '):', err.message);
  });
}

/* ---------- Отчёты команды ---------- */

function publicReport(report) {
  const expenses = Array.isArray(report.expenses) ? report.expenses : [];
  const expensesTotal = expenses.reduce(function (sum, e) { return sum + (Number(e.amount) || 0); }, 0);
  const income = Number(report.income) || 0;
  return {
    id: report.id,
    campaignId: report.campaignId || 'general',
    campaignTitle: campaignTitle(report.campaignId),
    title: report.title,
    period: report.period || '',
    income: income,
    expenses: expenses.map(function (e) { return { label: e.label, amount: Number(e.amount) || 0 }; }),
    expensesTotal: expensesTotal,
    balance: income - expensesTotal,
    note: report.note || '',
    createdAt: report.createdAt,
    documents: (report.documents || []).map(function (doc) {
      return {
        id: doc.id,
        name: doc.name,
        type: doc.type,
        size: doc.size,
        url: '/api/reports/' + encodeURIComponent(report.id) + '/documents/' + encodeURIComponent(doc.id)
      };
    })
  };
}

function publicReports() {
  return reports
    .slice()
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .map(publicReport);
}

function reportDir(reportId) {
  return path.join(UPLOADS_DIR, 'reports', reportId);
}

function removeReportFiles(reportId) {
  try {
    fs.rmSync(reportDir(reportId), { recursive: true, force: true });
  } catch (err) {
    console.error('Не удалось удалить файлы отчёта:', err.message);
  }
}

/* ---------- Стена благодарности ---------- */

function publicWall(limit, campaignId) {
  const maxRecent = Math.max(5, Math.min(50, Number(limit) || 20));
  const supportersMap = new Map();
  const recent = [];
  const camp = campaignId ? String(campaignId) : '';

  const succeeded = donations
    .filter(function (d) {
      if (!d || d.status !== 'succeeded') return false;
      if (camp && camp !== 'all' && (d.campaignId || 'general') !== camp) return false;
      return true;
    })
    .slice()
    .sort(function (a, b) {
      return String(b.paidAt || b.createdAt).localeCompare(String(a.paidAt || a.createdAt));
    });

  succeeded.forEach(function (d) {
    const name = cleanText(d.anonymous ? '' : (d.name || ''), 60);
    if (!name) return;
    const key = name.toLowerCase();
    const entry = supportersMap.get(key) || { name: name, total: 0, count: 0 };
    entry.total += Number(d.amount) || 0;
    entry.count += 1;
    supportersMap.set(key, entry);
  });

  const supporters = Array.from(supportersMap.values())
    .sort(function (a, b) { return b.total - a.total; })
    .slice(0, 30);

  succeeded.forEach(function (d) {
    if (recent.length >= maxRecent) return;
    if (d.parentDonationId) return;
    const anonymous = Boolean(d.anonymous);
    const displayName = anonymous ? 'Аноним' : (cleanText(d.name || '', 60) || 'Друг проекта');
    recent.push({
      name: displayName,
      anonymous: anonymous,
      amount: Number(d.amount) || 0,
      monthly: Boolean(d.monthly),
      campaignTitle: campaignTitle(d.campaignId),
      comment: anonymous ? '' : cleanText(d.comment || '', 200),
      createdAt: d.paidAt || d.createdAt
    });
  });

  return { supporters: supporters, recent: recent };
}

/* ---------- Кабинет жертвователя ---------- */

function getDonorTokenFromRequest(req) {
  const token = String(req.headers['x-donor-token'] || '').trim().toLowerCase();
  return isValidDonorToken(token) ? token : '';
}

function cabinetPayload(token) {
  const own = donations
    .filter(function (d) { return d && d.donorToken === token; })
    .slice()
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });

  const ownSubs = subscriptions
    .filter(function (s) { return s && s.donorToken === token; })
    .slice()
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });

  let totalSupported = 0;
  own.forEach(function (d) {
    if (d.status === 'succeeded') totalSupported += Number(d.amount) || 0;
  });

  let donorName = '';
  let donorEmail = '';
  for (const d of own) {
    if (!donorName && d.name && !d.anonymous) donorName = d.name;
    if (!donorEmail && d.email) donorEmail = d.email;
    if (donorName && donorEmail) break;
  }

  return {
    totalSupported: totalSupported,
    donationsCount: own.length,
    donor: { name: donorName, email: donorEmail },
    donations: own.map(function (d) {
      return {
        id: d.id,
        number: d.number,
        createdAt: d.createdAt,
        paidAt: d.paidAt || null,
        amount: d.amount,
        monthly: Boolean(d.monthly),
        method: d.method,
        methodTitle: d.paymentMethodTitle || null,
        campaignId: d.campaignId,
        campaignTitle: campaignTitle(d.campaignId),
        status: d.status,
        isRenewal: Boolean(d.parentDonationId)
      };
    }),
    subscriptions: ownSubs.map(function (s) {
      return {
        id: s.id,
        createdAt: s.createdAt,
        amount: s.amount,
        methodType: s.methodType,
        title: s.title || 'Сохранённый способ оплаты',
        campaignId: s.campaignId,
        campaignTitle: campaignTitle(s.campaignId),
        active: Boolean(s.active),
        paused: Boolean(s.paused),
        nextChargeAt: s.nextChargeAt || null,
        lastChargeAt: s.lastChargeAt || null
      };
    })
  };
}

/* ---------- Публичное представление пожертвования ---------- */

function publicDonation(d) {
  const sub = d.subscriptionId ? findSubscription(d.subscriptionId) : null;
  const isOnline = d.method !== 'requisites';
  return {
    id: d.id,
    number: d.number,
    status: d.status,
    amount: d.amount,
    monthly: Boolean(d.monthly),
    method: d.method,
    methodTitle: d.paymentMethodTitle || null,
    campaignId: d.campaignId,
    campaignTitle: campaignTitle(d.campaignId),
    name: d.anonymous ? '' : (d.name || ''),
    anonymous: Boolean(d.anonymous),
    comment: d.comment || '',
    createdAt: d.createdAt,
    paidAt: d.paidAt || null,
    isRenewal: Boolean(d.parentDonationId),
    test: Boolean(d.test),
    receipt: isOnline
      ? {
          registration: d.receiptRegistration || null,
          skipped: Boolean(d.receiptSkipped),
          email: d.email ? maskEmail(d.email) : null
        }
      : null,
    subscription: sub
      ? { active: Boolean(sub.active), paused: Boolean(sub.paused), nextChargeAt: sub.nextChargeAt || null }
      : null
  };
}

/* ---------- Новости проекта ---------- */

function publicNewsItem(n) {
  return {
    id: n.id,
    date: n.date || n.createdAt,
    createdAt: n.createdAt,
    title: n.title,
    text: n.text,
    imageUrl: n.image && n.image.file ? '/api/news/' + encodeURIComponent(n.id) + '/image' : null
  };
}

function sortedNews() {
  return news.slice().sort(function (a, b) {
    const da = String(a.date || a.createdAt || '');
    const db = String(b.date || b.createdAt || '');
    if (db !== da) return db.localeCompare(da);
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

function handleNewsList(res) {
  return json(res, 200, {
    news: sortedNews()
      .filter(function (n) { return n && !n.draft; })
      .map(publicNewsItem)
  });
}

function adminNewsItem(n) {
  const item = publicNewsItem(n);
  item.draft = Boolean(n.draft);
  item.notify = Boolean(n.notify);
  item.notifySent = n.notifySent || null;
  return item;
}

function handleAdminNewsList(req, res) {
  if (!requireAdmin(req, res)) return;
  return json(res, 200, { news: sortedNews().map(adminNewsItem) });
}

function newsExcerpt(text, limit) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  return clean.slice(0, limit).replace(/\s+\S*$/, '') + '…';
}

async function notifySubscribersAboutNews(item, baseUrl) {
  const hasEmail = Boolean(String(process.env.RESEND_API_KEY || '').trim());
  const hasTelegram = Boolean(getTelegramToken());
  const subject = 'Новость «Ерриг Шоу»: ' + item.title;
  const link = baseUrl + '/#news';
  const text = newsExcerpt(item.text, 240) + '\n\nЧитать на сайте: ' + link;
  const result = { subscribers: 0, email: 0, telegram: 0, failed: 0, at: new Date().toISOString() };
  const tasks = notifications.map(function (n) {
    if (!n || !n.active) return null;
    const sends = [];
    if (n.email && hasEmail) {
      sends.push(sendResendEmail(n.email, subject, text + unsubscribeLinkLine(n)).then(function () {
        result.email += 1;
        return true;
      }).catch(function (err) {
        console.error('E-mail новости не отправлен (' + n.email + '):', err.message);
        result.failed += 1;
        return false;
      }));
    }
    if (n.telegramChatId && hasTelegram) {
      sends.push(sendTelegramMessage(n.telegramChatId, subject + '\n\n' + text).then(function () {
        result.telegram += 1;
        return true;
      }).catch(function (err) {
        console.error('Telegram-новость не отправлена:', err.message);
        result.failed += 1;
        return false;
      }));
    }
    if (!sends.length) return null;
    return Promise.all(sends).then(function (outcomes) {
      if (outcomes.indexOf(true) !== -1) result.subscribers += 1;
    });
  }).filter(Boolean);
  await Promise.all(tasks);
  return result;
}

function handleNewsImage(res, newsId) {
  const item = news.find(function (n) { return n.id === newsId; });
  if (!item || !item.image || !item.image.file) return json(res, 404, { error: 'Изображение не найдено' });
  const filePath = path.join(NEWS_IMAGES_DIR, path.basename(item.image.file));
  fs.readFile(filePath, function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': item.image.type,
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(data);
  });
}

async function handleAdminCreateNews(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 8 * 1024 * 1024);
  } catch (err) {
    if (err.code === 'BODY_TOO_LARGE') return json(res, 413, { error: 'Слишком большой запрос: изображение до 2 МБ' });
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const title = cleanText(String(body.title || ''), 150);
  const text = cleanMultiline(String(body.text || ''), 5000);
  if (!title) return json(res, 400, { error: 'Укажите заголовок новости' });
  if (!text) return json(res, 400, { error: 'Напишите текст новости' });

  let dateStr = String(body.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || isNaN(Date.parse(dateStr))) {
    dateStr = new Date().toISOString().slice(0, 10);
  }

  const id = newId('nws_');
  let image = null;
  if (body.image && typeof body.image === 'object') {
    const type = String(body.image.type || '');
    if (!NEWS_IMAGE_TYPES[type]) {
      return json(res, 400, { error: 'Изображение должно быть JPG, PNG или WebP' });
    }
    const base64 = String(body.image.data || '').replace(/^data:[^;]+;base64,/, '');
    if (!base64) return json(res, 400, { error: 'Пустой файл изображения' });
    let buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch (err) {
      return json(res, 400, { error: 'Не удалось прочитать изображение' });
    }
    if (!buffer.length) return json(res, 400, { error: 'Пустой файл изображения' });
    if (buffer.length > MAX_NEWS_IMAGE) return json(res, 400, { error: 'Изображение больше 2 МБ' });
    const fileName = id + '.' + NEWS_IMAGE_TYPES[type];
    try {
      fs.mkdirSync(NEWS_IMAGES_DIR, { recursive: true });
      fs.writeFileSync(path.join(NEWS_IMAGES_DIR, fileName), buffer);
    } catch (err) {
      console.error('Не удалось сохранить изображение новости:', err.message);
      return json(res, 500, { error: 'Не удалось сохранить изображение' });
    }
    image = {
      file: fileName,
      type: type,
      size: buffer.length,
      name: cleanText(String(body.image.name || ''), 120) || ('image.' + NEWS_IMAGE_TYPES[type])
    };
  }

  const wantsNotify = body.notify === true || body.notify === 'true' || body.notify === 1;
  const isDraft = body.draft === true || body.draft === 'true' || body.draft === 1;
  const item = {
    id: id,
    createdAt: new Date().toISOString(),
    date: dateStr,
    title: title,
    text: text,
    image: image,
    draft: isDraft,
    notify: wantsNotify,
    notifySent: null
  };
  news.push(item);
  persistNews();

  if (wantsNotify && !isDraft) {
    item.notifySent = await notifySubscribersAboutNews(item, requestBaseUrl(req));
    persistNews();
  }
  return json(res, 201, { ok: true, news: adminNewsItem(item) });
}

async function handleAdminPublishNews(req, res, newsId) {
  if (!requireAdmin(req, res)) return;
  const item = news.find(function (n) { return n.id === newsId; });
  if (!item) return json(res, 404, { error: 'Новость не найдена' });
  if (!item.draft) return json(res, 400, { error: 'Новость уже опубликована' });
  item.draft = false;
  item.publishedAt = new Date().toISOString();
  persistNews();
  if (item.notify && !item.notifySent) {
    item.notifySent = await notifySubscribersAboutNews(item, requestBaseUrl(req));
    persistNews();
  }
  return json(res, 200, { ok: true, news: adminNewsItem(item) });
}

async function handleAdminDeleteNews(req, res, newsId) {
  if (!requireAdmin(req, res)) return;
  const index = news.findIndex(function (n) { return n.id === newsId; });
  if (index === -1) return json(res, 404, { error: 'Новость не найдена' });
  const [removed] = news.splice(index, 1);
  persistNews();
  if (removed && removed.image && removed.image.file) {
    try {
      fs.rmSync(path.join(NEWS_IMAGES_DIR, path.basename(removed.image.file)), { force: true });
    } catch (err) {
      console.error('Не удалось удалить изображение новости:', err.message);
    }
  }
  return json(res, 200, { ok: true });
}

/* ---------- HTTP ---------- */

/* Публичный сайт может работать со статической копии на GitHub Pages:
   запросы к API идут с домена github.io, а ссылки ведут на него же. */
const ALLOWED_ORIGINS = ['https://yahyanamazapp.github.io'];
const ALLOWED_PUBLIC_BASES = [
  'https://yahyanamazapp.github.io/errig-show.app',
  'https://podderzhka.xn----etbfm6aia2a7b.xn--p1ai'
];

function applyCors(req, res) {
  const origin = String(req.headers.origin || '');
  if (ALLOWED_ORIGINS.indexOf(origin) === -1) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Admin-Token, X-Donor-Token, X-Public-Base');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Vary', 'Origin');
  return true;
}

let lastRequestBaseUrl = '';
let lastPublicSiteBaseUrl = '';

function currentBaseUrl() {
  const envUrl = String(process.env.PUBLIC_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  if (lastPublicSiteBaseUrl) return lastPublicSiteBaseUrl;
  if (meta && typeof meta.publicBase === 'string' && meta.publicBase) return meta.publicBase;
  return lastRequestBaseUrl;
}

function requestBaseUrl(req) {
  const envUrl = String(process.env.PUBLIC_URL || '').trim();
  if (envUrl) {
    lastRequestBaseUrl = envUrl.replace(/\/+$/, '');
    return lastRequestBaseUrl;
  }
  const publicHeader = String(req.headers['x-public-base'] || '').trim().replace(/\/+$/, '');
  if (publicHeader && ALLOWED_PUBLIC_BASES.indexOf(publicHeader) !== -1) {
    lastPublicSiteBaseUrl = publicHeader;
    lastRequestBaseUrl = publicHeader;
    if (meta && meta.publicBase !== publicHeader) {
      meta.publicBase = publicHeader;
      persistMeta();
    }
    return publicHeader;
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const hostHeader = req.headers['x-forwarded-host'];
  const proto = protoHeader
    ? String(protoHeader).split(',')[0].trim()
    : (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = hostHeader ? String(hostHeader).split(',')[0].trim() : String(req.headers.host || 'localhost');
  lastRequestBaseUrl = proto + '://' + host;
  return lastRequestBaseUrl;
}

async function handleCreateDonation(req, res) {
  let body;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch (err) {
    if (err.code === 'BODY_TOO_LARGE') return json(res, 413, { error: 'Слишком большой запрос' });
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }

  const amount = Math.round(Number(body.amount));
  if (!isFinite(amount) || amount < MIN_AMOUNT) {
    return json(res, 400, { error: 'Минимальная сумма пожертвования — ' + MIN_AMOUNT + ' ₽' });
  }
  if (amount > MAX_AMOUNT) {
    return json(res, 400, { error: 'Максимальная сумма пожертвования — ' + MAX_AMOUNT.toLocaleString('ru-RU') + ' ₽' });
  }

  let method = null;
  if (body.method === 'sbp' || body.method === 'card' || body.method === 'requisites') method = body.method;
  if (!method) {
    return json(res, 400, { error: 'Выберите способ оплаты' });
  }

  const campaignId = campaignExists(String(body.campaignId || '')) ? String(body.campaignId) : 'general';
  const name = cleanText(body.name, 80);
  const comment = cleanText(body.comment, 300);
  const email = cleanText(body.email, 120).toLowerCase();
  const anonymous = Boolean(body.anonymous);
  const monthly = Boolean(body.monthly) && method !== 'requisites';
  const notify = Boolean(body.notify);
  const donorToken = isValidDonorToken(body.donorToken) ? body.donorToken : newDonorToken();

  if (method !== 'requisites' && !isValidEmail(email)) {
    return json(res, 400, { error: 'Укажите корректный e-mail — на него придёт электронный чек' });
  }
  if (email && !isValidEmail(email)) {
    return json(res, 400, { error: 'Проверьте адрес электронной почты' });
  }

  const donation = {
    id: newId('d_'),
    number: genDonationNumber(),
    createdAt: new Date().toISOString(),
    campaignId: campaignId,
    amount: amount,
    monthly: monthly,
    method: method,
    status: method === 'requisites' ? 'pending_transfer' : 'pending',
    name: name,
    email: email,
    comment: comment,
    anonymous: anonymous,
    donorToken: donorToken,
    notify: notify,
    notificationId: null,
    provider: method === 'requisites' ? null : 'yookassa',
    providerPaymentId: null,
    confirmationUrl: null,
    paidAt: null,
    receiptRegistration: null,
    receiptSkipped: false,
    monthlyFallback: false,
    subscriptionId: null,
    parentDonationId: null
  };

  if (notify && isValidEmail(email)) {
    donation.notify = true;
  } else {
    donation.notify = false;
  }

  if (method === 'requisites') {
    attachNotificationToDonation(donation);
    donations.push(donation);
    persistDonations();
    return json(res, 201, {
      id: donation.id,
      number: donation.number,
      status: donation.status,
      method: method,
      donorToken: donorToken,
      paymentPageUrl: '/payment.html?id=' + encodeURIComponent(donation.id)
    });
  }

  if (!providerConfigured()) {
    return json(res, 503, {
      error: 'Приём платежей ещё не настроен: добавьте ключи ЮKassa (Shop ID и секретный ключ) в настройках приложения и запустите сайт заново.',
      code: 'PROVIDER_NOT_CONFIGURED'
    });
  }

  const returnUrl = requestBaseUrl(req) + '/payment.html?id=' + encodeURIComponent(donation.id);
  try {
    const payment = await createProviderPayment(donation, returnUrl);
    donation.providerPaymentId = payment.id;
    donation.confirmationUrl = payment.confirmation && payment.confirmation.confirmation_url
      ? payment.confirmation.confirmation_url
      : null;
    donation.receiptRegistration = typeof payment.receipt_registration === 'string' ? payment.receipt_registration : null;
    if (payment.status === 'succeeded') applyProviderPayment(donation, payment);

    if (!donation.confirmationUrl && donation.status === 'pending') {
      console.error('ЮKassa: платёж ' + payment.id + ' создан без ссылки на оплату');
      return json(res, 502, { error: 'Платёжная система не вернула ссылку на оплату. Попробуйте ещё раз.' });
    }

    attachNotificationToDonation(donation);
    donations.push(donation);
    persistDonations();
    if (donation.status === 'succeeded') maybeNotifyGoal(donation);
    return json(res, 201, {
      id: donation.id,
      number: donation.number,
      status: donation.status,
      method: method,
      donorToken: donorToken,
      confirmationUrl: donation.confirmationUrl,
      paymentPageUrl: '/payment.html?id=' + encodeURIComponent(donation.id)
    });
  } catch (err) {
    if (err.code === 'PROVIDER_NOT_CONFIGURED') {
      return json(res, 503, {
        error: 'Приём платежей ещё не настроен: добавьте ключи ЮKassa (Shop ID и секретный ключ) в настройках приложения и запустите сайт заново.',
        code: 'PROVIDER_NOT_CONFIGURED'
      });
    }
    console.error('ЮKassa: не удалось создать платёж:', err.message);
    const payload = {
      error: 'Не удалось создать платёж в ЮKassa. Попробуйте ещё раз или выберите перевод по реквизитам.',
      code: 'PROVIDER_ERROR'
    };
    if (err.providerStatus) payload.detail = err.message;
    return json(res, 502, payload);
  }
}

async function handleGetDonation(res, id) {
  const donation = findDonationById(id);
  if (!donation) return json(res, 404, { error: 'Пожертвование не найдено' });
  await syncDonation(donation);
  maybeNotifyGoal(donation);
  const payload = publicDonation(donation);
  payload.telegramUrl = await telegramUrlForDonation(donation);
  return json(res, 200, payload);
}

async function handleWebhook(req, res) {
  let raw;
  try {
    raw = await readBody(req, 512 * 1024);
  } catch (err) {
    return json(res, 413, { error: 'too large' });
  }
  let payload = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch (err) {
    payload = null;
  }
  if (!payload) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  try {
    const event = typeof payload.event === 'string' ? payload.event : '';
    const object = payload.object && typeof payload.object === 'object' ? payload.object : null;
    if (event.indexOf('payment.') === 0 && object && object.id) {
      const donation = findDonationByPaymentId(String(object.id));
      if (donation) {
        let payment = object;
        if (providerConfigured()) {
          try {
            payment = await providerRequest('GET', '/payments/' + encodeURIComponent(String(object.id)));
          } catch (err) {
            console.error('Webhook: не удалось проверить платёж ' + object.id + ':', err.message);
          }
        }
        if (applyProviderPayment(donation, payment)) persistDonations();
        maybeNotifyGoal(donation);
      }
    }
  } catch (err) {
    console.error('Webhook error:', err.message);
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('OK');
}

/* ---------- Кабинет: API ---------- */

async function handleCabinet(req, res) {
  const token = getDonorTokenFromRequest(req);
  if (!token) return json(res, 400, { error: 'Некорректный идентификатор кабинета' });
  return json(res, 200, cabinetPayload(token));
}

async function handleCabinetPauseSubscription(req, res) {
  const token = getDonorTokenFromRequest(req);
  if (!token) return json(res, 400, { error: 'Некорректный идентификатор кабинета' });
  let body;
  try {
    body = await readJsonBody(req, 2048);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const id = cleanText(String(body.id || ''), 64);
  const sub = findSubscription(id);
  if (!sub || sub.donorToken !== token) {
    return json(res, 404, { error: 'Подписка не найдена' });
  }
  if (!sub.active) {
    return json(res, 400, { error: 'Подписка отменена' });
  }
  if (!sub.paused) {
    sub.paused = true;
    sub.pausedAt = new Date().toISOString();
    sub.nextChargeAt = null;
    persistSubscriptions();
  }
  return json(res, 200, { ok: true });
}

async function handleCabinetResumeSubscription(req, res) {
  const token = getDonorTokenFromRequest(req);
  if (!token) return json(res, 400, { error: 'Некорректный идентификатор кабинета' });
  let body;
  try {
    body = await readJsonBody(req, 2048);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const id = cleanText(String(body.id || ''), 64);
  const sub = findSubscription(id);
  if (!sub || sub.donorToken !== token) {
    return json(res, 404, { error: 'Подписка не найдена' });
  }
  if (!sub.active) {
    return json(res, 400, { error: 'Подписка отменена' });
  }
  if (sub.paused) {
    sub.paused = false;
    sub.pausedAt = null;
    sub.nextChargeAt = addMonths(new Date(), 1).toISOString();
    persistSubscriptions();
  }
  return json(res, 200, { ok: true });
}

async function handleCabinetAttach(req, res) {
  const token = getDonorTokenFromRequest(req);
  if (!token) return json(res, 400, { error: 'Некорректный идентификатор кабинета' });
  let body;
  try {
    body = await readJsonBody(req, 8 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const number = cleanText(String(body.number || ''), 40).toUpperCase();
  const email = cleanText(String(body.email || ''), 120).toLowerCase();
  if (!number || !isValidEmail(email)) {
    return json(res, 400, { error: 'Укажите номер пожертвования и e-mail из чека' });
  }
  const donation = donations.find(function (d) {
    return d && String(d.number || '').toUpperCase() === number && String(d.email || '').toLowerCase() === email;
  });
  if (!donation) {
    return json(res, 404, { error: 'Пожертвование не найдено: проверьте номер и e-mail' });
  }
  donation.donorToken = token;
  if (donation.subscriptionId) {
    const sub = findSubscription(donation.subscriptionId);
    if (sub) sub.donorToken = token;
  }
  persistDonations();
  persistSubscriptions();
  return json(res, 200, { ok: true, id: donation.id });
}

async function handleCabinetCancelSubscription(req, res) {
  const token = getDonorTokenFromRequest(req);
  if (!token) return json(res, 400, { error: 'Некорректный идентификатор кабинета' });
  let body;
  try {
    body = await readJsonBody(req, 4 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const id = cleanText(String(body.id || ''), 64);
  const sub = findSubscription(id);
  if (!sub || sub.donorToken !== token) {
    return json(res, 404, { error: 'Подписка не найдена' });
  }
  if (sub.active) {
    sub.active = false;
    sub.nextChargeAt = null;
    sub.cancelledAt = new Date().toISOString();
    persistSubscriptions();
    notifyDonorSubscriptionCancelled(sub, requestBaseUrl(req)).catch(function (err) {
      console.error('Письмо об отмене подписки:', err && err.message ? err.message : err);
    });
  }
  return json(res, 200, { ok: true });
}

/* ---------- Отчёты: публичные и админские ---------- */

function handleReportsList(res) {
  return json(res, 200, { reports: publicReports() });
}

function handleReportGet(res, reportId) {
  const report = reports.find(function (r) { return r.id === reportId; });
  if (!report) return json(res, 404, { error: 'Отчёт не найден' });
  return json(res, 200, { report: publicReport(report) });
}

function handleReportDocument(res, reportId, docId) {
  const report = reports.find(function (r) { return r.id === reportId; });
  if (!report) return json(res, 404, { error: 'Отчёт не найден' });
  const doc = (report.documents || []).find(function (d) { return d.id === docId; });
  if (!doc) return json(res, 404, { error: 'Документ не найден' });
  const filePath = path.join(reportDir(report.id), path.basename(doc.file));
  fs.readFile(filePath, function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const asciiName = 'document.' + (DOC_TYPES[doc.type] || 'bin');
    const encodedName = encodeURIComponent(doc.name || asciiName);
    res.writeHead(200, {
      'Content-Type': doc.type,
      'Content-Length': data.length,
      'Content-Disposition': 'inline; filename="' + asciiName + '"; filename*=UTF-8\'\'' + encodedName,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=3600'
    });
    res.end(data);
  });
}

function adminPassword() {
  return String(process.env.ADMIN_PASSWORD || '').trim();
}

function isAdminRequest(req) {
  const pass = adminPassword();
  if (!pass) return false;
  const token = String(req.headers['x-admin-token'] || '');
  const a = Buffer.from(pass, 'utf8');
  const b = Buffer.from(token, 'utf8');
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch (err) {
    return false;
  }
}

function requireAdmin(req, res) {
  if (!adminPassword()) {
    json(res, 503, { error: 'Панель команды не настроена: задайте пароль ADMIN_PASSWORD в настройках приложения и запустите сайт заново.', code: 'ADMIN_NOT_CONFIGURED' });
    return false;
  }
  if (!isAdminRequest(req)) {
    json(res, 401, { error: 'Неверный пароль панели' });
    return false;
  }
  return true;
}

async function handleAdminLogin(req, res) {
  if (!adminPassword()) {
    return json(res, 503, { error: 'Панель команды не настроена: задайте пароль ADMIN_PASSWORD в настройках приложения и запустите сайт заново.', code: 'ADMIN_NOT_CONFIGURED' });
  }
  let body;
  try {
    body = await readJsonBody(req, 4 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const password = String(body.password || '');
  const a = Buffer.from(adminPassword(), 'utf8');
  const b = Buffer.from(password, 'utf8');
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) return json(res, 401, { error: 'Неверный пароль панели' });
  return json(res, 200, { ok: true });
}

function publicRequisites() {
  return {
    recipient: ORG.recipient,
    inn: ORG.inn,
    kpp: ORG.kpp,
    ogrn: ORG.ogrn,
    address: ORG.address,
    account: requisites.account,
    bik: requisites.bik,
    bank: requisites.bank,
    corrAccount: requisites.corrAccount,
    filled: Boolean(requisites.account && requisites.bik && requisites.bank && requisites.corrAccount)
  };
}

function handleAdminGetRequisites(req, res) {
  if (!requireAdmin(req, res)) return;
  return json(res, 200, publicRequisites());
}

async function handleAdminSaveRequisites(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 8 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const account = digits(body.account);
  const bik = digits(body.bik);
  const corrAccount = digits(body.corrAccount);
  const bank = cleanText(String(body.bank || ''), 200);
  if (account.length !== 20) return json(res, 400, { error: 'Расчётный счёт должен содержать 20 цифр' });
  if (bik.length !== 9) return json(res, 400, { error: 'БИК должен содержать 9 цифр' });
  if (corrAccount.length !== 20) return json(res, 400, { error: 'Корреспондентский счёт должен содержать 20 цифр' });
  if (!bank) return json(res, 400, { error: 'Укажите наименование банка' });
  requisites = { account: account, bik: bik, bank: bank, corrAccount: corrAccount };
  persistRequisites();
  return json(res, 200, { ok: true, requisites: publicRequisites() });
}

function adminDonationItem(d) {
  return {
    id: d.id,
    number: d.number,
    createdAt: d.createdAt,
    paidAt: d.paidAt || null,
    amount: d.amount,
    monthly: Boolean(d.monthly),
    campaignId: d.campaignId || 'general',
    campaignTitle: campaignTitle(d.campaignId),
    method: d.method,
    methodTitle: d.paymentMethodTitle || null,
    status: d.status,
    name: d.anonymous ? '' : (d.name || ''),
    anonymous: Boolean(d.anonymous),
    email: d.email || ''
  };
}

function filteredAdminDonations(url) {
  const q = cleanText(String(url.searchParams.get('q') || ''), 120).toLowerCase();
  const campaign = String(url.searchParams.get('campaign') || 'all');
  const status = String(url.searchParams.get('status') || 'all');

  return donations
    .filter(function (d) {
      if (!d) return false;
      if (campaign !== 'all' && (d.campaignId || 'general') !== campaign) return false;
      if (status !== 'all' && d.status !== status) return false;
      if (q) {
        const num = String(d.number || '').toLowerCase();
        const mail = String(d.email || '').toLowerCase();
        if (num.indexOf(q) === -1 && mail.indexOf(q) === -1) return false;
      }
      return true;
    })
    .slice()
    .sort(function (a, b) {
      return String(b.createdAt).localeCompare(String(a.createdAt));
    });
}

function handleAdminDonations(req, res, url) {
  if (!requireAdmin(req, res)) return;
  const filtered = filteredAdminDonations(url);

  let amount = 0;
  let paid = 0;
  let awaiting = 0;
  filtered.forEach(function (d) {
    const value = Number(d.amount) || 0;
    amount += value;
    if (d.status === 'succeeded') paid += value;
    if (d.status === 'pending' || d.status === 'pending_transfer') awaiting += value;
  });

  return json(res, 200, {
    donations: filtered.slice(0, 500).map(adminDonationItem),
    totals: { count: filtered.length, amount: amount, paid: paid, awaiting: awaiting }
  });
}

function csvCell(value) {
  let s = String(value === undefined || value === null ? '' : value);
  s = s.replace(/[\r\n]+/g, ' ');
  if (/[;"]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function formatCsvDate(iso) {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const parts = new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Europe/Moscow',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).formatToParts(d);
    const get = function (type) {
      const part = parts.find(function (p) { return p.type === type; });
      return part ? part.value : '';
    };
    return get('day') + '.' + get('month') + '.' + get('year') + ' ' + get('hour') + ':' + get('minute');
  } catch (err) {
    return String(iso || '').slice(0, 16).replace('T', ' ');
  }
}

function csvDonationMethod(d) {
  if (d.method === 'requisites') return 'Перевод по реквизитам';
  if (d.method === 'sbp') return 'СБП';
  if (d.method === 'card') return 'Банковская карта';
  return d.method || '';
}

function csvDonationStatus(status) {
  if (status === 'succeeded') return 'Оплачено';
  if (status === 'pending') return 'Ожидает оплаты';
  if (status === 'pending_transfer') return 'Ожидает перевода';
  if (status === 'canceled') return 'Отменён';
  return status || '';
}

function handleAdminDonationsCsv(req, res, url) {
  if (!requireAdmin(req, res)) return;
  const filtered = filteredAdminDonations(url);
  const lines = ['Дата;Номер;Сумма;Направление;Способ;Статус;Имя;E-mail;Комментарий'];
  filtered.forEach(function (d) {
    lines.push([
      formatCsvDate(d.paidAt || d.createdAt),
      d.number || '',
      String(Number(d.amount) || 0),
      campaignTitle(d.campaignId),
      csvDonationMethod(d),
      csvDonationStatus(d.status),
      d.anonymous ? 'Анонимно' : (d.name || ''),
      d.email || '',
      d.comment || ''
    ].map(csvCell).join(';'));
  });
  const csv = '\uFEFF' + lines.join('\r\n') + '\r\n';
  const date = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="errig-show-donations-' + date + '.csv"',
    'Cache-Control': 'no-store'
  });
  res.end(csv);
}

async function handleAdminConfirmDonation(req, res, id) {
  if (!requireAdmin(req, res)) return;
  const donation = findDonationById(id);
  if (!donation) return json(res, 404, { error: 'Пожертвование не найдено' });
  if (donation.method !== 'requisites') {
    return json(res, 400, { error: 'Подтвердить вручную можно только перевод по реквизитам' });
  }
  if (donation.status !== 'pending_transfer') {
    return json(res, 400, { error: 'Этот перевод уже обработан' });
  }
  donation.status = 'succeeded';
  donation.paidAt = new Date().toISOString();
  donation.confirmedBy = 'admin';
  persistDonations();
  notifyTeamAboutDonation(donation);
  maybeNotifyGoal(donation);
  notifyDonorTransferConfirmed(donation, requestBaseUrl(req)).catch(function (err) {
    console.error('Письмо о подтверждении перевода:', err && err.message ? err.message : err);
  });
  return json(res, 200, { ok: true, donation: adminDonationItem(donation) });
}

function adminCampaignItem(c, stats) {
  const s = stats && stats[c.id] ? stats[c.id] : { raised: Number(c.raised) || 0, donors: Number(c.donors) || 0 };
  return {
    id: c.id,
    category: c.category || 'Сбор',
    title: c.title,
    description: c.description || '',
    goal: Number(c.goal) || 0,
    hidden: Boolean(c.hidden),
    endsAt: c.endsAt || null,
    completed: isCampaignCompleted(c),
    raised: s.raised,
    donors: s.donors
  };
}

function handleAdminCampaignsList(req, res) {
  if (!requireAdmin(req, res)) return;
  const stats = campaignStatsAll();
  return json(res, 200, {
    campaigns: campaigns.map(function (c) { return adminCampaignItem(c, stats); })
  });
}

async function handleAdminSaveCampaign(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 16 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const title = cleanText(String(body.title || ''), 160);
  const category = cleanText(String(body.category || ''), 80) || 'Сбор';
  const description = cleanMultiline(String(body.description || ''), 2000);
  const goal = Math.round(Number(body.goal));
  if (!title) return json(res, 400, { error: 'Укажите название сбора' });
  if (!description) return json(res, 400, { error: 'Добавьте описание сбора' });
  if (!isFinite(goal) || goal < 1) return json(res, 400, { error: 'Укажите цель сбора в рублях' });
  if (goal > 100000000000) return json(res, 400, { error: 'Слишком большая цель сбора' });
  const endsAtRaw = cleanText(String(body.endsAt || ''), 10);
  let endsAt = null;
  if (endsAtRaw) {
    endsAt = normalizeCampaignEndsAt(endsAtRaw);
    if (!endsAt) return json(res, 400, { error: 'Укажите дату окончания в формате ГГГГ-ММ-ДД' });
  }

  const id = cleanText(String(body.id || ''), 64);
  if (id) {
    let existing = null;
    for (const c of campaigns) {
      if (c.id === id) {
        existing = c;
        break;
      }
    }
    if (!existing) return json(res, 404, { error: 'Сбор не найден' });
    existing.title = title;
    existing.category = category;
    existing.description = description;
    existing.goal = goal;
    existing.endsAt = endsAt;
    existing.updatedAt = new Date().toISOString();
    persistCampaigns();
    return json(res, 200, { ok: true, campaign: adminCampaignItem(existing, campaignStatsAll()) });
  }

  const item = {
    id: 'cmp_' + crypto.randomBytes(6).toString('hex'),
    category: category,
    title: title,
    description: description,
    goal: goal,
    raised: 0,
    donors: 0,
    hidden: false,
    endsAt: endsAt,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  campaigns.push(item);
  persistCampaigns();
  return json(res, 201, { ok: true, campaign: adminCampaignItem(item, campaignStatsAll()) });
}

async function handleAdminCampaignVisibility(req, res, id) {
  if (!requireAdmin(req, res)) return;
  let camp = null;
  for (const c of campaigns) {
    if (c.id === id) {
      camp = c;
      break;
    }
  }
  if (!camp) return json(res, 404, { error: 'Сбор не найден' });
  let body;
  try {
    body = await readJsonBody(req, 2048);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  camp.hidden = Boolean(body.hidden);
  camp.updatedAt = new Date().toISOString();
  persistCampaigns();
  return json(res, 200, { ok: true, campaign: adminCampaignItem(camp, campaignStatsAll()) });
}

function collectBackupFiles() {
  const files = [];
  reports.forEach(function (r) {
    (r.documents || []).forEach(function (doc) {
      if (!doc || !doc.file) return;
      try {
        const buf = fs.readFileSync(path.join(reportDir(r.id), path.basename(doc.file)));
        files.push({
          kind: 'report',
          reportId: r.id,
          name: doc.file,
          type: doc.type,
          data: buf.toString('base64')
        });
      } catch (err) {
        console.error('Резервная копия: не удалось прочитать документ отчёта:', err.message);
      }
    });
  });
  news.forEach(function (n) {
    if (!n || !n.image || !n.image.file) return;
    try {
      const buf = fs.readFileSync(path.join(NEWS_IMAGES_DIR, path.basename(n.image.file)));
      files.push({
        kind: 'news',
        newsId: n.id,
        name: n.image.file,
        type: n.image.type,
        data: buf.toString('base64')
      });
    } catch (err) {
      console.error('Резервная копия: не удалось прочитать изображение новости:', err.message);
    }
  });
  return files;
}

function handleAdminBackup(req, res) {
  if (!requireAdmin(req, res)) return;
  const backup = {
    format: 'errig-show-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    data: {
      donations: donations,
      subscriptions: subscriptions,
      reports: reports,
      news: news,
      notifications: notifications,
      requisites: requisites,
      campaigns: campaigns,
      meta: meta
    },
    files: collectBackupFiles()
  };
  const date = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="errig-show-backup-' + date + '.json"',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(backup));
}

function validateBackup(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'format';
  if (body.format !== 'errig-show-backup') return 'format';
  if (body.version !== 1) return 'version';
  const d = body.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'format';
  const arrays = ['donations', 'subscriptions', 'reports', 'news', 'notifications', 'campaigns'];
  for (const key of arrays) {
    if (!Array.isArray(d[key])) return 'format';
    for (const item of d[key]) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return 'format';
    }
  }
  if (d.requisites !== undefined && d.requisites !== null && (typeof d.requisites !== 'object' || Array.isArray(d.requisites))) {
    return 'format';
  }
  if (d.meta !== undefined && d.meta !== null && (typeof d.meta !== 'object' || Array.isArray(d.meta))) {
    return 'format';
  }
  if (body.files !== undefined && !Array.isArray(body.files)) return 'format';
  return null;
}

async function handleAdminRestore(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 64 * 1024 * 1024);
  } catch (err) {
    if (err.code === 'BODY_TOO_LARGE') return json(res, 413, { error: 'Файл резервной копии слишком большой' });
    return json(res, 400, { error: 'Некорректный JSON в файле резервной копии' });
  }
  const problem = validateBackup(body);
  if (problem === 'version') return json(res, 400, { error: 'Неподдерживаемая версия резервной копии' });
  if (problem) return json(res, 400, { error: 'Файл не похож на резервную копию платформы' });

  const d = body.data;
  donations = d.donations;
  subscriptions = d.subscriptions;
  reports = d.reports;
  news = d.news;
  notifications = d.notifications;
  requisites = normalizeRequisites(d.requisites || null);
  campaigns = d.campaigns;
  meta = d.meta && typeof d.meta === 'object' && !Array.isArray(d.meta) ? d.meta : {};

  persistDonations();
  persistSubscriptions();
  persistReports();
  persistNews();
  persistNotifications();
  persistRequisites();
  persistCampaigns();
  persistMeta();

  try {
    fs.rmSync(path.join(UPLOADS_DIR, 'reports'), { recursive: true, force: true });
  } catch (err) {
    console.error('Не удалось очистить документы отчётов:', err.message);
  }
  try {
    fs.rmSync(NEWS_IMAGES_DIR, { recursive: true, force: true });
  } catch (err) {
    console.error('Не удалось очистить изображения новостей:', err.message);
  }

  let filesRestored = 0;
  const files = Array.isArray(body.files) ? body.files : [];
  for (const f of files) {
    if (!f || typeof f !== 'object' || typeof f.data !== 'string') continue;
    const fileName = path.basename(String(f.name || ''));
    if (!fileName) continue;
    let buf;
    try {
      buf = Buffer.from(f.data, 'base64');
    } catch (err) {
      continue;
    }
    if (!buf.length) continue;
    try {
      if (f.kind === 'report' && f.reportId) {
        const dir = path.join(UPLOADS_DIR, 'reports', path.basename(String(f.reportId)));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, fileName), buf);
        filesRestored += 1;
      } else if (f.kind === 'news') {
        fs.mkdirSync(NEWS_IMAGES_DIR, { recursive: true });
        fs.writeFileSync(path.join(NEWS_IMAGES_DIR, fileName), buf);
        filesRestored += 1;
      }
    } catch (err) {
      console.error('Резервная копия: не удалось восстановить файл:', err.message);
    }
  }

  return json(res, 200, {
    ok: true,
    restored: {
      donations: donations.length,
      subscriptions: subscriptions.length,
      reports: reports.length,
      news: news.length,
      notifications: notifications.length,
      campaigns: campaigns.length,
      files: filesRestored
    }
  });
}

function handleAdminGetTeamNotify(req, res) {
  if (!requireAdmin(req, res)) return;
  return json(res, 200, teamNotifySettings());
}

async function handleAdminSaveTeamNotify(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 4 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const email = cleanText(String(body.email || ''), 120);
  const chatId = cleanText(String(body.chatId || ''), 64);
  if (email && !isValidEmail(email)) {
    return json(res, 400, { error: 'Проверьте e-mail команды' });
  }
  if (chatId && !/^-?\d{1,20}$/.test(chatId) && !/^@[A-Za-z0-9_]{3,64}$/.test(chatId)) {
    return json(res, 400, { error: 'Проверьте Telegram chat ID: число (например, -1001234567890) или @username' });
  }
  if (!meta.teamNotify || typeof meta.teamNotify !== 'object') meta.teamNotify = {};
  meta.teamNotify = { email: email, chatId: chatId };
  persistMeta();
  return json(res, 200, { ok: true, email: email, chatId: chatId });
}

function paymentMethodsSummary() {
  const currentMonth = todayDateString().slice(0, 7);
  const methods = ['sbp', 'card', 'requisites'];
  const result = {
    all: { total: { count: 0, amount: 0 }, methods: {} },
    month: { total: { count: 0, amount: 0 }, methods: {} }
  };
  methods.forEach(function (method) {
    result.all.methods[method] = { count: 0, amount: 0 };
    result.month.methods[method] = { count: 0, amount: 0 };
  });
  donations.forEach(function (d) {
    if (!d || d.status !== 'succeeded') return;
    const method = methods.indexOf(d.method) !== -1 ? d.method : null;
    if (!method) return;
    const amount = Number(d.amount) || 0;
    result.all.total.count += 1;
    result.all.total.amount += amount;
    result.all.methods[method].count += 1;
    result.all.methods[method].amount += amount;
    if (moscowMonthKey(d.paidAt || d.createdAt) === currentMonth) {
      result.month.total.count += 1;
      result.month.total.amount += amount;
      result.month.methods[method].count += 1;
      result.month.methods[method].amount += amount;
    }
  });
  ['all', 'month'].forEach(function (scope) {
    const totalAmount = result[scope].total.amount;
    methods.forEach(function (method) {
      const row = result[scope].methods[method];
      row.share = totalAmount > 0 ? Math.round((row.amount / totalAmount) * 1000) / 10 : 0;
    });
  });
  return result;
}

function handleAdminOverview(req, res) {
  if (!requireAdmin(req, res)) return;
  const emailCount = notifications.filter(function (n) { return n && n.active && n.email; }).length;
  const tgCount = notifications.filter(function (n) { return n && n.active && n.telegramChatId; }).length;
  return json(res, 200, {
    channels: {
      email: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
      telegram: Boolean(getTelegramToken())
    },
    subscribers: { email: emailCount, telegram: tgCount },
    reports: reports.length,
    donations: donations.length,
    paymentMethods: paymentMethodsSummary()
  });
}

async function handleAdminCreateReport(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 32 * 1024 * 1024);
  } catch (err) {
    if (err.code === 'BODY_TOO_LARGE') return json(res, 413, { error: 'Файлы слишком большие: до 4 документов по 4 МБ' });
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }

  const title = cleanText(String(body.title || ''), 120);
  if (!title) return json(res, 400, { error: 'Укажите заголовок отчёта' });
  if (!campaignExists(String(body.campaignId || ''))) {
    return json(res, 400, { error: 'Выберите направление сбора' });
  }
  const campaignId = String(body.campaignId);
  const period = cleanText(String(body.period || ''), 60);
  const income = Number(body.income);
  if (!isFinite(income) || income < 0) return json(res, 400, { error: 'Проверьте сумму поступлений' });

  const rawExpenses = Array.isArray(body.expenses) ? body.expenses : [];
  if (rawExpenses.length > 30) return json(res, 400, { error: 'Слишком много строк расходов' });
  const expenses = [];
  for (const item of rawExpenses) {
    if (!item || typeof item !== 'object') continue;
    const label = cleanText(String(item.label || ''), 120);
    const amount = Number(item.amount);
    if (!label && !(amount > 0)) continue;
    if (!label) return json(res, 400, { error: 'Укажите назначение каждого расхода' });
    if (!isFinite(amount) || amount < 0) return json(res, 400, { error: 'Проверьте суммы расходов' });
    expenses.push({ label: label, amount: Math.round(amount * 100) / 100 });
  }

  const note = cleanMultiline(String(body.note || ''), 2000);

  const rawDocs = Array.isArray(body.documents) ? body.documents : [];
  if (rawDocs.length > MAX_DOCS_PER_REPORT) {
    return json(res, 400, { error: 'Можно приложить не больше ' + MAX_DOCS_PER_REPORT + ' документов' });
  }

  const reportId = newId('rep_');
  const documents = [];
  for (const doc of rawDocs) {
    if (!doc || typeof doc !== 'object') continue;
    const type = String(doc.type || '');
    if (!DOC_TYPES[type]) {
      return json(res, 400, { error: 'Поддерживаются документы PDF, JPG, PNG и WebP' });
    }
    const name = cleanText(String(doc.name || ''), 120) || ('Документ.' + DOC_TYPES[type]);
    const base64 = String(doc.data || '').replace(/^data:[^;]+;base64,/, '');
    if (!base64) return json(res, 400, { error: 'Пустой файл: ' + name });
    let buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch (err) {
      return json(res, 400, { error: 'Не удалось прочитать файл: ' + name });
    }
    if (!buffer.length) return json(res, 400, { error: 'Пустой файл: ' + name });
    if (buffer.length > MAX_DOC_SIZE) return json(res, 400, { error: 'Файл больше 4 МБ: ' + name });
    const docId = newId('doc_');
    const file = docId + '.' + DOC_TYPES[type];
    try {
      const dir = reportDir(reportId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, file), buffer);
    } catch (err) {
      console.error('Не удалось сохранить документ отчёта:', err.message);
      return json(res, 500, { error: 'Не удалось сохранить документ' });
    }
    documents.push({ id: docId, name: name, type: type, size: buffer.length, file: file });
  }

  const report = {
    id: reportId,
    createdAt: new Date().toISOString(),
    campaignId: campaignId,
    title: title,
    period: period,
    income: Math.round(income * 100) / 100,
    expenses: expenses,
    note: note,
    documents: documents
  };
  reports.push(report);
  persistReports();

  const pub = publicReport(report);
  const base = requestBaseUrl(req);
  const subject = 'Новый отчёт «Ерриг Шоу»: ' + report.title;
  const text = 'Команда «Ерриг Шоу» опубликовала отчёт.\n' +
    'Направление: ' + pub.campaignTitle + '\n' +
    'Поступления: ' + formatRub(pub.income) + ' ₽\n' +
    'Расходы: ' + formatRub(pub.expensesTotal) + ' ₽\n' +
    'Остаток: ' + formatRub(pub.balance) + ' ₽\n\n' +
    'Подробности и документы: ' + base + '/#transparency';
  notifySubscribers('reports', subject, text).catch(function (err) {
    console.error('Рассылка об отчёте:', err.message);
  });

  return json(res, 201, { report: pub });
}

async function handleAdminDeleteReport(req, res, reportId) {
  if (!requireAdmin(req, res)) return;
  const index = reports.findIndex(function (r) { return r.id === reportId; });
  if (index === -1) return json(res, 404, { error: 'Отчёт не найден' });
  const [removed] = reports.splice(index, 1);
  persistReports();
  removeReportFiles(removed.id);
  return json(res, 200, { ok: true });
}

async function handleAdminAnnounce(req, res) {
  if (!requireAdmin(req, res)) return;
  let body;
  try {
    body = await readJsonBody(req, 4 * 1024);
  } catch (err) {
    return json(res, 400, { error: 'Некорректный формат запроса' });
  }
  const campaignId = String(body.campaignId || '');
  const campaign = findCampaign(campaignId);
  if (!campaign) return json(res, 400, { error: 'Выберите сбор из списка' });
  const base = requestBaseUrl(req);
  const subject = 'Стартовал новый сбор: ' + campaign.title;
  const text = campaign.title + '\n' + (campaign.description || '') + '\n\n' +
    'Цель сбора: ' + formatRub(campaign.goal) + ' ₽.\n' +
    'Поддержать: ' + base + '/#campaigns';
  notifySubscribers('campaigns', subject, text).catch(function (err) {
    console.error('Рассылка о старте сбора:', err.message);
  });
  return json(res, 200, { ok: true });
}

/* ---------- Защита от перегрузки (лимиты по IP) ---------- */

function envPositiveNumber(name, fallback) {
  const value = Number(process.env[name]);
  return isFinite(value) && value > 0 ? value : fallback;
}

const RATE_LIMIT_WINDOW_MS = Math.round(envPositiveNumber('RATE_LIMIT_WINDOW_SEC', 60) * 1000);
const RATE_LIMIT_MAX = Math.round(envPositiveNumber('RATE_LIMIT_MAX', 150));
const RATE_LIMIT_PAY_MAX = 10;
const RATE_LIMIT_PAY_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_LOGIN_MAX = 10;
const RATE_LIMIT_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_ATTACH_MAX = 20;
const RATE_LIMIT_ATTACH_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_BUCKETS = 20000;

const rateBuckets = new Map();

function ipv6Prefix64(ip) {
  const addr = String(ip || '').split('%')[0].toLowerCase();
  const halves = addr.split('::');
  let groups;
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(':') : [];
    const right = halves[1] ? halves[1].split(':') : [];
    const zeros = Math.max(0, 8 - left.length - right.length);
    groups = left.concat(new Array(zeros).fill('0'), right);
  } else {
    groups = addr.split(':');
  }
  return groups.slice(0, 4).map(function (g) { return g.replace(/^0+(?=.)/, ''); }).join(':') + '::/64';
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  let ip = '';
  if (forwarded) {
    const parts = forwarded.split(',').map(function (part) { return part.trim(); }).filter(Boolean);
    if (parts.length) ip = parts[parts.length - 1];
  }
  if (!ip) ip = String((req.socket && req.socket.remoteAddress) || '');
  if (ip.indexOf('::ffff:') === 0) ip = ip.slice(7);
  if (ip.indexOf(':') !== -1) return ipv6Prefix64(ip);
  return ip || 'unknown';
}

function pruneRateBuckets() {
  const now = Date.now();
  rateBuckets.forEach(function (entry, key) {
    if (!entry || entry.resetAt <= now) rateBuckets.delete(key);
  });
  while (rateBuckets.size > RATE_LIMIT_MAX_BUCKETS) {
    const firstKey = rateBuckets.keys().next().value;
    if (firstKey === undefined) break;
    rateBuckets.delete(firstKey);
  }
}

function checkRateLimit(key, max, windowMs) {
  const now = Date.now();
  let entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    if (!entry && rateBuckets.size >= RATE_LIMIT_MAX_BUCKETS) pruneRateBuckets();
    entry = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(key, entry);
  }
  entry.count += 1;
  return {
    allowed: entry.count <= max,
    retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  };
}

const rateBucketsTimer = setInterval(pruneRateBuckets, 60 * 1000);
if (rateBucketsTimer.unref) rateBucketsTimer.unref();

function sendRateLimited(res, pathname, retryAfter) {
  const seconds = Math.max(1, Math.ceil(Number(retryAfter) || 1));
  const headers = {
    'Retry-After': String(seconds),
    'Cache-Control': 'no-store'
  };
  if (String(pathname || '').indexOf('/api/') === 0) {
    const body = JSON.stringify({ error: 'Слишком много запросов. Попробуйте через ' + seconds + ' с.', code: 'RATE_LIMITED' });
    res.writeHead(429, Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body)
    }, headers));
    res.end(body);
    return;
  }
  const body = '<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Слишком много запросов — Ерриг Шоу</title>' +
    '<style>body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;background:#0b0b0b;color:#ffffff;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;text-align:center}' +
    'h1{font-size:24px;margin:0 0 10px}p{margin:0;color:#b9b9b9;font-size:15px;line-height:1.5}</style></head>' +
    '<body><main><h1>Слишком много запросов</h1><p>Попробуйте открыть сайт через ' + seconds + ' с.</p></main></body></html>';
  res.writeHead(429, Object.assign({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  }, headers));
  res.end(body);
}

/* ---------- Статика и маршрутизация ---------- */

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/data.js': ['data.js', 'application/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/payment.html': ['payment.html', 'text/html; charset=utf-8'],
  '/payment.js': ['payment.js', 'application/javascript; charset=utf-8'],
  '/cabinet.html': ['cabinet.html', 'text/html; charset=utf-8'],
  '/cabinet.js': ['cabinet.js', 'application/javascript; charset=utf-8'],
  '/admin.html': ['admin.html', 'text/html; charset=utf-8'],
  '/admin.js': ['admin.js', 'application/javascript; charset=utf-8'],
  '/campaign.html': ['campaign.html', 'text/html; charset=utf-8'],
  '/campaign.js': ['campaign.js', 'application/javascript; charset=utf-8'],
  '/report.html': ['report.html', 'text/html; charset=utf-8'],
  '/report.js': ['report.js', 'application/javascript; charset=utf-8'],
  '/dogovor.html': ['dogovor.html', 'text/html; charset=utf-8'],
  '/dogovor.js': ['dogovor.js', 'application/javascript; charset=utf-8'],
  '/blagodar.html': ['blagodar.html', 'text/html; charset=utf-8'],
  '/blagodar.js': ['blagodar.js', 'application/javascript; charset=utf-8'],
  '/itogi.html': ['itogi.html', 'text/html; charset=utf-8'],
  '/itogi.js': ['itogi.js', 'application/javascript; charset=utf-8'],
  '/widget.html': ['widget.html', 'text/html; charset=utf-8'],
  '/widget.js': ['widget.js', 'application/javascript; charset=utf-8'],
  '/offer.html': ['offer.html', 'text/html; charset=utf-8'],
  '/privacy.html': ['privacy.html', 'text/html; charset=utf-8'],
  '/legal.js': ['legal.js', 'application/javascript; charset=utf-8'],
  '/api.js': ['api.js', 'application/javascript; charset=utf-8'],
  '/unsubscribe.html': ['unsubscribe.html', 'text/html; charset=utf-8'],
  '/unsubscribe.js': ['unsubscribe.js', 'application/javascript; charset=utf-8'],
  '/favicon.png': ['favicon.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/assets/logo.png': ['assets/logo.png', 'image/png'],
  '/assets/logo-mark.png': ['assets/logo-mark.png', 'image/png']
};

function serveStatic(res, pathname) {
  const entry = STATIC_FILES[pathname];
  if (!entry) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  fs.readFile(path.join(ROOT, entry[0]), function (err, data) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': entry[1],
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const server = http.createServer(async function (req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const ip = clientIp(req);
    const siteLimit = checkRateLimit('site:' + ip, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
    if (!siteLimit.allowed) return sendRateLimited(res, pathname, siteLimit.retryAfter);
    if (req.method === 'POST') {
      let strictLimit = null;
      if (pathname === '/api/donations') {
        strictLimit = checkRateLimit('pay:' + ip, RATE_LIMIT_PAY_MAX, RATE_LIMIT_PAY_WINDOW_MS);
      } else if (pathname === '/api/admin/login') {
        strictLimit = checkRateLimit('login:' + ip, RATE_LIMIT_LOGIN_MAX, RATE_LIMIT_LOGIN_WINDOW_MS);
      } else if (pathname === '/api/cabinet/attach') {
        strictLimit = checkRateLimit('attach:' + ip, RATE_LIMIT_ATTACH_MAX, RATE_LIMIT_ATTACH_WINDOW_MS);
      }
      if (strictLimit && !strictLimit.allowed) return sendRateLimited(res, pathname, strictLimit.retryAfter);
    }

    requestBaseUrl(req);

    if (req.method === 'GET' && STATIC_FILES[pathname]) {
      return serveStatic(res, pathname);
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      processDueSubscriptions();
      processTelegramUpdates();
      return json(res, 200, computeState());
    }

    if (req.method === 'GET' && pathname === '/api/year-report') {
      return json(res, 200, yearReportData(url.searchParams.get('year')));
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, { ok: true, providerConfigured: providerConfigured() });
    }

    if (req.method === 'POST' && pathname === '/api/donations') {
      processDueSubscriptions();
      return await handleCreateDonation(req, res);
    }

    if (req.method === 'GET' && pathname.indexOf('/api/donations/') === 0) {
      processDueSubscriptions();
      processTelegramUpdates();
      const id = decodeURIComponent(pathname.slice('/api/donations/'.length));
      if (!id || id.indexOf('/') !== -1) return json(res, 404, { error: 'Пожертвование не найдено' });
      return await handleGetDonation(res, id);
    }

    if (req.method === 'POST' && pathname === '/api/payments/webhook') {
      return await handleWebhook(req, res);
    }

    if (req.method === 'GET' && pathname === '/api/requisites') {
      return json(res, 200, publicRequisites());
    }

    if (req.method === 'GET' && pathname === '/api/campaigns') {
      return json(res, 200, { campaigns: publicCampaignsList() });
    }

    if (req.method === 'GET' && pathname === '/api/news') {
      return handleNewsList(res);
    }
    const newsImageMatch = pathname.match(/^\/api\/news\/([^/]+)\/image$/);
    if (req.method === 'GET' && newsImageMatch) {
      return handleNewsImage(res, decodeURIComponent(newsImageMatch[1]));
    }

    if (req.method === 'GET' && pathname === '/api/wall') {
      return json(res, 200, publicWall(url.searchParams.get('limit'), url.searchParams.get('campaign')));
    }

    if (req.method === 'GET' && pathname === '/api/reports') {
      return handleReportsList(res);
    }

    const reportGetMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
    if (req.method === 'GET' && reportGetMatch) {
      return handleReportGet(res, decodeURIComponent(reportGetMatch[1]));
    }

    const reportDocMatch = pathname.match(/^\/api\/reports\/([^/]+)\/documents\/([^/]+)$/);
    if (req.method === 'GET' && reportDocMatch) {
      return handleReportDocument(res, decodeURIComponent(reportDocMatch[1]), decodeURIComponent(reportDocMatch[2]));
    }

    if (pathname === '/api/cabinet' && req.method === 'GET') {
      return await handleCabinet(req, res);
    }
    if (pathname === '/api/cabinet/attach' && req.method === 'POST') {
      return await handleCabinetAttach(req, res);
    }
    if (pathname === '/api/cabinet/subscription/cancel' && req.method === 'POST') {
      return await handleCabinetCancelSubscription(req, res);
    }
    if (pathname === '/api/cabinet/subscription/pause' && req.method === 'POST') {
      return await handleCabinetPauseSubscription(req, res);
    }
    if (pathname === '/api/cabinet/subscription/resume' && req.method === 'POST') {
      return await handleCabinetResumeSubscription(req, res);
    }

    if (pathname === '/api/notifications/unsubscribe' && req.method === 'POST') {
      return await handleNotificationUnsubscribe(req, res);
    }

    if (pathname === '/api/admin/login' && req.method === 'POST') {
      return await handleAdminLogin(req, res);
    }
    if (pathname === '/api/admin/overview' && req.method === 'GET') {
      return handleAdminOverview(req, res);
    }
    if (pathname === '/api/admin/requisites' && req.method === 'GET') {
      return handleAdminGetRequisites(req, res);
    }
    if (pathname === '/api/admin/requisites' && req.method === 'POST') {
      return await handleAdminSaveRequisites(req, res);
    }
    if (pathname === '/api/admin/campaigns' && req.method === 'GET') {
      return handleAdminCampaignsList(req, res);
    }
    if (pathname === '/api/admin/campaigns' && req.method === 'POST') {
      return await handleAdminSaveCampaign(req, res);
    }
    const adminCampaignVisMatch = pathname.match(/^\/api\/admin\/campaigns\/([^/]+)\/visibility$/);
    if (adminCampaignVisMatch && req.method === 'POST') {
      return await handleAdminCampaignVisibility(req, res, decodeURIComponent(adminCampaignVisMatch[1]));
    }
    if (pathname === '/api/admin/team-notify' && req.method === 'GET') {
      return handleAdminGetTeamNotify(req, res);
    }
    if (pathname === '/api/admin/team-notify' && req.method === 'POST') {
      return await handleAdminSaveTeamNotify(req, res);
    }
    if (pathname === '/api/admin/backup' && req.method === 'GET') {
      return handleAdminBackup(req, res);
    }
    if (pathname === '/api/admin/restore' && req.method === 'POST') {
      return await handleAdminRestore(req, res);
    }
    if (pathname === '/api/admin/donations' && req.method === 'GET') {
      return handleAdminDonations(req, res, url);
    }
    if (pathname === '/api/admin/donations/export.csv' && req.method === 'GET') {
      return handleAdminDonationsCsv(req, res, url);
    }
    const adminConfirmMatch = pathname.match(/^\/api\/admin\/donations\/([^/]+)\/confirm$/);
    if (adminConfirmMatch && req.method === 'POST') {
      return await handleAdminConfirmDonation(req, res, decodeURIComponent(adminConfirmMatch[1]));
    }
    if (pathname === '/api/admin/news' && req.method === 'GET') {
      return handleAdminNewsList(req, res);
    }
    if (pathname === '/api/admin/news' && req.method === 'POST') {
      return await handleAdminCreateNews(req, res);
    }
    const adminNewsPublishMatch = pathname.match(/^\/api\/admin\/news\/([^/]+)\/publish$/);
    if (adminNewsPublishMatch && req.method === 'POST') {
      return await handleAdminPublishNews(req, res, decodeURIComponent(adminNewsPublishMatch[1]));
    }
    const adminNewsMatch = pathname.match(/^\/api\/admin\/news\/([^/]+)$/);
    if (adminNewsMatch && req.method === 'DELETE') {
      return await handleAdminDeleteNews(req, res, decodeURIComponent(adminNewsMatch[1]));
    }
    if (pathname === '/api/admin/reports' && req.method === 'POST') {
      return await handleAdminCreateReport(req, res);
    }
    const adminReportMatch = pathname.match(/^\/api\/admin\/reports\/([^/]+)$/);
    if (adminReportMatch && req.method === 'DELETE') {
      return await handleAdminDeleteReport(req, res, decodeURIComponent(adminReportMatch[1]));
    }
    if (pathname === '/api/admin/announce' && req.method === 'POST') {
      return await handleAdminAnnounce(req, res);
    }

    return json(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('Ошибка запроса:', err);
    if (!res.headersSent) json(res, 500, { error: 'Внутренняя ошибка сервера' });
  }
});

/* Ограничения времени ожидания: медленные соединения не должны занимать сервер. */
server.headersTimeout = 20 * 1000;
server.requestTimeout = 120 * 1000;
server.keepAliveTimeout = 65 * 1000;
server.maxHeadersCount = 100;

/* Раз в 15 минут проверяем подписки и обновления Telegram-бота, даже без запросов. */
const subscriptionsTimer = setInterval(function () {
  processDueSubscriptions();
  processTelegramUpdates();
}, 15 * 60 * 1000);
if (subscriptionsTimer.unref) subscriptionsTimer.unref();

server.listen(PORT, HOST, function () {
  console.log('Сервер «Ерриг Шоу» запущен на http://' + HOST + ':' + PORT);
  console.log('Приём платежей: ' + (providerConfigured() ? 'ЮKassa подключена' : 'ключи ЮKassa не заданы'));
  console.log('Уведомления: e-mail — ' + (String(process.env.RESEND_API_KEY || '').trim() ? 'настроен' : 'не настроен') +
    ', Telegram — ' + (getTelegramToken() ? 'настроен' : 'не настроен'));
});
