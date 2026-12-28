
// LifeOS RPG Engine v1.0

const RPG = {
  profile: null,
  loading: false
};

const RPG_ACHIEVEMENTS = [
  { id: "first", name: "Первый шаг", count: 1, xp: 50, icon: "🏅" },
  { id: "ten", name: "Дисциплина", count: 10, xp: 100, icon: "🔥" },
  { id: "twentyfive", name: "Атлет", count: 25, xp: 200, icon: "🏆" },
  { id: "fifty", name: "Ветеран", count: 50, xp: 350, icon: "⚔️" },
  { id: "hundred", name: "Элита", count: 100, xp: 500, icon: "👑" }
];

function rpgLevel(totalXP) {
  let level = 1;
  let remaining = Math.max(0, totalXP);
  let required = 100;

  while (remaining >= required) {
    remaining -= required;
    level++;
    required = 100 + (level - 1) * 10;
  }

  return {
    level,
    currentXP: remaining,
    requiredXP: required,
    percent: remaining / required * 100
  };
}

function rpgCalculate(workouts) {
  let workingSets = 0;
  let goodSets = 0;
  let durationMin = 0;

  const unique = new Map();

  workouts.forEach(workout => {
    unique.set(String(workout.workoutId), workout);
  });

  const items = Array.from(unique.values());

  items.forEach(workout => {
    durationMin += Number(workout.durationMin) || 0;

    (workout.exercises || []).forEach(exercise => {
      (exercise.sets || []).forEach(set => {
        if (set.type !== "working") return;

        workingSets++;

        if (set.techniqueOk === true) {
          goodSets++;
        }
      });
    });
  });

  const achievements = RPG_ACHIEVEMENTS.map(item => ({
    ...item,
    unlocked: items.length >= item.count
  }));

  const achievementXP = achievements
    .filter(item => item.unlocked)
    .reduce((sum, item) => sum + item.xp, 0);

  const trainingXP = items.length * 30 + goodSets * 2;
  const totalXP = trainingXP + achievementXP;

  return {
    totalXP,
    trainingXP,
    achievementXP,
    workouts: items.length,
    workingSets,
    goodSets,
    durationMin,
    achievements,
    ...rpgLevel(totalXP),

    attributes: [
      {
        name: "Сила",
        icon: "💪",
        value: 1 + Math.floor(goodSets / 25)
      },
      {
        name: "Выносливость",
        icon: "❤️",
        value: 1 + Math.floor(durationMin / 300)
      },
      {
        name: "Дисциплина",
        icon: "🔥",
        value: 1 + Math.floor(items.length / 5)
      },
      {
        name: "Интеллект",
        icon: "🧠",
        value: 1
      },
      {
        name: "Капитал",
        icon: "💰",
        value: 1
      },
      {
        name: "Мастерство",
        icon: "🎯",
        value: 1
      }
    ]
  };
}

function rpgElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) element.className = className;
  if (text != null) element.textContent = text;

  return element;
}

function setupRPGScreen() {
  if (document.getElementById("screen-character")) return;

  const screen = rpgElement("section", "screen");
  screen.id = "screen-character";

  screen.innerHTML = `
    <header class="page-header">
      <button class="back-button" onclick="goBack()">‹</button>
      <div>
        <div class="page-title">Персонаж</div>
        <div class="page-subtitle">LIFEOS RPG ENGINE</div>
      </div>
    </header>

    <button class="rpg-refresh" onclick="openCharacter(true)">
      ↻ Обновить профиль
    </button>

    <div id="rpg-content"></div>
  `;

  document.querySelector("main.container").appendChild(screen);
}

async function rpgLoadHistory() {
  let offset = 0;
  const workouts = [];

  while (true) {
    const result = await api("getTrainingHistory", {
      days: backend ? 32 : 0,
      offset,
      limit: 50
    });

    workouts.push(...result.items);

    if (!result.hasMore) break;

    if (Number(result.nextOffset) <= offset) {
      throw new Error("Ошибка загрузки истории");
    }

    offset = Number(result.nextOffset);
  }

  const details = [];
  const unique = Array.from(
    new Set(workouts.map(item => item.workoutId))
  );

  for (let i = 0; i < unique.length; i += 3) {
    const batch = unique.slice(i, i + 3);

    const result = await Promise.all(
      batch.map(workoutId =>
        api("getTrainingHistoryDetails", { workoutId })
      )
    );

    details.push(...result);

    if (LifeOS.currentScreen === "character") {
      setText(
        "rpg-content",
        "Расчёт опыта: " + details.length + " / " + unique.length
      );
    }
  }

  return details;
}

async function openCharacter(force = false) {
  setupRPGScreen();
  showScreen("character");

  if (RPG.loading) return;

  if (RPG.profile && !force) {
    renderRPGProfile();
    return;
  }

  RPG.loading = true;

  setText("rpg-content", "Загрузка персонажа...");

  try {
    const workouts = await rpgLoadHistory();

    RPG.profile = rpgCalculate(workouts);

    renderRPGProfile();
    updateRPGHome();

  } catch (error) {
    setText("rpg-content", error.message);

  } finally {
    RPG.loading = false;
  }
}

