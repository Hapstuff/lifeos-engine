type Check = (value: unknown) => boolean;
type Shape = { required?: Record<string, Check>; optional?: Record<string, Check> };

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function matches(value: unknown, { required = {}, optional = {} }: Shape): boolean {
  if (!object(value)) return false;
  for (const [key, check] of Object.entries(required)) {
    if (!Object.hasOwn(value, key) || !check(value[key])) return false;
  }
  return Object.keys(value).every(key => Object.hasOwn(required, key) ||
    (Object.hasOwn(optional, key) && optional[key](value[key])));
}

const uuid: Check = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const text = (length: number): Check => value => typeof value === 'string' &&
  value.length <= length && !value.includes('\0');
const number = (min: number, max: number, integer = true): Check => value =>
  typeof value === 'number' && Number.isFinite(value) && (!integer || Number.isInteger(value)) &&
  value >= min && value <= max;
const name: Check = value => typeof value === 'string' && value.trim() !== '' && text(100)(value) &&
  !/^[=+@-]|[\x00-\x1f\x7f]/.test(value.trim());
const notes: Check = value => typeof value === 'string' && text(500)(value) && !/^\s*[=+@-]/.test(value);
const bool: Check = value => typeof value === 'boolean';
const query: Shape = { optional: { query: text(100), offset: number(0, 1000000), limit: number(1, 200) } };
const period: Shape = { optional: { days: number(1, 3650) } };
const history: Shape = { optional: { days: number(0, 3650), offset: number(0, 1000000), limit: number(1, 50) } };
const exerciseHistory: Shape = { ...period, required: { exerciseId: uuid } };
const planOptions: Record<string, Check> = {
  sets: number(1, 20), repMin: number(1, 100), repMax: number(1, 100), rest: number(0, 3600),
  weight: number(0, 1000, false), weightStep: number(0, 100, false)
};
const planShape: Check = value => matches(value, { optional: planOptions });
const setShape: Check = value => matches(value, {
  required: { type: v => v === 'working' || v === 'warmup', techniqueOk: bool },
  optional: {
    weight: number(0, 1000, false), reps: number(1, 300),
    rir: v => v === '' || v === null || number(0, 20)(v), notes,
    durationSec: number(0.001, 86400, false), distanceM: number(0.001, 1000000, false)
  }
});

const reads: Record<string, Shape> = {
  getExercises: query, getPrograms: {}, getProgram: { required: { programId: uuid } },
  getActiveWorkout: {}, getWorkoutState: { required: { workoutId: uuid } },
  getRestTimer: { required: { setId: uuid } }, getActiveRestTimer: {},
  getPreviousResults: { required: { planExerciseId: uuid } },
  getTrainingHistory: history, getWorkoutHistory: history,
  getTrainingHistoryDetails: { required: { workoutId: uuid } },
  getTrainingStats: { optional: { days: number(0, 3650) } },
  getMuscleGroupStats: period, getPersonalRecords: {}, getWeeklyReport: {},
  getExerciseProgress: exerciseHistory, getExerciseHistory: exerciseHistory,
  getBodyMetrics: { optional: { offset: number(0, 1000000), limit: number(1, 50) } }
};

const writes: Record<string, Shape> = {
  createProgram: { required: { name } },
  renameProgram: { required: { programId: uuid, name } },
  archiveProgram: { required: { programId: uuid } },
  createProgramDay: { required: { programId: uuid, name } },
  renameProgramDay: { required: { dayId: uuid, name } },
  deleteProgramDay: { required: { dayId: uuid } },
  addExerciseToDay: { required: { dayId: uuid, exerciseId: uuid, options: planShape } },
  editProgramExercise: { required: { dayId: uuid, planExerciseId: uuid, options: planShape } },
  deleteProgramExercise: { required: { dayId: uuid, planExerciseId: uuid } },
  moveProgramExercise: { required: { dayId: uuid, planExerciseId: uuid, delta: v => v === 1 || v === -1 } },
  startWorkout: { required: { dayId: uuid } }, startFreeWorkout: {},
  addFreeExercise: { required: { workoutId: uuid, exerciseId: uuid }, optional: { options: planShape } },
  removeFreeExercise: { required: { workoutId: uuid, planExerciseId: uuid } },
  cancelFreeWorkout: { required: { workoutId: uuid } },
  logSet: { required: { workoutId: uuid, planExerciseId: uuid, options: setShape } },
  finishWorkout: { required: { workoutId: uuid }, optional: { notes } },
  applyProgression: { required: { workoutId: uuid } },
  adjustRestTimer: { required: { setId: uuid, deltaSeconds: number(-3600, 3600) } },
  finishRestTimer: { required: { setId: uuid } }
};

export function trainingRequest(payload: Record<string, unknown> | null) {
  if (!payload || typeof payload.action !== 'string' ||
      Object.keys(payload).some(key => !['action', 'data', 'requestId'].includes(key))) return null;
  const action = payload.action;
  const writing = Object.hasOwn(writes, action);
  const shape = writing ? writes[action] : Object.hasOwn(reads, action) ? reads[action] : null;
  if (!shape || (writing ? !uuid(payload.requestId) : Object.hasOwn(payload, 'requestId'))) return null;
  const data = Object.hasOwn(payload, 'data') ? payload.data : {};
  if (!object(data) || !matches(data, shape)) return null;
  return { action, data, requestId: writing ? payload.requestId as string : null };
}
