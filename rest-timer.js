// ========================================
// LifeOS Training — Rest Timer v2.1
// ========================================

const RestTimer = {
  timer: null,
  interval: null,
  endsAt: 0,
  plannedSec: 0,
  notified: false,
  busy: false,
  collapsed: false
};


// СОЗДАНИЕ ИНТЕРФЕЙСА

function setupRestTimer() {

  if (document.getElementById("rest-timer-panel")) {
    return;
  }

  const panel = document.createElement("div");

  panel.id = "rest-timer-panel";
  panel.className = "rest-timer-panel";
  panel.hidden = true;

  panel.innerHTML = `
    <div class="rest-timer-header">

      <div class="rest-timer-title">
        ⏱ Отдых <div id="rest-timer-context" class="rest-timer-context"></div>
      </div>

      <div class="rest-timer-mini"
           id="rest-timer-mini">
        00:00
      </div>

      <button class="rest-timer-toggle"
              id="rest-timer-toggle"
              onclick="toggleRestTimer()">
        Свернуть
      </button>

    </div>

    <div class="rest-timer-compact">
      <button class="rest-timer-button" onclick="changeRestTime(30)">+30 с</button>
      <button class="rest-timer-finish" onclick="stopRestTimer()">Готово</button>
      <div class="rest-timer-mini-track"><div id="rest-timer-mini-fill"></div></div>
    </div>
    <div class="rest-timer-body">

      <div class="rest-timer-circle">

        <svg viewBox="0 0 100 100">

          <circle
            class="rest-timer-track"
            cx="50" cy="50" r="46">
          </circle>

          <circle
            class="rest-timer-fill"
            id="rest-timer-fill"
            cx="50" cy="50" r="46">
          </circle>

        </svg>

        <div class="rest-timer-clock">

          <div class="rest-timer-value"
               id="rest-timer-value">
            00:00
          </div>

          <div class="rest-timer-planned"
               id="rest-timer-planned">
          </div>

        </div>

      </div>

      <div class="rest-timer-status"
           id="rest-timer-status">
        Восстановление между подходами
      </div>

      <div class="rest-timer-controls">

        <button class="rest-timer-button"
                onclick="changeRestTime(-30)">
          −30 сек
        </button>

        <button class="rest-timer-button"
                onclick="changeRestTime(30)">
          +30 сек
        </button>

      </div>

      <div class="rest-timer-presets">
        ${[60,90,120,180].map(sec => `<button class="rest-timer-button" onclick="setRestDuration(${sec})">${sec} с</button>`).join("")}
      </div>
      <button class="rest-timer-finish"
              onclick="stopRestTimer()">
        Завершить отдых
      </button>

    </div>
      <div class="rest-timer-error"
           id="rest-timer-error">
      </div>

  `;

  document.body.appendChild(panel);
}


// ФОРМАТИРОВАНИЕ ВРЕМЕНИ

function restFormat(seconds) {

  const value = Math.max(
    0,
    Math.ceil(seconds)
  );

  const minutes = Math.floor(value / 60);

  const remaining = value % 60;

  return String(minutes).padStart(2, "0") +
    ":" +
    String(remaining).padStart(2, "0");
}

function restText(id, text) {

  const element = document.getElementById(id);

  if (element) {
    element.textContent = text;
  }
}


// ЗАПУСК ТАЙМЕРА

function activateRestTimer(timer) {

  if (
    LifeOS.restSettings?.restTimerEnabled === false ||
    !timer ||
    timer.status === "completed" ||
    !timer.setId
  ) {

    hideRestTimer();

    return;
  }

  setupRestTimer();

  const sameSet =
    RestTimer.timer?.setId === timer.setId;

  const oldEnd = RestTimer.endsAt;

  RestTimer.timer = timer;

  const remaining = Math.max(
    0,
    Number(timer.remainingSec || 0)
  );

  const elapsed = Math.max(
    0,
    Number(timer.elapsedSec || 0)
  );

  const end = new Date(timer.endsAt).getTime();

  RestTimer.endsAt = Number.isFinite(end)
    ? end
    : Date.now() + remaining * 1000;

  RestTimer.plannedSec = Math.max(
    0,
    Number(
      timer.plannedRestSec ??
      timer.plannedSec ??
      (remaining + elapsed)
    )
  );

  if (
    !sameSet ||
    RestTimer.endsAt > oldEnd + 1000
  ) {
    RestTimer.notified = false;
  }

  const panel = document.getElementById(
    "rest-timer-panel"
  );

  if (!sameSet) {

    RestTimer.collapsed = true;

    panel.classList.add("collapsed");

    restText(
      "rest-timer-toggle",
      "Развернуть"
    );
  }

  restText("rest-timer-context", [timer.exerciseName, timer.setNumber != null ? "Подход " + timer.setNumber : ""].filter(Boolean).join(" · "));
  panel.hidden = false;

  restText("rest-timer-error", "");

  clearInterval(RestTimer.interval);

  updateRestTimer();

  RestTimer.interval = setInterval(
    updateRestTimer,
    250
  );
}


