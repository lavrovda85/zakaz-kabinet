// Автопроверка данных заявки: арифметика, статусы, итог, наличие файла счёта.
// Запуск: node scripts/check-data.mjs
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const order = JSON.parse(readFileSync(resolve(root, 'data', 'order.json'), 'utf8'));

const errors = [];
const expect = (cond, message) => {
  if (!cond) errors.push(message);
};

const items = order.items;
expect(items.length === order.totalCount, `items.length=${items.length}, totalCount=${order.totalCount}`);

let matchedTotal = 0;
let matchedCount = 0;
for (const item of items) {
  const tag = `позиция ${item.id}`;
  if (item.status === 'matched') {
    matchedCount += 1;
    expect(Number.isInteger(item.unitPriceKopecks) && item.unitPriceKopecks > 0, `${tag}: пустая цена`);
    expect(item.unitPriceKopecks * item.quantity === item.lineTotalKopecks, `${tag}: цена × кол-во ≠ сумма`);
    expect(Boolean(item.supplierName && item.supplierSku && item.shippingEta), `${tag}: нет данных поставщика`);
    matchedTotal += item.lineTotalKopecks;
  } else {
    expect(item.status === 'pending', `${tag}: неизвестный статус ${item.status}`);
    expect(item.unitPriceKopecks === null && item.lineTotalKopecks === null, `${tag}: у необработанной позиции не должно быть цены`);
  }
}

expect(matchedCount === order.processedCount, `подобрано ${matchedCount}, processedCount=${order.processedCount}`);
expect(matchedTotal === order.totalKopecks, `сумма позиций ${matchedTotal} ≠ totalKopecks ${order.totalKopecks}`);

// Сверяем с texts.csv, если он есть (исходные позиции из задания).
try {
  const csv = readFileSync(resolve(root, 'data', 'positions.csv'), 'utf8').trim().split(/\r?\n/);
  expect(csv.length - 1 === items.length, `positions.csv: ${csv.length - 1} строк, в order.json ${items.length}`);
} catch {
  // csv опционален
}

// Счёт должен существовать рядом со сборкой.
const invoicePath = resolve(root, order.invoice.url.replace(/^\/+/, ''));
try {
  const size = statSync(invoicePath).size;
  expect(size > 1000, `счёт слишком маленький: ${size} байт`);
} catch {
  errors.push(`не найден файл счёта ${invoicePath}`);
}

if (errors.length) {
  console.error('Проверка данных не пройдена:\n - ' + errors.join('\n - '));
  process.exit(1);
}

const rub = (k) => (k / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2 });
console.log(`OK: ${matchedCount}/${items.length} позиций подобрано, итог ${rub(matchedTotal)} ₽, счёт на месте.`);
