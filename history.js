
// LifeOS — History Module v2.0

const HistoryModule = {

  days: 0,

  items: [],

  totals: null,

  offset: 0,

  hasMore: false,

  busy: false,

  requestId: 0,

  detailRequestId: 0
};


function historyElement(tag, className, text) {

  const element = document.createElement(tag);

  if (className) element.className = className;

  if (text != null) element.textContent = text;

  return element;
}

function historyDate(value, options) {

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Дата неизвестна";
  }

  return date.toLocaleDateString("ru-RU", {
    timeZone: LifeOS.user?.timezone || "Europe/Moscow",
    ...options
  });
}

function historyDuration(minutes) {

  const value = Math.max(0, Number(minutes) || 0);

  const hours = Math.floor(value / 60);

  const rest = value % 60;

  return hours
    ? hours + " ч " + rest + " мин"
    : rest + " мин";
}

function historyRest(seconds) {

  if (seconds == null || seconds === "") {
    return "—";
  }

  const value = Math.max(0, Number(seconds) || 0);

  return Math.floor(value / 60) +
    ":" +
    String(value % 60).padStart(2, "0");
}


// СОЗДАНИЕ ЭКРАНОВ

function setupHistoryScreens() {

  if (document.getElementById("screen-history")) {
    return;
  }

  const container = document.querySelector(".container");

  const screen = historyElement(
    "section",
    "screen"
  );

  screen.id = "screen-history";

  screen.innerHTML = `
    <header class="page-header">

      <button class="back-button"
              onclick="goBack()">‹</button>

      <div>
        <div class="page-title">
          История тренировок
        </div>

        <div class="page-subtitle">
          LIFEOS TRAINING JOURNAL
        </div>
      </div>

    </header>

    <div class="history-filters"
         id="history-filters"></div>

    <div class="history-stats"
         id="history-stats"></div>

    <div class="history-list"
         id="history-list"></div>

    <button class="history-more"
            id="history-more"
            onclick="loadMoreHistory()"
            hidden>
      Загрузить ещё
    </button>
  `;

  const details = historyElement(
    "section",
    "screen"
  );

  details.id = "screen-history-details";

  details.innerHTML = `
    <header class="page-header">

      <button class="back-button"
              onclick="goBack()">‹</button>

      <div>
        <div class="page-title"
             id="history-detail-title">
          Тренировка
        </div>

        <div class="page-subtitle">
          WORKOUT DETAILS
        </div>
      </div>

    </header>

    <div class="history-details"
         id="history-detail-content"></div>
  `;

  container.append(screen, details);

  renderHistoryFilters();
}


// ФИЛЬТРЫ

function renderHistoryFilters() {

  const container = document.getElementById(
    "history-filters"
  );

  container.replaceChildren();

  [
    { days: 7, label: "7 дней" },
    { days: 30, label: "30 дней" },
    { days: 365, label: "Год" },
    { days: 0, label: "Всё время" }
  ].forEach(period => {

    const button = historyElement(
      "button",
      "history-filter",
      period.label
    );

    button.classList.toggle(
      "active",
      HistoryModule.days === period.days
    );

    button.onclick = () => {

      HistoryModule.days = period.days;

      renderHistoryFilters();

      loadHistory(true);
    };

    container.appendChild(button);
  });
}


// ОТКРЫТИЕ ИСТОРИИ

async function openHistory() {

  setupHistoryScreens();

  showScreen("history");

  await loadHistory(true);
}


// ЗАГРУЗКА ДАННЫХ

async function loadHistory(reset = true) {

  if (!reset && HistoryModule.busy) return;

  const requestId = ++HistoryModule.requestId;

  const list = document.getElementById(
    "history-list"
  );

  const more = document.getElementById(
    "history-more"
  );

  HistoryModule.busy = true;

  more.disabled = true;

  if (reset) {

    HistoryModule.items = [];
    HistoryModule.offset = 0;
    HistoryModule.hasMore = false;
    HistoryModule.totals = null;

    document.getElementById("history-stats")
      .replaceChildren();

    list.replaceChildren(
      historyElement(
        "div",
        "history-message",
        "Загрузка тренировок..."
      )
    );

    more.hidden = true;
  }

  try {

    const result = await api(
      "getTrainingHistory",
      {
        days: HistoryModule.days,
        offset: HistoryModule.offset,
        limit: 20
      }
    );

    if (requestId !== HistoryModule.requestId) {
      return;
    }

    HistoryModule.items.push(...result.items);

    HistoryModule.totals = result.totals;

    HistoryModule.offset = result.nextOffset;

    HistoryModule.hasMore = result.hasMore;

    renderHistoryStats();

    renderHistoryList();

  } catch (error) {

    if (requestId !== HistoryModule.requestId) {
      return;
    }

    if (reset) {

      list.replaceChildren(
        historyElement(
          "div",
          "history-message history-error",
          error.message
        )
      );

      const retry = historyElement(
        "button",
        "history-more",
        "Повторить"
      );

      retry.onclick = () => loadHistory(true);

      list.appendChild(retry);

    } else {

      alert(error.message);
    }

  } finally {

    if (requestId === HistoryModule.requestId) {

      HistoryModule.busy = false;

      more.disabled = false;

      more.hidden = !HistoryModule.hasMore;
    }
  }
}

