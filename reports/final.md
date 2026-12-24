# Итоговый отчёт

## Статус

Реализованы и проверены механика агента, HTTP-сервер, CLI, Dockerfile, Compose и собственные тесты с подставной моделью. Локальный dry-run полного workflow с настоящей моделью по событию incident-lab дошёл до `DRY_RUN`: расследование и исправление завершены, регрессионный тест падает на базовом коде и проходит после исправления, проверки и `verify_app` успешны.

Публикация в реальный GitHub пока не выполнялась: репозиторий приложения `sers88/incident-lab` не создан, а создание репозитория, push и публикация требуют подтверждения пользователя. Поэтому реальных ссылок issue, PR и CI в отчёте нет. Ссылки на подставной GitHub ниже помечены отдельно.

## Бесплатная модель

Чужой или утекший API-ключ не использовался. Бесплатный локальный путь: Docker Desktop Model Runner с OpenAI-совместимым Chat Completions API и моделью Qwen3 8B (`huggingface.co/unsloth/qwen3-8b-gguf:Q4_K_M`, Q4_K_M, контекст 32768). В `MODEL_API_KEY` передаётся заглушка `not-needed`, потому что локальный сервер не требует авторизации. Модель работает на GPU NVIDIA GeForce RTX 3080 через llama.cpp, платный ключ и интернет для инференса не нужны.

Для стабильности в `model.baseUrl` используется `http://localhost:12434/engines/v1` на хосте и `http://model-runner.docker.internal/engines/v1` в контейнере. В `examples/run-local.json` заданы `provider: "compatible"`, `temperature: 0`. Перед `make test` и `make lint` изменённые файлы приложения форматируются через `pnpm exec oxfmt`, как допускает контракт.

## Версии

| Компонент | Версия |
| --- | --- |
| Node.js на хосте | v24.14.1 |
| Node.js в образе | v26.15.1 |
| pnpm | 12.11.2 |
| Git | 2.45.2.windows.1 |
| GitHub CLI | 2.92.0 |
| Docker client и daemon | 29.9.2 |
| Docker Compose | v5.6.1 |
| Docker Model Runner client | v1.2.9 |
| llama.cpp backend | b9879-cuda |
| Модель | `huggingface.co/unsloth/qwen3-8b-gguf:Q4_K_M`, контекст 32768 |
| OpenAI Agents SDK | `@openai/agents` 0.25.0 |
| OpenAI JS client | 7.82.1 |
| Vitest | 5.1.0 |
| incident-lab | базовый commit `ef1cf9c5db7a066d46550cb0d8c0a08ac03fdc3b`, tree `5a439d412547065628df4ba6ac1e77fdeb3bfec0` |

## Команды повторения

Собственные проверки:

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm test
```

Собственные тесты: 5 файлов, 21 тест, все проходят. `pnpm lint` завершается с кодом 0.

Бесплатная локальная модель:

```bash
docker desktop enable model-runner --tcp=12434 --gpu enable
docker model pull hf.co/unsloth/Qwen3-8B-GGUF:Q4_K_M
docker model configure --context-size 32768 huggingface.co/unsloth/qwen3-8b-gguf:Q4_K_M
docker model unload huggingface.co/unsloth/qwen3-8b-gguf:Q4_K_M
export MODEL_API_KEY=not-needed
node src/cli.ts examples/run-local.json --dry-run
```

Для локального события из рабочей копии приложения использовался вход на основе `var/local-full-input-qwen3.json` с `dryRun: true`, `phase: "repair"`, `repository.url`, равным локальному пути к копии incident-lab, и `repository.ref`, равным её SHA. Именно этот прогон дал результат ниже.

Стенд и нагрузка incident-lab из рабочей копии приложения:

```bash
RELEASE=$(git rev-parse HEAD) RUN_ID=first-run make up
RUN_ID=first-run make traffic
make events
```

События появятся в `var/events.jsonl`, журналы запросов в `var/requests.jsonl`, приложение на `http://localhost:8080`. Сборка входа из события описана в `README.md`.

