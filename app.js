
// ========================================
// LifeOS Frontend Engine v0.6.0
// ========================================

const API_URL =
  "https://script.google.com/macros/s/AKfycbwHra5BxVYEumzKRi1Ljbp9xY1hheIyj7S2WOkmXmQIQI2QRDyi-qpWsn_OjUYJkamZ/exec";

const telegram = window.Telegram?.WebApp;

const LifeOS = {

  version: "0.6.0",

  user: null,
  profile: null,
  programs: [],
  exercises: [],
  activeWorkout: null,

  initialized: false,
  currentScreen: "home",
  navigation: []

};


// ========================================
// СЕРВЕРНЫЙ API
// ========================================

async function api(action, data = {}) {

  if (!telegram?.initData) {
    throw new Error(
      "Открой LifeOS через Telegram"
    );
  }

  const response = await fetch(API_URL, {

    method: "POST",

    headers: {
      "Content-Type": "text/plain;charset=UTF-8"
    },

    body: JSON.stringify({

      action: action,
      initData: telegram.initData,
      data: data

    }),

    redirect: "follow"

  });

  if (!response.ok) {
    throw new Error("Сервер недоступен");
  }

  const result = await response.json();

  if (!result.ok) {

    throw new Error(
      result.message || "Ошибка сервера"
    );

  }

  return result.data;

}


// ========================================
// АВТОРИЗАЦИЯ И ПРОФИЛЬ
// ========================================

async function authenticate() {

  LifeOS.user = await api("auth");

  return LifeOS.user;

}


async function loadProfile() {

  LifeOS.profile = await api("getProfile");

  const username =
    document.getElementById("username");

  if (username) {

    username.textContent =
      "Привет, " +
      LifeOS.user.displayName;

  }

  return LifeOS.profile;

}


// ========================================
// НАВИГАЦИЯ
// ========================================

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

  const previous =
    LifeOS.navigation.pop() || "home";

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

  } catch (error) {

    // Вибрация может не поддерживаться

  }

}


// ========================================
// МОДУЛИ LIFEOS
// ========================================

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

  const names = {

    Finance: "Финансы",
    Goals: "Цели",
    Habits: "Привычки",
    Character: "Персонаж",
    Analytics: "Аналитика"

  };

  openPlaceholder(names[module] || module);

}


// ========================================
// LIFEOS TRAINING
// ========================================

function openTraining() {

  showScreen("training");

  renderTrainingStats();

}


function openTrainingSection(section) {

  hapticFeedback();

  const names = {

    start: "Начать тренировку",
    programs: "Мои программы",
    exercises: "Упражнения",
    history: "История тренировок",
    analytics: "Аналитика",
    records: "Личные рекорды",
    settings: "Настройки"

  };

  openPlaceholder(
    names[section] || "Training"
  );

}


function openPlaceholder(title) {

  document.getElementById(
    "section-name"
  ).textContent = title;

  showScreen("section");

}


// ========================================
// СТАТИСТИКА ТРЕНИРОВОК
// ========================================

function formatNumber(value) {

  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !Number.isFinite(Number(value))
  ) {

    return "—";

  }

  return Number(value).toLocaleString("ru-RU", {

    maximumFractionDigits: 1

  });

}


function setText(id, value) {

  const element =
    document.getElementById(id);

  if (element) {

    element.textContent = value;

  }

}


function renderTrainingStats() {

  const stats = LifeOS.profile?.stats;

  if (!stats) return;

  setText(
    "stat-workouts",
    formatNumber(stats.workouts)
  );

  setText(
    "stat-sets",
    formatNumber(stats.workingSets)
  );

  setText(
    "stat-volume",
    formatNumber(stats.volumeKg)
  );

  setText(
    "stat-reps",
    formatNumber(stats.totalReps)
  );

  setText(
    "stat-duration",
    formatNumber(stats.durationMin)
  );

  setText(
    "stat-rest",
    formatNumber(stats.averageRestSec)
  );

}


async function refreshTrainingStats() {

  const button = document.getElementById(
    "refresh-stats"
  );

  if (button.disabled) return;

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

      button.textContent =
        "↻ Обновить статистику";

      button.disabled = false;

    }, 1500);

  }

}


// ========================================
// БУДУЩИЕ ФУНКЦИИ TRAINING
// ========================================

async function loadPrograms() {

  LifeOS.programs =
    await api("getPrograms");

  return LifeOS.programs;

}


async function loadExercises(query = "") {

  LifeOS.exercises = await api(

    "getExercises",

    { query: query }

  );

  return LifeOS.exercises;

}


async function loadActiveWorkout() {

  LifeOS.activeWorkout =
    await api("getActiveWorkout");

  return LifeOS.activeWorkout;

}


// ========================================
// СТАТУС ПРИЛОЖЕНИЯ
// ========================================

function setAppStatus(message, error = false) {

  const element =
    document.getElementById("app-status");

  if (!element) return;

  element.textContent = message;

  element.style.color =
    error ? "#ef4444" : "#22c55e";

}


// ========================================
// ЗАПУСК LIFEOS
// ========================================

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

    console.log("LifeOS v0.6.0 initialized");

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
