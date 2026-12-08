#!/usr/bin/env sh
# Шаг 1 из 2: сохранить всё про кланы и рейтинг в отдельной ветке, ничего не ломая в main.
# Запуск из корня репозитория, на чистом main:  sh tools/split-experimental.sh
set -eu

BRANCH=experimental/clans-ranked

if [ -n "$(git status --porcelain)" ]; then
  echo "Есть незакоммиченные изменения. Сначала закоммить или убери их." >&2
  exit 1
fi

git switch main
git pull --ff-only || true
git branch "$BRANCH" 2>/dev/null || echo "Ветка $BRANCH уже есть — оставляю как есть."
git push -u origin "$BRANCH"

echo
echo "Готово: полная копия с кланами и рейтингом лежит в ветке $BRANCH."
echo
echo "Шаг 2 (удаление из main) делай отдельной веткой и мержи только при зелёном npm test."
echo "Файлы-кандидаты на удаление из main:"
git ls-files | grep -E '(^|/)(clan|clans|ranked)[^/]*$|^accounts/clan|^online/clan|^online/ranked|^unified/(clan|ranked)|^docs/(LOCAL-CLANS|RANKED-DEV)\.md$' || true
echo
echo "После удаления придётся убрать их импорты и флаги в server.mjs и accounts/accounts.mjs"
echo "(localClans*, localClanCup*, localRanked, ranked*). Флаги по умолчанию выключены,"
echo "поэтому игроки ничего не потеряют."
