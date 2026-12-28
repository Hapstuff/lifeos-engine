
// ========================================
// LifeOS Training — Programs v2.1
// ========================================

const ProgramModule = {
  currentProgramId: null,
  currentDayId: null,
  details: null,
  exercises: [],
  selectedExercise: null,
  busy: false
};


// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ

function pElement(tag, className, text) {

  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined) {
    element.textContent = text;
  }

  return element;
}

function pExerciseHeader(item, size = 72) {
  const header = pElement("div", "program-exercise-header");
  const name = item.exercise_name || item.name || item.exercise_id;
  const group = typeof exerciseLabel === "function"
    ? exerciseLabel(item.muscle_group) : item.muscle_group;
  const normalized = { ...item, name, muscle_group: group };
  const icon = typeof createExerciseIcon === "function"
    ? createExerciseIcon(normalized, size)
    : pElement("div", "exercise-icon", "🏋️");
  const info = pElement("div", "program-exercise-info");
  info.appendChild(pElement("div", "program-exercise-name", name));
  if (item.muscle_group) {
    info.appendChild(pElement("div", "program-meta", group));
  }
  header.append(icon, info);
  return header;
}

function pButton(text, callback, primary = false) {

  const button = pElement(
    "button",
    primary ? "program-primary" : "program-secondary",
    text
  );

  button.type = "button";
  button.onclick = callback;

  return button;
}

function pContent(id) {
  return document.getElementById(id);
}

function pMessage(id, message) {

  const content = pContent(id);

  content.replaceChildren(
    pElement("div", "program-empty", message)
  );
}

function pScreen(id, title, contentId) {

  const screen = pElement("section", "screen");

  screen.id = "screen-" + id;

  const header = pElement("header", "page-header");

  const back = pElement("button", "back-button", "‹");

  back.onclick = goBack;

  const heading = pElement("div", "page-title", title);

  heading.id = id + "-title";

  header.append(back, heading);

  const content = pElement("div", "program-list");

  content.id = contentId;

  screen.append(header, content);

  document.querySelector("main.container")
    .appendChild(screen);
}


// СОЗДАНИЕ ЭКРАНОВ

function setupProgramScreens() {

  if (!document.getElementById("program-ui-v2-style")) {
    const style = document.createElement("style");
    style.id = "program-ui-v2-style";
    style.textContent = `
      .program-exercise-header { display:flex; align-items:center; gap:12px; min-width:0; }
      .program-exercise-info { flex:1; min-width:0; overflow-wrap:anywhere; }
      .program-exercise-header .program-meta { margin-top:4px; }
      .program-choice { color:var(--text,#f8fafc); width:100%; }
      .program-exercise { padding:14px 0; }
      .program-field[hidden] { display:none !important; }
      .program-status .program-exercise-header { margin-top:8px; }
      .program-choice .program-exercise-name { text-align:left; }
    `;
    document.head.appendChild(style);
  }
  if (pContent("screen-programs")) return;

  pScreen(
    "programs",
    "Мои программы",
    "program-list-content"
  );

  pScreen(
    "program-details",
    "Программа",
    "program-details-content"
  );

  pScreen(
    "program-form",
    "Новая программа",
    "program-form-content"
  );

  pScreen(
    "program-add-exercise",
    "Добавить упражнение",
    "program-add-content"
  );
}


// СПИСОК ПРОГРАММ

async function openPrograms() {

  setupProgramScreens();

  showScreen("programs");

  await renderProgramList();
}

async function renderProgramList() {

  pMessage(
    "program-list-content",
    "Загрузка программ..."
  );

  try {

    const programs = await api("getPrograms");

    LifeOS.programs = programs;

    const content = pContent("program-list-content");

    content.replaceChildren();

    content.appendChild(
      pButton(
        "+ Создать программу",
        openCreateProgram,
        true
      )
    );

    if (!programs.length) {

      content.appendChild(
        pElement(
          "div",
          "program-empty",
          "У тебя пока нет программ. Создай первую!"
        )
      );

      return;
    }

    programs.forEach(program => {

      const card = pElement("div", "program-card");

      card.append(
        pElement(
          "div",
          "program-title",
          program.name
        ),
        pElement(
          "div",
          "program-meta",
          "Активная программа"
        ),
        pButton(
          "Открыть программу ›",
          () => openProgramDetails(program.program_id)
        )
      );

      content.appendChild(card);
    });

  } catch (error) {

    pMessage("program-list-content", error.message);

    pContent("program-list-content").appendChild(
      pButton("Повторить", renderProgramList)
    );
  }
}


// СОЗДАНИЕ ПРОГРАММЫ