function loadMoreHistory() {

  if (HistoryModule.hasMore) {
    loadHistory(false);
  }
}


// СТАТИСТИКА

function historyStat(value, label) {

  const card = historyElement(
    "div",
    "history-stat"
  );

  card.append(

    historyElement(
      "div",
      "history-stat-value",
      value
    ),

    historyElement(
      "div",
      "history-stat-label",
      label
    )
  );

  return card;
}

function renderHistoryStats() {

  const totals = HistoryModule.totals;

  if (!totals) return;

  const container = document.getElementById(
    "history-stats"
  );

  container.replaceChildren(

    historyStat(
      formatNumber(totals.workouts),
      "Тренировок"
    ),

    historyStat(
      formatNumber(totals.volumeKg) + " кг",
      "Общий тоннаж"
    ),

    historyStat(
      formatNumber(totals.workingSets),
      "Рабочих подходов"
    ),

    historyStat(
      historyDuration(totals.durationMin),
      "Время тренировок"
    )
  );
}


// СПИСОК ТРЕНИРОВОК

function renderHistoryList() {

  const list = document.getElementById(
    "history-list"
  );

  list.replaceChildren();

  if (!HistoryModule.items.length) {

    list.appendChild(
      historyElement(
        "div",
        "history-message",
        "За выбранный период тренировок пока нет."
      )
    );

    return;
  }

  let previousMonth = "";

  HistoryModule.items.forEach(workout => {

    const month = historyDate(
      workout.finishedAt,
      { month: "long", year: "numeric" }
    );

    if (month !== previousMonth) {

      list.appendChild(
        historyElement(
          "div",
          "history-month",
          month
        )
      );

      previousMonth = month;
    }

    const card = historyElement(
      "button",
      "history-card"
    );

    card.appendChild(
      historyElement(
        "div",
        "history-date",
        historyDate(workout.finishedAt, {
          day: "numeric",
          month: "long",
          weekday: "short"
        })
      )
    );

    const title = historyElement(
      "div",
      "history-title-row"
    );

    title.append(

      historyElement(
        "div",
        "history-title",
        workout.name
      ),

      historyElement(
        "span",
        "history-arrow",
        "›"
      )
    );

    card.appendChild(title);

    if (workout.programName) {

      card.appendChild(
        historyElement(
          "div",
          "history-meta",
          workout.programName
        )
      );
    }

    const stats = historyElement(
      "div",
      "history-card-stats"
    );

    [
      historyDuration(workout.durationMin),
      formatNumber(workout.volumeKg) + " кг",
      workout.workingSets + " раб. подх."
    ].forEach(text => {

      stats.appendChild(
        historyElement("span", "", text)
      );
    });

    card.appendChild(stats);

    card.onclick = () => {

      hapticFeedback();

      openHistoryDetails(workout.workoutId);
    };

    list.appendChild(card);
  });
}


// КАРТОЧКА ТРЕНИРОВКИ

async function openHistoryDetails(workoutId) {

  const requestId = ++HistoryModule.detailRequestId;

  const content = document.getElementById(
    "history-detail-content"
  );

  setText("history-detail-title", "Тренировка");

  content.replaceChildren(
    historyElement(
      "div",
      "history-message",
      "Загрузка результатов..."
    )
  );

  showScreen("history-details");

  try {

    const result = await api(
      "getTrainingHistoryDetails",
      { workoutId }
    );

    if (requestId !== HistoryModule.detailRequestId) {
      return;
    }

    renderHistoryDetails(result);

  } catch (error) {

    if (requestId !== HistoryModule.detailRequestId) {
      return;
    }

    content.replaceChildren(
      historyElement(
        "div",
        "history-message history-error",
        error.message
      )
    );

    const retry = historyElement(
      "button",
      "history-more",
      "Повторить"
    );

    retry.onclick = () =>
      openHistoryDetails(workoutId);

    content.appendChild(retry);
  }
}

function renderHistoryDetails(workout) {

  const content = document.getElementById(
    "history-detail-content"
  );

  content.replaceChildren();

  setText(
    "history-detail-title",
    workout.name
  );

  const summary = historyElement(
    "div",
    "history-card"
  );

  summary.append(

    historyElement(
      "div",
      "history-date",
      historyDate(workout.finishedAt, {
        day: "numeric",
        month: "long",
        year: "numeric"
      })
    ),

    historyElement(
      "div",
      "history-title",
      workout.programName || workout.name
    )
  );

  const stats = historyElement(
    "div",
    "history-stats"
  );

  stats.style.marginTop = "16px";
  stats.style.marginBottom = "0";

  stats.append(

    historyStat(
      historyDuration(workout.durationMin),
      "Продолжительность"
    ),

    historyStat(
      formatNumber(workout.volumeKg) + " кг",
      "Тоннаж"
    ),

    historyStat(
      workout.workingSets,
      "Рабочих подходов"
    ),

    historyStat(
      workout.totalReps,
      "Повторений"
    ),

    historyStat(
      workout.exerciseCount,
      "Упражнений"
    ),

    historyStat(
      historyRest(workout.averageRestSec),
      "Средний отдых"
    )
  );

  summary.appendChild(stats);

  if (workout.notes) {

    summary.appendChild(
      historyElement(
        "div",
        "history-notes",
        workout.notes
      )
    );
  }

  content.appendChild(summary);

  workout.exercises.forEach(exercise => {

    content.appendChild(
      renderHistoryExercise(exercise)
    );
  });
}


