// LifeOS Frontend Engine v1.3.0

const API_URL =
  "https://script.google.com/macros/s/AKfycbwHra5BxVYEumzKRi1Ljbp9xY1hheIyj7S2WOkmXmQIQI2QRDyi-qpWsn_OjUYJkamZ/exec";

const telegram = window.Telegram?.WebApp;
const backend = window.LIFEOS_LOCAL_BACKEND
  ? createLifeOSBackend({ origin: window.LIFEOS_LOCAL_BACKEND, getInitData: () => telegram?.initData })
  : null;

const LifeOS = {
  version: "1.10.0",
  user: null,
  profile: null,
  programs: [],
  exercises: [],
  activeWorkout: null,
  restSettings: null,
  initialized: false,
  currentScreen: "home",
  navigation: []
};


// API

async function api(action, data = {}) {
  const result = backend ? await backend.call(action, data) : await callAppsScript(action, data);

  if (action === "finishWorkout") {
    if (typeof invalidateAnalyticsCache === "function") invalidateAnalyticsCache();
    if (typeof RPG !== "undefined") RPG.profile = null;
    setTimeout(() => refreshCharacterHome(), 500);
    if (typeof refreshDevelopmentHome === "function") refreshDevelopmentHome();
    if (typeof refreshStreakHome === "function") refreshStreakHome();
  }

  return result;
}

async function callAppsScript(action, data) {
  if (!telegram?.initData) {
    throw new Error("Открой LifeOS через Telegram");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  let result;
  try {
  const response = await fetch(API_URL, {
    signal: controller.signal,
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=UTF-8"
    },
    body: JSON.stringify({
      action,
      initData: telegram.initData,
      data
    }),
    redirect: "follow"
  });

  if (!response.ok) {
    throw new Error("Сервер недоступен");
  }

  result = await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Сервер не ответил за 90 секунд. Проверь результат операции перед повтором.");
    throw error;
  } finally { clearTimeout(timer); }

  if (!result.ok) {
    throw new Error(result.message || "Ошибка сервера");
  }

  return result.data;
}


// ЗАГРУЗКА МОДУЛЕЙ

const moduleAssets = new Map();

function loadAsset(url, type) {

  if (moduleAssets.has(url)) {
    return moduleAssets.get(url);
  }

  const existing = Array.from(document.querySelectorAll(type === "css" ? "link[rel=stylesheet]" : "script[src]")).find(el => (type === "css" ? el.href : el.src) === new URL(url, document.baseURI).href);
  if (existing) {
    const ready = Promise.resolve();
    moduleAssets.set(url, ready);
    return ready;
  }
  const promise = new Promise((resolve, reject) => {

    const element = document.createElement(
      type === "css" ? "link" : "script"
    );

    if (type === "css") {
      element.rel = "stylesheet";
      element.href = url;
    } else {
      element.src = url;
    }

    element.onload = resolve;

    element.onerror = () => {
      element.remove();
      reject(
        new Error("Не удалось загрузить " + url)
      );
    };

    document.head.appendChild(element);

  }).catch(error => {
    moduleAssets.delete(url);
    throw error;
  });

  moduleAssets.set(url, promise);

  return promise;
}

async function loadExerciseModule() {

  await Promise.all([
    loadAsset("exercises.css?v=1.0.0", "css"),
    loadAsset("exercises.js?v=2.0.0", "js")
  ]);
}

async function loadProgramModule() {

  await Promise.all([
    loadAsset("programs.css?v=1.0.0", "css"),
    loadAsset("programs.js?v=2.2.0", "js")
  ]);
}

async function loadWorkoutModule() {

  await Promise.all([
    loadAsset("workout.css?v=1.0.0", "css"),
    loadAsset("workout.js?v=2.5.0", "js")
  ]);

  await loadAsset(
    "progression.js?v=1.0.0",
    "js"
  );

  installProgressionModule();
}

async function loadHistoryModule() {

  await Promise.all([
    loadAsset("history.css?v=1.0.0", "css"),
    loadAsset("history.js?v=2.0.0", "js")
  ]);
}

async function loadAnalyticsModule() {

  await Promise.all([
    loadAsset("analytics.css?v=1.0.0", "css"),
    loadAsset("analytics.js?v=2.0.0", "js")
  ]);
}


// RPG

let characterHomeRequest = 0;

