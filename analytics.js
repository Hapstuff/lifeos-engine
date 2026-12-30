
// LifeOS — Analytics Module v2.0

const AnalyticsModule = {
  days: 30,
  workouts: [],
  details: [],
  exercises: [],
  totals: null,
  records: [],
  requestId: 0,
  selectedExercise: "",
  recordQuery: "",
  cache: new Map()
};

const AnalyticsColors = [
  "#818cf8",
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#a78bfa",
  "#fb923c"
];

const AnalyticsMuscles = {
  chest: "Грудь",
  back: "Спина",
  legs: "Ноги",
  shoulders: "Плечи",
  biceps: "Бицепс",
  triceps: "Трицепс",
  abs: "Пресс",
  core: "Кор",
  glutes: "Ягодицы",
  quadriceps: "Квадрицепс",
  hamstrings: "Задняя поверхность бедра",
  calves: "Икры",
  forearms: "Предплечья",
  cardio: "Кардио",
  full_body: "Всё тело"
};


// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ

function analyticsElement(tag, className, text) {

  const element = document.createElement(tag);

  if (className) element.className = className;

  if (text != null) element.textContent = text;

  return element;
}

function analyticsNumber(value) {

  const number = Number(value);

  return Number.isFinite(number) ? number : 0;
}

function analyticsDate(value, short = false) {

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("ru-RU", {
    timeZone: LifeOS.user?.timezone || "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    ...(short ? {} : { year: "numeric" })
  });
}

function analyticsDayKey(value) {

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: LifeOS.user?.timezone || "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const get = type =>
    parts.find(p => p.type === type)?.value;

  return [
    get("year"),
    get("month"),
    get("day")
  ].join("-");
}

function analyticsCard(title) {

  const card = analyticsElement(
    "div",
    "analytics-card"
  );

  card.appendChild(
    analyticsElement(
      "div",
      "analytics-title",
      title
    )
  );

  return card;
}

function analyticsStat(value, label) {

  const card = analyticsElement(
    "div",
    "analytics-stat"
  );

  card.append(
    analyticsElement(
      "div",
      "analytics-value",
      value
    ),
    analyticsElement(
      "div",
      "analytics-label",
      label
    )
  );

  return card;
}

function analyticsMessage(text, error = false) {

  return analyticsElement(
    "div",
    "analytics-message" +
      (error ? " analytics-error" : ""),
    text
  );
}


// СОЗДАНИЕ ЭКРАНОВ

function setupAnalyticsScreens() {

  if (document.getElementById("screen-analytics")) {
    return;
  }

  const container = document.querySelector(".container");

  const analytics = analyticsElement(
    "section",
    "screen"
  );

  analytics.id = "screen-analytics";

  analytics.innerHTML = `
    <header class="page-header">
      <button class="back-button"
              onclick="goBack()">‹</button>
      <div>
        <div class="page-title">Аналитика</div>
        <div class="page-subtitle">
          TRAINING ANALYTICS
        </div>
      </div>
    </header>

    <div id="analytics-filters"
         class="analytics-filters"></div>

    <button class="analytics-refresh"
            onclick="openAnalytics(true)">
      ↻ Обновить данные
    </button>

    <div id="analytics-content"></div>
  `;

  const records = analyticsElement(
    "section",
    "screen"
  );

  records.id = "screen-records";

  records.innerHTML = `
    <header class="page-header">
      <button class="back-button"
              onclick="goBack()">‹</button>
      <div>
        <div class="page-title">Личные рекорды</div>
        <div class="page-subtitle">
          PERSONAL RECORDS
        </div>
      </div>
    </header>

    <input class="analytics-search"
           id="analytics-record-search"
           placeholder="Найти упражнение...">

    <button class="analytics-refresh"
            onclick="openRecords(true)">
      ↻ Обновить рекорды
    </button>

    <div id="analytics-records-content"></div>
  `;

  container.append(analytics, records);

  document.getElementById("analytics-record-search")
    .addEventListener("input", event => {

      AnalyticsModule.recordQuery =
        event.target.value;

      renderAnalyticsRecords();
    });

  renderAnalyticsFilters();
}