function openCreateProgram() {

  openProgramNameForm(
    "Новая программа",
    "Название программы",
    "Например: Upper / Lower",
    async name => {

      await api("createProgram", { name });

      await renderProgramList();
    }
  );
}


// ПРОСМОТР ПРОГРАММЫ

async function openProgramDetails(programId) {

  ProgramModule.currentProgramId = programId;

  showScreen("program-details");

  await renderProgramDetails(programId);
}

async function renderProgramDetails(programId) {

  pMessage(
    "program-details-content",
    "Загрузка программы..."
  );

  try {

    const details = await api("getProgram", {
      programId
    });

    if (ProgramModule.currentProgramId !== programId) {
      return;
    }

    ProgramModule.details = details;

    setText(
      "program-details-title",
      details.program.name
    );

    const content = pContent(
      "program-details-content"
    );

    content.replaceChildren();

    content.appendChild(
      pButton(
        "+ Добавить тренировочный день",
        openCreateProgramDay,
        true
      )
    );

    content.append(pButton("Переименовать программу", () => openProgramNameForm("Переименование", "Название", "", async name => {await api("renameProgram", {programId,name}); await renderProgramDetails(programId); await renderProgramList();}, details.program.name)), pButton("Архивировать программу", async () => {if (!confirm("Скрыть программу? История сохранится.")) return; await pEditAction("archiveProgram", {programId}, async () => {goBack(); await renderProgramList();});}));
    if (!details.days.length) {

      content.appendChild(
        pElement(
          "div",
          "program-empty",
          "Добавь первый тренировочный день"
        )
      );
    }

    details.days.forEach(day => {

      const card = pElement("div", "program-card");

      card.appendChild(
        pElement(
          "div",
          "program-title",
          "День " + day.day_order + " · " + day.name
        )
      );

      card.appendChild(pButton("Переименовать день", () => openProgramNameForm("Редактирование дня", "Название", "", async name => {await api("renameProgramDay", {dayId:day.day_id,name}); await renderProgramDetails(programId);}, day.name)));
      const exercises = day.exercises || [];

      card.appendChild(
        pElement(
          "div",
          "program-meta",
          "Упражнений: " + exercises.length
        )
      );

      exercises.forEach((exercise,index) => {

        const row = pElement(
          "div",
          "program-exercise"
        );

        row.appendChild(pExerciseHeader(exercise));

        const tags = pElement("div", "program-tags");

        const values = [
          exercise.target_sets + " подхода",
          exercise.rep_min + "–" +
            exercise.rep_max + " повт.",
          exercise.tracking_type === "reps"
            ? "Свой вес"
            : exercise.target_weight_kg + " кг",
          "Отдых " + exercise.planned_rest_sec + " с"
        ];

        values.forEach(value => {

          tags.appendChild(
            pElement("span", "program-tag", value)
          );
        });

        row.appendChild(tags);

        const controls = pElement("div", "program-grid");
        controls.appendChild(pButton("Изменить", () => pEditExercise(day,exercise)));
        for (const delta of [-1,1]) {
          const button = pButton(delta === -1 ? "↑ Выше" : "↓ Ниже", () => pEditAction("moveProgramExercise", {dayId:day.day_id,planExerciseId:exercise.plan_exercise_id,delta}, () => renderProgramDetails(programId)));
          button.disabled = !exercises[index+delta]; controls.appendChild(button);
        }
        controls.appendChild(pButton("Удалить", () => {if(confirm("Удалить упражнение из плана? История сохранится.")) return pEditAction("deleteProgramExercise", {dayId:day.day_id,planExerciseId:exercise.plan_exercise_id}, () => renderProgramDetails(programId));}));
        row.appendChild(controls);
        card.appendChild(row);
      });

      card.appendChild(
        pButton(
          "+ Добавить упражнение",
          () => openAddProgramExercise(day.day_id)
        )
      );

      card.appendChild(pButton("Удалить день", () => {if(confirm("Удалить тренировочный день? История сохранится.")) return pEditAction("deleteProgramDay", {dayId:day.day_id}, () => renderProgramDetails(programId));}));
      content.appendChild(card);
    });

  } catch (error) {

    pMessage(
      "program-details-content",
      error.message
    );

    pContent("program-details-content").appendChild(
      pButton(
        "Повторить",
        () => renderProgramDetails(programId)
      )
    );
  }
}


// СОЗДАНИЕ ТРЕНИРОВОЧНОГО ДНЯ

function openCreateProgramDay() {

  const programId = ProgramModule.currentProgramId;

  openProgramNameForm(
    "Новый тренировочный день",
    "Название дня",
    "Например: Грудь и трицепс",
    async name => {

      await api("createProgramDay", {
        programId,
        name
      });

      await renderProgramDetails(programId);
    }
  );
}


