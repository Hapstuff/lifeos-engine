
// ========================================
// LifeOS Training — Exercises v2.0
// ========================================

const ExerciseModule = {

  loaded: false,
  items: [],
  query: "",
  muscle: "",
  equipment: ""

};


const EXERCISE_LABELS = {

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
  full_body: "Всё тело",

  barbell: "Штанга",
  dumbbell: "Гантели",
  dumbbells: "Гантели",
  machine: "Тренажёр",
  cable: "Блочный тренажёр",
  bodyweight: "Собственный вес",
  body_weight: "Собственный вес",
  kettlebell: "Гиря",
  resistance_band: "Резинка",
  pullup_bar: "Турник",
  none: "Без оборудования",

  weight_reps: "Вес и повторения",
  reps: "Повторения",
  duration: "Время",
  distance: "Дистанция",
  duration_distance: "Время и дистанция",

  total: "Общий вес",
  per_hand: "Вес одной гантели",
  bodyweight: "Собственный вес",
  external: "Дополнительный вес"

};


function exerciseLabel(value) {

  const text = String(value ?? "");

  return EXERCISE_LABELS[text.toLowerCase()]
    || text
    || "Не указано";

}


function createExerciseElement(
  tag,
  className,
  text
) {

  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined) {
    element.textContent = text;
  }

  return element;
}


// СОЗДАНИЕ ЭКРАНОВ

function setupExerciseScreens() {

  if (document.getElementById("screen-exercises")) {
    return;
  }

  const container = document.querySelector(
    "main.container"
  );

  const screen = createExerciseElement(
    "section",
    "screen"
  );

  screen.id = "screen-exercises";

  screen.innerHTML = `
    <header class="page-header">
      <button class="back-button"
              onclick="goBack()">‹</button>
      <div>
        <div class="page-title">Упражнения</div>
        <div class="subtitle">СПРАВОЧНИК LIFEOS</div>
      </div>
    </header>

    <input
      id="exercise-search"
      class="exercise-search"
      type="search"
      placeholder="Поиск упражнения..."
      autocomplete="off">

    <div class="exercise-filters">

      <select id="exercise-muscle"
              class="exercise-filter">
      </select>

      <select id="exercise-equipment"
              class="exercise-filter">
      </select>

    </div>

    <button class="exercise-reset"
            onclick="resetExerciseFilters()">
      Сбросить фильтры
    </button>

    <div id="exercise-counter"
         class="exercise-counter">
      Загрузка...
    </div>

    <div id="exercise-list"
         class="exercise-list">
    </div>
  `;

  container.appendChild(screen);

  const details = createExerciseElement(
    "section",
    "screen"
  );

  details.id = "screen-exercise-details";

  details.innerHTML = `
    <header class="page-header">
      <button class="back-button"
              onclick="goBack()">‹</button>
      <div class="page-title"
           id="exercise-detail-title">
        Упражнение
      </div>
    </header>

    <div class="exercise-details"
         id="exercise-detail-content">
    </div>
  `;

  container.appendChild(details);

  document.getElementById("exercise-search")
    .addEventListener("input", event => {

      ExerciseModule.query = event.target.value;

      renderExercises();

    });

  document.getElementById("exercise-muscle")
    .addEventListener("change", event => {

      ExerciseModule.muscle = event.target.value;

      renderExercises();

    });

  document.getElementById("exercise-equipment")
    .addEventListener("change", event => {

      ExerciseModule.equipment = event.target.value;

      renderExercises();

    });
}


// ЗАГРУЗКА СПРАВОЧНИКА

async function openExercises() {

  setupExerciseScreens();

  showScreen("exercises");

  if (ExerciseModule.loaded) {

    renderExercises();

    return;
  }

  setText(
    "exercise-counter",
    "Загрузка упражнений..."
  );

  const list = document.getElementById(
    "exercise-list"
  );

  list.replaceChildren();

  try {

    const result = await api("getExercises");

    if (!Array.isArray(result)) {
      throw new Error("Некорректный справочник");
    }

    ExerciseModule.items = result;

    LifeOS.exercises = result;

    ExerciseModule.loaded = true;

    populateExerciseFilters();

    renderExercises();

  } catch (error) {

    setText(
      "exercise-counter",
      "Ошибка загрузки"
    );

    list.replaceChildren();

    list.appendChild(
      createExerciseElement(
        "div",
        "exercise-empty",
        error.message
      )
    );

    const retry = createExerciseElement(
      "button",
      "exercise-reset",
      "Повторить загрузку"
    );

    retry.onclick = openExercises;

    list.appendChild(retry);

  }
}


// ФОРМИРОВАНИЕ ФИЛЬТРОВ

function populateExerciseFilters() {

  fillExerciseSelect(
    "exercise-muscle",
    "Все мышцы",
    "muscle_group"
  );

  fillExerciseSelect(
    "exercise-equipment",
    "Всё оборудование",
    "equipment"
  );

}


function fillExerciseSelect(id, title, field) {

  const select = document.getElementById(id);

  select.replaceChildren();

  const first = document.createElement("option");

  first.value = "";
  first.textContent = title;

  select.appendChild(first);

  const values = [...new Set(

    ExerciseModule.items
      .map(item => String(item[field] || ""))
      .filter(Boolean)

  )].sort((a, b) =>

    exerciseLabel(a).localeCompare(
      exerciseLabel(b),
      "ru"
    )

  );

  values.forEach(value => {

    const option = document.createElement("option");

    option.value = value;
    option.textContent = exerciseLabel(value);

    select.appendChild(option);

  });
}


