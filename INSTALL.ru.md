# Как поставить набор (примерно 10 минут)

Все команды выполняются из корня репозитория `snake-io-2-public`.

## 1. Отдельная ветка

```sh
git switch main && git pull
git switch -c upgrade/bots-leaderboard-beta
```

## 2. Скопировать файлы из архива в корень репозитория

Новые файлы:

```
tools/apply-upgrade.mjs            скрипт правок
tools/split-experimental.sh        вынос кланов и рейтинга в ветку
online/test/quick-bot-fill.test.mjs
accounts/leaderboard.test.mjs
unified/leaderboard.html           страница /leaderboard
unified/leaderboard.js
deploy/public-beta.mjs             открытая бета без кода доступа
render.yaml                        Blueprint для Render
.github/workflows/test.yml         тесты на каждый push
LICENSE                            MIT
docs/README.md                     оглавление docs
```

`README.md` из архива заменяет старый. Если старый нужен, сначала переименуй его: `git mv README.md docs/README-OLD.md`.

## 3. Внести правки в существующие файлы

```sh
node tools/apply-upgrade.mjs
```

Скрипт сначала проверяет все места вставки и только потом пишет файлы: либо применяется всё, либо ничего. Повторный запуск ничего не ломает. Что он меняет:

| Файл | Правка |
| --- | --- |
| `online/game.mjs` | `addQuickBot(room)` — один помеченный бот для быстрого матча |
| `online/round.mjs` | бот быстрого матча попадает в состав раунда |
| `online/server.mjs` | опция `quickBotFillMs`: если человек ждёт один, бот добавляется через N мс (по умолчанию 0, то есть выключено) |
| `server.mjs` | включает ботов через 15 с, отдаёт `/leaderboard` и `/leaderboard.js` |
| `accounts/accounts.mjs` | `GET /api/account/leaderboard?period=day\|week\|all&arena=night\|ice` |
| `START-HERE.md` | убирает строку «Противник не подменяется ботом» |

## 4. Проверить

```sh
npm test
node --test online/test/quick-bot-fill.test.mjs accounts/leaderboard.test.mjs
npm start
```

Что проверить руками:
- **Бот.** Открой «Быстрый матч 1 на 1» в одной вкладке. Примерно через 15 секунд должен начаться матч с ботом, и в итогах он помечен как бот.
- **Быстрый матч без бота.** Открой «Быстрый матч» в двух вкладках сразу. Должен начаться матч между вами, без бота.
- **Таблица лидеров.** Открой `http://127.0.0.1:3000/leaderboard`. Войди в аккаунт и сыграй обычный матч на время с другим аккаунтом во второй вкладке: строка должна появиться.

Если упадут тесты на контрольные суммы сборки (`CHECKSUMS.sha256`, `RELEASE-MANIFEST.json`), это ожидаемо: файлы изменились, и суммы нужно пересоздать твоим обычным способом.

## 5. Ссылка на таблицу в меню игры

Добавь в разметку меню (в `unified/`) одну ссылку:

```html
<a href="/leaderboard">Таблица лидеров</a>
```

## 6. Коммит и выкладка

```sh
git add -A && git commit -m "Боты в быстром матче, таблица лидеров, открытая бета, CI, MIT"
git push -u origin upgrade/bots-leaderboard-beta
```

Открой Pull Request. Мержи, когда в Actions появится зелёная галочка.

**Render:** New → Blueprint → репозиторий → Apply. Сервис `snake-io-beta` запустится из `deploy/public-beta.mjs`. Закрытый стенд на `staging/render.mjs` это не затрагивает. Публикуй адрес только после проверки запущенного сервиса.

На бесплатном плане сервис засыпает после простоя, а аккаунты хранятся в памяти и сбрасываются при перезапуске. Чтобы они сохранялись, подключи диск и задай `SNAKE_ACCOUNTS_DB=/var/data/snake-accounts.sqlite`.

## 7. Кланы и рейтинг в отдельную ветку

```sh
sh tools/split-experimental.sh
```

Скрипт сохраняет полную копию в ветке `experimental/clans-ranked` и выводит список файлов, которые можно удалить из `main`. Само удаление делай отдельным PR при зелёном `npm test`.

## 8. Скриншот для README

Сделай снимок экрана во время матча и сохрани его как `docs/screenshot.png`.