// УНИВЕРСАЛЬНАЯ ФОРМА НАЗВАНИЯ

function openProgramNameForm(
  title,
  label,
  placeholder,
  callback, initialValue = ""
) {

  setText("program-form-title", title);

  const content = pContent("program-form-content");

  content.replaceChildren();

  const form = pElement("form", "program-form");

  const field = pElement("div", "program-field");

  field.appendChild(
    pElement("label", "", label)
  );

  const input = pElement("input", "program-input");

  input.type = "text";
  input.required = true;
  input.maxLength = 100;
  input.placeholder = placeholder;
  input.value = initialValue;

  field.appendChild(input);

  const submit = pElement(
    "button",
    "program-primary",
    "Сохранить"
  );

  submit.type = "submit";

  const errorBox = pElement("div", "program-error");

  form.append(field, submit, errorBox);

  form.onsubmit = async event => {

    event.preventDefault();

    if (ProgramModule.busy) return;

    const name = input.value.trim();

    if (!name) {
      errorBox.textContent = "Введите название";
      return;
    }

    ProgramModule.busy = true;
    submit.disabled = true;
    submit.textContent = "Сохранение...";
    errorBox.textContent = "";

    try {

      await callback(name);

      if (LifeOS.currentScreen === "program-form") {
        goBack();
      }

    } catch (error) {

      errorBox.textContent = error.message;

    } finally {

      ProgramModule.busy = false;
      submit.disabled = false;
      submit.textContent = "Сохранить";
    }
  };

  content.appendChild(form);

  showScreen("program-form");
}


// ДОБАВЛЕНИЕ УПРАЖНЕНИЯ

async function openAddProgramExercise(dayId) {

  ProgramModule.currentDayId = dayId;
  ProgramModule.selectedExercise = null;

  showScreen("program-add-exercise");

  pMessage(
    "program-add-content",
    "Загрузка упражнений..."
  );

  try {

    const exercises = await api("getExercises");

    if (ProgramModule.currentDayId !== dayId) return;

    ProgramModule.exercises = exercises.filter(
      exercise =>
        ["weight_reps", "reps"].includes(
          exercise.tracking_type
        )
    );

    renderAddExerciseForm(dayId);

  } catch (error) {

    pMessage("program-add-content", error.message);

    pContent("program-add-content").appendChild(
      pButton(
        "Повторить",
        () => openAddProgramExercise(dayId)
      )
    );
  }
}


// ЧИСЛОВОЕ ПОЛЕ

function pNumberField(
  label,
  value,
  min,
  max,
  step = 1
) {

  const field = pElement("div", "program-field");

  field.appendChild(
    pElement("label", "", label)
  );

  const input = pElement("input", "program-input");

  input.type = "number";
  input.value = value;
  input.min = min;
  input.max = max;
  input.step = step;
  input.required = true;

  field.appendChild(input);

  return { field, input };
}


// ФОРМА ПАРАМЕТРОВ УПРАЖНЕНИЯ

