(function () {
  'use strict';

  var ORDER = window.ORDER;

  var ICON_CLOCK =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

  var ICON_NOTICE =
    '<svg class="notice__icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="9"/><path d="M12 8v5"/><path d="M12 16h.01"/></svg>';

  var PROCESSING_STEPS = [
    { label: 'Заявка получена', hint: 'Зарегистрирована в системе' },
    { label: 'Подбор товаров', hint: 'Сверяем с каталогом поставщиков' },
    { label: 'Предложение готово', hint: 'Счёт сформирован' }
  ];

  var PAYMENT_STEPS = ['Ожидает оплаты', 'Оплата получена', 'Отгружено', 'Доставлено'];

  var DEFAULT_STATE = 'proposal';

  var ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return ESCAPES[ch];
    });
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function groupThousands(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
  }

  function formatMoney(kopecks) {
    var rub = Math.floor(kopecks / 100);
    var cents = String(kopecks % 100).padStart(2, '0');
    return groupThousands(rub) + ',' + cents + '\u00A0₽';
  }

  function formatQuantity(item) {
    return item.quantity + ' ' + item.unit;
  }

  function formatEta(eta) {
    return String(eta).replace(/(\d)-(\d)/g, '$1–$2');
  }

  function buildContext() {
    var items = ORDER.items || [];
    var matched = items.filter(function (item) {
      return item.status === 'matched' && typeof item.lineTotalKopecks === 'number';
    });
    var pending = items.filter(function (item) {
      return item.status !== 'matched';
    });
    var matchedTotal = matched.reduce(function (sum, item) {
      return sum + item.lineTotalKopecks;
    }, 0);

    if (matchedTotal !== ORDER.totalKopecks) {
      console.warn(
        'Сумма подобранных позиций (' + matchedTotal + ') не совпадает с totalKopecks (' + ORDER.totalKopecks + ').'
      );
    }

    return {
      number: ORDER.number,
      totalCount: items.length,
      matchedCount: matched.length,
      pending: pending,
      matchedTotalKopecks: matchedTotal
    };
  }

  function pendingPhrase(ctx) {
    if (!ctx.pending.length) {
      return 'Все позиции включены в счёт.';
    }
    if (ctx.pending.length === 1) {
      return 'Одна позиция ещё в подборе — она не включена в счёт и в итог.';
    }
    return ctx.pending.length + ' позиции ещё в подборе — они не включены в счёт и в итог.';
  }

  function buildStates(ctx) {
    var paidLabel = ORDER.paymentStatus === 'unpaid' ? 'Не оплачено' : 'Оплачено';

    return [
      {
        id: 'received',
        label: 'Получена',
        tone: 'neutral',
        title: 'Заявка получена',
        badge: { kind: 'neutral', text: 'Обрабатывается' },
        desc:
          'Заявка № ' + ORDER.number + ' зарегистрирована — менеджер видит её и проверяет состав. ' +
          'Сейчас идёт первый этап: подбор товаров у поставщиков.',
        next: 'Как только товары будут подобраны, здесь появятся счёт, итоговая сумма и сроки отгрузки.',
        processingCurrent: 0,
        paymentProgress: -1,
        paymentStatus: 'Счёт ещё не выставлен',
        invoiceReady: false,
        invoiceLabel: 'Счёт ещё не готов',
        invoiceNote: 'Счёт появится после того, как подберём товары.',
        itemsMode: 'sourcing'
      },
      {
        id: 'proposal',
        label: 'Предложение готово',
        tone: 'action',
        title: 'Предложение готово',
        badge: { kind: 'action', text: 'Требуется ваше действие' },
        desc:
          'Мы подобрали ' + ctx.matchedCount + ' из ' + ctx.totalCount + ' позиций и сформировали счёт на ' +
          formatMoney(ctx.matchedTotalKopecks) + '. ' + pendingPhrase(ctx),
        next:
          'Скачайте счёт: в нём состав предложения и итоговая сумма. После оплаты начнём сборку и отгрузку — ' +
          'сроки указаны в каждой позиции.',
        processingCurrent: 2,
        paymentProgress: 0,
        paymentStatus: paidLabel,
        invoiceReady: true,
        invoiceLabel: 'Скачать счёт PDF',
        invoiceNote: 'Учебный документ. Реквизиты вымышленные, оплата не проводится.',
        itemsMode: 'matched'
      },
      {
        id: 'paid',
        label: 'Оплачена',
        tone: 'progress',
        title: 'Оплата получена — собираем заказ',
        badge: { kind: 'progress', text: 'В работе' },
        desc:
          'Оплата по счёту ' + ORDER.invoice.number + ' получена (демо-режим). Заказ передан на сборку — ' +
          'сроки отгрузки по позициям считаются от даты оплаты.',
        next: 'Сообщим, когда заказ передадут в доставку. Сроки по каждой позиции указаны в списке ниже.',
        processingCurrent: PROCESSING_STEPS.length,
        paymentProgress: 1,
        paymentStatus: 'Оплачено',
        invoiceReady: true,
        invoiceLabel: 'Скачать счёт PDF',
        invoiceNote: 'Оплата получена (демо). Счёт доступен для скачивания.',
        itemsMode: 'matched'
      },
      {
        id: 'shipped',
        label: 'Отгружена',
        tone: 'progress',
        title: 'Заказ отгружен — в пути',
        badge: { kind: 'progress', text: 'В доставке' },
        desc:
          'Заказ передан в доставку. Сроки по позициям отсчитываются от даты оплаты; сообщим, когда заказ прибудет.',
        next: 'Ожидайте доставку. Если изменились реквизиты получателя — ответьте на письмо с заявкой.',
        processingCurrent: PROCESSING_STEPS.length,
        paymentProgress: 2,
        paymentStatus: 'Оплачено',
        invoiceReady: true,
        invoiceLabel: 'Скачать счёт PDF',
        invoiceNote: 'Счёт оплачен, документ доступен для скачивания.',
        itemsMode: 'matched'
      },
      {
        id: 'delivered',
        label: 'Доставлена',
        tone: 'done',
        title: 'Заказ доставлен',
        badge: { kind: 'done', text: 'Завершено' },
        desc: ctx.pending.length
          ? 'Подобранные позиции отгружены и доставлены. Позиция, которая ожидала подбора, в эту поставку не вошла — ' +
            'её можно оформить отдельной заявкой.'
          : 'Все позиции заявки отгружены и доставлены.',
        next: 'Делать ничего не нужно: счёт и состав заявки остаются доступны в кабинете.',
        processingCurrent: PROCESSING_STEPS.length,
        paymentProgress: PAYMENT_STEPS.length,
        paymentStatus: 'Оплачено · доставлено',
        invoiceReady: true,
        invoiceLabel: 'Скачать счёт PDF',
        invoiceNote: 'Счёт оплачен, документ доступен для скачивания.',
        itemsMode: 'matched'
      }
    ];
  }

  function stepState(index, current) {
    if (index < current) {
      return 'done';
    }
    if (index === current) {
      return 'current';
    }
    return 'todo';
  }

  function stateNote(kind) {
    if (kind === 'done') {
      return '<span class="sr-only"> (пройдено)</span>';
    }
    if (kind === 'current') {
      return '<span class="sr-only"> (текущий этап)</span>';
    }
    return '';
  }

  function renderProcessing(state) {
    var el = byId('processingSteps');
    el.innerHTML = PROCESSING_STEPS.map(function (step, index) {
      var kind = stepState(index, state.processingCurrent);
      var dot = kind === 'done' ? '✓' : '';
      return (
        '<li class="step step--' + kind + '"' + (kind === 'current' ? ' aria-current="step"' : '') + '>' +
        '<span class="step__dot" aria-hidden="true">' + dot + '</span>' +
        '<span class="step__text">' +
        '<span class="step__label">' + esc(step.label) + stateNote(kind) + '</span>' +
        '<span class="step__hint">' + esc(step.hint) + '</span>' +
        '</span></li>'
      );
    }).join('');
  }

  function renderPayment(state) {
    var el = byId('paymentSteps');
    el.innerHTML = PAYMENT_STEPS.map(function (label, index) {
      var kind = stepState(index, state.paymentProgress);
      return (
        '<li class="pstep pstep--' + kind + '"' + (kind === 'current' ? ' aria-current="step"' : '') + '>' +
        '<span class="pstep__dot" aria-hidden="true"></span>' +
        '<span>' + esc(label) + stateNote(kind) + '</span></li>'
      );
    }).join('');
  }

  function renderItem(item, index, sourcing) {
    var number = String(index + 1).padStart(2, '0');
    var isPending = sourcing || item.status !== 'matched';

    if (isPending) {
      var badgeText = sourcing ? 'В подборе' : 'Ожидает подбора';
      var noteText = sourcing
        ? 'Товар, цена и срок появятся после подбора у поставщика.'
        : 'Подбираем товар у поставщика — цена и срок появятся в обновлённом счёте.';
      return (
        '<li class="item item--pending">' +
        '<div class="item__main">' +
        '<p class="item__client"><span class="item__num">' + number + '</span>' + esc(item.clientName) + '</p>' +
        '<p class="item__pending-row"><span class="badge badge--pending">' + badgeText + '</span>' +
        '<span class="item__pending-note">' + noteText + '</span></p>' +
        '</div>' +
        '<div class="item__cell" data-label="Кол-во">' + esc(formatQuantity(item)) + '</div>' +
        '<div class="item__cell item__cell--price" data-label="Цена"><span class="na">—</span></div>' +
        '<div class="item__cell item__cell--sum" data-label="Сумма"><span class="na">—</span></div>' +
        '</li>'
      );
    }

    var eta = item.shippingEta
      ? '<p class="item__eta">' + ICON_CLOCK + '<span>Отгрузка: ' + esc(formatEta(item.shippingEta)) + '</span></p>'
      : '';

    return (
      '<li class="item">' +
      '<div class="item__main">' +
      '<p class="item__client"><span class="item__num">' + number + '</span>' + esc(item.clientName) + '</p>' +
      '<p class="item__supplier">' +
      '<span class="item__supplier-label">Подобрано у поставщика</span>' +
      '<span class="item__supplier-name">' + esc(item.supplierName) + '</span>' +
      '<span class="item__sku mono">' + esc(item.supplierSku) + '</span>' +
      '</p>' + eta +
      '</div>' +
      '<div class="item__cell" data-label="Кол-во">' + esc(formatQuantity(item)) + '</div>' +
      '<div class="item__cell item__cell--price" data-label="Цена">' + esc(formatMoney(item.unitPriceKopecks)) + '</div>' +
      '<div class="item__cell item__cell--sum" data-label="Сумма">' + esc(formatMoney(item.lineTotalKopecks)) + '</div>' +
      '</li>'
    );
  }

  function renderItems(state) {
    var sourcing = state.itemsMode === 'sourcing';
    byId('itemsList').innerHTML = ORDER.items.map(function (item, index) {
      return renderItem(item, index, sourcing);
    }).join('');
  }

  function renderSummary(state, ctx) {
    var sourcing = state.itemsMode === 'sourcing';
    var notice = byId('pendingNotice');

    byId('matchedSummary').innerHTML = sourcing
      ? '<strong>0 из ' + ctx.totalCount + '</strong> подобрано'
      : '<strong>' + ctx.matchedCount + ' из ' + ctx.totalCount + '</strong> подобрано';

    byId('pageItemsSummary').textContent = sourcing
      ? ctx.totalCount + ' позиций, подбор идёт'
      : ctx.totalCount + ' позиций, подобрано ' + ctx.matchedCount;

    if (sourcing) {
      notice.className = 'notice notice--info';
      notice.innerHTML = ICON_NOTICE + '<span>Подбираем товары по всем ' + ctx.totalCount +
        ' позициям. Цены, сроки и итог появятся, когда подбор завершится.</span>';
    } else if (ctx.pending.length) {
      var names = ctx.pending.map(function (item) {
        return '№ ' + item.id + ' «' + esc(item.clientName) + '»';
      }).join(', ');
      var one = ctx.pending.length === 1;
      notice.className = 'notice notice--pending';
      notice.innerHTML = ICON_NOTICE + '<span><strong>' + (one ? 'Одна позиция ожидает подбора' : 'Часть позиций ожидает подбора') +
        ':</strong> ' + names + '. ' + (one ? 'Она не включена' : 'Они не включены') +
        ' в счёт и в итог — цена и срок появятся после подбора, поэтому итог ещё может измениться.</span>';
    } else {
      notice.className = 'notice notice--info';
      notice.innerHTML = ICON_NOTICE + '<span>Все позиции подобраны и включены в счёт.</span>';
    }

    var totalLabel = byId('totalLabel');
    var totalSum = byId('totalSum');
    var totalHint = byId('totalHint');

    if (sourcing) {
      totalLabel.textContent = 'Итог ещё не сформирован';
      totalSum.textContent = '—';
      totalHint.textContent = 'Сумма появится после завершения подбора — тогда же будет готов счёт.';
    } else {
      totalLabel.textContent = 'Итог по ' + ctx.matchedCount + ' подобранным позициям';
      totalSum.textContent = formatMoney(ctx.matchedTotalKopecks);
      totalHint.textContent = ctx.pending.length
        ? 'В итог включены только ' + ctx.matchedCount + ' из ' + ctx.totalCount +
          ' позиций. После подбора оставшихся позиций сумма и сроки могут измениться — пришлём обновлённый счёт.'
        : 'Все позиции подобраны — итог окончательный.';
    }
  }

  function setLinkEnabled(link, enabled, href) {
    if (enabled) {
      link.setAttribute('href', href);
      link.classList.remove('is-disabled');
      link.removeAttribute('aria-disabled');
      link.removeAttribute('tabindex');
    } else {
      link.removeAttribute('href');
      link.classList.add('is-disabled');
      link.setAttribute('aria-disabled', 'true');
      link.setAttribute('tabindex', '-1');
    }
  }

  function setInvoice(state) {
    var href = ORDER.invoice.url.replace(/^\/+/, '');
    var ready = state.invoiceReady;

    byId('invoiceBtnLabel').textContent = ready ? 'Скачать счёт PDF' : state.invoiceLabel;
    byId('sideInvoiceBtnLabel').textContent = ready ? 'Скачать счёт' : state.invoiceLabel;

    [byId('invoiceBtn'), byId('sideInvoiceBtn')].forEach(function (link) {
      setLinkEnabled(link, ready, href);
      if (ready) {
        link.setAttribute('download', ORDER.invoice.filename);
      } else {
        link.removeAttribute('download');
      }
    });
    setLinkEnabled(byId('invoiceView'), ready, href);
    byId('invoiceNote').textContent = state.invoiceNote;
  }

  function applyOrderFields(ctx) {
    byId('pageNumber').textContent = ORDER.number;
    byId('crumbNumber').textContent = ORDER.number;
    byId('pageInvoiceNumber').textContent = ORDER.invoice.number;
    byId('docInvoiceNumber').textContent = ORDER.invoice.number;
    byId('docFileName').textContent = ORDER.invoice.filename;
    byId('pagePayer').textContent = ORDER.payer.name;
    byId('brandOrg').textContent = ORDER.supplier ? ORDER.supplier.name : '';
    byId('buyerTitle').textContent = ORDER.payer.name;
    byId('buyerInn').textContent = ORDER.payer.inn;
    byId('buyerKpp').textContent = ORDER.payer.kpp;
    byId('buyerAddress').textContent = ORDER.payer.address;
    byId('buyerEmail').textContent = ORDER.payer.email;
    byId('buyerEmail').setAttribute('href', 'mailto:' + ORDER.payer.email);
    byId('buyerNote').textContent = ORDER.payer.note;
  }

  function stateFromHash() {
    var match = /(?:^|[#&])state=([a-z-]+)/.exec(location.hash);
    return match ? match[1] : DEFAULT_STATE;
  }

  function init() {
    if (!ORDER || !Array.isArray(ORDER.items)) {
      document.body.insertAdjacentHTML(
        'afterbegin',
        '<p class="noscript">Не удалось загрузить данные заявки (assets/order-data.js).</p>'
      );
      return;
    }

    var ctx = buildContext();
    var states = buildStates(ctx);
    applyOrderFields(ctx);

    var switcher = byId('stateSwitch');
    switcher.innerHTML = states.map(function (state) {
      return '<button type="button" class="seg__btn" data-state="' + state.id + '" aria-pressed="false">' +
        esc(state.label) + '</button>';
    }).join('');

    switcher.addEventListener('click', function (event) {
      var button = event.target.closest('button[data-state]');
      if (button) {
        renderState(button.dataset.state);
      }
    });

    window.addEventListener('hashchange', function () {
      renderState(stateFromHash());
    });

    renderState(stateFromHash());

    function renderState(stateId) {
      var state = states.filter(function (item) {
        return item.id === stateId;
      })[0] || states.filter(function (item) {
        return item.id === DEFAULT_STATE;
      })[0];

      byId('statusCard').setAttribute('data-tone', state.tone);
      byId('statusTitle').textContent = state.title;

      var badge = byId('statusBadge');
      badge.textContent = state.badge.text;
      badge.className = 'badge badge--' + state.badge.kind;

      byId('statusDesc').textContent = state.desc;
      byId('nextText').textContent = state.next;
      byId('paymentStatus').textContent = state.paymentStatus;

      renderProcessing(state);
      renderPayment(state);
      renderItems(state);
      renderSummary(state, ctx);
      setInvoice(state);

      Array.prototype.forEach.call(switcher.querySelectorAll('.seg__btn'), function (button) {
        var active = button.dataset.state === state.id;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      var order = states.map(function (item) { return item.id; }).indexOf(state.id) + 1;
      byId('stateCurrent').textContent = 'Этап ' + order + ' из ' + states.length + ' · ' + state.label;

      byId('liveStatus').textContent = 'Этап заявки: ' + state.title + '. ' + state.badge.text + '.';
      document.title = state.title + ' — заявка № ' + ORDER.number;

      var hash = '#state=' + state.id;
      if (location.hash !== hash) {
        history.replaceState(null, '', location.pathname + location.search + hash);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
