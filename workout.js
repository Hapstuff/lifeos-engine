// LifeOS Training — Workout v2.5

const WorkoutModule = {
  state: null,
  busy: false,
  selectedExerciseId: null
};


// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ

function wElement(tag, className, text) {

  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined) {
    element.textContent = text;
  }

  return element;
}

function wExerciseHeader(exercise, size = 72, title = null, subtitle = null) {
  const name = exercise.exercise_name || exercise.name || exercise.exercise_id;
  const group = typeof exerciseLabel === "function"
    ? exerciseLabel(exercise.muscle_group || exercise.muscleGroup)
    : (exercise.muscle_group || "");
  const row = wElement("div", "workout-icon-row");
  Object.assign(row.style, {display:"flex", alignItems:"center", gap:"12px", marginBottom:"8px"});
  if (typeof createExerciseIcon === "function") {
    row.appendChild(createExerciseIcon({...exercise, name, muscle_group:group}, size));
  }
  const info = wElement("div", "");
  Object.assign(info.style, {flex:"1", minWidth:"0"});
  info.appendChild(wElement("div", "workout-title", title || name));
  if (subtitle || group) info.appendChild(wElement("div", "workout-meta", subtitle || group));
  row.appendChild(info);
  return row;
}

function wSetSegments(done, target) {
  const row = wElement("div", "workout-set-segments");
  Object.assign(row.style, {display:"flex", gap:"4px", marginTop:"12px"});
  const count = Math.max(0, Math.min(20, Math.floor(Number(target) || 0)));
  for (let i = 0; i < count; i++) {
    const segment = wElement("span", "");
    Object.assign(segment.style, {flex:"1", height:"6px", borderRadius:"4px", background:i < done ? "#22c55e" : "#475569"});
    row.appendChild(segment);
  }
  row.setAttribute("aria-hidden", "true");
  return row;
}

let workoutSummaryExercises = [];

function wContent(id) {
  return document.getElementById(id);
}

function wButton(text, callback, type = "primary") {

  const button = wElement(
    "button",
    "workout-" + type,
    text
  );

  button.type = "button";
  button.onclick = callback;

  return button;
}

function wMessage(id, message) {

  wContent(id).replaceChildren(
    wElement("div", "workout-empty", message)
  );
}

function wScreen(id, title, contentId) {

  const screen = wElement("section", "screen");

  screen.id = "screen-" + id;

  const header = wElement("header", "page-header");

  const back = wElement("button", "back-button", "‹");

  back.onclick = goBack;

  const heading = wElement(
    "div",
    "page-title",
    title
  );

  heading.id = id + "-title";

  header.append(back, heading);

  const content = wElement("div", "workout-list");

  content.id = contentId;

  screen.append(header, content);

  document.querySelector("main.container")
    .appendChild(screen);
}


// СОЗДАНИЕ ЭКРАНОВ

function setupWorkoutScreens() {

  if (wContent("screen-workout-select")) return;

  wScreen(
    "workout-select",
    "Начать тренировку",
    "workout-select-content"
  );

  wScreen(
    "workout-active",
    "Активная тренировка",
    "workout-active-content"
  );

  wScreen(
    "workout-exercise",
    "Упражнение",
    "workout-exercise-content"
  );

  wScreen(
    "workout-summary",
    "Результаты",
    "workout-summary-content"
  );
}


// ВЫБОР ТРЕНИРОВКИ

async function openWorkoutModule() {

  setupWorkoutScreens();

  showScreen("workout-select");

  wMessage(
    "workout-select-content",
    "Загрузка..."
  );

  try {

    const active = await api("getActiveWorkout");

    if (LifeOS.currentScreen !== "workout-select") {
      return;
    }

    if (active && active.workout_id) {

      await resumeWorkout(active.workout_id);

      return;
    }

    const programs = await api("getPrograms");

    const content = wContent(
      "workout-select-content"
    );

    content.replaceChildren();

    content.appendChild(wButton("＋ Свободная тренировка", beginFreeWorkout));

    if (!programs.length) {

      content.appendChild(
        wElement(
          "div",
          "workout-empty",
          "Нет программ. Можно начать свободную тренировку."
        )
      );

      return;
    }

    programs.forEach(program => {

      const card = wElement("div", "workout-card");

      card.append(
        wElement(
          "div",
          "workout-title",
          program.name
        ),

        wButton(
          "Выбрать тренировочный день",
          () => selectWorkoutProgram(program.program_id)
        )
      );

      content.appendChild(card);
    });

  } catch (error) {

    wMessage("workout-select-content", error.message);

    wContent("workout-select-content").appendChild(
      wButton("Повторить", openWorkoutModule)
    );
  }
}