// РЕЗУЛЬТАТЫ УПРАЖНЕНИЙ

function renderHistoryExercise(exercise) {

  const card = historyElement(
    "div",
    "history-card"
  );

  const heading = historyElement("div", "history-exercise-heading");
  Object.assign(heading.style, {display:"flex", alignItems:"center", gap:"12px"});
  const cached = (Array.isArray(LifeOS.exercises) ? LifeOS.exercises : []).find(item => String(item.exercise_id) === String(exercise.exerciseId));
  const item = {...cached, exercise_id: exercise.exerciseId, name: exercise.name};
  let visual;
  if (typeof exerciseVisual === "function") visual = exerciseVisual(item, 72);
  else if (typeof createExerciseIcon === "function") visual = createExerciseIcon(item, 72);
  else {
    visual = historyElement("div", "exercise-icon", "🏋️");
    Object.assign(visual.style, {width:"72px",height:"72px",flexShrink:"0",display:"grid",placeItems:"center",background:"var(--ui-soft, #202020)",borderRadius:"12px",fontSize:"28px"});
  }
  const info = historyElement("div", "history-exercise-info");
  info.style.minWidth = "0";
  const working = exercise.sets.filter(set => set.type === "working");
  const warmup = exercise.sets.filter(set => set.type === "warmup");
  const good = working.filter(set => set.techniqueOk === true || String(set.techniqueOk).toLowerCase() === "true").length;
  info.append(
    historyElement("div", "history-title", exercise.name),
    historyElement("div", "history-exercise-volume", "Тоннаж: " + formatNumber(exercise.volumeKg) + " кг"),
    historyElement("div", "history-meta", "Рабочие: " + working.length + " · Разминка: " + warmup.length)
  );
  heading.append(visual, info);
  card.appendChild(heading);
  if (working.length) {
    const quality = historyElement("div", "history-meta", "Хорошая техника: " + good + " / " + working.length);
    card.appendChild(quality);
    const bar = historyElement("div", "history-quality-bar");
    Object.assign(bar.style, {display:"flex",gap:"3px",marginTop:"8px"});
    working.forEach(set => {
      const segment = historyElement("span", "");
      const ok = set.techniqueOk === true || String(set.techniqueOk).toLowerCase() === "true";
      Object.assign(segment.style,{flex:"1",height:"6px",borderRadius:"4px",background:ok?"#22c55e":"#fbbf24"});
      bar.appendChild(segment);
    });
    card.appendChild(bar);
  }

  if (exercise.loadBasis === "per_hand") {

    card.appendChild(
      historyElement(
        "div",
        "history-meta",
        "Вес указан на одну руку"
      )
    );
  }

  const wrap = historyElement(
    "div",
    "history-table-wrap"
  );

  const table = historyElement(
    "table",
    "history-table"
  );

  const head = document.createElement("thead");

  const header = document.createElement("tr");

  [
    "№",
    "Кг",
    "Повт.",
    "RIR",
    "Отдых",
    "Техника"
  ].forEach(text => {

    header.appendChild(
      historyElement("th", "", text)
    );
  });

  head.appendChild(header);

  const body = document.createElement("tbody");

  exercise.sets.forEach(set => {

    const row = document.createElement("tr");

    const warmup = set.type === "warmup";
    const techniqueOk = set.techniqueOk === true || String(set.techniqueOk).toLowerCase() === "true";

    if (warmup) {
      row.className = "history-warmup";
    }

    [
      warmup ? "Р" + set.number : set.number,
      formatNumber(set.weight),
      set.reps,
      set.rir == null ? "—" : set.rir,
      historyRest(set.actualRestSec)
    ].forEach(value => {

      row.appendChild(
        historyElement("td", "", value)
      );
    });

    row.appendChild(
      historyElement(
        "td",
        techniqueOk
          ? "history-technique-good"
          : "history-technique-bad",
        techniqueOk ? "✓" : "!"
      )
    );

    body.appendChild(row);
  });

  table.append(head, body);

  wrap.appendChild(table);

  card.appendChild(wrap);

  card.appendChild(
    historyElement(
      "div",
      "history-meta",
      "Р — разминка · RIR — повторения в запасе"
    )
  );

  exercise.sets.forEach(set => {

    if (!set.notes) return;

    card.appendChild(
      historyElement(
        "div",
        "history-notes",
        "Подход " + set.number + ": " + set.notes
      )
    );
  });

  return card;
}
