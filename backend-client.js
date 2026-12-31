function createLifeOSBackend({ origin, getInitData, fetchRequest = fetch, newRequestId = () => crypto.randomUUID() }) {
  const trainingReads = new Set([
    "getExercises", "getPrograms", "getProgram", "getActiveWorkout", "getWorkoutState",
    "getRestTimer", "getActiveRestTimer", "getPreviousResults", "getTrainingHistory",
    "getWorkoutHistory", "getTrainingHistoryDetails", "getTrainingStats", "getMuscleGroupStats",
    "getPersonalRecords", "getWeeklyReport", "getExerciseHistory", "getExerciseProgress", "getBodyMetrics"
  ]);
  const trainingWrites = new Set([
    "createProgram", "renameProgram", "archiveProgram", "createProgramDay", "renameProgramDay",
    "deleteProgramDay", "addExerciseToDay", "editProgramExercise", "deleteProgramExercise",
    "moveProgramExercise", "startWorkout", "startFreeWorkout", "addFreeExercise", "removeFreeExercise",
    "cancelFreeWorkout", "logSet", "finishWorkout", "applyProgression", "adjustRestTimer", "finishRestTimer"
  ]);
  const rpg = new Set([
    "getXPBalance", "getCharacterProfile", "getSkillsProfile", "getAttributesProfile", "getRankProfile",
    "getDevelopmentProfile", "getXPHistory", "getStreakStatus", "getStreakCalendar", "setStreakGoal"
  ]);
  const socialReads = new Set([
    "getSocialProfile", "getSocialHome", "getFriends", "getFriendRequests", "getBlockedUsers",
    "getSocialPrivacy", "searchSocialUsers", "getFriendSocialProfile", "getFriendComparison", "getSocialNotifications"
  ]);
  const socialWrites = new Set([
    "sendFriendRequest", "acceptFriendRequest", "declineFriendRequest", "cancelFriendRequest",
    "removeFriend", "blockSocialUser", "unblockSocialUser", "updateSocialPrivacy",
    "markSocialNotificationRead", "markAllSocialNotificationsRead"
  ]);

  const sessionMessage = "Сессия LifeOS недоступна. Закрой и заново открой Mini App в Telegram.";
  let session;
  let exchange;

  async function request(path, method, data, token, binary = false) {
    const headers = {};
    if (data !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetchRequest(origin + "/functions/v1/" + path, {
        method, headers, body: JSON.stringify(data), signal: controller.signal,
        redirect: "error", credentials: "omit", cache: "no-store"
      });
      if (!response.ok) {
        const messages = {
          400: "Сервер отклонил параметры запроса.",
          401: sessionMessage,
          403: "Доступ к серверу запрещён.",
          404: "Запись недоступна или была удалена.",
          413: "Выбери более короткий период или меньше листов.",
          409: "Состояние изменилось. Обнови экран и проверь результат.",
          503: "Сервер LifeOS временно недоступен."
        };
        if (response.status === 401 && token) session = undefined;
        const message = path === "telegram-auth" && response.status === 409
          ? sessionMessage
          : messages[response.status] || "Ошибка сервера LifeOS.";
        throw Object.assign(new Error(message), { status: response.status });
      }
      return response.status === 204 ? undefined : binary ? await response.blob() : await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function openSession() {
    const initData = getInitData();
    if (!initData) throw new Error(sessionMessage);
    if (!exchange) {
      exchange = request("telegram-auth", "POST", { initData }).then(result => {
        if (typeof result?.token !== "string" || !Number.isFinite(Date.parse(result.expiresAt))) {
          throw new Error("Сервер вернул некорректную сессию LifeOS.");
        }
        session = result;
      }).catch(() => { throw new Error(sessionMessage); });
    }
    await exchange;
    if (!session || Date.parse(session.expiresAt) <= Date.now()) {
      session = undefined;
      throw new Error(sessionMessage);
    }
    return session.token;
  }

  async function protectedRequest(path, method, data, binary) {
    return request(path, method, data, await openSession(), binary);
  }

  async function actionRequest(path, action, data, writes) {
    const payload = writes ? { action, data, requestId: newRequestId() } : { action, data };
    let result;
    try {
      result = await protectedRequest(path, "POST", payload);
    } catch (error) {
      if (!writes || (!(error instanceof TypeError) && error.name !== "AbortError" && error.status !== 503)) throw error;
      // The first write may have committed even if its response was lost.
      result = await protectedRequest(path, "POST", payload);
    }
    if (result?.ok !== true || !Object.hasOwn(result, "data")) {
      throw new Error("Сервер вернул некорректный ответ.");
    }
    return result.data;
  }

  async function call(action, data = {}) {
    switch (action) {
      case "auth":
        return protectedRequest("lifeos-core/profile", "GET");
      case "getProfile": {
        const [profile, stats] = await Promise.all([
          protectedRequest("lifeos-core/profile", "GET"),
          actionRequest("lifeos-training", "getTrainingStats", { days: 0 }, false)
        ]);
        return { ...profile, stats };
      }
      case "getRestSettings":
        return protectedRequest("lifeos-core/settings", "GET");
      case "sleepLog":
        return protectedRequest("lifeos-core/sleep", "POST", data);
      case "getJourney":
        return protectedRequest("lifeos-core/journey", "POST", data);
      case "updateRestSettings":
        return protectedRequest("lifeos-core/settings", "PATCH", data);
      case "logout":
        try {
          await protectedRequest("telegram-auth/logout", "POST");
        } finally {
          session = undefined;
        }
        return;
      case "getExportPreview":
        return protectedRequest("lifeos-core/export/preview", "POST", data);
      case "downloadAccountXlsx":
        return protectedRequest("lifeos-core/export/xlsx", "POST", data, true);
      case "getAccountXlsxTicket":
        return protectedRequest("lifeos-core/export/ticket", "POST", data);
      case "getExercises":
        if (!Object.hasOwn(data, "limit") && !Object.hasOwn(data, "offset")) {
          const exercises = [];
          const limit = 200;
          for (let offset = 0; ; offset += limit) {
            const page = await actionRequest("lifeos-training", action, { ...data, offset, limit }, false);
            exercises.push(...page);
            if (page.length < limit) return exercises;
          }
        }
        break;
    }
    if (trainingReads.has(action) || trainingWrites.has(action)) {
      return actionRequest("lifeos-training", action, data, trainingWrites.has(action));
    }
    if (socialReads.has(action) || socialWrites.has(action)) {
      return actionRequest("lifeos-social", action, data, socialWrites.has(action));
    }
    if (rpg.has(action)) return actionRequest("lifeos-rpg", action, data, false);
    throw new Error("Операция недоступна в этой версии LifeOS.");
  }

  return { call };
}
