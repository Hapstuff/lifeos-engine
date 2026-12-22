// LifeOS — Exercise Icons Engine v1.0.0

const ExerciseIcons = {
  version: "1.0.0",
  basePath: "./assets/exercises/",
  available: new Set(
    Array.from(
      { length: 10 },
      (_, i) => "EX" + String(i + 1).padStart(4, "0")
    )
  ),
  fallback: {
    "Грудь": "🏋️",
    "Спина": "💪",
    "Ноги": "🦵",
    "Задняя поверхность бедра": "🦵",
    "Плечи": "💪",
    "Бицепс": "💪",
    "Трицепс": "💪",
    "Кор": "🎯",
    "Кардио": "🏃"
  }
};

function getExerciseIconUrl(exerciseId) {
  const id = String(exerciseId || "").trim();

  if (!ExerciseIcons.available.has(id)) {
    return null;
  }

  return ExerciseIcons.basePath + id + ".webp";
}

function createExerciseIcon(exercise, size = 72) {
  const id = exercise.exercise_id || exercise.exerciseId;
  const group = exercise.muscle_group || exercise.muscleGroup;
  const url = getExerciseIconUrl(id);

  const container = document.createElement("div");

  container.className = "exercise-icon";

  Object.assign(container.style, {
    width: size + "px",
    height: size + "px",
    flexShrink: "0",
    borderRadius: "12px",
    overflow: "hidden",
    background: "#202020",
    display: "flex",
    alignItems: "center",
    justifyContent: "center"
  });

  function showFallback() {
    container.replaceChildren();
    container.textContent =
      ExerciseIcons.fallback[group] || "🏋️";
    container.style.fontSize = size * 0.4 + "px";
  }

  if (!url) {
    showFallback();
    return container;
  }

  const image = document.createElement("img");

  image.src = url;
  image.alt = exercise.name || "Упражнение";
  image.loading = "lazy";
  image.decoding = "async";

  Object.assign(image.style, {
    width: "100%",
    height: "100%",
    objectFit: "contain",
    display: "block"
  });

  image.addEventListener("error", showFallback, {
    once: true
  });

  container.appendChild(image);

  return container;
}

console.log(
  "Exercise Icons Engine:",
  ExerciseIcons.available.size,
  "icons available"
);
