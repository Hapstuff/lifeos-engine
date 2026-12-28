# LifeOS · INF.1 — Infrastructure Audit

INF.1 завершён в режиме чтения. Аудит охватывает исходники frontend, схему Google Sheets, опубликованный снимок Apps Script версии 32 и видимый триггер резервного копирования. Единственное изменение в рабочем дереве — этот отчёт. INF.2 ожидает согласования.

## Окружение и контрольная точка

| Проверка | Результат |
|---|---|
| GitHub | Удалённый репозиторий доступен через разрешённый сетевой вызов. Копия получена в `D:\LifeOS`. GitHub возвращает одну ветку `main`, тегов в ответе нет. |
| База сравнения | `main`, `83a951335667e630209cf2ec8f472c0bc9e0d04b`, 25.12.2026. Перед созданием отчёта рабочее дерево было чистым. |
| Версия | `app.js` и футер показывают 1.10.0, текущий HEAD уже включает Finance. В задании указан 2.0.0-dev2. Соответствие HEAD активным деплоям и точный коммит стабильной 1.10.0 требуют сверки. |
| Инструменты | Git 2.55.0.windows.3, Node 24.21.0, npm.cmd 11.19.0, gh 2.100.0. Docker, Supabase CLI, psql и clasp не обнаружены в PATH. Проверка WSL не показала доступного окружения. |
| clasp | Реестр npm вернул @google/clasp 3.4.1 с Node >=20. Локальный Node подходит. Глобальный npm-каталог отсутствует, установка и OAuth не проверялись. |
| Локальная разработка | Статика отдаётся локально через Node. Полноценная проверка Mini App потребует dev-авторизации и отдельного тестового API. Для базы выбрать согласованный контейнерный runtime или отдельный удалённый Supabase dev-проект с синтетическими данными. |

