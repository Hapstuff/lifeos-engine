
// LifeOS Quest Engine v1.0

const QuestEngine = {
  profile: null,
  loading: false
};

const QUEST_DEFINITIONS = Object.freeze([

  {
    id: "daily_workout",
    period: "daily",
    name: "День атлета",
    description: "Завершить одну тренировку",
    metric: "workouts",
    target: 1,
    xp: 20,
    icon: "🏋️"
  },

  {
    id: "daily_technique",
    period: "daily",
    name: "Качественная работа",
    description: "Выполнить 5 качественных подходов",
    metric: "goodSets",
    target: 5,
    xp: 15,
    icon: "🎯"
  },

  {
    id: "weekly_workouts",
    period: "weekly",
    name: "Стабильность",
    description: "Завершить 3 тренировки",
    metric: "workouts",
    target: 3,
    xp: 75,
    icon: "🔥"
  },

  {
    id: "weekly_technique",
    period: "weekly",
    name: "Техника прежде всего",
    description: "Выполнить 20 качественных подходов",
    metric: "goodSets",
    target: 20,
    xp: 50,
    icon: "🛡️"
  },

  {
    id: "weekly_duration",
    period: "weekly",
    name: "Активная неделя",
    description: "Накопить 120 минут тренировок",
    metric: "durationMin",
    target: 120,
    xp: 40,
    icon: "⏱️"
  },

  {
    id: "monthly_workouts",
    period: "monthly",
    name: "Марафон развития",
    description: "Завершить 15 тренировок",
    metric: "workouts",
    target: 15,
    xp: 200,
    icon: "🏆"
  },

  {
    id: "monthly_technique",
    period: "monthly",
    name: "Мастер техники",
    description: "Выполнить 100 качественных подходов",
    metric: "goodSets",
    target: 100,
    xp: 150,
    icon: "⚔️"
  }
]);


// ДАТЫ И ПЕРИОДЫ

function questDateKey(value, timezone) {

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);

  const get = type =>
    parts.find(p => p.type === type)?.value;

  return [
    get("year"),
    get("month"),
    get("day")
  ].join("-");
}

function questPeriodKey(day, period) {

  if (!day) return "";

  if (period === "daily") {
    return day;
  }

  if (period === "monthly") {
    return day.slice(0, 7);
  }

  if (period === "weekly") {

    const date = new Date(
      day + "T12:00:00Z"
    );

    const weekday = date.getUTCDay();

    const offset = (weekday + 6) % 7;

    date.setUTCDate(
      date.getUTCDate() - offset
    );

    return date.toISOString().slice(0, 10);
  }

  throw new Error("Неизвестный период");
}


// СТАТИСТИКА ТРЕНИРОВКИ

function questWorkoutMetrics(workout) {

  let goodSets = 0;
  let workingSets = 0;

  (workout.exercises || []).forEach(exercise => {

    (exercise.sets || []).forEach(set => {

      if (set.type !== "working") return;

      workingSets++;

      if (set.techniqueOk === true) {
        goodSets++;
      }
    });
  });

  return {

    workouts: 1,

    workingSets,

    goodSets,

    durationMin: Math.max(
      0,
      Number(workout.durationMin) || 0
    )
  };
}


// РАСЧЁТ КВЕСТОВ