// ПЕРИОДЫ

function renderAnalyticsFilters() {

  const container = document.getElementById(
    "analytics-filters"
  );

  container.replaceChildren();

  [
    { days: 7, name: "7 дней" },
    { days: 30, name: "30 дней" },
    { days: 90, name: "90 дней" },
    { days: 365, name: "Год" }
  ].forEach(period => {

    const button = analyticsElement(
      "button",
      "analytics-filter",
      period.name
    );

    button.classList.toggle(
      "active",
      AnalyticsModule.days === period.days
    );

    button.onclick = () => {

      AnalyticsModule.days = period.days;

      renderAnalyticsFilters();

      openAnalytics();
    };

    container.appendChild(button);
  });
}


// ЗАГРУЗКА ИСТОРИИ

async function fetchAnalyticsHistory(days, requestId) {

  let offset = 0;
  let hasMore = true;
  let totals = null;

  const items = [];
  const seen = new Set();

  while (hasMore) {

    if (requestId !== AnalyticsModule.requestId) {
      return null;
    }

    const result = await api(
      "getTrainingHistory",
      {
        days,
        offset,
        limit: 50
      }
    );

    totals = result.totals;

    result.items.forEach(item => {

      if (!seen.has(item.workoutId)) {

        seen.add(item.workoutId);
        items.push(item);
      }
    });

    hasMore = result.hasMore;

    if (
      hasMore &&
      Number(result.nextOffset) <= offset
    ) {
      throw new Error("Ошибка загрузки истории");
    }

    offset = Number(result.nextOffset);
  }

  return { items, totals };
}

async function fetchAnalyticsDetails(
  workouts,
  requestId,
  content
) {

  const details = [];

  // Не более трёх одновременных запросов.

  for (let i = 0; i < workouts.length; i += 3) {

    if (requestId !== AnalyticsModule.requestId) {
      return null;
    }

    const batch = workouts.slice(i, i + 3);

    const results = await Promise.all(
      batch.map(workout =>
        api("getTrainingHistoryDetails", {
          workoutId: workout.workoutId
        })
      )
    );

    details.push(...results);

    if (requestId === AnalyticsModule.requestId) {

      content.replaceChildren(
        analyticsMessage(
          "Анализ тренировок: " +
          details.length +
          " / " +
          workouts.length
        )
      );
    }
  }

  return details;
}

async function loadAnalyticsData(
  days,
  content,
  force = false
) {

  const requestId = ++AnalyticsModule.requestId;

  const cached = AnalyticsModule.cache.get(days);

  if (
    !force &&
    cached &&
    Date.now() - cached.loadedAt < 60000
  ) {
    return cached;
  }

  content.replaceChildren(
    analyticsMessage("Загрузка статистики...")
  );

  const [history, exercises] = await Promise.all([
    fetchAnalyticsHistory(days, requestId),
    api("getExercises")
  ]);

  if (
    requestId !== AnalyticsModule.requestId ||
    !history
  ) return null;

  const details = await fetchAnalyticsDetails(
    history.items,
    requestId,
    content
  );

  if (
    requestId !== AnalyticsModule.requestId ||
    !details
  ) return null;

  const result = {
    workouts: history.items,
    totals: history.totals,
    exercises,
    details,
    loadedAt: Date.now()
  };

  AnalyticsModule.cache.set(days, result);

  return result;
}


// ОТКРЫТИЕ АНАЛИТИКИ

