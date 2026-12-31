function journeyNode(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function journeyButton(label, action) {
  const button = journeyNode('button', label, 'refresh-button');
  button.type = 'button';
  button.onclick = action;
  return button;
}

async function loadJourneyCard(root, render, input) {
  const status = journeyNode('p', 'Загрузка…');
  status.setAttribute('role', 'status');
  root.replaceChildren(status);
  try {
    const data = await api('getJourney', input);
    if (status.parentNode === root) render(root, data);
  } catch (error) {
    if (status.parentNode !== root) return;
    status.textContent = error.message;
    root.append(journeyButton('Повторить', () => loadJourneyCard(root, render, input)));
  }
}

function renderSleepAwards(root, data) {
  root.replaceChildren(journeyNode('h3', 'Достижения сна'));
  root.append(journeyNode('p', 'Дней с 🌙: ' + data.sleepDays));
  for (const [milestone, label] of [[7, 'Хранитель снов'], [14, 'Две недели отдыха'], [30, 'Месяц восстановления']]) {
    const unlocked = data.sleepAwards.includes(milestone);
    const progress = Math.min(milestone, data.sleepDays);
    root.append(journeyNode('p', (unlocked ? '🌙 ' : '') + label + ' · ' +
      (unlocked ? 'Получено' : progress + ' / ' + milestone + ' дней')));
  }
  if (data.sleepAwards.includes(7)) {
    root.append(journeyButton(data.title ? 'Снять звание' : 'Выбрать звание «Хранитель снов»',
      () => loadJourneyCard(root, renderSleepAwards, { equip: !data.title })));
  }
}

function refreshSleepAwards() {
  const root = document.getElementById('sleep-awards');
  root.hidden = false;
  return loadJourneyCard(root, renderSleepAwards);
}

function renderWeeklyPath(root, { week }) {
  const strength = week.path === 'strength';
  const formatDate = date => date.slice(8) + '.' + date.slice(5, 7);
  root.replaceChildren(journeyNode('h3', 'Квест недели'));
  root.append(journeyNode('p', formatDate(week.start) + '–' + formatDate(week.end) + ' · Награда ' + week.reward + ' XP'));
  if (!week.path) {
    root.append(journeyNode('p', 'Выбор действует до конца недели.'));
    root.append(journeyButton('Сила · 2 тренировки по программе',
      () => loadJourneyCard(root, renderWeeklyPath, { path: 'strength' })));
    root.append(journeyButton('Восстановление · 4 дня с 🌙',
      () => loadJourneyCard(root, renderWeeklyPath, { path: 'recovery' })));
    return;
  }
  const label = strength ? 'Сила' : 'Восстановление';
  root.append(journeyNode('strong', label));
  root.append(journeyNode('p', week.completed ? 'Выполнено · +' + week.reward + ' XP' :
    week.progress + ' / ' + week.target + (strength ? ' тренировок по программе' : ' дней с 🌙')));
}

async function showJourneyTitle(root) {
  if (!backend) return;
  const profile = root.querySelector('.ch-card');
  if (!profile) return;
  try {
    const { title } = await api('getJourney');
    if (title && profile.parentNode === root) {
      profile.querySelector('h2')?.after(journeyNode('p', '🌙 ' + title, 'ch-center'));
    }
  } catch {
    // The title is optional; the character and existing progress remain visible.
  }
}
