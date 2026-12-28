import { strToU8, zipSync } from 'fflate';

const sheets = {
  profile: ['Профиль', 'Имя', 'Часовой пояс', 'Дата регистрации'],
  summary: ['Общая статистика', 'Завершённые тренировки', 'Рабочие подходы', 'Повторения', 'Объём, кг', 'XP'],
  workouts: ['История тренировок', 'ID тренировки', 'Локальная дата', 'Начало', 'Окончание', 'Программа', 'День', 'Статус', 'Заметки'],
  sets: ['Все подходы', 'ID тренировки', 'Локальная дата', 'Упражнение', 'Подход', 'Тип', 'Вес, кг', 'Учёт веса',
    'Повторения', 'Длительность, с', 'Дистанция, м', 'RIR', 'Техника', 'План отдыха, с', 'Отдых, с', 'Окончание', 'Заметки'],
  programs: ['Тренировочные программы', 'Программа', 'Статус', 'День', 'Номер дня', 'Упражнение', 'Порядок',
    'Подходы', 'Мин. повторов', 'Макс. повторов', 'Вес, кг', 'Отдых, с', 'День в архиве с', 'Упражнение в архиве с'],
  records: ['Личные рекорды', 'Упражнение', 'Учёт веса', 'Макс. вес, кг', 'Макс. повторов', 'Макс. время, с', 'Макс. дистанция, м', 'Расчётный 1ПМ'],
  progress: ['Прогресс упражнений', 'Дата', 'Упражнение', 'Учёт веса', 'Подходы', 'Макс. вес, кг', 'Повторения', 'Объём, кг'],
  attendance: ['Посещаемость', 'Дата', 'Завершённые тренировки'],
  xp: ['Журнал XP', 'Дата', 'Модуль', 'Тип события', 'XP', 'Описание'],
  achievements: ['Достижения', 'Дата', 'Модуль', 'Код', 'Название', 'XP'],
  body: ['Замеры тела', 'Дата', 'Вес, кг', 'Талия, см', 'Заметки']
};

type Sheet = keyof typeof sheets;
type Cell = string | number | boolean | null;
type Snapshot = {
  timezone: string;
  period: { from: string | null; to: string };
  sheets: Partial<Record<Sheet, Cell[][] | null>>;
};

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseExport(payload: Record<string, unknown> | null) {
  if (!payload || Object.keys(payload).some(key => !['period', 'sheets', 'from', 'to'].includes(key))) return null;
  const { period, sheets: selection, from, to } = payload;
  if (typeof period !== 'string' || !['week', 'month', 'quarter', 'year', 'all', 'custom'].includes(period)) return null;
  if (!Array.isArray(selection) || !selection.length || selection.length > Object.keys(sheets).length ||
      new Set(selection).size !== selection.length ||
      !selection.every(key => typeof key === 'string' && Object.hasOwn(sheets, key))) return null;
  if (period === 'custom' ? !validDate(from) || !validDate(to) || from > to : 'from' in payload || 'to' in payload) return null;
  return { period, selection: selection as Sheet[], from: period === 'custom' ? from as string : null,
    to: period === 'custom' ? to as string : null };
}

export function exportReport(value: unknown, selection: Sheet[]) {
  const snapshot = (value as { payload: Snapshot }).payload;
  const entries = selection.map(key => {
    const [name, ...headers] = sheets[key];
    return { name, headers, rows: snapshot.sheets[key] ?? [] };
  });
  return { timezone: snapshot.timezone, period: snapshot.period, entries };
}

function xmlText(value: string) {
  const safe = Array.from(value).filter(character => {
    const code = character.codePointAt(0)!;
    return code === 9 || code === 10 || code === 13 ||
      (code >= 32 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
  }).join('').replace(/_x[0-9a-f]{4}_/gi, match => '_x005F_' + match.slice(1));
  // Excel limits text cells to 32,767 UTF-16 code units.
  return safe.slice(0, 32767).replace(/[\uD800-\uDBFF]$/, '').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;');
}

const spreadsheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const documentRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRels = 'http://schemas.openxmlformats.org/package/2006/relationships';
const mimePrefix = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

function sheetXml(headers: string[], rows: Cell[][]) {
  const data = [headers, ...rows].map((row, index) => {
    const cells = row.map((value, column) => {
      const ref = String.fromCharCode(65 + column) + (index + 1);
      if (value === null) return '';
      if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`;
      if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${Number(value)}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
    }).join('');
    return `<row r="${index + 1}">${cells}</row>`;
  }).join('');
  return `<worksheet xmlns="${spreadsheetNs}"><sheetData>${data}</sheetData></worksheet>`;
}

export function createWorkbook(entries: ReturnType<typeof exportReport>['entries']) {
  const paths = entries.map((_, index) => `worksheets/sheet${index + 1}.xml`);
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mimePrefix}.sheet.main+xml"/>
      ${paths.map(path => `<Override PartName="/xl/${path}" ContentType="${mimePrefix}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${packageRels}"><Relationship Id="rId1"
      Type="${documentRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheetNs}" xmlns:r="${documentRels}"><sheets>
      ${entries.map(({ name }, index) => `<sheet name="${xmlText(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageRels}">
      ${paths.map((path, index) => `<Relationship Id="rId${index + 1}" Type="${documentRels}/worksheet" Target="${path}"/>`).join('')}</Relationships>`
  };
  entries.forEach(({ headers, rows }, index) => { files['xl/' + paths[index]] = sheetXml(headers, rows); });
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])));
}