function rpgCard(title) {
  const card = rpgElement("div", "rpg-card");

  if (title) {
    card.appendChild(
      rpgElement("div", "rpg-title", title)
    );
  }

  return card;
}

function rpgProgress(percent) {
  const bar = rpgElement("div", "rpg-progress");
  const fill = rpgElement("div", "rpg-progress-fill");

  fill.style.width =
    Math.max(0, Math.min(100, percent)) + "%";

  bar.appendChild(fill);

  return bar;
}

function renderRPGProfile() {
  const p = RPG.profile;

  if (!p) return;

  const content = document.getElementById("rpg-content");

  if (!content) return;

  content.replaceChildren();

  const profile = rpgCard();

  profile.append(
    rpgElement("div", "rpg-avatar", "👤"),
    rpgElement("div", "rpg-name", LifeOS.user.displayName),
    rpgElement("div", "rpg-meta", "Класс: Искатель"),
    rpgElement("div", "rpg-level", "Уровень " + p.level),
    rpgElement("div", "rpg-meta", formatNumber(p.totalXP) + " XP"),
    rpgProgress(p.percent),
    rpgElement(
      "div",
      "rpg-meta",
      p.currentXP + " / " + p.requiredXP + " XP"
    )
  );

  content.appendChild(profile);

  const attributes = rpgCard("Характеристики");

  const visibleAttributes = p.attributes.filter(attribute =>
    attribute.key !== "CAP" && attribute.name !== "Капитал"
  );
  visibleAttributes.forEach(attribute => {
    const row = rpgElement("div", "rpg-attribute");

    row.append(
      rpgElement("span", "", attribute.icon),
      rpgElement("span", "", attribute.name),
      rpgElement("strong", "", attribute.value)
    );

    attributes.appendChild(row);
  });

  content.appendChild(attributes);

  const stats = rpgCard("Источники опыта");

  [
    ["Тренировки", p.trainingXP + " XP"],
    ["Достижения", p.achievementXP + " XP"],
    ["Завершено тренировок", p.workouts],
    ["Рабочих подходов", p.workingSets],
    ["Подходов с хорошей техникой", p.goodSets]
  ].forEach(([name, value]) => {
    const row = rpgElement("div", "rpg-attribute");

    row.append(
      rpgElement("span", "", name),
      rpgElement("strong", "", value)
    );

    stats.appendChild(row);
  });

  content.appendChild(stats);

  const achievements = rpgCard("Достижения");

  p.achievements.forEach(item => {
    const row = rpgElement(
      "div",
      "rpg-achievement" + (item.unlocked ? "" : " locked")
    );

    const description = rpgElement("div");

    description.append(
      rpgElement("strong", "", item.name),
      rpgElement(
        "div",
        "rpg-meta",
        Math.min(p.workouts, item.count) +
          " / " + item.count + " тренировок"
      )
    );

    row.append(
      rpgElement("span", "rpg-medal", item.icon),
      description,
      rpgElement("span", "rpg-reward", "+" + item.xp + " XP")
    );

    achievements.appendChild(row);
  });

  content.appendChild(achievements);
}

function updateRPGHome() {
  const p = RPG.profile;

  if (!p) return;

  const level = document.querySelector("#screen-home .level-row strong");
  const xp = document.querySelector("#screen-home .level-row .muted");
  const bar = document.querySelector("#screen-home .progress-fill");

  if (level) level.textContent = "Уровень " + p.level;

  if (xp) {
    xp.textContent = p.currentXP + " / " + p.requiredXP + " XP";
  }

  if (bar) bar.style.width = p.percent + "%";
}

function installRPGModule() {
  if (window.lifeOSRPGInstalled) return;

  window.lifeOSRPGInstalled = true;

  const originalOpenModule = openModule;

  openModule = function(module) {
    if (module === "Character" && LifeOS.initialized) {
      hapticFeedback();
      openCharacter(true);
      return;
    }

    return originalOpenModule(module);
  };

  const originalAPI = api;

  api = async function(action, data = {}) {
    const result = await originalAPI(action, data);

    if (action === "finishWorkout") {
      RPG.profile = null;
    }

    return result;
  };
}

function testRPG() {
  const empty = rpgCalculate([]);

  const workout = {
    workoutId: "test",
    durationMin: 60,
    exercises: [{
      sets: [
        { type: "working", techniqueOk: true },
        { type: "working", techniqueOk: true },
        { type: "warmup", techniqueOk: true }
      ]
    }]
  };

  const result = rpgCalculate([workout, workout]);

  if (
    empty.totalXP !== 0 ||
    empty.level !== 1 ||
    result.totalXP !== 84 ||
    result.workouts !== 1 ||
    rpgLevel(100).level !== 2 ||
    rpgLevel(210).level !== 3
  ) {
    throw new Error("RPG test failed");
  }

  console.log("RPG Engine: OK");
}

installRPGModule();
testRPG();