async function openAnalytics(force = false) {

  setupAnalyticsScreens();

  showScreen("analytics");

  const content = document.getElementById(
    "analytics-content"
  );

  const pendingId = AnalyticsModule.requestId + 1;

  try {

    const data = await loadAnalyticsData(
      AnalyticsModule.days,
      content,
      force
    );

    if (
      !data ||
      pendingId !== AnalyticsModule.requestId ||
      LifeOS.currentScreen !== "analytics"
    ) return;

    AnalyticsModule.workouts = data.workouts;
    AnalyticsModule.details = data.details;
    AnalyticsModule.exercises = data.exercises;
    AnalyticsModule.totals = data.totals;

    renderAnalytics();

  } catch (error) {

    if (pendingId !== AnalyticsModule.requestId) {
      return;
    }

    content.replaceChildren(
      analyticsMessage(error.message, true)
    );
  }
}


// SVG ГРАФИКИ

function analyticsSvg(tag, attributes = {}) {

  const element = document.createElementNS(
    "http://www.w3.org/2000/svg",
    tag
  );

  Object.entries(attributes).forEach(
    ([key, value]) => {

      element.setAttribute(key, value);
    }
  );

  return element;
}

function analyticsSvgText(
  svg,
  x,
  y,
  text,
  anchor = "middle"
) {

  const label = analyticsSvg("text", {
    x,
    y,
    fill: "var(--ui-muted, #94a3b8)",
    "font-size": 10,
    "text-anchor": anchor
  });

  label.textContent = text;

  svg.appendChild(label);
}

function createAnalyticsChart(
  points,
  color = "#818cf8"
) {

  if (!points.length) {

    return analyticsMessage(
      "Пока недостаточно данных"
    );
  }

  const width = 340;
  const height = 190;

  const left = 52;
  const right = 326;
  const top = 18;
  const bottom = 150;

  const maximum = Math.max(
    1,
    ...points.map(p => p.value)
  );

  const max = maximum * 1.1;

  const svg = analyticsSvg("svg", {
    viewBox: `0 0 ${width} ${height}`,
    class: "analytics-chart",
    role: "img",
    "aria-label": "График динамики показателя"
  });

  for (let i = 0; i <= 4; i++) {

    const y = top + (bottom - top) * i / 4;

    svg.appendChild(
      analyticsSvg("line", {
        x1: left,
        x2: right,
        y1: y,
        y2: y,
        stroke: "var(--ui-line, #334155)",
        "stroke-dasharray": "4 4"
      })
    );

    analyticsSvgText(
      svg,
      left - 6,
      y + 3,
      formatNumber(max * (1 - i / 4)),
      "end"
    );
  }

  const times = points.map(
    point => new Date(point.date).getTime()
  );

  const firstTime = times[0];
  const lastTime = times[times.length - 1];

  const coords = points.map((point, index) => {

    const x = lastTime === firstTime
      ? (left + right) / 2
      : left +
        (right - left) *
        (times[index] - firstTime) /
        (lastTime - firstTime);

    const y = bottom -
      (bottom - top) * point.value / max;

    return { x, y };
  });

  const line = coords.map(
    p => `${p.x},${p.y}`
  ).join(" ");

  const first = coords[0];
  const last = coords[coords.length - 1];

  svg.appendChild(
    analyticsSvg("polygon", {
      points:
        `${first.x},${bottom} ` +
        line +
        ` ${last.x},${bottom}`,
      fill: color,
      opacity: ".12"
    })
  );

  svg.appendChild(
    analyticsSvg("polyline", {
      points: line,
      fill: "none",
      stroke: color,
      "stroke-width": 2.5,
      "stroke-linejoin": "round"
    })
  );

  const labelIndexes = new Set();

  const count = Math.min(4, points.length);

  for (let i = 0; i < count; i++) {

    labelIndexes.add(
      count === 1
        ? 0
        : Math.round(
          i * (points.length - 1) / (count - 1)
        )
    );
  }

  coords.forEach((point, index) => {

    const circle = analyticsSvg("circle", {
      cx: point.x,
      cy: point.y,
      r: points.length > 40 ? 1.5 : 3,
      fill: color
    });

    const tooltip = analyticsSvg("title");

    tooltip.textContent =
      analyticsDate(points[index].date) +
      ": " +
      formatNumber(points[index].value);

    circle.appendChild(tooltip);

    svg.appendChild(circle);

    if (labelIndexes.has(index)) {

      analyticsSvgText(
        svg,
        point.x,
        bottom + 20,
        analyticsDate(points[index].date, true)
      );
    }
  });

  return svg;
}