async function selectWorkoutProgram(programId) {

  if (WorkoutModule.busy) return;

  WorkoutModule.busy = true;

  wMessage(
    "workout-select-content",
    "Загрузка программы..."
  );

  try {

    const details = await api("getProgram", {
      programId
    });

    const content = wContent(
      "workout-select-content"
    );

    content.replaceChildren();

    content.appendChild(
      wElement(
        "div",
        "workout-title",
        details.program.name
      )
    );

    details.days.forEach(day => {

      const card = wElement("div", "workout-card");

      const exercises = day.exercises || [];

      card.append(
        wElement(
          "div",
          "workout-title",
          day.name
        ),

        wElement(
          "div",
          "workout-meta",
          "Упражнений: " + exercises.length
        )
      );

      exercises.forEach(exercise => {

        card.appendChild(
          wExerciseHeader(exercise, 48, null,
            exercise.target_sets + " × " + exercise.rep_min + "–" + exercise.rep_max)
        );
      });

      const button = wButton(
        "Начать тренировку",
        () => beginWorkout(day.day_id)
      );

      button.disabled = !exercises.length;

      card.appendChild(button);

      content.appendChild(card);
    });

    if (!details.days.length) {

      content.appendChild(
        wElement(
          "div",
          "workout-empty",
          "В программе нет тренировочных дней"
        )
      );
    }

    content.appendChild(
      wButton(
        "Выбрать другую программу",
        openWorkoutModule,
        "secondary"
      )
    );

  } catch (error) {

    wMessage("workout-select-content", error.message);

    wContent("workout-select-content").appendChild(
      wButton("Назад к программам", openWorkoutModule)
    );

  } finally {

    WorkoutModule.busy = false;
  }
}


// НАЧАЛО И ВОССТАНОВЛЕНИЕ

async function beginWorkout(dayId) {

  if (WorkoutModule.busy) return;

  WorkoutModule.busy = true;

  try {

    WorkoutModule.state = await api(
      "startWorkout",
      { dayId }
    );

    LifeOS.activeWorkout =
      WorkoutModule.state.workout;

    renderActiveWorkout();

    if (LifeOS.currentScreen === "workout-select") {
      showScreen("workout-active");
    }

    hapticFeedback();

  } catch (error) {

    alert(
      error.message +
      ". Открой раздел тренировки повторно."
    );

  } finally {

    WorkoutModule.busy = false;
  }
}

async function resumeWorkout(workoutId) {

  WorkoutModule.state = await api(
    "getWorkoutState",
    { workoutId }
  );

  LifeOS.activeWorkout =
    WorkoutModule.state.workout;

  renderActiveWorkout();

  if (LifeOS.currentScreen === "workout-select") {
    showScreen("workout-active");
  }
}


// ПОДХОДЫ И ПРОГРЕСС

function wExerciseSets(planExerciseId) {

  return WorkoutModule.state.sets.filter(
    set =>
      String(set.plan_exercise_id) ===
      String(planExerciseId)
  );
}

function wWorkingSets(planExerciseId) {

  return wExerciseSets(planExerciseId)
    .filter(set => set.set_type === "working");
}

function wProgress(value, target) {

  const progress = wElement(
    "div",
    "workout-progress"
  );

  const fill = wElement(
    "div",
    "workout-progress-fill"
  );

  fill.style.width =
    Math.min(
      100,
      value / Math.max(1, target) * 100
    ) + "%";

  if (value >= target) {
    fill.classList.add("completed");
  }

  progress.appendChild(fill);

  return progress;
}


// ЭКРАН АКТИВНОЙ ТРЕНИРОВКИ

