
// LifeOS Integration Engine v1.4.0

const IntegrationEngine = {
  version: "1.4.0",
  installed: false,
  history: null,
  historyPromise: null,
  generation: 0
};


// ЕДИНАЯ ИСТОРИЯ ТРЕНИРОВОК

function invalidateEngineHistory() {
  IntegrationEngine.generation++;
  IntegrationEngine.history = null;
  IntegrationEngine.historyPromise = null;

  RPG.profile = null;
  QuestEngine.profile = null;
}

function installSharedHistory() {

  const originalLoadHistory = rpgLoadHistory;

  rpgLoadHistory = async function() {

    if (IntegrationEngine.history !== null) {
      return IntegrationEngine.history;
    }

    if (IntegrationEngine.historyPromise) {
      return IntegrationEngine.historyPromise;
    }

    const generation = IntegrationEngine.generation;

    const promise = originalLoadHistory()
      .then(workouts => {

        if (generation !== IntegrationEngine.generation) {
          return rpgLoadHistory();
        }

        IntegrationEngine.history = workouts;

        return workouts;
      })
      .finally(() => {

        if (IntegrationEngine.historyPromise === promise) {
          IntegrationEngine.historyPromise = null;
        }
      });

    IntegrationEngine.historyPromise = promise;

    return promise;
  };
}


// ОБЪЕДИНЕНИЕ ОПЫТА

function installQuestExperience() {

  const originalCalculate = rpgCalculate;

  rpgCalculate = function(workouts) {

    const profile = originalCalculate(workouts);

    const quests = calculateQuests(
      workouts,
      new Date(),
      LifeOS.user?.timezone || "Europe/Moscow"
    );

    const questXP = quests.totalXP;

    const totalXP = profile.totalXP + questXP;

    return {
      ...profile,
      questXP,
      totalXP,
      completedQuests: quests.rewards.length,
      ...rpgLevel(totalXP)
    };
  };
}


// ОБНОВЛЕНИЕ ПРОФИЛЯ ПЕРСОНАЖА

function installCharacterIntegration() {

  const originalRender = renderRPGProfile;

  renderRPGProfile = function() {

    originalRender();

    const profile = RPG.profile;

    if (!profile) return;

    const content = document.getElementById(
      "rpg-content"
    );

    if (!content) return;

    const card = rpgCard("Квесты и награды");

    const rows = [
      [
        "Опыт за задания",
        "+" + (profile.questXP || 0) + " XP"
      ],
      [
        "Выполнено квестов",
        profile.completedQuests || 0
      ],
      [
        "Общий опыт",
        profile.totalXP + " XP"
      ]
    ];

    rows.forEach(([name, value]) => {

      const row = rpgElement(
        "div",
        "rpg-attribute"
      );

      row.append(
        rpgElement("span", "", name),
        rpgElement("strong", "", value)
      );

      card.appendChild(row);
    });

    const button = rpgElement(
      "button",
      "rpg-refresh",
      "📜 Открыть Quest Center"
    );

    button.style.marginTop = "16px";
    button.style.marginBottom = "0";

    button.onclick = () => openModule("Quests");

    card.appendChild(button);

    content.appendChild(card);
  };
}


// НАВИГАЦИЯ

function installQuestNavigation() {

  const originalOpenModule = openModule;

  openModule = function(module) {

    if (module === "Quests") {

      if (!LifeOS.initialized) {
        alert("Дождись подключения к серверу");
        return;
      }

      hapticFeedback();

      openQuests();

      return;
    }

    return originalOpenModule(module);
  };
}


// ОБНОВЛЕНИЕ КВЕСТОВ

function installQuestRefresh() {

  const originalOpenQuests = openQuests;

  openQuests = async function() {

    await originalOpenQuests();

    updateQuestHome();
  };
}

function updateQuestHome() {

  const profile = QuestEngine.profile;

  if (!profile) return;

  setText(
    "quest-home-progress",
    profile.completed + " / " +
    profile.total + " заданий"
  );

  setText(
    "quest-home-xp",
    "+" + profile.currentXP + " XP"
  );
}

async function refreshQuestHome() {

  if (!LifeOS.initialized) return;

  const generation = IntegrationEngine.generation;

  try {

    const workouts = await rpgLoadHistory();

    if (generation !== IntegrationEngine.generation) {
      return;
    }

    QuestEngine.profile = calculateQuests(
      workouts,
      new Date(),
      LifeOS.user?.timezone || "Europe/Moscow"
    );

    updateQuestHome();

    if (LifeOS.currentScreen === "quests") {
      renderQuests();
    }

  } catch (error) {

    setText(
      "quest-home-progress",
      "Открыть задания"
    );

    console.error(
      "Quest refresh:",
      error.message
    );
  }
}


// ОБНОВЛЕНИЕ ПОСЛЕ ТРЕНИРОВКИ

function installEngineAPI() {

  const originalAPI = api;

  api = async function(action, data = {}) {

    const result = await originalAPI(action, data);

    if (action === "finishWorkout") {

      invalidateEngineHistory();

      refreshQuestHome();

      // Основной app.js самостоятельно
      // обновляет профиль персонажа.
    }

    return result;
  };
}


// ВОЗВРАТ В ПРИЛОЖЕНИЕ

function installEngineVisibility() {

  document.addEventListener(
    "visibilitychange",
    () => {

      if (
        document.visibilityState !== "visible" ||
        !LifeOS.initialized
      ) return;

      invalidateEngineHistory();

      refreshCharacterHome();

      refreshQuestHome();
    }
  );
}


// ЗАПУСК

function installIntegrationEngine() {

  if (IntegrationEngine.installed) return;

  installSharedHistory();

  installQuestExperience();

  installCharacterIntegration();

  installQuestNavigation();

  installQuestRefresh();

  installEngineAPI();

  installEngineVisibility();

  LifeOS.version = IntegrationEngine.version;

  IntegrationEngine.installed = true;

  console.log(
    "LifeOS Integration Engine v" +
    IntegrationEngine.version
  );
}

installIntegrationEngine();

document.addEventListener(
  "DOMContentLoaded",
  () => {

    let attempts = 0;

    const timer = setInterval(() => {

      attempts++;

      if (LifeOS.initialized) {

        clearInterval(timer);

        refreshQuestHome();

      } else if (attempts >= 120) {

        clearInterval(timer);
      }

    }, 500);
  }
);
