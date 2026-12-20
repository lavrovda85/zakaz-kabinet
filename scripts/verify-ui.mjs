// Headless-проверка страницы через CDP: скриншоты desktop/mobile, состояния,
// скачивание счёта, переполнение, ошибки консоли.
// Запуск: node scripts/verify-ui.mjs [url]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2] || 'file:///' + resolve(root, 'index.html').replace(/\\/g, '/');
const outDir = resolve(root, '.office-verify', 'ui');
mkdirSync(outDir, { recursive: true });

const chromeCandidates = [
  process.env.CHROME_PATH,
  resolve(process.env.LOCALAPPDATA || '', 'ms-playwright/chromium-1248/chrome-win64/chrome.exe'),
  'C:/Program Files/Google/Chrome/Application/chrome.exe'
].filter(Boolean);
const chrome = chromeCandidates.find((p) => existsSync(p));
if (!chrome) throw new Error('Chrome/Chromium не найден');

const port = 9300 + Math.floor(Math.random() * 500);
const userData = resolve(outDir, 'profile');
const proc = spawn(chrome, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--hide-scrollbars',
  '--allow-file-access-from-files', 'about:blank'
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('CDP не поднялся');
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = []; this.events = []; }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { res, rej } = c.pending.get(msg.id); c.pending.delete(msg.id);
        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
      } else if (msg.method) {
        c.events.push(msg);
        c.handlers.forEach((h) => h(msg));
      }
    };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('JS: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async shot(name, full = true) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full });
    writeFileSync(resolve(outDir, name), Buffer.from(data, 'base64'));
  }
}

const report = {};
let failed = 0;
const check = (cond, msg) => { report[msg] = !!cond; if (!cond) { failed++; console.error('FAIL:', msg); } };

