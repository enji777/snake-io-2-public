#!/bin/bash
cd -- "$(dirname -- "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Для игры нужен Node.js 24 или новее. Установи его с https://nodejs.org и запусти этот файл ещё раз.'
  read -r -p 'Нажми Enter, чтобы закрыть окно. '
  exit 1
fi
if ! node -e 'if(Number(process.versions.node.split(".")[0])<24)process.exit(1)'; then
  printf '%s\n' 'Установленная версия Node.js слишком старая. Нужен Node.js 24 или новее: https://nodejs.org'
  read -r -p 'Нажми Enter, чтобы закрыть окно. '
  exit 1
fi
node launcher.mjs
result=$?
if [ "$result" -ne 0 ]; then read -r -p 'Нажми Enter, чтобы закрыть окно. '; fi
exit "$result"