async function refreshCharacterHome() {

  if (
    !LifeOS.initialized ||
    typeof RPG === "undefined"
  ) return;

  if (RPG.loading) return;

  const requestId = ++characterHomeRequest;

  try {

    const workouts = await rpgLoadHistory();

    if (requestId !== characterHomeRequest) {
      return;
    }

    if (RPG.loading) return;

    RPG.profile = rpgCalculate(workouts);

    updateRPGHome();

    if (LifeOS.currentScreen === "character") {
      renderRPGProfile();
    }

  } catch (error) {

    console.error(
      "RPG profile refresh:",
      error.message
    );

    const xp = document.querySelector(
      "#screen-home .level-row .muted"
    );

    if (xp && !RPG.profile) {
      xp.textContent = "XP недоступен";
    }
  }
}


// АВТОРИЗАЦИЯ

async function authenticate() {

  LifeOS.user = await api("auth");

  return LifeOS.user;
}

async function loadProfile() {

  LifeOS.profile = await api("getProfile");

  setText(
    "username",
    LifeOS.user.displayName
  );

  return LifeOS.profile;
}


// НАВИГАЦИЯ

function showScreen(screenName, saveHistory = true) {

  const target = document.getElementById(
    "screen-" + screenName
  );

  if (!target) return;

  if (
    saveHistory &&
    LifeOS.currentScreen !== screenName
  ) {
    LifeOS.navigation.push(
      LifeOS.currentScreen
    );
  }

  document.querySelectorAll(".screen")
    .forEach(screen => {
      screen.classList.remove("active");
    });

  target.classList.add("active");

  if (LifeOS.currentScreen === "friend-profile" && screenName !== "friend-profile" && typeof FriendProfileUI !== "undefined") {
    FriendProfileUI.request++;
    document.getElementById("fp-content").replaceChildren();
  }
  if (LifeOS.currentScreen === "skills" && screenName !== "skills" && typeof SkillsUI !== "undefined") SkillsUI.request++;
  if (LifeOS.currentScreen === "character" && screenName !== "character" && typeof CharacterUI !== "undefined") CharacterUI.request++;
  LifeOS.currentScreen = screenName;
  if (screenName === "character" && typeof refreshCharacterV2 === "function") refreshCharacterV2();
  if (screenName === "skills" && typeof refreshSkills === "function") refreshSkills();
  if (screenName === "home" && typeof refreshDevelopmentHome === "function") refreshDevelopmentHome();
  if (screenName === "home" && typeof refreshSocialHome === "function") refreshSocialHome();
  if (screenName === "home" && typeof refreshStreakHome === "function") refreshStreakHome();

  window.scrollTo(0, 0);

  updateBackButton();
}

function goBack() {

  if (
    typeof WorkoutModule !== "undefined" &&
    WorkoutModule.busy
  ) return;

  if (
    typeof AnalyticsModule !== "undefined" &&
    ["analytics", "records"].includes(
      LifeOS.currentScreen
    )
  ) {
    AnalyticsModule.requestId++;
  }

  let previous =
    LifeOS.navigation.pop() || "home";

  if (
    previous === "workout-select" &&
    LifeOS.activeWorkout
  ) {
    previous = "training";
    LifeOS.navigation = ["home"];
  }

  showScreen(previous, false);
  if (previous === "training") refreshTrainingDashboard();
  if (previous === "discipline" && typeof refreshDiscipline === "function") refreshDiscipline();
}

function updateBackButton() {

  if (!telegram?.BackButton) return;

  if (LifeOS.currentScreen === "home") {
    telegram.BackButton.hide();
  } else {
    telegram.BackButton.show();
  }
}

function hapticFeedback() {

  try {
    telegram?.HapticFeedback
      ?.impactOccurred("light");
  } catch (error) {}
}


// МОДУЛИ LIFEOS

function openModule(module) {

  if (!LifeOS.initialized) {
    alert("Дождись подключения к серверу");
    return;
  }

  hapticFeedback();

  if (module === "Training") {
    openTraining();
    return;
  }

  if (module === "Health") {
    openHealth();
    return;
  }

  if (
    module === "Character" &&
    typeof openCharacter === "function"
  ) {
    openCharacter();
    return;
  }

  const names = {
    Goals: "Цели",
    Habits: "Привычки",
    Character: "Персонаж",
    Analytics: "Общая аналитика"
  };

  openPlaceholder(names[module] || module);
}