// ОБРАТНЫЙ ОТСЧЁТ

function updateRestTimer() {

  if (!RestTimer.timer) return;

  const remaining = Math.max(
    0,
    Math.ceil(
      (RestTimer.endsAt - Date.now()) / 1000
    )
  );

  const formatted = restFormat(remaining);

  restText("rest-timer-value", formatted);

  restText("rest-timer-mini", formatted);

  restText(
    "rest-timer-planned",
    "из " + restFormat(RestTimer.plannedSec)
  );

  const ratio = Math.min(
    1,
    remaining / Math.max(1, RestTimer.plannedSec)
  );

  document.getElementById("rest-timer-mini-fill").style.width = (ratio * 100) + "%";
  const fill = document.getElementById(
    "rest-timer-fill"
  );

  fill.style.strokeDashoffset =
    String(289.03 * (1 - ratio));

  const panel = document.getElementById(
    "rest-timer-panel"
  );

  panel.classList.toggle(
    "expired",
    remaining === 0
  );

  if (remaining === 0) {

    restText(
      "rest-timer-status",
      "Время отдыха вышло. Готов к подходу?"
    );

    if (!RestTimer.notified) {

      RestTimer.notified = true;

      notifyRestComplete();
    }

  } else {

    restText(
      "rest-timer-status",
      "Восстановление между подходами"
    );
  }
}


// УВЕДОМЛЕНИЕ

function notifyRestComplete() {

  try {

    telegram?.HapticFeedback
      ?.notificationOccurred("success");

  } catch (error) {}

  try {

    if (navigator.vibrate) {
      navigator.vibrate([200, 100, 200]);
    }

  } catch (error) {}
}


// СВОРАЧИВАНИЕ

function toggleRestTimer() {

  RestTimer.collapsed = !RestTimer.collapsed;

  document.getElementById("rest-timer-panel")
    .classList.toggle(
      "collapsed",
      RestTimer.collapsed
    );

  restText(
    "rest-timer-toggle",
    RestTimer.collapsed
      ? "Развернуть"
      : "Свернуть"
  );
}


// БЛОКИРОВКА КНОПОК

function restSetBusy(value) {

  RestTimer.busy = value;

  document.querySelectorAll(
    ".rest-timer-button, .rest-timer-finish"
  ).forEach(button => {

    button.disabled = value;

  });
}


// ИЗМЕНЕНИЕ ВРЕМЕНИ

function setRestDuration(seconds) {
  if (!RestTimer.timer || RestTimer.busy) return;
  const delta = seconds - RestTimer.plannedSec;
  if (delta) return changeRestTime(delta);
}

async function changeRestTime(deltaSeconds) {

  if (!RestTimer.timer || RestTimer.busy) {
    return;
  }

  restSetBusy(true);

  try {

    const setId = RestTimer.timer.setId;

    const timer = await api("adjustRestTimer", {

      setId,

      deltaSeconds

    });

    activateRestTimer(timer);

  } catch (error) {

    restText(
      "rest-timer-error",
      error.message
    );

  } finally {

    restSetBusy(false);
  }
}


// ЗАВЕРШЕНИЕ ОТДЫХА

async function stopRestTimer() {

  if (!RestTimer.timer || RestTimer.busy) {
    return;
  }

  restSetBusy(true);

  try {

    await api("finishRestTimer", {

      setId: RestTimer.timer.setId

    });

    hideRestTimer();

    hapticFeedback();

  } catch (error) {

    restText(
      "rest-timer-error",
      error.message
    );

  } finally {

    restSetBusy(false);
  }
}


// СКРЫТИЕ ТАЙМЕРА

