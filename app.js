
// ========================================
// LifeOS — Frontend Engine v1.0
// ========================================

const API_URL =
  "https://script.google.com/macros/s/AKfycbwHra5BxVYEumzKRi1Ljbp9xY1hheIyj7S2WOkmXmQIQI2QRDyi-qpWsn_OjUYJkamZ/exec";

const telegram = window.Telegram?.WebApp;

const LifeOS = {

  user: null,
  profile: null,
  programs: [],
  exercises: [],
  activeWorkout: null,
  initialized: false

};


// ========================================
// СВЯЗЬ С СЕРВЕРОМ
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
// АВТОРИЗАЦИЯ
// ========================================

async function authenticate() {

  LifeOS.user = await api("auth");

  return LifeOS.user;

}


// ========================================
// ЗАГРУЗКА ПРОФИЛЯ
// ========================================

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
// ТРЕНИРОВОЧНЫЕ ПРОГРАММЫ
// ========================================

async function loadPrograms() {

  LifeOS.programs =
    await api("getPrograms");

  return LifeOS.programs;

}


// ========================================
// СПРАВОЧНИК УПРАЖНЕНИЙ
// ========================================

async function loadExercises(query = "") {

  LifeOS.exercises = await api(

    "getExercises",

    { query: query }

  );

  return LifeOS.exercises;

}


// ========================================
// АКТИВНАЯ ТРЕНИРОВКА
// ========================================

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

    setAppStatus("Подключение к серверу...");

    await authenticate();

    await loadProfile();

    LifeOS.initialized = true;

    setAppStatus("LifeOS Online");

    console.log("LifeOS initialized");

  } catch (error) {

    setAppStatus(error.message, true);

    console.error(
      "LifeOS initialization failed",
      error.message
    );

  }

}


// АВТОМАТИЧЕСКИЙ ЗАПУСК

document.addEventListener(
  "DOMContentLoaded",
  initializeLifeOS
);