// ПОИСК И ФИЛЬТРАЦИЯ

function getFilteredExercises() {

  const query = ExerciseModule.query
    .trim()
    .toLowerCase()
    .replace(/ё/g, "е");

  return ExerciseModule.items.filter(item => {

    const searchText = [

      item.name,
      item.muscle_group,
      item.equipment,
      exerciseLabel(item.muscle_group),
      exerciseLabel(item.equipment)

    ].join(" ")
      .toLowerCase()
      .replace(/ё/g, "е");

    const matchesQuery =
      !query || searchText.includes(query);

    const matchesMuscle =
      !ExerciseModule.muscle ||
      String(item.muscle_group) ===
        ExerciseModule.muscle;

    const matchesEquipment =
      !ExerciseModule.equipment ||
      String(item.equipment) ===
        ExerciseModule.equipment;

    return matchesQuery &&
      matchesMuscle &&
      matchesEquipment;

  }).sort((a, b) =>

    String(a.name).localeCompare(
      String(b.name),
      "ru"
    )

  );

}


// ОТОБРАЖЕНИЕ УПРАЖНЕНИЙ

function renderExercises() {

  const list = document.getElementById(
    "exercise-list"
  );

  const items = getFilteredExercises();

  list.replaceChildren();

  setText(
    "exercise-counter",
    "Найдено: " + items.length +
    " из " + ExerciseModule.items.length
  );

  if (!items.length) {

    list.appendChild(
      createExerciseElement(
        "div",
        "exercise-empty",
        "Упражнения не найдены"
      )
    );

    return;
  }

  items.forEach(item => {

    const card = createExerciseElement(
      "button",
      "exercise-card"
    );

    const header = createExerciseElement(
      "div",
      "exercise-card-header"
    );

    const icon = exerciseVisual(item, 72);

    const info = createExerciseElement(
      "div",
      "exercise-info"
    );

    info.appendChild(
      createExerciseElement(
        "div",
        "exercise-name",
        item.name
      )
    );

    info.appendChild(
      createExerciseElement(
        "div",
        "exercise-description",
        exerciseLabel(item.muscle_group) +
        " • " +
        exerciseLabel(item.equipment)
      )
    );

    const arrow = createExerciseElement(
      "div",
      "exercise-arrow",
      "›"
    );

    header.append(icon, info, arrow);

    card.appendChild(header);

    card.onclick = () => {
      openExerciseDetails(item.exercise_id);
    };

    list.appendChild(card);

  });

}


// КАРТОЧКА УПРАЖНЕНИЯ

function openExerciseDetails(exerciseId) {

  const item = ExerciseModule.items.find(
    exercise =>
      String(exercise.exercise_id) ===
      String(exerciseId)
  );

  if (!item) return;

  hapticFeedback();

  setText(
    "exercise-detail-title",
    item.name
  );

  const content = document.getElementById(
    "exercise-detail-content"
  );

  content.replaceChildren();

  const visual = exerciseVisual(item, 240);
  visual.style.margin = "0 auto 16px";
  visual.style.maxWidth = "100%";
  visual.style.height = "auto";
  visual.style.aspectRatio = "1 / 1";
  content.appendChild(visual);

  const rest = item.default_rest_sec;

  const fields = [

    ["Группа мышц",
      exerciseLabel(item.muscle_group)],

    ["Оборудование",
      exerciseLabel(item.equipment)],

    ["Тип отслеживания",
      exerciseLabel(item.tracking_type)],

    ["Учёт веса",
      exerciseLabel(item.load_basis)],

    ["Отдых по умолчанию",
      rest === "" || rest == null
        ? "Не указан"
        : rest + " сек"],

    ["ID упражнения",
      item.exercise_id]

  ];

  fields.forEach(([label, value]) => {

    const row = createExerciseElement(
      "div",
      "exercise-detail-row"
    );

    row.append(

      createExerciseElement(
        "span",
        "exercise-detail-label",
        label
      ),

      createExerciseElement(
        "span",
        "exercise-detail-value",
        value
      )

    );

    content.appendChild(row);

  });

  showScreen("exercise-details");

}


// СБРОС ФИЛЬТРОВ

function resetExerciseFilters() {

  ExerciseModule.query = "";
  ExerciseModule.muscle = "";
  ExerciseModule.equipment = "";

  document.getElementById(
    "exercise-search"
  ).value = "";

  document.getElementById(
    "exercise-muscle"
  ).value = "";

  document.getElementById(
    "exercise-equipment"
  ).value = "";

  renderExercises();

}
// Shared illustration adapter with safe fallback.
function exerciseVisual(item, size) {
  if (typeof createExerciseIcon === "function") {
    return createExerciseIcon({
      ...item,
      muscle_group: exerciseLabel(item.muscle_group)
    }, size);
  }
  const icon = createExerciseElement("div", "exercise-icon", "\uD83C\uDFCB\uFE0F");
  Object.assign(icon.style, {
    width: size + "px", height: size + "px",
    flexShrink: "0", display: "flex", alignItems: "center",
    justifyContent: "center", borderRadius: "12px",
    background: "#202020", fontSize: size * 0.4 + "px"
  });
  return icon;
}
