# Итоговый отчёт

## Статус

Реализованы и проверены механика агента, HTTP-сервер, CLI, тесты, Dockerfile и Compose. Проверки с подставной моделью и подставным GitHub проходят полностью.

Живой workflow с настоящей моделью по событию работающего incident-lab и публикацией в реальный GitHub пока не выполнен. Причины: в окружении нет ключа провайдера модели, репозиторий `sers88/incident-lab` ещё не создан, Docker daemon недоступен. Поэтому реальных ссылок issue, PR и CI в отчёте нет, а ссылки ниже относятся только к подставному GitHub.

## Версии

| Компонент | Версия |
| --- | --- |
| Node.js | v24.14.1 |
| pnpm | 12.11.2 |
| Git | 2.45.2.windows.1 |
| GitHub CLI | 2.92.0 |
| Docker client | 29.9.2 |
| Docker Compose | v5.6.1 |
| OpenAI Agents SDK | `@openai/agents` из `pnpm-lock.yaml` |
| Vitest | 5.1.0 |
| incident-lab | базовый commit `ef1cf9c5db7a066d46550cb0d8c0a08ac03fdc3b`, tree `5a439d412547065628df4ba6ac1e77fdeb3bfec0` |

## Команды повторения

Установка и собственные проверки:

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm test
```

Собственные тесты: 5 файлов, 21 тест, все проходят. `pnpm lint` завершается с кодом 0.

Запуск стенда и нагрузки incident-lab из рабочей копии приложения:

```bash
RELEASE=$(git rev-parse HEAD) RUN_ID=first-run make up
RUN_ID=first-run make traffic
make events
```

События появятся в `var/events.jsonl`, журналы запросов в `var/requests.jsonl`, приложение на `http://localhost:8080`.

Сборка входа из события и локальный запуск без публикации:

```bash
node src/cli.ts var/run-input.json --dry-run
```

HTTP-сервер и проверка контракта:

```bash
HOST=127.0.0.1 PORT=8080 pnpm start
curl -sS http://127.0.0.1:8080/health
curl -sS -X POST http://127.0.0.1:8080/check \
  -H 'Content-Type: application/json' \
  --data-binary @var/check-request.json
```

Docker (когда доступен daemon):

```bash
docker build -t incident-agent .
docker compose up --build
```

Живой прогон после создания репозитория приложения и установки ключа:

```bash
export OPENAI_API_KEY=...
node src/cli.ts var/run-input.json
node src/cli.ts var/run-input.json --phase ci
```

Для совместимого провайдера вместо `OPENAI_API_KEY` задаются `MODEL_API_KEY` и `MODEL_BASE_URL`.

## Подставной GitHub

Отдельный сервер из задания запускался локально на `http://127.0.0.1:8090`. Полный проход с подставной моделью дошёл до `PR_OPENED`:

- ветка: `fix/incident-49f826090fbbb527d9218cc6`;
- локальный commit: `96ebee70bd864e337ea11800152e7fbd958ece39`;
- tree: `5a439d412547065628df4ba6ac1e77fdeb3bfec0`;
- опубликованный commit: `d54969247661eaf141ddf36c485b5d923174686b`;
- изменённые файлы: `public/api.js`, `tests/regression.test.ts`;
- регрессионный тест падал на базе: `1` упавший тест;
- проверки кандидата: `8 passed`;
- проверка поведения: `3` контрольных и `3` целевых сценария прошли;
- расход на подставной модели: 4 вызова, `costUsd: 0.07`.

Ссылки, которые вернул подставной GitHub (в реальном GitHub они не существуют):

