// Собирает assets/order-data.js из data/order.json — чтобы страница работала
// и при открытии index.html напрямую через file:// (без fetch к локальным файлам).
// Запуск: node scripts/build-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = resolve(root, 'data', 'order.json');
const targetPath = resolve(root, 'assets', 'order-data.js');

const order = JSON.parse(readFileSync(sourcePath, 'utf8'));
const banner = '// Файл сгенерирован из data/order.json скриптом scripts/build-data.mjs — не редактируйте вручную.\n';
writeFileSync(targetPath, banner + 'window.ORDER = ' + JSON.stringify(order, null, 2) + ';\n', 'utf8');
console.log('Built', targetPath);