// ДИНАМИКА ТОННАЖА

function analyticsVolumePoints() {

  const groups = new Map();

  AnalyticsModule.workouts.forEach(workout => {

    const day = analyticsDayKey(
      workout.finishedAt
    );

    if (!day) return;

    groups.set(
      day,
      (groups.get(day) || 0) +
        analyticsNumber(workout.volumeKg)
    );
  });

  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({
      date: date + "T12:00:00Z",
      value
    }));
}


// МЫШЕЧНЫЕ ГРУППЫ

function analyticsMuscleGroups() {

  const catalog = new Map(
    AnalyticsModule.exercises.map(
      e => [String(e.exercise_id), e]
    )
  );

  const groups = new Map();

  AnalyticsModule.details.forEach(workout => {

    workout.exercises.forEach(exercise => {

      const item = catalog.get(
        String(exercise.exerciseId)
      );

      const muscle =
        item?.muscle_group || "other";

      const name =
        AnalyticsMuscles[muscle] ||
        (muscle === "other" ? "Другое" : muscle);

      const working = exercise.sets.filter(
        set => set.type === "working"
      ).length;

      if (!working) return;

      groups.set(
        name,
        (groups.get(name) || 0) + working
      );
    });
  });

  const total = Array.from(groups.values())
    .reduce((sum, value) => sum + value, 0);

  return Array.from(groups.entries())
    .map(([name, value]) => ({
      name,
      value,
      percent: total ? value / total * 100 : 0
    }))
    .sort((a, b) => b.value - a.value);
}

function renderAnalyticsMuscles() {

  const card = analyticsCard(
    "Нагрузка по мышечным группам"
  );

  const groups = analyticsMuscleGroups();

  if (!groups.length) {

    card.appendChild(
      analyticsMessage("Нет рабочих подходов")
    );

    return card;
  }

  groups.forEach((group, index) => {

    const row = analyticsElement(
      "div",
      "analytics-bar-row"
    );

    const label = analyticsElement(
      "div",
      "analytics-bar-label"
    );

    label.append(
      analyticsElement("span", "", group.name),
      analyticsElement(
        "span",
        "",
        group.value + " подх. · " +
          Math.round(group.percent) + "%"
      )
    );

    const bar = analyticsElement(
      "div",
      "analytics-bar"
    );

    const fill = analyticsElement(
      "div",
      "analytics-bar-fill"
    );

    fill.style.width = group.percent + "%";

    fill.style.background =
      AnalyticsColors[index % AnalyticsColors.length];

    bar.appendChild(fill);

    row.append(label, bar);

    card.appendChild(row);
  });

  card.appendChild(
    analyticsElement(
      "div",
      "analytics-meta",
      "Распределение по количеству рабочих подходов"
    )
  );

  return card;
}


// ПРОГРЕСС УПРАЖНЕНИЙ

function analyticsPerformedExercises() {

  const map = new Map();

  AnalyticsModule.details.forEach(workout => {

    workout.exercises.forEach(exercise => {

      if (exercise.sets.some(
        set => set.type === "working"
      )) {

        map.set(
          String(exercise.exerciseId),
          exercise.name
        );
      }
    });
  });

  return Array.from(map.entries())
    .sort((a, b) => a[1].localeCompare(b[1], "ru"));
}