- issue: [https://github.com/sers88/incident-lab/issues/1](https://github.com/sers88/incident-lab/issues/1)
- PR: [https://github.com/sers88/incident-lab/pull/2](https://github.com/sers88/incident-lab/pull/2)
- CI: [https://github.com/sers88/incident-lab/actions/runs/1](https://github.com/sers88/incident-lab/actions/runs/1)

Проверены повтор публикации без дубля issue и PR, обновление существующего PR при другом исправлении, тело PR с `Closes #1`, полными `treeSha` и `baseSha`, разделами рисков, границ и отмены. Проверены результаты `phase=ci`: `CI_FAILED`, `CI_PENDING`, `PR_OPENED` с `ci=success`; без сохранённого PR возвращается `STATE_PR_REQUIRED`, при другом входе с тем же state возвращается `STATE_INPUT_MISMATCH`.

## Проверки контракта

Локальными тестами и диагностическими запросами проверены:

- `ingest`, дедупликация событий, отклонение некорректных записей;
- read-only инструменты, запись файлов, очистка окружения от ключей;
- порядок ошибок отчёта и повтор после `UNKNOWN_EVIDENCE`;
- запрет инструмента `shell` и запись отказа в трассу;
- бюджеты модели и инструментов, отсутствие вызовов модели сверх лимита;
- `GITHUB_TARGET_DENIED`, `UNKNOWN_OPERATION`, `INVALID_JSON`, `INPUT_LIMIT`;
- `SOURCE_REF_MISMATCH`, `UNSUPPORTED_ROUTE`, `ALREADY_FIXED`, `BASE_CHECKS_FAILED`, `REGRESSION_NOT_REPRODUCED`, `CHECKS_FAILED`, `VERIFICATION_FAILED`, `NO_CHANGE`, `REGRESSION_TEST_REQUIRED`, `NEEDS_CONTEXT`, `VERIFIED_LOCAL`, `CI_FAILED`, `CI_PENDING`, `MODEL_BUDGET`.

Docker-образ не собирался: `docker info` не смог подключиться к `npipe:////./pipe/dockerDesktopLinuxEngine`. В образе предусмотрены Node 26, git, make, pnpm 12.11.2 и заранее заполненное хранилище зависимостей incident-lab.

## Журнал действий

1. Изучены семь шагов задания в браузере и `docs/contracts.md`.
2. Создан проект на TypeScript с OpenAI Agents SDK: типы, разбор событий, отчёты, рабочая копия, проверки, инструменты, модель, цикл расследования и исправления, состояние, публикация в GitHub, HTTP-сервер и CLI.
3. Настроены `.gitignore`, `Makefile`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `oxlint.config.ts`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`.
4. Написаны собственные тесты механики с подставной моделью, исправлены их ожидания после первых падений.
5. Проведён локальный dry-run полного workflow: `stop: DRY_RUN`, проверки пройдены, коммит и дерево зафиксированы, публикации нет.
6. Проведён полный прогон с подставным GitHub: созданы issue и PR, затем проверены повторная публикация и `phase=ci`.
7. Устранены замечания линтера в `stripAnsi`, удаление ANSI-кодов из тела PR проверено тестом.
8. Проверены CLI на полном dry-run и прямой запуск HTTP-сервера.
9. Обновлён `README.md`, добавлен этот отчёт.

## Разобранный отказ

Первый полный dry-run завершился остановкой `BASE_CHECKS_FAILED` на этапе базовых проверок приложения. В `baselineChecks.output` было сообщение Windows о том, что команда `make` не распознана: на хосте отсутствовал GNU make, а проверки incident-lab вызывают `make test` и `make lint`.

Агент не изменял проверки и не пропускал их: он корректно остановился с кодом `BASE_CHECKS_FAILED`, потому что базовые проверки обязательны до внесения исправления. Для локального повторения добавлен шим `var/tools/make.cmd`, который вызывает `pnpm test`, `pnpm lint` и `pnpm install --frozen-lockfile`, а каталог `var/tools` добавлен в начало `PATH`. После этого базовые проверки прошли, а workflow дошёл до `DRY_RUN` и затем до `PR_OPENED` с подставным GitHub. В контейнере такой шим не нужен: `make` устанавливается в Dockerfile.

## Что осталось для полного завершения шага

1. Создать репозиторий `sers88/incident-lab` из шаблона `hexlet-components/incident-lab`, включить Issues и Actions, склонировать его.
2. Запустить стенд и нагрузку, получить реальное событие.
3. Задать ключ модели в окружении.
4. Выполнить живой workflow, сохранить реальные ссылки issue, PR и CI, реальные SHA и версии.
5. Повторить публикацию для проверки отсутствия дубля и выполнить `phase=ci`.
6. Дополнить отчёт реальными результатами и ссылками.
7. По подтверждению отправить изменения в репозиторий курса и завершить шаг в Hexlet.