function calculateQuests(
  workouts,
  now = new Date(),
  timezone = "Europe/Moscow"
) {

  const today = questDateKey(now, timezone);

  const unique = new Map();

  workouts.forEach(workout => {

    if (!workout.workoutId) return;

    unique.set(
      String(workout.workoutId),
      workout
    );
  });

  const buckets = new Map();

  unique.forEach(workout => {

    const finished = new Date(
      workout.finishedAt
    ).getTime();

    if (
      !Number.isFinite(finished) ||
      finished > new Date(now).getTime()
    ) return;

    const day = questDateKey(
      workout.finishedAt,
      timezone
    );

    if (!day) return;

    const metrics = questWorkoutMetrics(workout);

    ["daily", "weekly", "monthly"]
      .forEach(period => {

        const key =
          period + ":" +
          questPeriodKey(day, period);

        if (!buckets.has(key)) {

          buckets.set(key, {
            workouts: 0,
            workingSets: 0,
            goodSets: 0,
            durationMin: 0
          });
        }

        const bucket = buckets.get(key);

        Object.keys(metrics).forEach(metric => {

          bucket[metric] += metrics[metric];
        });
      });
  });

  const active = QUEST_DEFINITIONS.map(quest => {

    const periodKey = questPeriodKey(
      today,
      quest.period
    );

    const key =
      quest.period + ":" + periodKey;

    const metrics = buckets.get(key) || {};

    const progress =
      metrics[quest.metric] || 0;

    return {

      ...quest,

      periodKey,

      progress,

      completed: progress >= quest.target,

      percent: Math.min(
        100,
        progress / quest.target * 100
      )
    };
  });

  const rewards = [];

  buckets.forEach((metrics, key) => {

    const separator = key.indexOf(":");

    const period = key.slice(0, separator);

    const periodKey = key.slice(separator + 1);

    QUEST_DEFINITIONS
      .filter(quest => quest.period === period)
      .forEach(quest => {

        if (
          (metrics[quest.metric] || 0) >=
          quest.target
        ) {

          rewards.push({

            rewardId:
              quest.id + ":" + periodKey,

            questId: quest.id,

            name: quest.name,

            period,

            periodKey,

            xp: quest.xp
          });
        }
      });
  });

  return {

    active,

    rewards,

    totalXP: rewards.reduce(
      (sum, reward) => sum + reward.xp,
      0
    ),

    completed: active.filter(
      quest => quest.completed
    ).length,

    total: active.length,

    currentXP: active
      .filter(quest => quest.completed)
      .reduce(
        (sum, quest) => sum + quest.xp,
        0
      )
  };
}


// ЭЛЕМЕНТЫ ИНТЕРФЕЙСА

function questElement(tag, className, text) {

  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text != null) {
    element.textContent = text;
  }

  return element;
}

function questStat(value, label) {

  const card = questElement(
    "div",
    "quest-stat"
  );

  card.append(

    questElement(
      "div",
      "quest-stat-value",
      value
    ),

    questElement(
      "div",
      "quest-meta",
      label
    )
  );

  return card;
}


// СОЗДАНИЕ ЭКРАНА

function setupQuestScreen() {

  if (document.getElementById("screen-quests")) {
    return;
  }

  const screen = questElement(
    "section",
    "screen"
  );

  screen.id = "screen-quests";

  screen.innerHTML = `
    <header class="page-header">

      <button class="back-button"
              onclick="goBack()">‹</button>

      <div>
        <div class="page-title">
          Quest Center
        </div>

        <div class="page-subtitle">
          LIFEOS QUEST ENGINE
        </div>
      </div>

    </header>

    <button class="quest-refresh"
            onclick="openQuests()">
      ↻ Обновить задания
    </button>

    <div id="quest-content"></div>
  `;

  document.querySelector("main.container")
    .appendChild(screen);
}


// ЗАГРУЗКА КВЕСТОВ

async function loadQuestProfile() {
  const [workouts, character] = await Promise.all([
    rpgLoadHistory(),
    backend ? api("getCharacterProfile") : null
  ]);
  const profile = calculateQuests(workouts, new Date(), LifeOS.user?.timezone || "Europe/Moscow");
  if (character) profile.totalXP = character.questXP;
  return profile;
}

async function openQuests() {

  setupQuestScreen();

  showScreen("quests");

  if (QuestEngine.loading) return;

  QuestEngine.loading = true;

  setText(
    "quest-content",
    "Загрузка заданий..."
  );

  try {

    QuestEngine.profile = await loadQuestProfile();

    renderQuests();

  } catch (error) {

    setText(
      "quest-content",
      error.message
    );

  } finally {

    QuestEngine.loading = false;
  }
}


// КАРТОЧКА КВЕСТА