[Репозиторий LifeOS](https://github.com/Hapstuff/lifeos-engine) · [Локальная разработка Supabase](https://supabase.com/docs/guides/local-development/cli/getting-started)

## Текущая архитектура и файлы

```text
Telegram Mini App SDK → статический frontend (GitHub Pages)
    → app.js: POST action, initData, data → endpoint Apps Script
    → Google Sheets / Telegram (экспорт по спецификации)
```

По исходникам `app.js` хранит состояние LifeOS и навигацию, загружает ресурсы по мере необходимости и обрабатывает ответы `ok/data/message`. Клиент передаёт Telegram initData в запросах, ждёт до 90 секунд и после завершения тренировки обновляет затронутые экраны. Серверная сверка по версии 32 приведена ниже. Параллельная загрузка уже применяется. В `analytics.js` есть кеш в памяти на 60 секунд по периоду и параллельные запросы детализации истории, которые полезно измерить в тестовом окружении. Для клиентской миграции учитывать текущие гонки загрузки и поздние ответы после смены пользователя.

В Git 141 файл. Полная команда инвентаризации — `git ls-files`. Группы покрывают все отслеживаемые пути:

| Файлы | Назначение |
|---|---|
| `README.md`, `index.html`, `app.js`, `design-system.css` | Вход, навигация, API и Design System 2.1 |
| `analytics.js/css`, `history.js/css`, `exercises.js/css`, `programs.js/css`, `workout.js/css`, `rest-timer.js/css`, `progression.js`, `exercise-icons.js` | Каталог, планы, тренировки, история, аналитика |
| `engine.js`, `development-home.js`, `rpg.js/css`, `character.js/css`, `skills.js/css`, `streak.js/css`, `quests.js/css` | Личный прогресс, дисциплина и представления RPG |
| `settings.js/css`, `friends.js/css` | Настройки, экспорт, социальные экраны и уведомления |
| `finance.js/css` | Финансовые экраны и клиентские вызовы |
| `assets/exercises/EX0001.webp` … `EX0105.webp` | 105 иллюстраций упражнений |

В видимой истории Git нет `*.gs` и `appsscript.json`. Опубликованный frontend и редактор GAS через веб-инструмент открыть не удалось. Схема вызовов ниже установлена по локальной копии.

## API, наблюдаемое во frontend

Названия получены из прямых вызовов и обёрток с переменным action. Наличие вызова подтверждает контракт клиента. Регистрация серверного метода, точная схема запроса и ответа, ошибки и права доступа подлежат сверке с GAS.

| Область | Методы |
|---|---|
| Сессия и профиль | `auth`, `getProfile` |
| Каталог и программы | `getExercises`, `getPrograms`, `getProgram`, `createProgram`, `renameProgram`, `archiveProgram`, `createProgramDay`, `renameProgramDay`, `deleteProgramDay`, `addExerciseToDay`, `editProgramExercise`, `moveProgramExercise`, `deleteProgramExercise` |
| Тренировки | `getActiveWorkout`, `getWorkoutState`, `startWorkout`, `startFreeWorkout`, `cancelFreeWorkout`, `addFreeExercise`, `removeFreeExercise`, `logSet`, `finishWorkout` |
| Таймер и прогрессия | `getActiveRestTimer`, `adjustRestTimer`, `finishRestTimer`, `applyProgression`, `getPreviousResults` |
| История и аналитика | `getTrainingHistory`, `getTrainingHistoryDetails` |
| RPG и дисциплина | `getCharacterProfile`, `getDevelopmentProfile`, `getRankProfile`, `getSkillsProfile`, `getXPHistory`, `getStreakCalendar`, `getStreakStatus`, `setStreakGoal` |
| Social | `getSocialHome`, `getSocialProfile`, `searchSocialUsers`, `getFriends`, `getFriendRequests`, `sendFriendRequest`, `acceptFriendRequest`, `declineFriendRequest`, `cancelFriendRequest`, `removeFriend`, `getFriendSocialProfile`, `getFriendComparison`, `getBlockedUsers`, `blockSocialUser`, `unblockSocialUser`, `getSocialPrivacy`, `updateSocialPrivacy`, `getSocialNotifications`, `markSocialNotificationRead`, `markAllSocialNotificationsRead` |
| Экспорт | `getExportPreview`, `sendAccountXlsx` |
| Finance | `financeAllocateSaving`, `financeCreateAccount`, `financeCreateBudget`, `financeCreateSaving`, `financeCreateTransaction`, `financeGetAccounts`, `financeGetAnalytics`, `financeGetBudget`, `financeGetCategories`, `financeListAssets`, `financeListBudgets`, `financeListObligations`, `financeListSavings`, `financeListTransactions`, `financeSeedCategories` |

### Зависимости, которые нужно подтвердить по серверному коду

- Каждый пользовательский API опирается на идентификацию. Тренировки используют каталог, планы, историю и таймер. Клиент после `finishWorkout` обновляет RPG и streak, сбрасывает аналитический кеш.
- Серверный поток — завершение тренировки → события XP и обновление дисциплины → рассчитанный профиль. Порядок записи, критерий качественного подхода, начисления за достижения, границы закрытия недель и дедупликацию сверить на версии GAS из deployment. Подтверждённые правила перечислены в разделе серверного аудита.
- Социальные профили и сравнение зависят от тренировочных и RPG-проекций и правил приватности. Проверить обработку блока в обе стороны и исключение Telegram ID, закрытой истории и данных здоровья.
- Экспорт и резервное копирование могут обходить обычные API. Инвентаризировать выбор листов, Telegram-доставку, триггеры, владельца, хранение и восстановление. Отдельных вкладок для достижений и таймеров в книге нет. Способ хранения или вычисления установить по GAS.

## Инвентарь Google Sheets

Авторизованный коннектор подтвердил 39 вкладок. Прочитана только первая строка 38 вкладок и ограниченные столбцы справочников Skills и Attributes. `README` — служебная вкладка, из неё данные не читались. Это список заголовков, типы, ограничения и статистику данных следует подтвердить отдельно.

| Вкладка | Наблюдаемые колонки |
|---|---|
| `Finance_Settings` | `user_id`, `base_currency`, `month_start_day`, `hide_balances`, `created_at`, `updated_at` |
| `Finance_Currencies` | `currency_code`, `name`, `symbol`, `decimal_places`, `is_active` |
| `Finance_Exchange_Rates` | `rate_id`, `base_currency`, `quote_currency`, `rate`, `rate_date`, `source`, `created_at` |
| `Finance_Accounts` | `account_id`, `user_id`, `name`, `account_type`, `currency_code`, `icon_key`, `color`, `include_in_net_worth`, `status`, `sort_order`, `created_at`, `updated_at` |
| `Finance_Categories` | `category_id`, `user_id`, `parent_id`, `name`, `category_type`, `icon_key`, `color`, `is_active`, `sort_order`, `created_at`, `updated_at` |
| `Finance_Transactions` | `transaction_id`, `user_id`, `transaction_type`, `category_id`, `transaction_date`, `description`, `status`, `event_key`, `related_transaction_id`, `source_type`, `source_id`, `created_at`, `updated_at` |
| `Finance_Postings` | `posting_id`, `transaction_id`, `user_id`, `account_id`, `amount_minor`, `currency_code`, `base_currency`, `base_amount_minor`, `exchange_rate`, `created_at` |
| `Finance_Budgets` | `budget_id`, `user_id`, `name`, `period_start`, `period_end`, `currency_code`, `planned_income_minor`, `expense_limit_minor`, `status`, `created_at`, `updated_at` |
| `Finance_Budget_Items` | `budget_item_id`, `budget_id`, `category_id`, `limit_minor`, `created_at`, `updated_at` |
| `Finance_Savings` | `saving_id`, `user_id`, `name`, `saving_type`, `target_amount_minor`, `currency_code`, `target_date`, `status`, `icon_key`, `created_at`, `updated_at` |
| `Finance_Savings_Entries` | `entry_id`, `saving_id`, `user_id`, `account_id`, `amount_minor`, `transaction_id`, `event_key`, `entry_date`, `created_at` |
| `Finance_Debts` | `debt_id`, `user_id`, `account_id`, `name`, `debt_type`, `counterparty`, `principal_minor`, `currency_code`, `interest_rate`, `payment_minor`, `start_date`, `due_date`, `status`, `created_at`, `updated_at` |
| `Finance_Recurring` | `recurring_id`, `user_id`, `name`, `transaction_type`, `account_id`, `target_account_id`, `category_id`, `amount_minor`, `currency_code`, `frequency`, `interval`, `start_date`, `next_due_date`, `end_date`, `status`, `created_at`, `updated_at` |
| `Finance_Assets` | `asset_id`, `user_id`, `account_id`, `asset_type`, `name`, `ticker`, `currency_code`, `status`, `created_at`, `updated_at` |
| `Finance_Asset_Events` | `asset_event_id`, `asset_id`, `user_id`, `transaction_id`, `event_type`, `quantity`, `unit_price`, `amount_minor`, `fee_minor`, `currency_code`, `event_date`, `event_key`, `created_at` |
| `Skills` | `skill_id`, `name`, `description`, `attribute_key`, `source_module`, `icon_key`, `color`, `is_active`, `sort_order` |
| `Skill_XP_Ledger` | `skill_xp_id`, `user_id`, `skill_id`, `source_module`, `source_type`, `source_id`, `event_key`, `xp_amount`, `description`, `earned_at`, `created_at` |
| `Attributes` | `attribute_key`, `name`, `description`, `base_value`, `icon_key`, `color`, `sort_order` |
| `Ranks` | `rank_id`, `name`, `min_level`, `description`, `icon_key`, `color`, `sort_order` |
| `Social_Profiles` | `user_id`, `public_id`, `display_name`, `bio`, `avatar_key`, `created_at`, `updated_at` |
| `Friendships` | `friendship_id`, `pair_key`, `requester_id`, `recipient_id`, `status`, `created_at`, `updated_at`, `accepted_at` |
| `Social_Privacy` | `user_id`, `discoverable`, `allow_friend_requests`, `show_xp`, `show_achievements`, `show_streak`, `show_activity`, `show_workout_history`, `show_records`, `show_skills`, `show_rank`, `updated_at` |
| `Social_Blocks` | `block_id`, `blocker_id`, `blocked_id`, `created_at` |
| `Social_Notifications` | `notification_id`, `user_id`, `actor_id`, `type`, `source_id`, `event_key`, `is_read`, `created_at`, `read_at` |
| `Streak_Goals` | `goal_id`, `user_id`, `weekly_target`, `effective_from`, `created_at` |
| `Streak_Weeks` | `week_id`, `user_id`, `week_start`, `week_end`, `goal_id`, `weekly_target`, `completed_workouts`, `status`, `streak_after`, `closed_at` |
| `XP_Ledger` | `xp_id`, `user_id`, `source_module`, `source_type`, `source_id`, `event_key`, `xp_amount`, `description`, `earned_at`, `created_at` |
| `Users` | `user_id`, `telegram_id`, `display_name`, `timezone` |
| `Exercises` | `exercise_id`, `name`, `muscle_group`, `equipment`, `tracking_type`, `default_rest_sec`, `load_basis` |
| `Programs` | `program_id`, `user_id`, `name`, `status` |
| `Program_Days` | `day_id`, `program_id`, `day_order`, `name` |
| `Program_Exercises` | `plan_exercise_id`, `day_id`, `exercise_id`, `exercise_order`, `target_sets`, `rep_min`, `rep_max`, `target_weight_kg`, `planned_rest_sec`, `rule_id` |
| `Workouts` | `workout_id`, `user_id`, `day_id`, `started_at`, `finished_at`, `status`, `notes` |
| `Sets` | `set_id`, `workout_id`, `exercise_id`, `plan_exercise_id`, `set_number`, `set_type`, `weight_kg`, `reps`, `duration_sec`, `distance_m`, `rir`, `technique_ok`, `set_started_at`, `set_finished_at`, `planned_rest_sec`, `actual_rest_sec`, `rest_ended_at`, `notes` |
| `Progression` | `rule_id`, `method`, `weight_step_kg`, `stall_sessions`, `notes` |
| `Body_Metrics` | `metric_id`, `user_id`, `measured_at`, `body_weight_kg`, `waist_cm`, `notes` |
| `Settings` | `user_id`, `setting_key`, `setting_value` |
| `Data_Dictionary` | `table_name`, `field_name`, `description` |

### Предполагаемые связи по колонкам

- `Users.user_id` → `Programs`, `Workouts`, `Body_Metrics`, `Settings`, оба XP-журнала, обе таблицы streak, `Social_Profiles`, `Social_Privacy` и получатель `Social_Notifications`. Сохранить `telegram_id` как приватный идентификатор сопоставления и `Social_Profiles.public_id` как публичный.
- `Programs → Program_Days → Program_Exercises`. `Program_Exercises` ссылается на `Exercises` и кандидата `Progression.rule_id`. `Workouts.day_id` связывает тренировку с днём. `Sets` ссылается на тренировку, упражнение и опциональный элемент плана. Проверить свободные тренировки, архивирование программ и удаление дней или элементов плана до выбора FK и политики удаления.
- `Skill_XP_Ledger.skill_id → Skills.skill_id`, `Skills.attribute_key → Attributes.attribute_key`. `source_type/source_id` в журналах — кандидат на полиморфную ссылку. Проверить состав уникального ключа для `event_key` и отсутствие повторов до фиксации ограничений. Ранги — справочник по `min_level`.
- `Streak_Weeks.goal_id → Streak_Goals.goal_id`. Проверить снимок цели, недельные границы по `Users.timezone`, DST и уникальность недели пользователя.
- В `Friendships` обе стороны, в `Social_Blocks` блокирующий и заблокированный, в `Social_Notifications` получатель и актор относятся к Users. Кандидаты уникальности — пара друзей по `pair_key`, направленная пара блокировки, событие уведомления. Проверить допустимые статусы и смысл `source_id`.
- Финансовые связи видны по заголовкам: транзакции → проводки → счета, категории → родительская категория, бюджеты → статьи → категории, накопления → записи → счёт/транзакция, активы → события → транзакция. Долги и регулярные операции ссылаются на счета, регулярные операции также на категорию. Пользователь и валюта используются в нескольких листах. Финансовая ветвь исключается целиком по явному списку из 15 вкладок выше.

## Finance, CAP и история RPG

1. Сохранить текущий Git-коммит как точку восстановления. Перед удалением активных финансовых компонентов получить защищённый архив GAS и согласованную резервную копию книги, проверить восстановление на отдельной копии. Этот этап не создавал архив рабочей базы.
2. Убрать из будущего frontend кнопку и экран Finance в `index.html`, загрузку `finance.js/css`, ветку и заголовок Finance в `app.js`. Проверить навигацию, уведомления, настройки и экран персонажа. `skills.js` содержит подпись модуля Finance, даже если навык выключен.
3. `Attributes` содержит CAP («Капитал»). `Skills` содержит `SK004` («Финансовая грамотность») с `attribute_key=CAP`, `source_module=finance`, `is_active=false`. `character.js` требует ровно шесть уникальных характеристик из списка с CAP. Согласовать одновременно контракт профиля и проверку frontend. Предложение — скрыть CAP и SK004 из активных проекций и прекратить финансовые начисления, сохранив подлинную историю в защищённом архиве.
4. Перед выбором правил переноса проверить по GAS и агрегатам `XP_Ledger` и `Skill_XP_Ledger`: есть ли финансовые события, влияют ли они на опубликованный totalXP, уровни, ранги, навыки и достижения. Если влияют, согласовать сохранение достигнутого прогресса без переноса финансовых строк и без повторного начисления. До этого общий журнал нельзя импортировать целиком. Аналогично проверить `Settings`, `Data_Dictionary`, социальные проекции, экспорт, backup и GAS-триггеры.
5. В новом API и схеме применять явный список разрешённых нефинансовых объектов. Исходные финансы архивируются в LifeOS, Finora остаётся отдельно. Проверить отсутствие финансовых методов, таблиц, экспортов и активных наград тестами перед переключением.

## Целевая архитектура для согласования

```text
Telegram Mini App → существующий HTML/CSS/Vanilla JS
    → API-клиент, состояние и кеш текущей сессии
    → Supabase Edge Functions → PostgreSQL RPC/SQL → таблицы с RLS
                                 ↘ задания экспорта и резервного копирования
```

Отдельный проект LifeOS и отдельное dev-окружение. Edge Function валидирует Telegram initData на сервере и устанавливает проверенную идентичность. Для передачи проверенного principal в PostgreSQL выбрать совместимый с RLS механизм сессии до INF.6. Операции пользователя выполняются в его контексте. Публичный профиль и сравнение получают ограниченные проекции с проверкой приватности. Секреты и привилегированные ключи хранятся на сервере.

В схеме планируются UUID для новых сущностей, сохранение исходного ID или устойчивое сопоставление, FK после проверки исторических строк, уникальные и check-ограничения. Первые кандидаты на индексы — история тренировок по владельцу и дате, подходы по тренировке, XP по владельцу и времени, публичный ID, две стороны заявок и непрочитанные уведомления. Запись результата тренировки, событий XP и обновления связанного состояния проектировать как атомарную и идемпотентную операцию.

Клиент сохраняет Design System 2.1 и экранную навигацию. Кеш изолирован по пользователю и очищается при смене сессии. Параллелить независимые загрузки, объединять одинаковые запросы и инвалидировать зависимые данные после записи. Снять baseline в согласованном тестовом окружении: число запросов, время home, истории и профиля, p50/p95, объём ответа, холодный и тёплый кеш. В текущем аудите baseline не измерялся.

## Apps Script · деплой, триггеры и аудит версии 32

- В «Управлении развёртываниями» проекта LifeOS Training одно активное веб-приложение с описанием «обновление кода Бот», версия **32**, 25.12.2026 в 16:04 по отображению редактора. Видимая часть идентификатора совпадает с endpoint из `app.js`.
- В текущем аккаунте виден один устанавливаемый триггер: `runDailyBackup`, «Основное развёртывание», запуск ежедневно в окне **03:00–04:00 GMT+03:00**. Уведомления об ошибках ежедневно. Последнее выполнение по отображению редактора — 28.12.2026 в 03:41:40, частота ошибок — 0%. Настройки просмотрены без сохранения. Видимость ограничена текущим аккаунтом.
- Из истории проекта скопирован снимок **версии 32**. В приватном ZIP вне Git 52 файла: 50 скриптов, `Index.html` и `appsscript.json`. ZIP открыт и проверен, манифест успешно разобран как JSON, для 50 скриптов прошёл `node --check`. Снимок не включает значения Script Properties и данные книги. SHA-256 архива: `6ABE6C4701D5C8EC18151CB5E8A4781B3433B4C0AC441C5D249396A4730BEE65`. OAuth-доступ для копирования не выдавался.
- Манифест использует V8, `Europe/Moscow`, Advanced Drive v3. Веб-приложение выполняется от имени разворачивающего аккаунта. `Auth.gs` валидирует Telegram initData и ограничивает возраст 3600 секундами. `API.gs` делегирует доменную маршрутизацию Finance, Skills, Social, Streak и XP. Статическое сопоставление нашло 115 серверных action и регистрацию для всех 76 извлечённых клиентских action. Регистрация маршрута не подтверждает поведение на живых данных.
- Серверные операции сверх найденных вызовов frontend включают `exportAccountXlsx`, `getAttributesProfile`, `getMuscleGroupStats`, `getPersonalRecords`, `getRestTimer`, `getTrainingStats`, `getWeeklyReport`, `getWorkoutHistory`, `getXPBalance`, `syncSkillXP`, `syncXP` и дополнительные `finance*`-операции. Для полного удаления Finance учитывать серверный allowlist и делегирование в `FinanceAPI.gs`, а также остальные 10 файлов с префиксом Finance в архиве.
- `API.gs` завершает тренировку через `finishWorkout`, затем вызывает XP и Skills. `XPMigration.gs` подтверждает 30 XP за завершение, 2 XP за качественный подход и пороги достижений 1/10/25/50/100 тренировок с наградами 50/100/200/350/500 XP. `XPLedger.gs` подтверждает стартовый порог уровня 100 XP и использует общую блокировку при записи. `Streak.gs` рассчитывает недельные границы по часовому поясу и понедельнику, `StreakXP.gs` хранит пороги 1/4/8/12/26/52 недели. Миграция должна сохранять ключи событий и учитывать разрыв между обновлением тренировки и последующей записью прогресса.
- `SkillXP.gs` подтверждает неактивность SK004 и связь с CAP. `Attributes.gs` строит проекцию из справочника характеристик и навыков, а `XPEngine.gs` также содержит прежнюю проекцию с «Капиталом». Проверять обе при выводе CAP. Наличие финансовых строк в исторических журналах по исходникам определить нельзя.
- `ExportAPI.gs` ограничивает пользовательский XLSX явным списком нефинансовых разделов. Раздел XP всё равно требует проверки источников смешанного журнала. `Backup.gs` копирует всю книгу через Drive, сверяет названия листов и управляет сроком хранения автоматических копий. Такой бэкап включает финансовые листы исходной книги. При переносе потребуется отдельно проверить резервную копию PostgreSQL и восстановление.
- Проверка была статической. GAS-тесты и функции на рабочем проекте не запускались. Границы приватности, поведение при повторах, качество реальных данных и восстановление из резервной копии остаются проверками будущих этапов.

## Получение недостающих материалов

- Уполномоченному владельцу предоставить исходники Apps Script с `appsscript.json`, номер текущего production deployment и соответствующей версии, а также перечень installable triggers с функцией и расписанием. Предпочтительно получить HEAD и версию deployment через Apps Script API `projects.getContent` с `script.projects.readonly` и параметром `versionNumber` для зафиксированной версии. При наличии корпоративного разрешения на пакет и OAuth можно использовать clasp в отдельном приватном каталоге. Проект должен быть доступен авторизованному аккаунту, Apps Script API — разрешён. Без API владелец может предоставить проверенный архив вручную. Перед передачей исключить секреты, OAuth-кеш, значения Script Properties и данные пользователей. [Apps Script API](https://developers.google.com/apps-script/api/reference/rest/v1/projects/getContent) · [Руководство по clasp](https://developers.google.com/apps-script/guides/clasp)
- Схема книги уже доступна через коннектор. Для повторной инвентаризации использовать `spreadsheets.get` с field mask для названий, свойств листов, локали и часового пояса, затем запрашивать конкретные строки заголовков с доступом на чтение. Для проверки ограничений позже получить обезличенный профиль типов, пропусков, дублей, связей и количества строк. Не выгружать рабочие строки в репозиторий. [Google Sheets API](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get)
- Для проверки паритета нужны подтверждённый коммит опубликованного frontend и тестовый Telegram-контур. Для полного локального стека — одобренный Docker-совместимый runtime и Supabase CLI или доступ к отдельному dev-проекту. Статическую часть уже можно обслуживать локально.

## Риски и порядок дальнейших этапов

| Этапы | Результат и условие перехода |
|---|---|
| INF.1 завершён | Снимок версии 32, манифест, маршруты, зависимости, правила XP/streak и видимый триггер сверены статически. |
| INF.2 | После подтверждения создать `infrastructure-2.0`, согласовать корневую структуру, подготовить локальный запуск, dev-конфигурацию, синтетические данные и запуск тестов. |
| INF.3–4 | Подготовить архив и восстановление. Исключить Finance в рабочей ветке, утвердить CAP/SK004 и исторический XP, затем описать SQL migrations, связи, ограничения и RLS. |
| INF.5 | Идемпотентный импорт в dev. Сверить количества, ID, владельцев, связи, тренировочную историю, XP и social. Повторный запуск должен сохранять итог и не начислять XP. Отдельно разобрать исторические ссылки на удалённые планы, неоднородные даты, типы и пустые значения. |
| INF.6–10 | Перенести auth, core, training, RPG/streak и social по зафиксированным контрактам. Проверить конкурентное завершение тренировок, повторы событий, локальные недели и доступ между пользователями. |
| INF.11–13 | Подключить frontend, адаптировать XLSX и backup. Проверить мобильный Mini App, ошибки, приватность, восстановление, отсутствие Finance и производительность на одинаковых сценариях. |
| INF.14–15 | Согласованный cutover. Отрепетировать консистентный снимок и дельту, определить окно записи, критерии сверки, план возврата и судьбу записей после переключения. Выпустить стабильную версию после приёмки. |

## Выполненные проверки и ручная приёмка INF.1

- `node --check` прошёл для всех 19 отслеживаемых JavaScript-файлов. Это синтаксическая проверка.
- Статический HTTP smoke test вернул 200 и непустой ответ для `/`, `/app.js`, `/design-system.css` и одной иллюстрации упражнения. Telegram-авторизация и живой API в проверку не входили.
- Получены 38 строк заголовков и подтверждены шесть характеристик и неактивный статус SK004. Целостность записей и фактический XP не проверялись.
- Автоматический тестовый комплект в репозитории отсутствует. Интеграционные, миграционные и DB-тесты ещё не запускались.
- Вручную сверить исходный коммит и deployment, список подтверждённых вкладок, контрольную точку для архива и список доступов. Сопоставление клиентских методов, видимого триггера и правил начислений по версии 32 выполнено. Старт INF.2 требует отдельного подтверждения.

Решения в рамках аудита — локально склонирован `main`, выбран один отчёт, для Google Sheets прочитаны заголовки и технические справочники. Ветка разработки относится к INF.2. Целевая схема и способ вывода CAP являются предложениями для согласования.