try {
  const cdp = await CDP.connect(await getTarget());
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: resolve(outDir, 'downloads'), eventsEnabled: true }).catch(() => {});
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: resolve(outDir, 'downloads') }).catch(() => {});
  mkdirSync(resolve(outDir, 'downloads'), { recursive: true });

  const consoleErrors = [];
  cdp.handlers.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
  });

  // Отвечаем PDF-контентом на file:// запросы (CDP-перехват не отдаёт file-данные).
  const pdfBytes = (await import('node:fs')).readFileSync(resolve(root, 'materials', 'invoice-demo.pdf'));
  const failedRequests = [];
  cdp.handlers.push(async (m) => {
    if (m.method === 'Fetch.requestPaused') {
      const { requestId, responseStatusCode, responseErrorReason, request } = m.params;
      if (responseStatusCode === 200 || responseStatusCode === 304) {
        await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
      } else if (responseErrorReason && request.url.startsWith('file:') && request.url.endsWith('.pdf')) {
        await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }], body: pdfBytes.toString('base64') }).catch(() => {});
      } else {
        failedRequests.push(request.url + ' -> ' + (responseStatusCode || responseErrorReason));
        await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
      }
    }
  });

  const setViewport = (width, height, mobile = false) =>
    cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });

  async function load(hash) {
    await cdp.send('Page.navigate', { url: url + (hash || '') });
    await sleep(500);
  }

  // --- Desktop ---
  await setViewport(1440, 900);
  await load('');
  check(await cdp.eval(`document.title.includes('Предложение готово')`), 'desktop: заголовок документа обновлён');
  check(await cdp.eval(`location.hash === '#state=proposal'`), 'desktop: hash по умолчанию — proposal');
  const d = await cdp.eval(`(function(){
    var items = document.querySelectorAll('#itemsList > li');
    var pending = document.querySelectorAll('#itemsList > li.item--pending');
    var h = document.documentElement.scrollHeight; var w = document.documentElement.scrollWidth;
    var btn = document.getElementById('invoiceBtn');
    return {
      items: items.length, pending: pending.length,
      matched: document.querySelectorAll('#itemsList > li:not(.item--pending)').length,
      total: document.getElementById('totalSum').textContent.trim(),
      badge: document.getElementById('statusBadge').textContent.trim(),
      overflow: w > window.innerWidth,
      btnHref: btn.getAttribute('href'), btnDownload: btn.getAttribute('download'),
      firstItemClient: items[0].querySelector('.item__client').textContent.trim(),
      firstItemSupplier: items[0].querySelector('.item__supplier-name').textContent.trim(),
      pendingText: pending[0] ? pending[0].textContent : '',
      pendingClient: pending[0] ? pending[0].querySelector('.item__client').textContent.trim() : ''
    };
  })()`);
  report.desktop = d;
  check(d.items === 10 && d.matched === 9 && d.pending === 1, 'desktop: 10 позиций, 9 подобрано, 1 ожидает');
  check(d.total === '131\u00a0786,00\u00a0₽', 'desktop: итог 131 786,00 ₽');
  check(!d.overflow, 'desktop: нет горизонтального переполнения');
  check(d.btnHref === 'materials/invoice-demo.pdf' && d.btnDownload === 'invoice-demo.pdf', 'desktop: кнопка счёта ссылается на PDF');
  check(d.pendingClient.includes('Тройник DN160/110 45°'), 'desktop: ожидающая позиция — Тройник DN160/110 45°');
  await cdp.shot('desktop-proposal-full.png', true);
  await cdp.shot('desktop-proposal.png', false);

  // Все состояния
  for (const state of ['received', 'paid', 'shipped', 'delivered']) {
    await cdp.eval(`document.querySelector('.seg__btn[data-state="${state}"]').click()`);
    await sleep(150);
    const s = await cdp.eval(`(function(){
      var card = document.getElementById('statusCard');
      var btn = document.getElementById('invoiceBtn');
      return {
        title: document.getElementById('statusTitle').textContent.trim(),
        tone: card.getAttribute('data-tone'),
        badge: document.getElementById('statusBadge').textContent.trim(),
        total: document.getElementById('totalSum').textContent.trim(),
        invoiceHref: btn.getAttribute('href'),
        invoiceDisabled: btn.classList.contains('is-disabled'),
        payment: document.getElementById('paymentStatus').textContent.trim(),
        processingCurrent: (document.querySelector('#processingSteps .step--current .step__label') || {}).textContent || '',
        processingDone: document.querySelectorAll('#processingSteps .step--done').length,
        paymentCurrent: (document.querySelector('#paymentSteps .pstep--current') || {}).textContent || '',
        paymentDone: document.querySelectorAll('#paymentSteps .pstep--done').length,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        hash: location.hash
      };
    })()`);
    report['state_' + state] = s;
    check(!s.overflow, `state ${state}: нет переполнения`);
    check(s.hash === '#state=' + state, `state ${state}: hash обновлён`);
    await cdp.shot(`desktop-${state}.png`, false);
  }

  // --- Мобильный ---
  await setViewport(390, 844, true);
  await load('#state=proposal');
  await sleep(300);
  const m = await cdp.eval(`(function(){
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth, inner: window.innerWidth,
      segButtons: document.querySelectorAll('.seg__btn').length,
      segOverflow: Array.from(document.querySelectorAll('.seg__btn')).some(b => b.getBoundingClientRect().right > window.innerWidth),
      total: document.getElementById('totalSum').textContent.trim()
    };
  })()`);
  report.mobile = m;
  check(!m.overflow, 'mobile: нет горизонтального переполнения');
  check(m.total === '131\u00a0786,00\u00a0₽', 'mobile: итог 131 786,00 ₽');
  await cdp.shot('mobile-proposal-full.png', true);
  await setViewport(390, 844, true);
  await load('#state=received');
  await sleep(250);
  check(!(await cdp.eval(`document.documentElement.scrollWidth > window.innerWidth`)), 'mobile received: нет переполнения');
  await cdp.shot('mobile-received-full.png', true);

  // --- Скачивание счёта (демо-окружение: file:// через CDP-подмену ответа PDF) ---
  await setViewport(1440, 900);
  await load('#state=proposal');
  await sleep(300);
  await cdp.eval(`document.getElementById('invoiceBtn').click()`);
  await sleep(1500);
  const downloads = readdirSync(resolve(outDir, 'downloads')).filter((f) => !f.endsWith('.crdownload'));
  report.downloads = downloads;
  writeFileSync(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  check(consoleErrors.length === 0, 'консоль: нет ошибок (' + consoleErrors.join(' | ') + ')');
  report.consoleErrors = consoleErrors;
} finally {
  proc.kill();
}

process.exit(failed ? 1 : 0);