function hideRestTimer() {

  clearInterval(RestTimer.interval);

  RestTimer.interval = null;
  RestTimer.timer = null;
  RestTimer.notified = false;

  const panel = document.getElementById(
    "rest-timer-panel"
  );

  if (panel) {
    panel.hidden = true;
  }
}


// ВОССТАНОВЛЕНИЕ С СЕРВЕРА

async function restoreRestTimer() {

  const timer = await api(
    "getActiveRestTimer"
  );

  activateRestTimer(timer);
}


// ИНТЕГРАЦИЯ С LIFEOS

const restOriginalApi = api;

function activateSavedSetTimer(workout) {
  const set = workout.sets.at(-1);
  if (!set || set.rest_ended_at || set.planned_rest_sec == null || !set.set_finished_at) {
    hideRestTimer();
    return;
  }
  const started = Date.parse(set.set_finished_at);
  const ends = started + set.planned_rest_sec * 1000;
  activateRestTimer({
    setId: set.set_id,
    setNumber: set.set_number,
    exerciseName: workout.exercises.find(exercise => exercise.plan_exercise_id === set.plan_exercise_id)?.name,
    plannedRestSec: set.planned_rest_sec,
    startedAt: set.set_finished_at,
    endsAt: new Date(ends).toISOString()
  });
}

api = async function(action, data = {}) {

  if (backend && action === "logSet") {
    if (RestTimer.busy) throw new Error("Дождись обновления таймера");
    restSetBusy(true);
    try {
      // The write closes the previous rest interval and returns the saved set.
      const state = await restOriginalApi(action, data);
      try {
        activateSavedSetTimer(state);
      } catch (error) {
        console.error("Rest timer could not display the saved set", error.message);
      }
      return state;
    } finally {
      restSetBusy(false);
    }
  }

  if (action === "cancelFreeWorkout") {
    if (RestTimer.busy) throw new Error("Дождись обновления таймера");
    restSetBusy(true);
    try { const result=await restOriginalApi(action,data); hideRestTimer(); return result; }
    finally { restSetBusy(false); }
  }
  const isWorkoutWrite =
    action === "logSet" ||
    action === "finishWorkout";

  if (isWorkoutWrite) {

    if (RestTimer.busy) {
      throw new Error(
        "Дождись обновления таймера"
      );
    }

    // Закрываем предыдущий отдых перед
    // записью нового подхода или завершением.

    restSetBusy(true);

    try {

      const previous = await restOriginalApi(
        "getActiveRestTimer"
      );

      if (
        previous?.setId &&
        previous.status !== "completed"
      ) {

        await restOriginalApi(
          "finishRestTimer",
          { setId: previous.setId }
        );

        hideRestTimer();
      }

      const result = await restOriginalApi(
        action,
        data
      );

      if (action === "logSet") {

        try {

          const timer = await restOriginalApi(
            "getActiveRestTimer"
          );

          activateRestTimer(timer);

        } catch (error) {

          // Подход уже сохранён.
          // Не повторяем его запись.

          console.error(
            "Rest timer loading failed",
            error.message
          );

          alert(
            "Подход сохранён. " +
            "Не удалось загрузить таймер. " +
            "Открой тренировку повторно."
          );
        }
      }

      if (action === "finishWorkout") {
        hideRestTimer();
      }

      return result;

    } finally {

      restSetBusy(false);
    }
  }

  const result = await restOriginalApi(
    action,
    data
  );

  if (
    action === "getWorkoutState" ||
    action === "startWorkout" || action === "startFreeWorkout"
  ) {

    if (!RestTimer.busy) {

      try {

        await restoreRestTimer();

      } catch (error) {

        console.error(
          "Rest timer restore failed",
          error.message
        );
      }
    }
  }

  return result;
};


// ВОЗВРАЩЕНИЕ В ПРИЛОЖЕНИЕ

document.addEventListener(
  "visibilitychange",
  async () => {

    if (
      document.visibilityState !== "visible" ||
      !LifeOS.initialized ||
      RestTimer.busy
    ) {
      return;
    }

    updateRestTimer();

    restSetBusy(true);

    try {

      await restoreRestTimer();

    } catch (error) {

      console.error(
        "Rest timer sync failed",
        error.message
      );

    } finally {

      restSetBusy(false);
    }
  }
);


// ИНИЦИАЛИЗАЦИЯ

document.addEventListener(
  "DOMContentLoaded",
  setupRestTimer
);