// TRAINING

function openTraining() {

  showScreen("training");

  renderTrainingStats();
  refreshTrainingDashboard();
}

let openingModule = false;

async function openTrainingSection(section) {

  hapticFeedback();

  if (openingModule) return;

  if (section === "discipline") { await openDiscipline(); return; }

  const modules = {

    exercises: {
      load: loadExerciseModule,
      open: () => openExercises()
    },

    programs: {
      load: loadProgramModule,
      open: () => openPrograms()
    },

    start: {
      load: loadWorkoutModule,
      open: () => openWorkoutModule()
    },

    history: {
      load: loadHistoryModule,
      open: () => openHistory()
    },

    analytics: {
      load: loadAnalyticsModule,
      open: () => openAnalytics()
    },

    records: {
      load: loadAnalyticsModule,
      open: () => openRecords()
    }
  };

  const module = modules[section];

  if (module) {

    openingModule = true;

    try {

      await module.load();

      if (LifeOS.currentScreen === "training") {

        const task = module.open();

        if (
          section === "analytics" ||
          section === "records"
        ) {

          openingModule = false;

          Promise.resolve(task).catch(error => {
            console.error(error.message);
          });

          return;
        }

        await task;
      }

    } catch (error) {

      alert(error.message);

    } finally {

      openingModule = false;
    }

    return;
  }

  const names = {
    settings: "Настройки"
  };

  openPlaceholder(names[section] || "Training");
}

function openPlaceholder(title) {

  setText("section-name", title);

  showScreen("section");
}


// СТАТИСТИКА

function formatNumber(value) {

  if (
    value == null ||
    value === "" ||
    !Number.isFinite(Number(value))
  ) {
    return "—";
  }

  return Number(value).toLocaleString("ru-RU", {
    maximumFractionDigits: 2
  });
}

function setText(id, value) {

  const element = document.getElementById(id);

  if (element) {
    element.textContent = value;
  }
}

function renderTrainingStats() {

  const stats = LifeOS.profile?.stats;

  if (!stats) return;

  const fields = {
    "stat-workouts": stats.workouts,
    "stat-sets": stats.workingSets,
    "stat-volume": stats.volumeKg,
    "stat-reps": stats.totalReps,
    "stat-duration": stats.durationMin,
    "stat-rest": stats.averageRestSec
  };

  Object.entries(fields).forEach(
    ([id, value]) => {
      setText(id, formatNumber(value));
    }
  );
}

async function refreshTrainingStats() {

  const button = document.getElementById(
    "refresh-stats"
  );

  if (!button || button.disabled) return;

  button.disabled = true;

  button.textContent = "Обновление...";

  try {

    await loadProfile();

    renderTrainingStats();
    await refreshTrainingDashboard();

    setAppStatus("LifeOS Online");

    button.textContent = "✓ Статистика обновлена";

  } catch (error) {

    button.textContent = "Ошибка обновления";

    setAppStatus(error.message, true);

    alert(error.message);

  } finally {

    setTimeout(() => {
      button.textContent = "↻ Обновить статистику";
      button.disabled = false;
    }, 1500);
  }
}


// ЗАГРУЗКА ДАННЫХ

async function loadPrograms() {

  LifeOS.programs = await api("getPrograms");

  return LifeOS.programs;
}

async function loadExercises(query = "") {

  LifeOS.exercises = await api(
    "getExercises",
    { query }
  );

  return LifeOS.exercises;
}

async function loadActiveWorkout() {

  LifeOS.activeWorkout = await api(
    "getActiveWorkout"
  );

  return LifeOS.activeWorkout;
}


// СТАТУС

function setAppStatus(message, error = false) {

  const element = document.getElementById(
    "app-status"
  );

  if (!element) return;

  element.textContent = message;

  element.style.color =
    error ? "#ef4444" : "#22c55e";
}


// ЗАПУСК

