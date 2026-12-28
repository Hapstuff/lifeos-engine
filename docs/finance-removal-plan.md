# INF.3 — Исключение Finance из LifeOS

## Изменения в ветке

В `infrastructure-2.0` удалены карточка Finance, экран, маршрут и два ресурса модуля. Оба варианта профиля скрывают CAP («Капитал»). Экран персонажа принимает пять действующих характеристик и необязательный CAP из старого контракта, проверяя наличие всех пяти и уникальность ключей. Диаграмма распределяет оси по числу отображаемых характеристик. Из карточек навыков и их сводки исключены SK004, навыки из `source_module=finance` и навыки, связанные с CAP. Общий XP персонажа, уровень и ранг продолжают отображаться по значениям API.

## Восстановление исходников

Контрольная точка frontend — Git-коммит `83a951335667e630209cf2ec8f472c0bc9e0d04b`. В нём сохранены `finance.js`, `finance.css` и их связи с интерфейсом. Для просмотра исходной реализации используйте `git show 83a9513:finance.js` или отдельное рабочее дерево с этим коммитом.

Серверный снимок Apps Script версии 32 сохранён локально вне Git в `LifeOS-AppsScript-v32.zip`. Контрольная сумма SHA-256 сверена с INF.1:

```text
6ABE6C4701D5C8EC18151CB5E8A4781B3433B4C0AC441C5D249396A4730BEE65
```

Этот архив содержит исходники и манифест. Состояние рабочей книги и возможность восстановить данные из её резервной копии относятся к отдельной проверке перед миграцией.

## Границы будущего backend

В версии 32 финансовые маршруты зарегистрированы в `API.gs` и передаются в `financeAPIRouter`. При проектировании нового API опираться на явный список нефинансовых операций. Исключить `FinanceAPI.gs`, `FinanceAccounts.gs`, `FinanceAnalytics.gs`, `FinanceBudget.gs`, `FinanceCategories.gs`, `FinanceCore.gs`, `FinanceInvestment.gs`, `FinanceObligations.gs`, `FinanceSavings.gs`, `FinanceSchema.gs` и `FinanceTransactions.gs`.

| Область | Маршруты версии 32, исключаемые из нового API |
|---|---|
| Счета | `financeGetAccounts`, `financeGetAccount`, `financeAccountSummary`, `financeCreateAccount`, `financeUpdateAccount`, `financeArchiveAccount`, `financeRestoreAccount` |
| Операции | `financeCreateTransaction`, `financeReverseTransaction`, `financeGetTransaction`, `financeListTransactions` |
| Категории | `financeSeedCategories`, `financeGetCategories`, `financeGetCategory`, `financeCreateCategory`, `financeUpdateCategory`, `financeArchiveCategory`, `financeRestoreCategory` |
| Бюджеты | `financeCreateBudget`, `financeUpdateBudget`, `financeSetBudgetLimit`, `financeGetBudget`, `financeListBudgets`, `financeCloseBudget` |
| Накопления | `financeCreateSaving`, `financeAllocateSaving`, `financeGetSaving`, `financeListSavings`, `financeSavingHistory`, `financeSetSavingStatus` |
| Обязательства | `financeCreateDebt`, `financePayDebt`, `financeCloseDebt`, `financeCreateRecurring`, `financeConfirmRecurring`, `financeRecurringStatus`, `financeListObligations` |
| Активы и аналитика | `financeCreateAsset`, `financeTradeAsset`, `financeGetAsset`, `financeAssetHistory`, `financeListAssets`, `financeGetAnalytics` |

Из целевой схемы, импорта и новых отчётов исключить 15 вкладок исходной книги:

- `Finance_Settings`, `Finance_Currencies`, `Finance_Exchange_Rates`
- `Finance_Accounts`, `Finance_Categories`, `Finance_Transactions`, `Finance_Postings`
- `Finance_Budgets`, `Finance_Budget_Items`, `Finance_Savings`, `Finance_Savings_Entries`
- `Finance_Debts`, `Finance_Recurring`, `Finance_Assets`, `Finance_Asset_Events`

Перед переносом общих журналов сверить `source_module`, `source_type` и `event_key` в `XP_Ledger` и `Skill_XP_Ledger`, а для навыков также `skill_id` и связь с CAP. Если исторические финансовые события влияют на итоговый XP, согласовать сохранение достигнутого прогресса отдельно. Сверить итоговый XP, уровень, ранг и достижимость порогов до переключения. Новая система не должна повторно начислять XP за импортированные события.

Проверить `Settings`, `Data_Dictionary`, социальные проекции и формирование XLSX на финансовые поля и категории событий. Резервное копирование нового стека следует проверять на целевой нефинансовой схеме. Архив исходной книги хранится отдельно от новых отчётов и Finora.

## Приёмка

- `npm.cmd test` проверяет синтаксис, выдачу существующих ресурсов, отсутствие Finance в HTML и маршрутизации, ответы 404 для старых ресурсов и отображение профиля на синтетических ответах с CAP и без CAP.
- Ручной чек-лист для изолированного окружения с тестовым API. Открыть главный экран, проверить входы в тренировки и сообщество, переход к персонажу и навыкам, отсутствие финансовых карточек, сохранение XP и корректную диаграмму из пяти осей. Проверить возврат между экранами.
- Интеграционную проверку Mini App и исторических записей в этом этапе не запускали. Изменения INF.3 локальны. INF.4 ожидает отдельного подтверждения.