let wElapsedInterval = null;
function wStopElapsed() {
  clearInterval(wElapsedInterval);
  wElapsedInterval = null;
}
function wElapsedText(start, now = Date.now()) {
  const timestamp = new Date(start).getTime();
  if (!start || !Number.isFinite(timestamp)) return "—";
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  const pad = n => String(n).padStart(2, "0");
  return (seconds >= 3600 ? pad(Math.floor(seconds / 3600)) + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}
function wStartElapsed() {
  wStopElapsed();
  const tick = () => {
    const state = WorkoutModule.state;
    if (!state || state.workout.status !== "active") { wStopElapsed(); return; }
    document.querySelectorAll(".workout-elapsed").forEach(el => {
      el.textContent = wElapsedText(state.workout.started_at);
    });
  };
  tick();
  wElapsedInterval = setInterval(tick, 1000);
}
function wNextIncomplete() {
  if (WorkoutModule.state?.mode === "free") return null;
  return WorkoutModule.state?.exercises.find(e =>
    wWorkingSets(e.plan_exercise_id).length < Number(e.target_sets));
}
function wMetric(label, value, elapsed = false) {
  const card = wElement("div", "workout-stat");
  card.append(wElement("div", "workout-stat-value" + (elapsed ? " workout-elapsed" : ""), value),
    wElement("div", "workout-stat-label", label));
  return card;
}

function renderActiveWorkout() {

  const state = WorkoutModule.state;

  if (!state) return;

  const content = wContent(
    "workout-active-content"
  );

  content.replaceChildren();

  if (state.mode === "free") { renderFreeActive(content,state); return; }
  const header = wElement("div", "workout-card");

  const planned = state.exercises.reduce(
    (sum, exercise) =>
      sum + Number(exercise.target_sets || 0),
    0
  );

  const working = state.sets.filter(
    set => set.set_type === "working"
  ).length;

  const completed = state.exercises.reduce(
    (sum, exercise) =>
      sum + Math.min(
        Number(exercise.target_sets),
        wWorkingSets(exercise.plan_exercise_id).length
      ),
    0
  );

  const next = wNextIncomplete();
  const percent = planned > 0 ? Math.min(100, Math.round(completed / planned * 100)) : 0;
  const metrics = wElement("div", "workout-grid");
  metrics.style.gridTemplateColumns = "repeat(3,minmax(0,1fr))";
  metrics.style.marginTop = "12px";
  metrics.append(wMetric("Время", wElapsedText(state.workout.started_at), true),
    wMetric("По плану", completed + "/" + planned), wMetric("Прогресс", percent + "%"));
  header.append(wElement("div", "workout-title", state.day.name), metrics,
    wElement("div", "workout-meta", "Рабочих подходов всего: " + working),
    wProgress(completed, planned));
  if (next) header.appendChild(wButton("Продолжить · " + (next.exercise_name || next.name),
    () => openWorkoutExercise(next.plan_exercise_id)));
  else header.appendChild(wElement("div", "workout-meta", planned ? "Все упражнения по плану выполнены" : "Добавь первое упражнение"));
  if (state.mode === "free") header.appendChild(wButton("＋ Добавить упражнение", openFreePicker));
  content.appendChild(header);
  wStartElapsed();

  state.exercises.forEach((exercise, index) => {

    const done = wWorkingSets(
      exercise.plan_exercise_id
    ).length;

    const target = Number(exercise.target_sets);

    const card = wElement("div", "workout-card");

    if (done >= target) {
      card.classList.add("completed");
    }

    if (next && next.plan_exercise_id === exercise.plan_exercise_id) {
      card.style.borderColor = "#818cf8";
      card.appendChild(wElement("div", "workout-meta", "Следующее упражнение"));
    }

    const weight =
      exercise.tracking_type === "reps"
        ? "Свой вес"
        : exercise.target_weight_kg + " кг";

    card.append(
      wExerciseHeader(exercise, 72,
        (done >= target ? "✓ " : "") + (index + 1) + ". " + (exercise.exercise_name || exercise.name)),

      wElement(
        "div",
        "workout-meta",
        target + " × " +
        exercise.rep_min + "–" +
        exercise.rep_max + " · " + weight
      ),

      wElement(
        "div",
        "workout-meta",
        (done >= target ? "Выполнено" : done > 0 ? "В процессе" : "Ожидает") + ": " + done + " / " + target
      ),

      wSetSegments(done, target),

      wButton(
        done >= target
          ? "Просмотреть подходы"
          : "Выполнить упражнение",
        () => openWorkoutExercise(
          exercise.plan_exercise_id
        )
      )
    );

    if (state.mode === "free" && !wExerciseSets(exercise.plan_exercise_id).length) card.appendChild(wButton("Удалить упражнение", () => removeFreePlan(exercise.plan_exercise_id), "secondary"));
    content.appendChild(card);
  });

  if (state.mode === "free" && !state.sets.length) content.appendChild(wButton("Отменить тренировку", cancelFreeSession, "secondary"));
  const finish = wButton(
    "Завершить тренировку",
    completeWorkout,
    "finish"
  );

  finish.disabled = working === 0;

  content.appendChild(finish);
}


// ПОЛЯ ВВОДА

function wQuickNumber(field, delta) {
  const input = field.input;
  const row = wElement("div", "");
  Object.assign(row.style, {display:"flex",alignItems:"center",gap:"6px"});
  function adjust(direction) {
    if (WorkoutModule.busy || input.disabled) return;
    const value = input.value === "" ? Number(input.min) : Number(input.value);
    input.value = Math.min(Number(input.max), Math.max(Number(input.min),
      Math.round((value + direction * delta) * 100) / 100));
  }
  const minus = wButton("−", () => adjust(-1), "secondary");
  const plus = wButton("+", () => adjust(1), "secondary");
  for (const button of [minus, plus]) Object.assign(button.style, {width:"36px",flexShrink:"0",padding:"10px 0",marginTop:"0"});
  input.style.textAlign = "center";
  input.style.padding = "12px 4px";
  row.append(minus,input,plus);
  field.field.appendChild(row);
}
function wQuickRir(field) {
  const row = wElement("div", "");
  Object.assign(row.style,{display:"flex",gap:"4px",flexWrap:"wrap",marginTop:"8px"});
  const buttons = [];
  const sync = () => buttons.forEach((b,i) => {
    const selected = field.input.value !== "" && Number(field.input.value) === i;
    b.setAttribute("aria-pressed", String(selected));
    b.style.background = selected ? "#4f46e5" : "#1e293b";
  });
  for(let i=0;i<=5;i++) {
    const b=wButton(String(i),()=>{if(!WorkoutModule.busy){field.input.value=i;sync();}},"secondary");
    Object.assign(b.style,{flex:"1",width:"auto",minWidth:"30px",padding:"9px 4px",marginTop:"0"});
    buttons.push(b);row.appendChild(b);
  }
  field.input.addEventListener("input",sync);field.field.appendChild(row);sync();
}
function wNumberField(label, value, min, max, step = 1) {

  const field = wElement("div", "workout-field");

  field.appendChild(
    wElement("label", "workout-label", label)
  );

  const input = wElement("input", "workout-input");

  input.type = "number";
  input.value = value;
  input.min = min;
  input.max = max;
  input.step = step;
  input.required = true;

  field.appendChild(input);

  return { field, input };
}


// ТАБЛИЦА ВЫПОЛНЕННЫХ ПОДХОДОВ

function wSetTable(sets) {

  const table = wElement(
    "table",
    "workout-set-table"
  );

  const head = document.createElement("thead");
  const header = document.createElement("tr");

  ["№", "Тип", "Кг", "Повт.", "RIR", "Техника"]
    .forEach(text => {
      header.appendChild(
        wElement("th", "", text)
      );
    });

  head.appendChild(header);

  const body = document.createElement("tbody");

  sets.forEach((set, index) => {

    const row = document.createElement("tr");

    row.className =
      set.set_type === "working"
        ? "workout-set-working"
        : "workout-set-warmup";

    const technique =
      set.technique_ok === true ||
      String(set.technique_ok).toLowerCase() === "true";

    const values = [
      index + 1,
      set.set_type === "working" ? "Раб." : "Разм.",
      set.weight_kg,
      set.reps,
      set.rir === "" || set.rir == null
        ? "—"
        : set.rir,
      technique ? "✓" : "—"
    ];

    values.forEach(value => {

      row.appendChild(
        wElement("td", "", value)
      );
    });

    body.appendChild(row);
  });

  table.append(head, body);

  return table;
}


// ЭКРАН УПРАЖНЕНИЯ

function openWorkoutExercise(planExerciseId) {

  if (WorkoutModule.busy || !WorkoutModule.state) return;
  WorkoutModule.selectedExerciseId = planExerciseId;

  renderWorkoutExercise(planExerciseId);

  if (LifeOS.currentScreen !== "workout-exercise") showScreen("workout-exercise");
}

function renderWorkoutExercise(planExerciseId) {

  const state = WorkoutModule.state;

  const exercise = state.exercises.find(
    item =>
      String(item.plan_exercise_id) ===
      String(planExerciseId)
  );

  if (!exercise) return;

  const sets = wExerciseSets(planExerciseId);

  const working = wWorkingSets(planExerciseId);

  const last = working[working.length - 1];

  const content = wContent(
    "workout-exercise-content"
  );

  content.replaceChildren();

  setText(
    "workout-exercise-title",
    exercise.exercise_name || exercise.name
  );

  const plan = wElement("div", "workout-card");

  const illustration = wExerciseHeader(exercise, 112);
  const target = Number(exercise.target_sets);
  if (state.mode === "free") {
    plan.append(illustration,wElement("div","workout-meta","Рабочих подходов: " + working.length),wElement("div","workout-meta","Отдых: " + exercise.planned_rest_sec + " сек"));
  } else {
  const recommendation = wElement("div", "workout-grid");
  recommendation.style.marginTop = "12px";
  recommendation.append(wMetric(state.mode === "free" ? "Выбранный вес" : "Вес по плану", exercise.tracking_type === "reps" ? "Свой вес" : formatNumber(exercise.target_weight_kg) + " кг"), wMetric("Повторения", exercise.rep_min + "–" + exercise.rep_max));
  plan.append(
    illustration,
    wElement("div", "workout-title", state.mode === "free" ? "Выбранная нагрузка" : "Рекомендованная нагрузка"),
    recommendation,
    wElement("div", "workout-meta", working.length >= target ? "План выполнен · можно записать дополнительный подход" : "Рабочий подход " + (working.length + 1) + " из " + target),

    wElement(
      "div",
      "workout-meta",
      exercise.target_sets + " × " +
      exercise.rep_min + "–" +
      exercise.rep_max + " повторений"
    ),

    wElement(
      "div",
      "workout-meta",
      exercise.tracking_type === "reps"
        ? "Собственный вес"
        : "Рабочий вес: " +
          exercise.target_weight_kg + " кг"
    ),

    wElement(
      "div",
      "workout-meta",
      "Отдых: " + exercise.planned_rest_sec + " сек"
    ),

    wProgress(
      working.length,
      Number(exercise.target_sets)
    )
  );

  }
  const index = state.exercises.indexOf(exercise);
  plan.appendChild(wElement("div", "workout-meta", "Упражнение " + (index + 1) + " / " + state.exercises.length));
  if (state.mode !== "free") plan.appendChild(wSetSegments(working.length, Number(exercise.target_sets)));
  plan.appendChild(wElement("div", "workout-meta workout-elapsed", wElapsedText(state.workout.started_at)));
  const nav = wElement("div", "workout-grid");
  const prev = wButton("‹ Предыдущее", () => openWorkoutExercise(state.exercises[index - 1].plan_exercise_id), "secondary");
  const nextButton = wButton("Следующее ›", () => openWorkoutExercise(state.exercises[index + 1].plan_exercise_id), "secondary");
  prev.disabled = index === 0;
  nextButton.disabled = index === state.exercises.length - 1;
  nav.append(prev, nextButton);
  plan.appendChild(nav);
  content.appendChild(plan);

  const history = wElement("div", "workout-card");

  history.appendChild(
    wElement(
      "div",
      "workout-title",
      "Выполненные подходы"
    )
  );

  if (sets.length) {

    history.appendChild(wSetTable(sets));

  } else {

    history.appendChild(
      wElement(
        "div",
        "workout-meta",
        "Подходов пока нет"
      )
    );
  }

  content.appendChild(history);

  const form = wElement("form", "workout-card");

  form.appendChild(
    wElement(
      "div",
      "workout-title",
      "Новый подход"
    )
  );

  const typeField = wElement(
    "div",
    "workout-field"
  );

  typeField.style.marginTop = "16px";

  typeField.appendChild(
    wElement("label", "workout-label", "Тип подхода")
  );

  const type = wElement("select", "workout-input");

  [
    ["working", "Рабочий"],
    ["warmup", "Разминочный"]
  ].forEach(([value, text]) => {

    const option = wElement("option", "", text);

    option.value = value;

    type.appendChild(option);
  });

  typeField.appendChild(type);

  const grid = wElement("div", "workout-grid");

  const weight = wNumberField(
    "Вес, кг",
    last?.weight_kg ?? exercise.target_weight_kg ?? 0,
    0,
    1000,
    0.1
  );

  const reps = wNumberField(
    "Повторения",
    last?.reps ?? exercise.rep_min,
    1,
    300
  );

  const rir = wNumberField(
    "RIR — запас повторений",
    2,
    0,
    20
  );

  rir.input.required = false;
  weight.input.step = "any";
  wQuickNumber(weight, 0.5);
  wQuickNumber(reps, 1);
  wQuickRir(rir);

  if (exercise.tracking_type === "reps") {

    weight.field.hidden = true;
    weight.input.disabled = true;
    weight.input.value = 0;
  }

  grid.append(
    weight.field,
    reps.field,
    rir.field
  );
  rir.field.style.gridColumn = "1 / -1";
  if (exercise.tracking_type === "reps") reps.field.style.gridColumn = "1 / -1";

  const check = wElement("label", "workout-check");

  const technique = document.createElement("input");

  technique.type = "checkbox";
  technique.checked = false;

  check.append(
    technique,
    document.createTextNode(
      "Подход выполнен с хорошей техникой"
    )
  );

  const notes = wElement(
    "textarea",
    "workout-input"
  );

  notes.placeholder = "Комментарий (необязательно)";
  notes.maxLength = 500;
  notes.rows = 2;

  const submit = wElement(
    "button",
    "workout-primary",
    "✓ Записать подход"
  );

  submit.type = "submit";

  const errorBox = wElement("div", "workout-error");
  errorBox.setAttribute("role", "status");

  form.append(
    typeField,
    grid,
    check,
    notes,
    submit,
    errorBox
  );

  form.onsubmit = async event => {

    event.preventDefault();

    if (WorkoutModule.busy) return;

    WorkoutModule.busy = true;

    submit.disabled = true;
    submit.textContent = "Сохранение...";
    errorBox.textContent = "";
    let requiresRefresh = false;

    try {

      WorkoutModule.state = await api("logSet", {

        workoutId: state.workout.workout_id,

        planExerciseId,

        options: {

          type: type.value,

          weight: Number(weight.input.value),

          reps: Number(reps.input.value),

          rir: rir.input.value === ""
            ? ""
            : Number(rir.input.value),

          techniqueOk: technique.checked,

          notes: notes.value
        }
      });

      renderActiveWorkout();

      renderWorkoutExercise(planExerciseId);

      hapticFeedback();

    } catch (error) {

      errorBox.textContent = error.message;
      if (backend && (!error.status || error.status >= 500)) {
        requiresRefresh = true;
        try {
          const current = await api("getWorkoutState", { workoutId: state.workout.workout_id });
          const knownSets = new Set(state.sets.map(set => set.set_id));
          if (current.sets.some(set => !knownSets.has(set.set_id) &&
            String(set.plan_exercise_id) === String(planExerciseId))) {
            WorkoutModule.state = current;
            renderActiveWorkout();
            renderWorkoutExercise(planExerciseId);
            return;
          }
        } catch {
          // Keep the manual refresh available when the write could not be confirmed.
        }
      }
      if (!backend || requiresRefresh) {
        requiresRefresh = true;
        errorBox.textContent = error.message + ". Проверь список через «Обновить подходы» перед повтором.";
      }

    } finally {

      WorkoutModule.busy = false;
      submit.disabled = requiresRefresh;
      submit.textContent = "✓ Записать подход";
    }
  };

  content.appendChild(form);
  const nextIncomplete = wNextIncomplete();
  if (working.length >= Number(exercise.target_sets) && nextIncomplete && nextIncomplete.plan_exercise_id !== planExerciseId) {
    content.appendChild(wButton("Перейти к незавершённому упражнению", () => openWorkoutExercise(nextIncomplete.plan_exercise_id)));
  }

  content.appendChild(
    wButton(
      "Обновить подходы",
      async () => {

        if (WorkoutModule.busy) return;

        WorkoutModule.busy = true;

        try {

          WorkoutModule.state = await api(
            "getWorkoutState",
            {
              workoutId: state.workout.workout_id
            }
          );

          renderActiveWorkout();

          renderWorkoutExercise(planExerciseId);

        } catch (error) {

          alert(error.message);

        } finally {

          WorkoutModule.busy = false;
        }
      },
      "secondary"
    )
  );

  content.appendChild(
    wButton(
      "К списку упражнений",
      goBack,
      "secondary"
    )
  );
}


// ЗАВЕРШЕНИЕ ТРЕНИРОВКИ

async function completeWorkout() {

  if (WorkoutModule.busy) return;

  const confirmed = window.confirm(
    "Завершить тренировку? " +
    "Все записанные подходы будут сохранены."
  );

  if (!confirmed) return;

  WorkoutModule.busy = true;

  try {

    const workoutId = WorkoutModule.state.workout.workout_id;
    const result = await api("finishWorkout", {

      workoutId,

      notes: ""
    });

    const free = WorkoutModule.state.mode === "free";
    workoutSummaryExercises = WorkoutModule.state.exercises.map(exercise => ({
      ...exercise,
      free,
      completedSets: wWorkingSets(exercise.plan_exercise_id).length
    })).filter(exercise => exercise.completedSets > 0);

    LifeOS.activeWorkout = null;

    WorkoutModule.state = null;
    wStopElapsed();

    renderWorkoutSummary(result);

    LifeOS.navigation = ["home", "training"];

    showScreen("workout-summary", false);
    if (backend) {
      const progress = document.getElementById("workout-journey");
      loadJourneyCard(progress, renderWorkoutReceipt, { workoutId });
    }

    try {

      await loadProfile();

      renderTrainingStats();

    } catch (error) {
      console.error("Profile refresh failed");
    }

  } catch (error) {

    alert(
      error.message +
      ". Открой тренировочный центр повторно."
    );

  } finally {

    WorkoutModule.busy = false;
  }
}


// ИТОГОВАЯ СТАТИСТИКА

function renderWorkoutReceipt(card, { receipt }) {
  card.replaceChildren();
  if (!receipt) {
    card.append(wButton("Начисления в журнале опыта", () => openXPJournal(), "secondary"));
    return;
  }
  card.append(wElement("div", "workout-title", "Опыт за тренировку"));
  const xp = wElement("div", "workout-stat-value", "+" + formatNumber(receipt.xp) + " XP");
  xp.style.color = "var(--ui-gold-text, #fbbf24)";
  card.append(xp);
  if (receipt.levelAfter > receipt.levelBefore) {
    card.append(wElement("div", "workout-meta", "Новый уровень: " + receipt.levelAfter));
  }
  const balance = receipt.balance;
  if (balance) {
    card.append(
      wElement("div", "workout-meta", "До уровня " + (balance.level + 1) + " · " +
        formatNumber(balance.requiredXP - balance.currentXP) + " XP"),
      wProgress(balance.currentXP, balance.requiredXP)
    );
  }
  const noteworthy = receipt.rewards.filter(event => event.type === "quest" || event.type === "achievement");
  const training = receipt.xp - noteworthy.reduce((sum, event) => sum + event.xp, 0);
  card.append(wElement("div", "workout-meta", "Тренировка и подходы: +" + training + " XP"));
  for (const skill of receipt.skills ?? []) {
    const level = skill.levelAfter > skill.levelBefore ? " · уровень " + skill.levelAfter : "";
    card.append(wElement("div", "workout-meta", skill.name + " · +" + skill.xp + " Skill XP" + level));
  }
  for (const event of noteworthy) {
    card.append(wElement("div", "workout-meta",
      (event.type === "quest" ? "Квест: " : "Достижение: ") + event.name + " · +" + event.xp + " XP"));
  }
  if (receipt.xpComplete === false) card.append(wElement("div", "workout-meta", "Часть наград ожидает синхронизации"));
  if (receipt.recoveredXP > 0) card.append(wElement("div", "workout-meta", "Восстановлено отдельно: " + receipt.recoveredXP + " XP"));
}

function renderWorkoutSummary(result) {

  const content = wContent(
    "workout-summary-content"
  );

  content.replaceChildren();

  content.appendChild(
    wElement(
      "div",
      "workout-success",
      "✓ Тренировка завершена"
    )
  );

  const summary = result.summary;
  if (backend || Array.isArray(summary?.rewards)) {
    const card = wElement("div", "workout-card");
    card.id = "workout-journey";
    renderWorkoutReceipt(card, { receipt: Array.isArray(summary?.rewards) ? summary : null });
    content.append(card);
  } else {
    content.append(wButton("Начисления в журнале опыта", () => openXPJournal(), "secondary"));
  }
  const grid = wElement("div", "workout-grid");

  const stats = [
    ["Время, мин", summary?.durationMin ?? result.durationMin],
    ["Всего подходов", summary?.totalSets ?? result.totalSets],
    ["Рабочих подходов", summary?.workingSets ?? result.workingSets],
    ["Тоннаж, кг", summary?.volumeKg ?? result.volumeKg],
    ["Повторений", summary?.totalReps]
  ];

  stats.forEach(([label, value]) => {

    const card = wElement("div", "workout-stat");

    card.append(
      wElement(
        "div",
        "workout-stat-value",
        formatNumber(value)
      ),

      wElement(
        "div",
        "workout-stat-label",
        label
      )
    );

    grid.appendChild(card);
  });

  content.appendChild(grid);

  if (Array.isArray(summary?.records)) {
    const card = wElement("div","workout-card");
    card.append(wElement("div","workout-title","Личные рекорды"));
    if (!summary.records.length) card.append(wElement("div","workout-meta","Новых рекордов нет"));
    summary.records.forEach(r=>{
      card.append(wElement("div","workout-meta",r.name));
      const line=wElement("div","workout-title",formatNumber(r.previous)+" → "+formatNumber(r.value)+(r.type==="weight"?" кг":" повт."));
      line.style.color="#fbbf24";card.append(line);
    });
    content.append(card);
  }
  if (workoutSummaryExercises.length) {
    const list = wElement("div", "workout-card");
    list.appendChild(wElement("div", "workout-title", "Выполненные упражнения"));
    workoutSummaryExercises.forEach(exercise => {
      const row = wExerciseHeader(exercise, 56, null,
        "Рабочие подходы: " + exercise.completedSets + (exercise.free ? "" : " / " + exercise.target_sets));
      row.style.marginTop = "12px";
      list.appendChild(row);
    });
    content.appendChild(list);
  }

  content.appendChild(
    wButton(
      "В тренировочный центр",
      () => {

        LifeOS.navigation = ["home"];

        showScreen("training", false);

        renderTrainingStats();
        if (typeof refreshTrainingDashboard === "function") refreshTrainingDashboard();
      }
    )
  );
}

// Free workout UI
async function beginFreeWorkout() {
  if (WorkoutModule.busy) return;
  WorkoutModule.busy = true;
  try {
    WorkoutModule.state = await api("startFreeWorkout");
    LifeOS.activeWorkout = WorkoutModule.state.workout;
    renderActiveWorkout();
    showScreen("workout-active");
  } catch(e) { alert(e.message + ". Открой тренировки повторно."); }
  finally { WorkoutModule.busy = false; }
}
async function openFreePicker() {
  if (WorkoutModule.busy || WorkoutModule.state?.mode !== "free") return;
  WorkoutModule.busy = true;
  const content = wContent("workout-active-content");
  try {
    const items = await api("getExercises", {query:""});
    const existing = new Set(WorkoutModule.state.exercises.map(e=>e.exercise_id));
    const available = items.filter(e=>["weight_reps","reps"].includes(e.tracking_type) && !existing.has(e.exercise_id));
    content.replaceChildren();
    content.append(wElement("div","workout-title","Добавить упражнение"), wButton("Назад к тренировке",renderActiveWorkout,"secondary"));
    const search = wElement("input","workout-input"); search.placeholder="Поиск упражнения"; search.type="search";
    const list = wElement("div","workout-list");
    const normalize = v=>String(v||"").toLowerCase().replace(/ё/g,"е").trim();
    const draw = ()=>{
      list.replaceChildren();
      const matches=available.filter(e=>normalize([e.name,e.muscle_group,typeof exerciseLabel === "function" ? exerciseLabel(e.muscle_group):""].join(" ")).includes(normalize(search.value)));
      if(!matches.length) list.appendChild(wElement("div","workout-empty","Нет подходящих упражнений"));
      matches.forEach(e=>{const b=wButton("",()=>renderFreeOptions(e),"secondary"); b.style.textAlign="left"; b.appendChild(wExerciseHeader(e,48)); list.appendChild(b);});
    };
    search.oninput=draw; content.append(search,list); draw();
  } catch(e) { alert(e.message); renderActiveWorkout(); }
  finally { WorkoutModule.busy=false; }
}
async function renderFreeOptions(exercise) {
  if(WorkoutModule.busy) return;
  WorkoutModule.busy=true;
  try {
    const data = { workoutId: WorkoutModule.state.workout.workout_id, exerciseId: exercise.exercise_id };
    if (LifeOS.restSettings) data.options = { rest: LifeOS.restSettings.defaultRestSec };
    WorkoutModule.state = await api("addFreeExercise", data);
    renderActiveWorkout();
  } catch(e){alert(e.message);}
  finally{WorkoutModule.busy=false;}
}
async function removeFreePlan(planExerciseId) {
  if(WorkoutModule.busy || !confirm("Удалить упражнение?"))return;
  WorkoutModule.busy=true;
  try{WorkoutModule.state=await api("removeFreeExercise",{workoutId:WorkoutModule.state.workout.workout_id,planExerciseId});renderActiveWorkout();}
  catch(e){alert(e.message);}
  finally{WorkoutModule.busy=false;}
}
async function cancelFreeSession() {
  if(WorkoutModule.busy || !confirm("Отменить тренировку? Разминочные подходы не попадут в историю и XP не начислится."))return;
  WorkoutModule.busy=true;
  try{await api("cancelFreeWorkout",{workoutId:WorkoutModule.state.workout.workout_id});WorkoutModule.state=null;LifeOS.activeWorkout=null;wStopElapsed();LifeOS.navigation=["home"];showScreen("training",false);refreshTrainingDashboard();}
  catch(e){alert(e.message);}
  finally{WorkoutModule.busy=false;}
}

function renderFreeActive(content,state) {
  const working=state.sets.filter(s=>s.set_type==="working").length;
  const header=wElement("div","workout-card");
  const metrics=wElement("div","workout-grid");
  metrics.style.gridTemplateColumns="repeat(3,minmax(0,1fr))";
  metrics.append(wMetric("Время",wElapsedText(state.workout.started_at),true),wMetric("Упражнения",state.exercises.length),wMetric("Рабочие",working));
  header.append(wElement("div","workout-title","Свободная тренировка"),metrics,wButton("＋ Добавить упражнение",openFreePicker));
  content.append(header);
  state.exercises.forEach(e=>{
    const sets=wExerciseSets(e.plan_exercise_id);
    const card=wElement("div","workout-card");
    card.append(wExerciseHeader(e,72),wElement("div","workout-meta","Рабочих подходов: "+wWorkingSets(e.plan_exercise_id).length+" · Всего: "+sets.length),wButton("Записать подход",()=>openWorkoutExercise(e.plan_exercise_id)));
    if(!sets.length)card.append(wButton("Удалить упражнение",()=>removeFreePlan(e.plan_exercise_id),"secondary"));
    content.append(card);
  });
  if(!working)content.append(wButton("Отменить тренировку",cancelFreeSession,"secondary"));
  const finish=wButton("Завершить тренировку",completeWorkout,"finish");finish.disabled=!working;content.append(finish);wStartElapsed();
}