async function initializeLifeOS() {

  try {

    if (!telegram?.initData) {

      setAppStatus(
        "Открой приложение через Telegram",
        true
      );

      return;
    }

    telegram.ready();

    telegram.expand();

    if (telegram.BackButton) {
      telegram.BackButton.onClick(goBack);
      telegram.BackButton.hide();
    }

    setAppStatus("Подключение к серверу...");

    await authenticate();

    await loadProfile();
    if (backend) {
      LifeOS.restSettings = await api("getRestSettings");
    }

    LifeOS.initialized = true;
    if (typeof refreshSocialHome === "function") refreshSocialHome();
    if (typeof refreshStreakHome === "function") refreshStreakHome();

    setAppStatus("LifeOS Online");

    renderTrainingStats();

    const footer = document.querySelector(
      "#screen-home .footer"
    );

    LifeOS.version = "1.10.0";
    if (footer) {
      footer.textContent =
        "LifeOS Engine • v" + LifeOS.version;
    }

    if(typeof refreshDevelopmentHome === "function") refreshDevelopmentHome();
    // Загрузка опыта персонажа.

    refreshCharacterHome();

    // Восстановление активного таймера.

    if (typeof restoreRestTimer === "function") {

      restoreRestTimer().catch(error => {
        console.error(
          "Rest timer:",
          error.message
        );
      });
    }

  } catch (error) {

    setAppStatus(error.message, true);

    console.error(
      "LifeOS initialization failed",
      error.message
    );
  }
}


// Training Dashboard 25.1
let trainingDashboardRequest = 0;
function trainingDateKey(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const options = {year:"numeric",month:"2-digit",day:"2-digit",timeZone:LifeOS.user?.timezone || "Europe/Moscow"};
  let parts;
  try { parts = new Intl.DateTimeFormat("en-CA", options).formatToParts(date); }
  catch (_) { parts = new Intl.DateTimeFormat("en-CA", {...options,timeZone:"Europe/Moscow"}).formatToParts(date); }
  const get = type => parts.find(p => p.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function renderTrainingWeek(items, available) {
  const grid = document.getElementById("training-week");
  if (!grid) return;
  const today = trainingDateKey(new Date());
  const monday = new Date(today + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
  const dates = new Set(items.map(item => trainingDateKey(item.finishedAt)).filter(Boolean));
  grid.replaceChildren();
  let count = 0;
  ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].forEach((label,i) => {
    const day = new Date(monday); day.setUTCDate(day.getUTCDate()+i);
    const key = day.toISOString().slice(0,10);
    const done = available && dates.has(key);
    if(done) count++;
    const cell = document.createElement("div"); cell.className = "training-day";
    const name = document.createElement("span"); name.textContent = label;
    const tile = document.createElement("div"); tile.className = "training-day-tile";
    if(done) tile.classList.add("done");
    if(key===today) tile.classList.add("today");
    tile.textContent = done ? "✓" : String(day.getUTCDate());
    tile.setAttribute("aria-label", key + (available ? (done ? ": тренировка завершена" : ": нет тренировки") : ": данные недоступны"));
    cell.append(name,tile); grid.append(cell);
  });
  setText("training-week-caption", available ? `Дней с тренировками: ${count} из 7` : "История недоступна");
}
async function refreshTrainingDashboard() {
  const request = ++trainingDashboardRequest;
  setText("training-week-caption", "Загрузка истории...");
  setText("training-start-title", "Начать тренировку");
  setText("training-start-description", "Проверяем активную тренировку...");
  const activeTask = (async () => {
    try {
      const active = await api("getActiveWorkout");
      if(request !== trainingDashboardRequest) return;
      LifeOS.activeWorkout = active;
      setText("training-start-title", active?.workout_id ? "Продолжить тренировку" : "Начать тренировку");
      setText("training-start-description", active?.workout_id ? "Есть незавершённая тренировка" : "По программе или свободная тренировка");
    } catch (_) {
      if(request === trainingDashboardRequest) setText("training-start-description", "Начать или продолжить тренировку");
    }
  })();
  const historyTask = (async () => {
    try {
      let items = [], offset = 0;
      while(true) {
        const page = await api("getTrainingHistory", {days:8,offset,limit:50});
        if(request !== trainingDashboardRequest) return;
        items.push(...page.items);
        if(!page.hasMore) break;
        if(!Number.isFinite(page.nextOffset) || page.nextOffset <= offset) throw new Error("Ошибка пагинации");
        offset = page.nextOffset;
      }
      renderTrainingWeek(items,true);
    } catch (_) { if(request === trainingDashboardRequest) renderTrainingWeek([],false); }
  })();
  await Promise.all([activeTask,historyTask]);
}

document.addEventListener(
  "DOMContentLoaded",
  initializeLifeOS
);