function renderAddExerciseForm(dayId) {

  const programId = ProgramModule.currentProgramId;

  const content = pContent("program-add-content");

  content.replaceChildren();

  const form = pElement("form", "program-form");

  const search = pElement("input", "program-input");

  search.type = "search";
  search.placeholder = "Найти упражнение...";

  const picker = pElement("div", "program-picker");

  const selected = pElement(
    "div",
    "program-status",
    "Выбери упражнение"
  );

  const grid = pElement("div", "program-grid");

  const sets = pNumberField(
    "Подходы", 3, 1, 20
  );

  const repMin = pNumberField(
    "Повторения от", 8, 1, 100
  );

  const repMax = pNumberField(
    "Повторения до", 12, 1, 100
  );

  const weight = pNumberField(
    "Вес, кг", 0, 0, 1000, 0.1
  );

  const rest = pNumberField(
    "Отдых, сек", 120, 0, 3600
  );

  const weightStep = pNumberField(
    "Шаг веса, кг", 2.5, 0.1, 100, 0.1
  );

  grid.append(
    sets.field,
    repMin.field,
    repMax.field,
    weight.field,
    rest.field,
    weightStep.field
  );

  const errorBox = pElement("div", "program-error");

  const submit = pElement(
    "button",
    "program-primary",
    "Добавить упражнение"
  );

  submit.type = "submit";

  function renderPicker() {

    const query = search.value
      .trim()
      .toLowerCase()
      .replace(/ё/g, "е");

    picker.replaceChildren();

    const items = ProgramModule.exercises.filter(
      item => String(item.name)
        .toLowerCase()
        .replace(/ё/g, "е")
        .includes(query)
    );

    if (!items.length) {

      picker.appendChild(
        pElement(
          "div",
          "program-empty",
          "Ничего не найдено"
        )
      );
    }

    items.forEach(item => {

      const button = pElement(
        "button",
        "program-choice"
      );
      button.appendChild(pExerciseHeader(item, 48));

      button.type = "button";

      if (
        ProgramModule.selectedExercise?.exercise_id
          === item.exercise_id
      ) {
        button.classList.add("selected");
      }

      button.onclick = () => {

        ProgramModule.selectedExercise = item;

        selected.replaceChildren(
          pElement("div", "program-meta", "Выбрано:"),
          pExerciseHeader(item, 72)
        );

        rest.input.value =
          LifeOS.restSettings?.defaultRestSec ?? (
          item.default_rest_sec === "" ||
          item.default_rest_sec == null
            ? 120
            : item.default_rest_sec);

        const bodyweight =
          item.tracking_type === "reps";

        weight.field.hidden = bodyweight;
        weightStep.field.hidden = bodyweight;

        weight.input.disabled = bodyweight;
        weightStep.input.disabled = bodyweight;

        weight.input.value = 0;

        renderPicker();
      };

      picker.appendChild(button);
    });
  }

  search.oninput = renderPicker;

  form.onsubmit = async event => {

    event.preventDefault();

    if (ProgramModule.busy) return;

    const exercise = ProgramModule.selectedExercise;

    if (!exercise) {

      errorBox.textContent = "Выбери упражнение";

      return;
    }

    if (
      Number(repMin.input.value) >
      Number(repMax.input.value)
    ) {

      errorBox.textContent =
        "Проверь диапазон повторений";

      return;
    }

    ProgramModule.busy = true;
    submit.disabled = true;
    submit.textContent = "Сохранение...";
    errorBox.textContent = "";

    try {

      await api("addExerciseToDay", {

        dayId: dayId,

        exerciseId: exercise.exercise_id,

        options: {

          sets: Number(sets.input.value),

          repMin: Number(repMin.input.value),

          repMax: Number(repMax.input.value),

          weight: Number(weight.input.value),

          rest: Number(rest.input.value),

          weightStep: Number(weightStep.input.value)

        }
      });

      await renderProgramDetails(programId);

      if (
        LifeOS.currentScreen === "program-add-exercise"
      ) {
        goBack();
      }

    } catch (error) {

      errorBox.textContent = error.message;

    } finally {

      ProgramModule.busy = false;
      submit.disabled = false;
      submit.textContent = "Добавить упражнение";
    }
  };

  form.append(
    search,
    selected,
    picker,
    grid,
    submit,
    errorBox
  );

  content.appendChild(form);

  renderPicker();
}
async function pEditAction(action,data,refresh) {
  if (ProgramModule.busy) return;
  ProgramModule.busy = true;
  try { await api(action,data); await refresh(); }
  catch(error) { alert(error.message); }
  finally { ProgramModule.busy = false; }
}
function pEditExercise(day,e) {
  const programId = ProgramModule.currentProgramId;
  setText("program-form-title","Редактирование упражнения");
  const content = pContent("program-form-content");
  const form = pElement("form","program-form");
  const grid = pElement("div","program-grid");
  const fields = {sets:pNumberField("Подходы",e.target_sets,1,20),repMin:pNumberField("Повторения от",e.rep_min,1,100),repMax:pNumberField("Повторения до",e.rep_max,1,100),weight:pNumberField("Вес, кг",e.target_weight_kg,0,1000,0.1),rest:pNumberField("Отдых, сек",e.planned_rest_sec,0,3600),weightStep:pNumberField("Шаг веса, кг",e.weight_step_kg ?? 2.5,0.1,100,0.1)};
  Object.values(fields).forEach(f=>grid.appendChild(f.field));
  if(e.tracking_type === "reps") for(const key of ["weight","weightStep"]) {fields[key].field.hidden=true;fields[key].input.disabled=true;}
  const submit=pElement("button","program-primary","Сохранить"); submit.type="submit";
  const errorBox=pElement("div","program-error");
  form.append(pExerciseHeader(e),grid,submit,errorBox); content.replaceChildren(form);
  form.onsubmit=async event=>{event.preventDefault();if(ProgramModule.busy)return;ProgramModule.busy=true;submit.disabled=true;errorBox.textContent="";try{const options=Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,Number(f.input.value)]));await api("editProgramExercise",{dayId:day.day_id,planExerciseId:e.plan_exercise_id,options});await renderProgramDetails(programId);if(LifeOS.currentScreen==="program-form")goBack();}catch(error){errorBox.textContent=error.message;}finally{ProgramModule.busy=false;submit.disabled=false;}};
  showScreen("program-form");
}