function analyticsExercisePoints(exerciseId) {

  const catalog = AnalyticsModule.exercises.find(
    e => String(e.exercise_id) === String(exerciseId)
  );

  const repsOnly = catalog?.tracking_type === "reps";

  const days = new Map();

  AnalyticsModule.details.forEach(workout => {

    const sets = workout.exercises
      .filter(e =>
        String(e.exerciseId) === String(exerciseId)
      )
      .flatMap(e => e.sets)
      .filter(s => s.type === "working");

    if (!sets.length) return;

    const value = Math.max(
      ...sets.map(set =>
        analyticsNumber(
          repsOnly ? set.reps : set.weight
        )
      )
    );

    const day = analyticsDayKey(workout.finishedAt);

    if (!day) return;

    days.set(
      day,
      Math.max(days.get(day) || 0, value)
    );
  });

  return {
    unit: repsOnly ? "повт." : "кг",
    points: Array.from(days.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, value]) => ({
        date: date + "T12:00:00Z",
        value
      }))
  };
}

function renderAnalyticsExerciseProgress() {

  const card = analyticsCard(
    "Прогресс упражнения"
  );

  const exercises = analyticsPerformedExercises();

  if (!exercises.length) {

    card.appendChild(
      analyticsMessage("Нет выполненных упражнений")
    );

    return card;
  }

  const select = analyticsElement(
    "select",
    "analytics-select"
  );

  exercises.forEach(([id, name]) => {

    const option = analyticsElement(
      "option",
      "",
      name
    );

    option.value = id;

    select.appendChild(option);
  });

  if (!exercises.some(
    ([id]) => id === AnalyticsModule.selectedExercise
  )) {

    AnalyticsModule.selectedExercise =
      exercises[0][0];
  }

  select.value = AnalyticsModule.selectedExercise;

  const chartContent = analyticsElement("div");

  function updateChart() {

    const result = analyticsExercisePoints(
      select.value
    );

    const points = result.points;

    chartContent.replaceChildren();
    const item = AnalyticsModule.exercises.find(e => String(e.exercise_id) === String(select.value));
    if (item) chartContent.appendChild(analyticsExerciseHeader(item));

    if (points.length) {

      const current = points[points.length - 1].value;

      const change = current - points[0].value;

      chartContent.appendChild(
        analyticsElement(
          "div",
          "analytics-value",
          formatNumber(current) + " " + result.unit
        )
      );

      if (points.length > 1) {

        chartContent.appendChild(
          analyticsElement(
            "div",
            change > 0
              ? "analytics-meta analytics-positive"
              : "analytics-meta",
            "Изменение за период: " +
              (change > 0 ? "+" : "") +
              formatNumber(change) +
              " " + result.unit
          )
        );
      }
    }

    chartContent.appendChild(
      createAnalyticsChart(points, "#34d399")
    );

    chartContent.appendChild(
      analyticsElement(
        "div",
        "analytics-meta",
        result.unit === "кг"
          ? "Максимальный рабочий вес за день"
          : "Максимум повторений за подход"
      )
    );
  }

  select.onchange = () => {

    AnalyticsModule.selectedExercise =
      select.value;

    updateChart();
  };

  card.append(select, chartContent);

  updateChart();

  return card;
}


// ГЛАВНЫЙ ЭКРАН АНАЛИТИКИ

function renderAnalytics() {

  const content = document.getElementById(
    "analytics-content"
  );

  const totals = AnalyticsModule.totals;

  content.replaceChildren();

  if (!totals || !totals.workouts) {

    content.appendChild(
      analyticsMessage(
        "За выбранный период тренировок пока нет"
      )
    );

    return;
  }

  const grid = analyticsElement(
    "div",
    "analytics-grid"
  );

  grid.append(
    analyticsStat(
      totals.workouts,
      "Тренировок"
    ),
    analyticsStat(
      formatNumber(totals.volumeKg),
      "Тоннаж, кг"
    ),
    analyticsStat(
      totals.workingSets,
      "Рабочих подходов"
    ),
    analyticsStat(
      totals.totalReps,
      "Повторений"
    ),
    analyticsStat(
      formatNumber(totals.durationMin / 60),
      "Часов тренировок"
    ),
    analyticsStat(
      formatNumber(
        totals.durationMin / totals.workouts
      ),
      "Среднее время, мин"
    )
  );

  content.appendChild(grid);

  const volume = analyticsCard(
    "Динамика тоннажа"
  );

  volume.appendChild(
    createAnalyticsChart(
      analyticsVolumePoints()
    )
  );

  volume.appendChild(
    analyticsElement(
      "div",
      "analytics-meta",
      "Суммарный тоннаж рабочих подходов за день"
    )
  );

  content.append(
    volume,
    renderAnalyticsMuscles(),
    renderAnalyticsExerciseProgress()
  );
}


