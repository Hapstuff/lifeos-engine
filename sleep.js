const SleepLog = (() => {
  const form = document.getElementById('sleep-form');
  const { date, bed, asleep, wake } = form.elements;
  const save = form.querySelector('button[type=submit]');
  const retry = document.getElementById('sleep-retry');
  const output = document.getElementById('sleep-duration');
  const status = document.getElementById('sleep-status');
  const series = document.getElementById('sleep-series');
  const calendar = document.getElementById('sleep-days');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const dateLabel = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  let reading = 0;
  let saving = false;

  function duration(minutes) {
    return Math.floor(minutes / 60) + ' ч ' + (minutes % 60) + ' мин';
  }

  function preview() {
    output.textContent = '';
    if (!date.value || !bed.value || !asleep.value || !wake.value) return;
    const wakeAt = new Date(date.value + 'T' + wake.value);
    const asleepAt = new Date(date.value + 'T' + asleep.value);
    if (asleep.value > wake.value) asleepAt.setDate(asleepAt.getDate() - 1);
    const minutes = Math.round((wakeAt - asleepAt) / 60000);
    if (minutes > 0) output.textContent = 'Сон: ' + duration(minutes);
  }

  function render(report) {
    date.max = report.today;
    date.value = report.date;
    bed.value = report.entry?.bed ?? '';
    asleep.value = report.entry?.asleep ?? '';
    wake.value = report.entry?.wake ?? '';
    output.textContent = report.entry
      ? 'Сон: ' + duration(report.entry.minutes) + ' · На засыпание: ' + duration(report.entry.latencyMinutes)
      : '';
    series.textContent = report.series ? '🌙 Дней подряд: ' + report.series : 'Пока нет серии';
    calendar.replaceChildren(...report.days.map(day => {
      const label = dateLabel.format(new Date(day.date));
      const goal = day.minutes >= 480;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sleep-day';
      button.dataset.goal = String(goal);
      button.setAttribute('aria-pressed', String(day.date === report.date));
      const details = day.minutes === null ? 'нет записи' : duration(day.minutes) + (goal ? ', цель достигнута' : '');
      button.setAttribute('aria-label', label + ', ' + details);
      button.title = label + ', ' + details;
      button.append(day.date.slice(-2));
      const symbol = document.createElement('span');
      symbol.setAttribute('aria-hidden', 'true');
      symbol.textContent = goal ? '🌙' : day.minutes === null ? '·' : '○';
      button.append(symbol);
      button.onclick = () => {
        if (!saving) load(day.date);
      };
      return button;
    }));
    save.disabled = false;
  }

  async function load(day) {
    if (saving) return;
    const request = ++reading;
    date.value = day ?? '';
    bed.value = asleep.value = wake.value = '';
    output.textContent = '';
    save.disabled = true;
    retry.hidden = true;
    status.textContent = 'Загрузка…';
    try {
      const report = await api('sleepLog', { date: day, timezone });
      if (request !== reading) return;
      render(report);
      status.textContent = '';
    } catch (error) {
      if (request !== reading) return;
      retry.hidden = false;
      status.textContent = error.message;
    }
  }

  form.addEventListener('input', event => {
    if (event.target !== date) preview();
  });
  date.addEventListener('change', () => load(date.value || undefined));
  retry.onclick = () => load(date.value || undefined);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || saving) return;
    saving = true;
    const entry = { bed: bed.value, asleep: asleep.value, wake: wake.value };
    for (const control of [date, bed, asleep, wake, save]) control.disabled = true;
    status.textContent = 'Сохраняем…';
    try {
      render(await api('sleepLog', { date: date.value, timezone, entry }));
      status.textContent = 'Запись сохранена.';
      refreshSleepAwards();
    } catch (error) {
      status.textContent = error.status === 400
        ? 'Проверь время и дату. Пробуждение должно быть в прошлом, а время в кровати — не больше суток.'
        : error.message;
    } finally {
      saving = false;
      for (const control of [date, bed, asleep, wake, save]) control.disabled = false;
    }
  });

  return { load };
})();

function openHealth() {
  showScreen('health');
  if (backend) {
    SleepLog.load();
    refreshSleepAwards();
  } else {
    document.getElementById('sleep-status').textContent = 'Журнал сна доступен в новом серверном режиме LifeOS.';
  }
}
