
// LifeOS — Progression UI v1.0

const ProgressionModule = {
  installed: false,
  requestId: 0
};

function progressionElement(tag, text, color) {

  const element = document.createElement(tag);

  element.textContent = text;

  if (color) element.style.color = color;

  return element;
}

function progressionCard(title) {

  const card = document.createElement("div");

  card.className = "workout-card";

  const heading = progressionElement("div", title);

  heading.className = "workout-title";

  card.appendChild(heading);

  return card;
}

function progressionLine(card, text, color) {

  const line = progressionElement("div", text, color);

  line.className = "workout-meta";

  card.appendChild(line);

  return line;
}


// ПРОШЛАЯ ТРЕНИРОВКА

async function renderPreviousResults(planExerciseId) {

  const requestId = ++ProgressionModule.requestId;

  const content = document.getElementById(
    "workout-exercise-content"
  );

  if (!content) return;

  document.getElementById("previous-results-card")
    ?.remove();

  const card = progressionCard("Предыдущая тренировка");

  card.id = "previous-results-card";

  const loading = progressionLine(
    card,
    "Загрузка результатов..."
  );

  content.insertBefore(
    card,
    content.children[1] || null
  );

  try {

    const result = await api("getPreviousResults", {
      planExerciseId
    });

    if (
      requestId !== ProgressionModule.requestId ||
      !card.isConnected
    ) return;

    loading.remove();

    if (!result || !result.sets?.length) {

      progressionLine(
        card,
        "Это первое выполнение упражнения"
      );

      return;
    }

    const date = new Date(result.date);

    if (!Number.isNaN(date.getTime())) {

      progressionLine(
        card,
        date.toLocaleDateString("ru-RU")
      );
    }

    const table = document.createElement("table");

    table.className = "workout-set-table";

    const head = document.createElement("thead");
    const header = document.createElement("tr");

    ["Подход", "Вес, кг", "Повторения", "RIR"]
      .forEach(text => {

        header.appendChild(
          progressionElement("th", text)
        );
      });

    head.appendChild(header);

    const body = document.createElement("tbody");

    result.sets.forEach((set, index) => {

      const row = document.createElement("tr");

      [
        index + 1,
        formatNumber(set.weight),
        set.reps,
        set.rir === "" || set.rir == null
          ? "—"
          : set.rir
      ].forEach(value => {

        row.appendChild(
          progressionElement("td", value)
        );
      });

      body.appendChild(row);
    });

    table.append(head, body);

    card.appendChild(table);

  } catch (error) {

    if (card.isConnected) {

      loading.textContent =
        "Не удалось загрузить прошлые результаты";
    }
  }
}


// РЕКОМЕНДАЦИИ ПОСЛЕ ТРЕНИРОВКИ

function renderProgressionSummary(result) {

  const content = document.getElementById(
    "workout-summary-content"
  );

  if (!content) return;

  document.getElementById("progression-summary")
    ?.remove();

  const wrapper = document.createElement("div");

  wrapper.id = "progression-summary";
  wrapper.className = "workout-list";

  if (result.progressionApplied === false) {

    const card = progressionCard(
      "Нагрузка не обновлена"
    );

    progressionLine(
      card,
      result.progressionError ||
        "Не удалось применить прогрессию",
      "#fbbf24"
    );

    const retry = document.createElement("button");

    retry.className = "workout-primary";
    retry.textContent = "Повторить обновление нагрузки";

    retry.onclick = async () => {

      retry.disabled = true;

      try {

        const progression = await api(
          "applyProgression",
          { workoutId: result.workoutId }
        );

        renderProgressionSummary({
          ...result,
          progression,
          progressionApplied: true
        });

      } catch (error) {

        retry.disabled = false;
        alert(error.message);
      }
    };

    card.appendChild(retry);
    wrapper.appendChild(card);

  } else {

    const results = Array.isArray(result.progression)
      ? result.progression
      : [];

    if (!results.length) return;

    const title = progressionElement(
      "div",
      "Нагрузка на следующую тренировку"
    );

    title.className = "workout-title";

    wrapper.appendChild(title);

    results.forEach(item => {

      const card = progressionCard(
        item.exerciseName || "Упражнение"
      );

      if (item.action === "increase") {

        card.style.borderColor = "#166534";

        progressionLine(
          card,
          "↑ Вес увеличен",
          "#4ade80"
        );

        const weight = progressionElement(
          "div",
          formatNumber(item.currentWeight) +
            " → " +
            formatNumber(item.nextWeight) +
            " кг",
          "#4ade80"
        );

        weight.style.fontSize = "24px";
        weight.style.fontWeight = "700";
        weight.style.marginTop = "12px";

        card.appendChild(weight);

      } else if (item.action === "review") {

        progressionLine(
          card,
          "Проверь нагрузку",
          "#fbbf24"
        );

        progressionLine(
          card,
          "Текущий вес: " +
            formatNumber(item.currentWeight) +
            " кг"
        );

      } else {

        progressionLine(
          card,
          "Вес сохранён",
          "#a5b4fc"
        );

        progressionLine(
          card,
          formatNumber(item.currentWeight) + " кг"
        );
      }

      progressionLine(
        card,
        item.reason || ""
      );

      wrapper.appendChild(card);
    });
  }

  content.insertBefore(
    wrapper,
    content.lastElementChild
  );
}


// ПОДКЛЮЧЕНИЕ К WORKOUT MODULE

function installProgressionModule() {

  if (ProgressionModule.installed) return;

  if (
    typeof renderWorkoutExercise !== "function" ||
    typeof renderWorkoutSummary !== "function"
  ) {
    throw new Error("Workout Module не загружен");
  }

  const originalExercise = renderWorkoutExercise;

  renderWorkoutExercise = function(planExerciseId) {

    originalExercise(planExerciseId);

    renderPreviousResults(planExerciseId);
  };

  const originalSummary = renderWorkoutSummary;

  renderWorkoutSummary = function(result) {

    originalSummary(result);

    renderProgressionSummary(result);
  };

  ProgressionModule.installed = true;
}
