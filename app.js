
// LifeOS Frontend Engine v1.3.0

const API_URL =
  "https://script.google.com/macros/s/AKfycbwHra5BxVYEumzKRi1Ljbp9xY1hheIyj7S2WOkmXmQIQI2QRDyi-qpWsn_OjUYJkamZ/exec";

const telegram = window.Telegram?.WebApp;

const LifeOS = {
  version: "1.3.0",
  user: null,
  profile: null,
  programs: [],
  exercises: [],
  activeWorkout: null,
  initialized: false,
  currentScreen: "home",
  navigation: []
};


// API

async function api(action, data = {}) {

  if (!telegram?.initData) {
    throw new Error("Открой LifeOS через Telegram");
  }

  const response = await fetch(API_URL, {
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

  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.message || "Ошибка сервера");
  }

  if (action === "finishWorkout") {

    if (typeof invalidateAnalyticsCache === "function") {
      invalidateAnalyticsCache();
    }

    if (typeof RPG !== "undefined") {
      RPG.profile = null;
    }

    setTimeout(() => refreshCharacterHome(), 500);
  }

  return result.data;
}


// ЗАГРУЗКА МОДУЛЕЙ

const moduleAssets = new Map();

function loadAsset(url, type) {

  if (moduleAssets.has(url)) {
    return moduleAssets.get(url);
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
    loadAsset("exercises.js?v=1.0.0", "js")
  ]);
}

async function loadProgramModule() {

  await Promise.all([
    loadAsset("programs.css?v=1.0.0", "css"),
    loadAsset("programs.js?v=1.0.0", "js")
  ]);
}

async function loadWorkoutModule() {

  await Promise.all([
    loadAsset("workout.css?v=1.0.0", "css"),
    loadAsset("workout.js?v=1.0.0", "js")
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
    loadAsset("history.js?v=1.0.0", "js")
  ]);
}

async function loadAnalyticsModule() {

  await Promise.all([
    loadAsset("analytics.css?v=1.0.0", "css"),
    loadAsset("analytics.js?v=1.0.0", "js")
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
    "Привет, " + LifeOS.user.displayName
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

  LifeOS.currentScreen = screenName;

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

  if (
    module === "Character" &&
    typeof openCharacter === "function"
  ) {
    openCharacter();
    return;
  }

  const names = {
    Finance: "Финансы",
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
}

let openingModule = false;

async function openTrainingSection(section) {

  hapticFeedback();

  if (openingModule) return;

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

    LifeOS.initialized = true;

    setAppStatus("LifeOS Online");

    renderTrainingStats();

    const footer = document.querySelector(
      "#screen-home .footer"
    );

    if (footer) {
      footer.textContent =
        "LifeOS Engine • v" + LifeOS.version;
    }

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

document.addEventListener(
  "DOMContentLoaded",
  initializeLifeOS
);