function renderQuestCard(quest) {

  const card = questElement(

    "div",

    "quest-card" +
      (quest.completed ? " completed" : "")
  );

  const header = questElement(
    "div",
    "quest-header"
  );

  const description = questElement(
    "div",
    "quest-description"
  );

  description.append(

    questElement(
      "div",
      "quest-name",
      quest.name
    ),

    questElement(
      "div",
      "quest-meta",
      quest.description
    )
  );

  header.append(

    questElement(
      "div",
      "quest-icon",
      quest.icon
    ),

    description,

    questElement(
      "div",
      "quest-reward",
      "+" + quest.xp + " XP"
    )
  );

  const bar = questElement(
    "div",
    "quest-progress"
  );

  const fill = questElement(
    "div",
    "quest-progress-fill"
  );

  fill.style.width = quest.percent + "%";

  bar.appendChild(fill);

  const footer = questElement(
    "div",
    "quest-footer"
  );

  footer.append(

    questElement(
      "span",
      quest.completed
        ? "quest-success"
        : "quest-meta",

      quest.completed
        ? "✓ Выполнено"
        : "В процессе"
    ),

    questElement(
      "span",
      "quest-meta",

      Math.min(
        quest.progress,
        quest.target
      ) + " / " + quest.target
    )
  );

  card.append(header, bar, footer);

  return card;
}


// ГЛАВНЫЙ ЭКРАН КВЕСТОВ

function renderQuests() {

  const profile = QuestEngine.profile;

  if (!profile) return;

  const content = document.getElementById(
    "quest-content"
  );

  content.replaceChildren();

  if (backend) {
    const weeklyPath = questElement('section', 'quest-card');
    content.append(weeklyPath);
    loadJourneyCard(weeklyPath, renderWeeklyPath);
  }

  const stats = questElement(
    "div",
    "quest-stats"
  );

  stats.append(

    questStat(
      profile.completed + " / " + profile.total,
      "Выполнено заданий"
    ),

    questStat(
      "+" + profile.totalXP + " XP",
      "Награды за всё время"
    )
  );

  content.appendChild(stats);

  const periods = [

    ["daily", "ЕЖЕДНЕВНЫЕ ЗАДАНИЯ"],

    ["weekly", "ЕЖЕНЕДЕЛЬНЫЕ ЗАДАНИЯ"],

    ["monthly", "ЕЖЕМЕСЯЧНЫЕ ЗАДАНИЯ"]
  ];

  periods.forEach(([period, title]) => {

    content.appendChild(

      questElement(
        "div",
        "quest-section-title",
        title
      )
    );

    profile.active
      .filter(quest => quest.period === period)
      .forEach(quest => {

        content.appendChild(
          renderQuestCard(quest)
        );
      });
  });

  content.appendChild(

    questElement(
      "div",
      "quest-meta",
      "Дни отдыха не уменьшают опыт. " +
      "Выполнение определяется автоматически."
    )
  );
}


// ИСТОРИЯ НАГРАД

function getQuestRewards(workouts) {

  return calculateQuests(

    workouts,

    new Date(),

    LifeOS.user?.timezone ||
      "Europe/Moscow"

  ).rewards;
}


// ТЕСТИРОВАНИЕ

function testQuestEngine() {

  const workout = {

    workoutId: "test_001",

    finishedAt: "2026-12-21T12:00:00Z",

    durationMin: 60,

    exercises: [{

      sets: Array.from(
        { length: 5 },
        () => ({
          type: "working",
          techniqueOk: true
        })
      )
    }]
  };

  const now = new Date(
    "2026-12-21T18:00:00Z"
  );

  const result = calculateQuests(
    [workout, workout],
    now,
    "Europe/Moscow"
  );

  const nextDay = calculateQuests(
    [workout],
    new Date("2026-12-22T18:00:00Z"),
    "Europe/Moscow"
  );

  const empty = calculateQuests(
    [],
    now,
    "Europe/Moscow"
  );

  if (
    result.totalXP !== 35 ||
    result.completed !== 2 ||
    result.rewards.length !== 2 ||
    nextDay.totalXP !== 35 ||
    nextDay.completed !== 0 ||
    empty.totalXP !== 0 ||
    questPeriodKey(
      "2026-12-27",
      "weekly"
    ) !== "2026-12-21"
  ) {

    throw new Error("Quest Engine test failed");
  }

  console.log("Quest Engine: OK");
}

testQuestEngine();