// РАСЧЁТ 1RM

function analyticsEstimated1RM(weight, reps) {

  weight = Number(weight);
  reps = Number(reps);

  if (
    !Number.isFinite(weight) ||
    weight <= 0 ||
    !Number.isInteger(reps) ||
    reps < 1 ||
    reps > 12
  ) return null;

  if (reps === 1) return weight;

  return Math.round(
    weight * (1 + reps / 30) * 10
  ) / 10;
}


// ЛИЧНЫЕ РЕКОРДЫ

function calculateAnalyticsRecords(data) {

  const records = new Map();

  const catalog = new Map(
    data.exercises.map(
      e => [String(e.exercise_id), e]
    )
  );

  data.details.forEach(workout => {

    workout.exercises.forEach(exercise => {

      const id = String(exercise.exerciseId);

      const item = catalog.get(id);

      if (!records.has(id)) {

        records.set(id, {
          id,
          name: exercise.name,
          loadBasis: exercise.loadBasis,
          trackingType: item?.tracking_type,
          muscleGroup: item?.muscle_group,
          maxWeight: null,
          maxReps: null,
          max1RM: null
        });
      }

      const record = records.get(id);

      exercise.sets.forEach(set => {

        if (
          set.type !== "working" ||
          set.techniqueOk !== true
        ) return;

        const weight = analyticsNumber(set.weight);
        const reps = analyticsNumber(set.reps);

        if (reps < 1) return;

        const result = {
          weight,
          reps,
          date: workout.finishedAt
        };

        if (
          !record.maxReps ||
          reps > record.maxReps.reps
        ) {

          record.maxReps = result;
        }

        if (weight <= 0) return;

        if (
          !record.maxWeight ||
          weight > record.maxWeight.weight ||
          (
            weight === record.maxWeight.weight &&
            reps > record.maxWeight.reps
          )
        ) {

          record.maxWeight = result;
        }

        const estimated = analyticsEstimated1RM(
          weight,
          reps
        );

        if (
          estimated !== null &&
          (
            !record.max1RM ||
            estimated > record.max1RM.value
          )
        ) {

          record.max1RM = {
            ...result,
            value: estimated
          };
        }
      });
    });
  });

  return Array.from(records.values())
    .filter(record =>
      record.maxWeight || record.maxReps
    )
    .sort((a, b) =>
      a.name.localeCompare(b.name, "ru")
    );
}

async function openRecords(force = false) {

  setupAnalyticsScreens();

  showScreen("records");

  const content = document.getElementById(
    "analytics-records-content"
  );

  const pendingId = AnalyticsModule.requestId + 1;

  AnalyticsModule.records = [];

  document.getElementById(
    "analytics-record-search"
  ).disabled = true;

  try {

    // 0 — вся история тренировок.

    const data = await loadAnalyticsData(
      0,
      content,
      force
    );

    if (
      !data ||
      pendingId !== AnalyticsModule.requestId ||
      LifeOS.currentScreen !== "records"
    ) return;

    AnalyticsModule.records =
      calculateAnalyticsRecords(data);

    renderAnalyticsRecords();

  } catch (error) {

    if (pendingId === AnalyticsModule.requestId) {

      content.replaceChildren(
        analyticsMessage(error.message, true)
      );
    }

  } finally {

    if (pendingId === AnalyticsModule.requestId) {

      document.getElementById(
        "analytics-record-search"
      ).disabled = false;
    }
  }
}