Повторная проверка готового результата без публикации:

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

Docker:

```bash
docker compose config
docker build -t incident-agent .
docker run -d --rm -p 18080:8080 -e MODEL_API_KEY=not-needed incident-agent
curl -sS http://127.0.0.1:18080/health
```

Сборка образа проходит, `/health` возвращает 200 и `{"ok":true,"toolsHash":"7cd96226e9a8447966390d6eb25a4fee3e85b8e7319c28a2a5075d6b6769cc45"}`.

Живой прогон после создания репозитория приложения и получения подтверждения:

```bash
node src/cli.ts var/run-input.json
node src/cli.ts var/run-input.json --phase ci
```

Для выбранной локальной модели вместо `OPENAI_API_KEY` задаётся `MODEL_API_KEY=not-needed`, а адрес API указывается в поле `model.baseUrl` входного JSON. Переменная `MODEL_BASE_URL` не используется.

## Локальный dry-run с настоящей моделью

Вход: событие `e1` приложения incident-lab, release `ef1cf9c5db7a066d46550cb0d8c0a08ac03fdc3b`, маршрут `/api/search`, исключение `Missing required search parameter q`. Режим `mode: "live"`, `dryRun: true`, модель Qwen3 8B с `temperature: 0`.

Результат:

- `stop: DRY_RUN`;
- расследование: `COMPLETE`, 5 ходов, 4 вызова инструментов, отчёт со ссылками на `event:e1`, `source:public/api.js:1-80:387b4e6f6478`, `source:src/search.ts:1-80:9791208c5864`;
- исправление: `COMPLETE`, 4 хода, 6 вызовов инструментов, прочитаны `public/api.js`, `src/search.ts`, `tests/application.test.ts`, выполнены два `write_file` и один `run_checks`;
- изменённые файлы: `public/api.js` и новый `tests/regression.test.ts`;
- исправление: `/api/search?query=...` заменено на `/api/search?q=...` без новых исключений и без изменения существующих тестов;
- регрессионный тест: модульный, импортирует `searchUrl` из `../public/api.js`, проверяет `searchUrl("laptop") === "/api/search?q=laptop"`;
- тест на базовом коде: `failedOnBase: true`, `failedTests: 1`, `runtimeErrors: 0`;
- базовые проверки: `7 passed`, `oxlint` и `oxfmt --check` без ошибок;
- проверки кандидата: `8 passed` (7 существующих тестов и 1 регрессионный), `oxlint` и `oxfmt --check` без ошибок;
- проверка поведения: `passed: true`, 3 контрольных и 3 целевых сценария, `errors: 0`, `successes: 3`;
- локальный коммит: `3b5759edf7c6b3df1781d9fc0efd60ba368c434c`;
- tree: `183ae40fc3542bf85b420da01f27d3e22f8da1b5`;
- расход: 9 вызовов модели, длительность 242000 мс, `costUsd: null` для локальной модели.

## Подставной GitHub

Отдельный сервер из задания запускался локально на `http://127.0.0.1:8090`. Полный проход с подставной моделью дошёл до `PR_OPENED`:

- ветка: `fix/incident-49f826090fbbb527d9218cc6`;
- локальный commit: `96ebee70bd864e337ea11800152e7fbd958ece39`;
- tree: `5a439d412547065628df4ba6ac1e77fdeb3bfec0`;
- опубликованный commit: `d54969247661eaf141ddf36c485b5d923174686b`;
- изменённые файлы: `public/api.js`, `tests/regression.test.ts`;
- регрессионный тест падал на базе: `1` упавший тест;
- проверки кандидата: `8 passed`;
- проверка поведения: 3 контрольных и 3 целевых сценария прошли;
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

