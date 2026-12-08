# Документация

Начинай с этих трёх файлов, остальное — отчёты и архив.

| Файл | Зачем |
| --- | --- |
| [CURRENT-LOCAL-QA.md](CURRENT-LOCAL-QA.md) | Свежая сводка проверок (8 декабря) |
| [STATUS-1.0-2026-12-07.md](STATUS-1.0-2026-12-07.md) | Что готово по ТЗ 1.0: DEV-01…34, QA-01…24 |
| [DEVICE-QA-OPERATOR-CHECKLIST.md](DEVICE-QA-OPERATOR-CHECKLIST.md) | Чек-лист проверки на телефонах — главный блокер релиза |

## Техзадание

- [SPEC-1.0.md](SPEC-1.0.md) — ТЗ первой версии
- [SPEC.md](SPEC.md) — исходный план из 43 тем

## Перед выкладкой

- [NEXT-RELEASE-GATES.md](NEXT-RELEASE-GATES.md) — условия публичного релиза (на английском)
- [LOCAL-MIGRATION-REHEARSAL.md](LOCAL-MIGRATION-REHEARSAL.md), [LOCAL-OPERATIONS-RETRY-CONTRACT.md](LOCAL-OPERATIONS-RETRY-CONTRACT.md), [LOCAL-OPS-DIAGNOSTICS.md](LOCAL-OPS-DIAGNOSTICS.md)

## Разработка отложенных фич

- [RANKED-DEV.md](RANKED-DEV.md) — рейтинговые матчи (после 1.0)
- [LOCAL-CLANS.md](LOCAL-CLANS.md) — кланы (после 1.0)

## Архив замеров и снимков

`STATUS-1.0-2026-12-05.md`, `RELEASE-QA.md`, `VISUAL-2026-12-04.md`, `LOCAL-128-SEAT-CALIBRATION-2026-12-06.md`, `LOCAL-COLD-LOBBY-2026-12-06.md`, `LOCAL-DENSE-SNAPSHOT-TRAFFIC-2026-12-06.md`, `LOCAL-READINESS-2026-12-05.md`, `LOCAL-SNAPSHOT-BACKPRESSURE.md`, `LOCAL-STATIC-TRANSFER.md`, `LOCAL-UI-QA.md`, `LOCAL-MERGE-REVIEW.md`, `QUICK-ADMISSION-CONFIRM.md`.

## Известные расхождения (поправить вручную)

- **Последний подтверждённый коммит закрытого Render:** в STATUS-1.0-2026-12-07 указан `414aba2`, в CURRENT-LOCAL-QA — `79471b8`. Оставь один, актуальный.
- **Число тестов:** в документах встречаются 509, 731, 488 и 74. Лучше не писать числа руками, а смотреть зелёную галочку CI.
- **Таблица лидеров (DEV-30):** базовая версия уже есть (`/leaderboard`), сезоны пока отложены.