function analyticsExerciseHeader(item, size = 72) {
  const row = analyticsElement("div", "analytics-exercise-header");
  const group = AnalyticsMuscles[item.muscleGroup || item.muscle_group] || item.muscleGroup || item.muscle_group || "";
  const data = { exercise_id: item.id || item.exercise_id, name: item.name, muscle_group: group };
  const icon = typeof createExerciseIcon === "function" ? createExerciseIcon(data, size) : analyticsElement("div", "analytics-icon-fallback", "🏋️");
  const info = analyticsElement("div", "analytics-exercise-info");
  info.appendChild(analyticsElement("div", "analytics-exercise-name", item.name));
  if (group) info.appendChild(analyticsElement("div", "analytics-meta", group));
  row.append(icon, info);
  return row;
}

function analyticsRecordRow(label, value) {

  const row = analyticsElement(
    "div",
    "analytics-record-row"
  );

  row.append(
    analyticsElement("span", "", label),
    analyticsElement("strong", "", value)
  );

  return row;
}

function renderAnalyticsRecords() {

  const content = document.getElementById(
    "analytics-records-content"
  );

  if (!content) return;

  content.replaceChildren();

  const query = AnalyticsModule.recordQuery
    .toLowerCase()
    .trim()
    .replace(/ё/g, "е");

  const records = AnalyticsModule.records.filter(
    record => record.name
      .toLowerCase()
      .replace(/ё/g, "е")
      .includes(query)
  );

  if (!records.length) {

    content.appendChild(
      analyticsMessage(
        query
          ? "Упражнения не найдены"
          : "Личных рекордов пока нет"
      )
    );

    return;
  }

  content.appendChild(
    analyticsElement(
      "div",
      "analytics-meta",
      "Упражнений с рекордами: " + records.length
    )
  );

  records.forEach(record => {

    const card = analyticsElement("div", "analytics-card analytics-record-card");
    card.appendChild(analyticsExerciseHeader(record));

    if (record.maxWeight) {

      card.appendChild(
        analyticsElement(
          "div",
          "analytics-record",
          formatNumber(record.maxWeight.weight) +
          " кг × " +
          record.maxWeight.reps
        )
      );

      card.appendChild(
        analyticsElement(
          "div",
          "analytics-meta",
          "Максимальный вес · " +
          analyticsDate(record.maxWeight.date)
        )
      );
    }

    if (record.max1RM) {

      card.appendChild(
        analyticsRecordRow(
          "Расчётный 1RM",
          formatNumber(record.max1RM.value) + " кг"
        )
      );

      card.appendChild(
        analyticsElement(
          "div",
          "analytics-meta",
          "Основан на подходе: " +
          formatNumber(record.max1RM.weight) +
          " кг × " +
          record.max1RM.reps +
          " · " +
          analyticsDate(record.max1RM.date)
        )
      );
    }

    if (record.maxReps) {

      card.appendChild(
        analyticsRecordRow(
          "Максимум повторений",
          record.maxReps.reps + " повт."
        )
      );

      card.appendChild(
        analyticsElement(
          "div",
          "analytics-meta",
          "Вес: " +
          formatNumber(record.maxReps.weight) +
          " кг · " +
          analyticsDate(record.maxReps.date)
        )
      );
    }

    if (record.loadBasis === "per_hand") {

      card.appendChild(
        analyticsElement(
          "div",
          "analytics-meta",
          "Вес указан на одну руку"
        )
      );
    }

    content.appendChild(card);
  });

  content.appendChild(
    analyticsMessage(
      "Учитываются только рабочие подходы " +
      "с хорошей техникой. 1RM — расчётная оценка."
    )
  );
}


// ОЧИСТКА КЕША

function invalidateAnalyticsCache() {

  AnalyticsModule.cache.clear();

  AnalyticsModule.requestId++;
}