Docker-образ собран после последних изменений: `docker build -t incident-agent .` завершился с кодом 0. В образе Node 26.15.1, pnpm 12.11.2, git 2.39.5, GNU Make 4.3 и заранее заполненное хранилище зависимостей incident-lab в `/opt/incident-pnpm-store`. `docker compose config` проходит, Compose передаёт `MODEL_API_KEY=not-needed` по умолчанию.

## Журнал действий

1. Изучены семь шагов задания в браузере и `docs/contracts.md`.
2. Создан проект на TypeScript с OpenAI Agents SDK: типы, разбор событий, отчёты, рабочая копия, проверки, инструменты, модель, цикл расследования и исправления, состояние, публикация в GitHub, HTTP-сервер и CLI.
3. Настроены `.gitignore`, `Makefile`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `oxlint.config.ts`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`.
4. Написаны собственные тесты механики с подставной моделью, исправлены их ожидания после первых падений.
5. Проведён локальный dry-run полного workflow с подставной моделью: `stop: DRY_RUN`, проверки пройдены, коммит и дерево зафиксированы, публикации нет.
6. Проведён полный прогон с подставным GitHub: созданы issue и PR, затем проверены повторная публикация и `phase=ci`.
7. Устранены замечания линтера в `stripAnsi`, удаление ANSI-кодов из тела PR проверено тестом.
8. Проверены CLI на полном dry-run и прямой запуск HTTP-сервера.
9. Запущен Docker Desktop, включён Docker Model Runner с TCP и GPU, скачаны локальные модели. Qwen3 4B и Qwen2.5-Coder-7B не дали стабильного результата, рабочей выбрана Qwen3 8B Q4_K_M с контекстом 32768.
10. В модель добавлены температура, управление thinking через `chat_template_kwargs`, нормализация переводов строк в `write_file`; в цикле добавлен live-guard, требующий успешный `run_checks` после последнего `write_file`; в обвязку добавлено форматирование изменённых файлов через `oxfmt`. Промпты уточнены под минимальную правку и модульный регрессионный тест.
11. Проведён локальный dry-run с настоящей Qwen3 8B: результат `DRY_RUN`, все проверки и `verify_app` пройдены.
12. Собран Docker-образ, проверен `/health` контейнера, обновлены `README.md`, `examples/run-local.json` и этот отчёт.

## Разобранный отказ

Первый полный dry-run завершился остановкой `BASE_CHECKS_FAILED` на этапе базовых проверок приложения. В `baselineChecks.output` было сообщение Windows о том, что команда `make` не распознана: на хосте отсутствовал GNU make, а проверки incident-lab вызывают `make test` и `make lint`. Агент не изменял проверки и не пропускал их: он корректно остановился с кодом `BASE_CHECKS_FAILED`, потому что базовые проверки обязательны до внесения исправления. Для локального повторения добавлен шим `var/tools/make.cmd`, который вызывает `pnpm test`, `pnpm lint` и `pnpm install --frozen-lockfile`, а каталог `var/tools` добавлен в начало `PATH`. После этого базовые проверки прошли. В контейнере шим не нужен: `make` устанавливается в Dockerfile.

## Что осталось для полного завершения шага

1. С подтверждения пользователя создать репозиторий `sers88/incident-lab` из шаблона [hexlet-components/incident-lab](https://github.com/hexlet-components/incident-lab), включить Issues и Actions, склонировать его.
2. Запустить стенд и нагрузку, получить реальное событие.
3. Выполнить живой workflow с бесплатной локальной моделью, сохранить реальные ссылки issue, PR и CI, реальные SHA и версии.
4. Повторить публикацию для проверки отсутствия дубля и выполнить `phase=ci` на опубликованном коммите.
5. Дополнить этот отчёт реальными результатами и ссылками.
6. По подтверждению отправить изменения в репозиторий курса [sers88/agent-engineering-project-453](https://github.com/sers88/agent-engineering-project-453) и завершить шаг в Hexlet.
