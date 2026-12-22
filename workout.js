
// LifeOS Training — Workout v2.0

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

    if (!programs.length) {

      content.appendChild(
        wElement(
          "div",
          "workout-empty",
          "Сначала создай тренировочную программу"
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

function renderActiveWorkout() {

  const state = WorkoutModule.state;

  if (!state) return;

  const content = wContent(
    "workout-active-content"
  );

  content.replaceChildren();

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

  header.append(
    wElement(
      "div",
      "workout-title",
      state.day.name
    ),

    wElement(
      "div",
      "workout-meta",
      "Рабочих подходов: " +
      working + " / " + planned
    ),

    wProgress(completed, planned)
  );

  content.appendChild(header);

  state.exercises.forEach((exercise, index) => {

    const done = wWorkingSets(
      exercise.plan_exercise_id
    ).length;

    const target = Number(exercise.target_sets);

    const card = wElement("div", "workout-card");

    if (done >= target) {
      card.classList.add("completed");
    }

    if (done > 0 && done < target) card.style.borderColor = "#818cf8";

    const weight =
      exercise.tracking_type === "reps"
        ? "Свой вес"
        : exercise.target_weight_kg + " кг";

    card.append(
      wExerciseHeader(exercise, 72,
        (done >= target ? "✓ " : "") + (index + 1) + ". " + exercise.exercise_name),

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

    content.appendChild(card);
  });

  const finish = wButton(
    "Завершить тренировку",
    completeWorkout,
    "finish"
  );

  finish.disabled = working === 0;

  content.appendChild(finish);
}


// ПОЛЯ ВВОДА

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

  WorkoutModule.selectedExerciseId = planExerciseId;

  renderWorkoutExercise(planExerciseId);

  showScreen("workout-exercise");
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
    exercise.exercise_name
  );

  const plan = wElement("div", "workout-card");

  const illustration = wExerciseHeader(exercise, 112);
  plan.append(
    illustration,
    wElement("div", "workout-title", "План"),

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

      errorBox.textContent =
        error.message +
        ". Перед повторной записью обнови тренировку.";

      submit.textContent = "Записать подход";

      // Не повторяем запрос автоматически:
      // запись могла сохраниться на сервере.

    } finally {

      WorkoutModule.busy = false;
    }
  };

  content.appendChild(form);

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

    const result = await api("finishWorkout", {

      workoutId:
        WorkoutModule.state.workout.workout_id,

      notes: ""
    });

    workoutSummaryExercises = WorkoutModule.state.exercises.map(exercise => ({
      ...exercise,
      completedSets: wWorkingSets(exercise.plan_exercise_id).length
    })).filter(exercise => exercise.completedSets > 0);

    LifeOS.activeWorkout = null;

    WorkoutModule.state = null;

    renderWorkoutSummary(result);

    LifeOS.navigation = ["home", "training"];

    showScreen("workout-summary", false);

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

  const grid = wElement("div", "workout-grid");

  const stats = [
    ["Время, мин", result.durationMin],
    ["Всего подходов", result.totalSets],
    ["Рабочих подходов", result.workingSets],
    ["Тоннаж, кг", result.volumeKg]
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

  if (workoutSummaryExercises.length) {
    const list = wElement("div", "workout-card");
    list.appendChild(wElement("div", "workout-title", "Выполненные упражнения"));
    workoutSummaryExercises.forEach(exercise => {
      const row = wExerciseHeader(exercise, 56, null,
        "Рабочие подходы: " + exercise.completedSets + " / " + exercise.target_sets);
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
      }
    )
  );
}
