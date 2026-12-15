## Локальный кандидат: указатель бонуса

- В свободной арене стрелка показывает ближайший бонус за границей камеры. Видно направление и тип: магнит, скорость или ×2. Когда бонус входит в кадр, подобран или пропадает связь, указатель исчезает. Указатель следует настройке мини-карты; обычные матчи не меняются.

## Кандидат открытой беты: две онлайн-арены

- «Ночь» получила зелёно-фиолетовые ленты, «Лёд» стал светлее, с трещинами и ледяными пластами. Рамка, счёт и таймер подстраиваются под арену. Скорость и ×2 различаются формой и цветом, включая мини-карту. Правила обычных матчей не изменились. Локальные экспериментальные режимы не входят.

## Локальный кандидат: данные профиля в игровом меню

- Если стенд снова запрашивает код доступа, игровое меню убирает старые баланс, облик и автоматически подставленное имя. Имя, введённое вручную, сохраняется.

## Локальный кандидат: таблица лидеров после окончания доступа к стенду

- Таблица отличает истёкший код доступа от обычного сбоя: убирает старые строки, предлагает вход по коду и сохраняет выбранную арену и период. При обычном сбое подтверждённые результаты остаются.

## Локальный кандидат: «Прогресс» после окончания доступа к стенду

- Страница отличает истёкший код доступа от выхода из аккаунта. Она скрывает прогресс, показывает ссылку на вход по коду и не повторяет запрос на награду или смену имени.

## Локальный кандидат: профиль после окончания доступа к стенду

- Если стенд просит код доступа заново, профиль скрывает баланс и магазин, оставляя ссылку на вход. Подтверждённый повторный вход возвращает профиль без повторной покупки.

## Локальный кандидат: вход после окончания сеанса

- Если повторная проверка подтвердила, что сеанс закончился, профиль объясняет, почему вернулась форма входа. Клавиатурный фокус переходит с сообщения о проверке на форму.

## Локальный кандидат: профиль при подтверждённой смене аккаунта

- Если ответ истории указывает на другой аккаунт или истёкший сеанс, баланс, облики и история скрываются до повторной проверки профиля. Обычный сетевой сбой не убирает ранее подтверждённый профиль.

## Локальный кандидат: история при смене аккаунта

- Если ответ истории относится к другому аккаунту или сеанс закончился, старые матчи сразу исчезают. История открывается снова после подтверждения профиля. Обычная ошибка сети не стирает подтверждённые данные.

## Локальный кандидат: фокус кнопок комнаты после обрыва

- Если из-за обрыва выключилась кнопка «Готов» или «Начать», фокус возвращается к ней после свежего обновления той же комнаты. Если игрок уже перешёл к другому пункту, игра не перехватывает фокус.

## Локальный кандидат: управление после ухода в фон

- Игра не отправляет старый поворот при уходе в фон, потере фокуса или ожидании свежей связи. Остановка уже включённого рывка по-прежнему отправляется, если сеть доступна.

## Локальный кандидат: повторная проверка звука

- Если браузер завис на первом включении звука, повторное нажатие может восстановить звук. Старый сигнал не воспроизводится позже, а самопроизвольных повторов нет.

## Локальный кандидат: совместимость арены и профиля

- В обычных режимах игра и история матчей больше не зависят от Array.at и Object.hasOwn. Проверки допустимых полей и режимов сохранились.

## Локальный кандидат: арена в браузере без ResizeObserver

- Игра не зависает на старте, если отслеживание размеров элементов недоступно. Арена измеряется при входе и меняет размер по событию окна.

## Локальный кандидат: подтверждение выхода в старом браузере

- Если окно игры недоступно, выход из активного раунда всё равно требует подтверждения. Если браузер блокирует и своё окно подтверждения, игрок остаётся в матче.

## Локальный кандидат: клавиатура в режиме наблюдения

- Стрелки переключают змейку и на арене, и на кнопках камеры. Если раунд закончился, фокус с исчезнувшей кнопки переходит к итогам, даже если итог сначала сохраняется.

## Локальный кандидат: подтверждение состава комнаты

- Если поток комнаты завис, список помечается как последний подтверждённый состав. Готовность и запуск снова доступны после свежего обновления сервера. Уже показанные итоги не исчезают.

## Локальный кандидат: ожидание в быстром матче при обрыве потока

- Таймер не засчитывает время без обновлений. Переход в комнаты или тренировку доступен снова после свежего подтверждения поиска; выйти в меню можно сразу.

## Локальный кандидат: мгновенная отмена быстрого поиска

- «Отменить поиск» сразу возвращает в меню. Если сервер не подтвердил отмену, появится пояснение только в том же меню; запрос не повторяется. Переход из поиска в тренировку или комнаты по-прежнему ждёт подтверждения.

## Локальный кандидат: выход при зависшей связи

- Если поток матча перестал обновляться, игра закрывает старое подтверждение выхода, даже когда телефон ещё считает себя в сети. Выйти по-прежнему можно новым действием.

## Локальный кандидат: условия замера в тренировке

- Копия замера указывает ориентацию страницы и настройку мини-карты. После поворота начинается новое окно; разные условия не смешиваются. Это замер браузера, не частоты экрана.

## Локальный кандидат: подсказки для рывка

- Когда действует бонус скорости, кнопка показывает, что змейка уже ускоряется сама. Если для обычного рывка не хватает массы, игра объясняет, как его вернуть. Управление и правила не менялись.

## Локальный кандидат: время обновления заданий

- В «Прогрессе» видно, когда сменятся задания по местному времени. Список можно освежить без перезагрузки страницы. Обновление не забирает награды и не стирает черновик игрового имени того же аккаунта.

## Локальный кандидат: предпросмотр перед покупкой облика

- В окне подтверждения виден цвет облика на фоне обеих арен и расчёт остатка монет. Отмена ничего не списывает, а покупка по-прежнему не надевает облик автоматически.

## Локальный кандидат: отрисовка видимой части арены

- Когда камера приближена, игра запрашивает отрисовку только видимого участка фона и еды с запасом по краям. Управление и правила не менялись. Частота кадров на реальных телефонах пока не измерена.

## Локальный кандидат: гостевой матч и награды

- В итогах гостевого матча теперь прямо сказано: после входа в аккаунт надо заново зайти в комнату или создать новую. Повторный раунд на прежнем гостевом месте не начисляет монеты, уже сыгранные матчи не меняются.

## Локальный кандидат: ссылка на выбранную таблицу лидеров

- Таблицей можно поделиться с выбранными периодом и ареной. В ссылку не попадают другие параметры, а если буфер обмена недоступен, игру можно попросить показать ссылку для ручного копирования.

## Локальный кандидат: настройка мини-карты

- В настройках можно оставить прежнее поведение, включить мини-карту и на ПК или выключить её. Выбор сохраняется в браузере. Карта по-прежнему уступает место змейке, а управление и правила матча не меняются.

## Локальный кандидат: подтверждение выхода из комнаты

- Игра сразу возвращает в меню. Если сервер не подтвердил освобождение места, появится пояснение. Запоздалый ответ из прежней комнаты не перекроет новую игру, запрос не повторяется автоматически.

## Локальный кандидат: счёт в режиме наблюдения

- После выбывания рядом с именем наблюдаемой змейки виден её текущий счёт. При обрыве связи имя последней камеры остаётся, но неподтверждённый счёт скрывается до переподключения.

## Локальный кандидат: возврат к комнате с паролем

- После обрыва связи или возвращения на вкладку игра сама перепроверяет выбранную комнату, даже если список свёрнут. Пароль остаётся в поле и не отправляется без нажатия «Войти в комнату». Если проверка не удалась, можно повторить её вручную.

## Локальный кандидат: быстрый матч и подписи у края арены

- Экран поиска заранее объясняет, может ли подключиться бот. Когда бот действительно появился, отметка остаётся в шапке во время раунда и в итогах. При отключённой настройке игра ждёт человека. Быстрые матчи по-прежнему без наград.
- Ник своей змейки или выбранной змейки в наблюдении остаётся целиком виден у края камеры. Мини-карта уступает место фактической плашке.

## Локальный кандидат: читаемость арены

- Ник над твоей змейкой или змейкой, за которой ты наблюдаешь, выделен контрастной плашкой без анимации. Ники остальных и размеры змей не изменились.
- Мини-карта переезжает в свободный угол, если может закрыть ник или голову. На очень узкой арене, где свободного угла нет, карта временно скрывается.

## Локальный кандидат: совместимость браузера

- Если браузер поддерживает только старый API событий экрана, игра открывается, обрабатывает поворот и системное уменьшение анимации.
- В браузере без встроенных диалогов «Профиль» и «Классика» открываются как отдельные страницы в той же вкладке. Вернуться можно кнопкой браузера «Назад».

## Локальный кандидат: подсказки в уроке

- В отдельном уроке с ботами видны пройденные этапы и текущий шаг. Урок по-прежнему засчитывает только подтверждённые действия.
- При обрыве связи урок сообщает, что ждёт обновления. Он продолжится с того же шага, когда игра получит свежие данные. Правила игры, боты и награды не менялись.

## Локальный кандидат: устойчивость экрана прогресса и таблицы

- Если ответ на получение награды потерялся, экран сообщает её текущий статус после подтверждённого чтения; запрос на начисление автоматически не повторяется.
- Возврат во вкладку сохраняет фокус на задании своего аккаунта. Если оно уже завершено или сменилось, фокус остаётся рядом с заданиями, а не прыгает в начало страницы.
- Таблица лидеров не подменяет подтверждённые места при ответе с другим периодом, ареной или повторяющимися местами. Ошибка видна, и загрузку можно повторить с теми же фильтрами.

## Локальный кандидат: главное меню, комнаты и матч

- Новый экран быстрого матча с отдельным оформлением Ночного биома и Льда. Вход в список комнат виден сразу на телефоне. «Классика», «Тренировка» и «Облики» оформлены по-разному.
- Карточки комнат отдельно показывают, как войти: сразу, с паролем или в следующий раунд. При обрыве связи старые места и действия не показываются как доступные. Когда сервер подтвердил, что комнат нет, можно подготовить открытую комнату без автоматического создания.
- В ожидании выделены готовые игроки и проблемы связи. В обычном матче текущее место и счёт рядом с таймером, предупреждение о последних секундах остаётся видимым. Визуал арен, стартового щита, столкновений и итогов различается по состоянию игры.
- Правила участия, подсчёт очков и монет не менялись. Постоянные аккаунты, новые экспериментальные режимы и сетевые протоколы на открытой бете не включаются этим выпуском.

## Local follow-up: clearer match results and online storage notices

- В обычном матче на время явно отмечается разделённое место. Правила объясняют, что счёт выбывшего остаётся в итогах. Подсчёт очков, наград и побед не меняется.
- Временная открытая бета объясняет, что прогресс может сброситься при перезапуске даже без новой версии игры.

## Local follow-up: recover account screens when the network returns

- Профиль в меню, прогресс и таблица лидеров снова загружаются при возвращении сети. Награды и изменение имени повторно не отправляются.
- Несохранённый ник не пропадает при получении ежедневной награды или проверке её результата после обрыва.

## Local follow-up: preserve deadlines in older browser engines

- Профиль, запуск матча и возврат в комнату больше не ломаются из-за отсутствующего AbortSignal.timeout. Ограничения времени запросов сохранены.

## Local follow-up: fresh room list after foregrounding

- Список комнат не ждёт зависшую загрузку, когда возвращаешься во вкладку, открываешь список заново или снова подключаешься к сети.

## Local follow-up: unambiguous room invitations

- Если в ссылке несколько кодов, игра не выбирает комнату за тебя. Можно ввести один код вручную или сбросить приглашение.

## Local follow-up: browser compatibility for online controls

- В браузерах без AbortSignal.any онлайн-игра снова отправляет повороты и отвечает на проверку связи. Ограничения времени запросов не менялись.

## Local follow-up: room availability on partial lists

- Если из списка загрузилась только часть комнат, подтверждённая карточка всё равно предупреждает, что последнее место уже заняли. Введённый пароль остаётся в поле.

## Local follow-up: refresh leaderboard after returning

- После возврата во вкладку таблица лидеров обновляет устаревшие результаты, даже если ссылка и фильтры не изменились. Короткое переключение не запускает лишний запрос.

## Local follow-up: preserve accepted steering on reconnect

- После обновления страницы или переподключения змейка продолжает последний поворот, подтверждённый сервером. Задержавшаяся команда и зажатый рывок не включаются заново.

## Local follow-up: bounded shutdown for the public beta launcher

- При следующей остановке новый процесс беты перестанет принимать матчи и даст почти завершившимся раундам до 8 секунд на итог. Переноса комнат или временных аккаунтов это не добавляет.

## Local follow-up: clear the whole snake when spawning

- В Бесконечной арене появление проверяет не только место для головы, но и весь начальный хвост. Змейка не возникает поверх соседней. Матчи на время и классические правила не изменились.

## Local follow-up: room search on mobile keyboards

- Кнопка поиска на клавиатуре телефона больше не отправляет форму создания комнаты. Вход по карточке и создание комнаты работают как раньше.

## Local follow-up: account-aware progress after tab return

- После возврата на страницу прогресса игра проверяет текущий аккаунт. Если он сменился, вместо прежнего баланса показана ссылка на прогресс нового аккаунта. Несохранённое имя сохраняется только при возврате в тот же аккаунт.

## Local follow-up: shareable leaderboard filters

- Период и арена сохраняются в ссылке таблицы лидеров. Обновление страницы, кнопки браузера «Назад» и «Вперёд» восстанавливают выбранные фильтры.

## Local follow-up: focus after a progress reward

- Пока сервер подтверждает награду, кнопки показывают, что повторное действие недоступно. После получения награды фокус остаётся на её блоке, а не теряется при обновлении страницы.

## Open beta candidate · 12 декабря 2026

- Комнаты: видимость при создании, открытые и защищённые комнаты в списке, свежая проверка после возврата в браузер и при занятом последнем месте. На телефоне переключение видимости пароля сохраняет курсор. Фильтр активных раундов отличает игру от отсчёта и сохранения.
- Управление: мышь не отбирает управление у активного касания; подтверждение команды через игровой поток освобождает очередь даже при зависшем HTTP-ответе.
- Бесконечная арена: мини-карта и таймеры бонусов, честный выбор ближайшего игрока, безопасное появление, понятный ручной повтор и итог попытки.
- Быстрый матч: подсказка о действующей задержке подбора бота и явная пометка бота. Для V2 показываются очки, а не количество еды.
- Прогресс и лидеры: адаптация для узких экранов; безопасный повтор чтения прогресса; предупреждение о временном хранении на открытой бете.
- Не включены экспериментальные кланы, рейтинг матчей, PostgreSQL и компактный поток V4. Правила монет, обычный сетевой формат и параметры хостинга без изменений.

## Open beta candidate: room discovery and admission

- «Создать комнату» показывает, будет ли она доступна в общем списке. Скрытый доступ остаётся исходным; явная кнопка выбирает открытый доступ, но не отправляет форму.
- В разделе комнат фильтр «Сейчас, без пароля» подсказывает, когда скрывает подходящие комнаты с паролем. Название, режим и арена сохраняются при переключении.
- После потери сети, возврата во вкладку или гонки за последним местом введённый пароль остаётся. Перед новым входом игра проверяет доступность; автоматического входа нет.
- На сенсорном экране показ и скрытие пароля сохраняют курсор в редактируемом поле.
- Эта правка не меняет правила игры, матчи, таблицу, кошельки или тип хранения аккаунтов.

## Local follow-up: compare browser cadence in training

- The opt-in report separates browser intervals of 7–10 ms, 15–19 ms and the rest of the same three-second window. This supports comparisons without treating the browser as a measure of display refresh. Older cached modules still produce the previous report.

## Local follow-up: clear next step after a final disconnect

- A saved-on-screen final stays readable if the session or room ends, or automatic reconnect runs out of attempts. Instead of promising another automatic reconnect, the panel points back to the existing Exit action.
- A temporary reconnect still displays its waiting message. No changes to the meaning of the final or to session access, retry limits, or rewards.

## Local follow-up: network pause cue stays visible in the arena

- When the game waits for a new frame, the active round bar explains immediately that the server round isn't paused. The stale countdown emphasis clears until a fresh frame arrives. The arena is not covered while the first delayed-frame check runs.

## Local follow-up: room editor focus

- The lobby shortcut goes to the room form without opening the mobile keyboard, or back to an existing code draft. Directory actions move focus to the new room's mode or to the code field, without submitting or dropping the nickname.
- No changes to room selection policy, admission, or matchmaking.

## Local follow-up: host reconnect after results

- In an ordinary room, the final stays on screen if the host loses their connection; the next-round hint explains what the remaining players are waiting for. It updates when the same host returns or the next host takes over. The same guidance applies to a next-round reservation.
- No changes to the reconnect lease, results, game timers, host authority, or reward processing.

## Local follow-up: room rules before joining

- An ordinary timed room shows its actual maximum round length in the public directory, not a countdown or an estimate of the time remaining. An older response without that information is still joinable and does not receive a made-up duration.
- Free arenas explicitly say there is no timer and no match coins. Room admission, access, capacity, and rewards are unchanged.

## Local follow-up: smaller initial menu transfer

- An opt-in local launcher mode precompresses the existing static scripts and styles. The browser decodes identical bytes; HTML, account APIs and the live match stream stay unchanged.
- The regular launcher and hosted defaults are not changed. See docs/LOCAL-STATIC-TRANSFER.md for the opt-in and how to switch back.

## Local follow-up: choices when online rooms are full

- An explicit room-capacity refusal now puts a shortcut to existing rooms beside the action that failed. It only opens the directory; joining or retrying stays explicit.
- If online training cannot open a room, the player can choose solo Classic instead. Classic is not loaded until requested and does not award online coins. No changes to server capacity, matchmaking, admission or rewards.

## Local follow-up: ignore stale start replies

- If the live match has already moved on, a late start error cannot replace the online status. A rejection in the same lobby still displays its reason and leaves the player able to retry.
- Uses the accepted live round and host to scope feedback; no automatic retry, roster, reward, or server change.

## Local follow-up: compact mobile match layout

- On the shortest portrait touch screens, the arena can use less height when system insets need space so the full boost button remains reachable.
- Long room names have a bounded heading row on narrow phones, with single-line truncation but no change to the stored name. In portrait, the boost remains beside the telemetry even when warnings or standings wrap.
- Added real Chromium and WebKit browser witnesses with synthetic safe-area CSS values. Actual phone acceptance remains separate.

## Local follow-up: training reports and clan navigation

- A completed training report includes the arena, field size, actual render scale and the number of long intervals out of the measured window. The report still stays local unless copied.
- In the opt-in clan profile, the navigation link opens new invitations, and roster search helps find a current member without changing their role or membership.
- These additions do not enable clans on the closed stand or change rendering, gameplay, storage, prices, or reward rules.

## Local follow-up: safer exit from timed matches

- Fast-match search still cancels immediately. Quick and ordinary timed matches confirm a living player's exit during countdown and the round itself. The same confirmation survives the countdown finishing, but not a different round or final result.
- Stay or Escape returns the keyboard to the arena without leaving the match. Training and free-arena exits are unchanged. No changes to results, matchmaking, rewards, or server settings.

## Local follow-up: shop collection

- Filter the shop by all, owned or currently affordable skins. Unowned items explain how many game coins are still needed.
- After an explicitly confirmed purchase, open the bought skin in the collection without equipping it. Equipping remains separate, and the next account does not inherit the previous account's store view.
- No changes to prices, payments, account storage, purchase idempotency, or server rules.

## Local follow-up: room availability and rendering

- The room list retains its cards and keyboard focus when a refresh is incomplete. An unconfirmed entry cannot start a join or appear in an availability-only filter. Conflicting duplicate codes require a fresh list; a complete response can then confirm that a room disappeared. A password draft stays in the room form during a refresh.
- The food layer draws only the latest accepted snapshot at paint time; the scoreboard reuses the visible order and labels until score, roster, or the current view changes. These updates do not alter matchmaking, physics, the server's results, or the ledger.
- The isolated browser checks now reproduce a partial room response and a burst of closely delivered frames. They test behavior in real browser engines with fixtures; they are not physical-phone, hosted-latency, or sustained-load measurements.

## Closed-test candidate: keep boost visible when rotating

- Reserve space for the full boost button after rotating back to tall portrait on touch screens. No movement or reward rules change.

## Local follow-up: arena choice and room recovery

- Switch Night/Ice in the main menu. The same saved arena is used by Quick, training and room creation. Ice has its own preview and a steering tip. Switching never starts a match.
- Coming back from the background or reconnecting after going offline keeps a selected room password in the form. It waits for the current directory and requires explicit entry, without automatic retries.
- Finding a listed room through its invitation can show one extra card without changing the existing search or filters.

This follow-up is still local. Account storage and game/reward rules are unchanged.

## Local development: refresh the invitation result when a room closes

The list no longer keeps a stale positive invitation notice after a room disappears. Editing the room code or choosing your own filters clears the earlier highlight. No entry is sent automatically.

## Local development: find the invited room in the live directory

The active-invite action looks for the exact code in a fresh list and highlights its public card. It never joins or reserves a seat. Private or unavailable rooms keep their existing admission policy.

## Local development: explain the next action after results

Quick starts a fresh search, not a guaranteed rematch. An ordinary game explains whether to start another round in the same room or wait for the host. The next match is still an explicit action.

## Local development: training confirms a complete boost gesture

The optional lesson advances only on a server-observed press followed by an explicit, acknowledged release. Losing focus or cancelling a touch is not lesson completion. The Ice lesson explains releasing before a turn.

## Local development: open the equipped skins shop from the arcade

The skins tile opens the cosmetics section directly for a signed-in player. Only the server-confirmed equipped item changes the cover accent and its label. Guest mode keeps the original colors and does not force the keyboard.

## Local development: show room visibility before starting

Waiting players can see whether their room is listed, listed with a password, or hidden. An invitation contains only the room code. Password rooms explain to pass the password separately.

## Local development: show room availability and connect active invitations to the directory

Full cards keep their access label. The room list exposes separate create and code routes, recent availability counts, and never opens a stale cached room. An active direct invitation offers a navigation button to the list; it does not reserve anything by itself.

## Local development: restore the Neon Arcade lobby

Restored the approved lobby layout from the visual checkpoint: a single primary Quick action, the real room directory, and Training, Classic and Skins tiles. No game, account or server settings changed.

## Local development: show the ordinary match's confirmed start roster

The host now sees the connected count even when every player is ready to start. A last-moment roster change is still rejected before any paid start. Mobile and guest acceptance wait for the real server roster instead of treating a peer's admission response as a live connection.

## Local development: reflow the appearance shop at larger text sizes

Section headings wrap rather than causing the embedded profile to scroll horizontally when text is enlarged. The purchase dialog and cancel focus remain accessible in narrow layouts.

## Local development: show a measured foreground frame pause inside training

With detailed diagnostics enabled, a foreground pause longer than 500 ms displays its measured duration in the training HUD while the next stable window fills. It is not labelled as network lag or screen refresh. Existing private reports and normal FPS measurements are unchanged.

## Local development: keep the profile within the visible area when typing

The open profile follows a keyboard-sized reduction of the visual viewport without moving the arena or mistaking pinch zoom for the keyboard. Existing inputs and keyboard focus are kept. Real-device verification remains separate.

## Local development: keep the Classic exit inside the safe area

The outer Classic dialog now follows the viewport safe area through rotation, including the menu return button and embedded game. The original Classic game remains byte-identical; closing still unloads its iframe and returns focus to the launcher.

## Local development: isolate tournament sign-in from ordinary browser sessions

The isolated tournament launcher also uses a distinct loopback-only session cookie, including ongoing authorization of the team stream. Starting or signing out of a test cup does not replace the ordinary game's sign-in.

## Local development: open the complete cup in an isolated launcher mode

One explicit local option enables the existing cup flags as a group while storing test accounts in a separate directory and only binding to loopback. Ordinary saves are not migrated and the public/Render setup stays unchanged.

## Local development: explain the cup outcome and return to the bracket

A finished or interrupted cup game explains what the known result means and offers a keyboard-accessible link back to its bracket. Draws, pending receipts and interrupted matches are not presented as victories. Ordinary 2×2 results and rewards are unchanged.

## Local development: prepare the correct clan challenge from the cup bracket

A current signed captain can preview the eligible bracket opponent and the exact frozen two-person lineup. The read does not contact the opponent; a separate explicit submit revalidates the bracket and uses the ordinary challenge command. No automatic approval, readiness or game start.

## Local development: let a captain withdraw unstarted cup consent

A scoped captain-only action closes the exact unstarted challenge with a durable marker, invalidating both stale cup and stale friendly readiness. Captains must create a new challenge to try again. A started authoritative match cannot be recalled; the withdrawal path remains local opt-in.

## Local development: bound tournament rounds to explicit deadlines

An optional local cup clock gives the seeded semifinals 24 hours and starts a separate 24-hour final window only after both semifinal wins. A replay does not extend its window. Expired unfinished rounds neither admit a new cup game nor assign a finalist; a properly started match can still finish. No hosted activation.

## Local development: allow one explicitly agreed replay after draw or abort

The separate SQLite replay opt-in migrates cup receipts to a bounded two-attempt ledger. A fresh exact challenge by the original roster needs new approval from both captains and new individual readiness from all four players. An old unresolved receipt stays unchanged; a winning or already replayed slot cannot reopen. No deployment or payouts.

## Local development: show authoritative cup bracket progression

Signed local players can see the three rounds move from awaiting to running and to a confirmed win, draw or technical abort. A semifinal winner appears in its own final slot; only a confirmed final win can show a champion. The read-only bracket projection exposes clan tags, not participant identities, scores or private match IDs.

## Local development: open an exact cup game after four fresh readiness approvals

Two current captain consents expose a distinct opt-in cup readiness generation. All four players must explicitly ready the verified cup slot; friendly readiness does not transfer. The trusted local SQLite start transaction attaches the seeded slot before acknowledging the arena. Only the exact recorded match can advance, and aborts and draws do not award a winner. No MMR, currency, hosted activation or automatic rematch.

## Local development: show explicit cup consent for both captains

The actual four participants of the exact eligible semifinal challenge can view the local cup consent status. Only its two current captains can confirm individually; consent survives a restart but never migrates to another challenge or roster. This introduces no automatic game admission, binding or reward.

## Local development: bind internal cup slots to authoritative team receipts

An opt-in private SQLite service can bind a seeded slot to an exact approved roster and challenge, then consume only that durable team's confirmed result. A friendly match cannot advance a bracket, and a draw or aborted game cannot declare a winner. Captain authorization UI and match setup are still separate; no public endpoint or payout is added.

## Local development: open signup and seed the four-clan cup

An explicitly enabled SQLite cup accepts one captain and one current teammate from each clan. Four valid entries atomically produce two semifinals and a pending final. The seeded bracket survives restarts; only the registered pair sees its own player names. There is no tournament match start, advancement or reward in this block.

## Local development: persist the last friendly 2×2 clan match

Optional file-backed SQLite records the accepted roster and unique challenge before playback. A confirmed finish is immutable; an interrupted previous-owner start is retained as aborted with no score or winner, and the same challenge cannot start again. Participants read their own last match, separate from ordinary history and wallets.

## Local development: open the agreed clan 2×2 game in four browsers

Explicit SQLite loopback opt-in. All four nominated accounts individually confirm readiness before the server starts the same team arena. Players see team food totals, server-confirmed steering and respawn. No automatic starts, MMR, currency, ordinary history, hosted mode or cross-process game resume.

## Local development: PostgreSQL clan challenges and a team scrimmage engine

Optional native loopback PostgreSQL preserves accepted 2×2 challenge rosters. A separate internal Night team engine adds two teams, allied collision exclusion, cumulative food and a five-second respawn. The ordinary room path remains unchanged; there is no browser team game activation or reward in this block.

## Local development: private two-versus-two clan challenges

Optional SQLite loopback clan leaders can reserve a friendly challenge by tag. Both sides explicitly pick two current clan members and both lineups freeze on acceptance. No automatic gameplay, public visibility, rating or wallet effect.

## Local development: split operator queue for ranked reports

In a separate loopback review database an explicitly provisioned operator can list open cases and record a fixed audited decision. The participant sees the updated private status. Neither game accounts nor review functions change the authoritative match, MMR or wallet. No hosted operator role or deployment.

## Local development: privately flag a confirmed ranked result

Optional loopback only: a participant can explicitly file one predefined reason against a recent verified result. An identical repeat returns the same case. The other player cannot read it. Result, MMR and wallet remain unchanged; moderator review is a separate step.

## Local development: season standings with opt-in public display names

Optional loopback standings query uses confirmed PostgreSQL ranked events for the selected season. A player enters the standings after 10 rated settlements and explicit display-name publication; withdrawal hides the row without changing MMR. No private login, wallet, hosted release or season prizes.

## Local development: ranked browser arena with scoped server play

Explicit numeric-loopback runtime only. Two ready accounts can open the same Night duel in separate browsers, steer through server input, and see a confirmed MMR result. A separate leave confirmation can forfeit the duel. No match coins, ordinary modes or hosted flags are changed.

## Local development: show ranked eligibility and ready check in the lobby

Explicit numeric-loopback opt-in only. Eligible signed test accounts can queue, confirm readiness, cancel, or reveal the ordinary Quick button without launching it. Admission counts a bounded set of proven settled ordinary PostgreSQL results. Ranked browser gameplay is not connected and hosted settings do not enable the panel.

## Local development: ranked ready flow, Night physics and durable MMR

Internal-only duel engine connects two explicit ready confirmations, a persisted server start, existing Night arena physics, and paired PostgreSQL rating settlement. It does not award coins or change the current browser modes. No public admission API or UI is enabled.

## Local development: owner roster controls and optional PostgreSQL clans

Clan leaders can transfer leadership or remove a member after confirmation. The old leader remains a member after transfer. A separately enabled loopback PostgreSQL adapter uses the same profile controls; ordinary launchers and hosted configurations do not enable it.

## Local development: first account-backed clan block

Explicit opt-in on the local SQLite launcher: create a clan, invite another account, accept, view the roster and leave as a member. Does not grant coins or change match outcomes. Closed hosting and native PostgreSQL are not enabled for clans.

## Local development: keep a password draft when reselecting the same room

Choosing the same locked room again keeps the existing draft masked, including when its card now offers a place in the next round. The player still confirms the join separately. Choosing another room clears the old draft.

## Local development: check a room password before joining

The room form can show or hide what the player typed. It re-masks on admission, when leaving the page or hiding the tab, and when switching rooms. Pasting the same room invitation does not discard the typed password. No account password or room access rules changed.

## Local development: maintain boost until the last held key releases

Space and Enter on the focused Boost button are independent. Changing focus to a menu control still cancels both. No match rules or control-message format changed.

## Local development: show when this tab cannot save the current seat for reload

An admitted match keeps working if session storage is denied or ignores the seat locator. A note below the match controls warns the player not to reload when the locator could not be saved and read back. There is no alternate storage, URL credential or automatic retry.

## Local development: keep large match status text inside the HUD

Long game-response and connection labels wrap within their column on narrow screens instead of overlapping the scoreboard. Match actions, measured response values and game rules are unchanged.

## Local development: reflow the lobby when the player enlarges text

The header can wrap, the arena title can use more of the banner, and the two large play buttons stack when enlarged text no longer fits side by side. Normal narrow layout keeps both buttons side by side. This applies to text reflow; it is not evidence that native desktop browser zoom or physical devices were tested.

## Local development: do not redraw an unchanged shop on profile refresh

Background profile reads keep the same shop controls and keyboard focus when nothing the player can see or do has changed. Purchases, equipment changes, new prices and unavailable items still repaint their list. Signing out clears it. Purchase confirmation and server validation are unchanged.

## Local development: show or hide your account password while typing

Sign-in and registration include a button to check what you typed. The password starts hidden and is hidden again on submission, switching away from the tab or leaving the page. The toggle is local and does not send anything. It does not change validation, password-manager labels or account rules.

## Local development: show live play only after the offline snapshot advances

Returning online during a playable round no longer restores controls, clock or music on a repeat of the last accepted snapshot. A newer playable update restores the same seat; a genuine forward result remains valid. An already displayed final is not put behind a new physics-tick wait.

## Local development: pause music while the game waits for a new frame

Music stops when play is waiting for fresh server state or the browser is offline. Repeating the last snapshot or merely returning online does not start it. A live frame can restore music for the same seat; existing short-cue deduplication and match rules are unchanged.

## Local development: keep the training performance window under one set of settings

The opt-in three-second training measurement restarts if the reported CSS geometry, display density, camera orientation or effective effects change, even if the clamped canvas buffer is the same. The last complete window remains labeled with its own settings; the report also says which effects were used. This is still browser-frame timing, not a physical refresh-rate measurement.

## Local development: skip off-camera portals and pickups in wide training

A cropped training camera does not build paths for completely off-screen portals, arrival rings, magnets or shields. Conservative bounds keep every visible edge effect. Item state, announcements, minimap markers and physics are unchanged.

## Local development: draw colored food without rescanning for every color

The food layer classifies pellets once while building their silhouettes. Fill and highlight order are unchanged, including overlapping pellets and transient pickup tints. This targets work when the food layer changes; it does not change simulation, network updates or promise a display frame rate.

## Local development: show when an already selected room cannot admit you

A complete directory refresh can temporarily pause the entry button if a selected room fills or starts. A typed password remains in the field. When the original entry becomes possible again the button re-enables; switching to a next-round reservation requires explicitly choosing that card. No requests are submitted on the player's behalf.

## Local development: retire a disappeared catalogue selection

If a complete room-list update no longer includes a selected room, the lobby clears its password and disables the old admission. The code remains visible with an explanation, so the player can choose a different room or clear it manually. Focus moves only if the removed password field or disabled admission had keyboard focus. Partial listings and connection errors leave the selection untouched. Rules and the server API are unchanged.

## Local development: require actual game progress after a feed gap

When the browser has disabled controls after a stalled feed, a repeated copy of the last game update no longer clears that status. A later game tick or valid advancement of the timed round restores the display. A final can still arrive without a new physics tick; no reconnect timing or server rules changed.

## Local development: distinguish game-update gaps in the training report

Opted-in training reports now separately count visible pauses with no accepted update for at least 600 ms. An intentional background return is not counted, and an actual browser-frame pause retains its own entry. The count is local, contains no account or room data, and does not imply network packet loss or display refresh rate.

## Local development: show a stalled live feed before reconnect timeout

While a playable screen is visible, a 600 ms gap with no accepted update now pauses client prediction and new controls and shows that the connection is being checked. The server still runs the match. The existing reconnect timeout is unchanged, and the next accepted update clears the warning without replaying commands. Fresh and shorter update gaps keep the original play behavior.

## Local development: park the renderer while the live feed is unavailable

A confirmed connection interruption or stale foreground return keeps the last accepted arena visible without continually repainting or predicting motion. Resizes can still repaint the held scene. On fresh authoritative updates it draws at the original rate again. Timers, physics, reconnection and scoring on the server are unchanged.

## Local development: wait for a fresh frame after returning to an interrupted match

If the last accepted game frame is old on return from the background, the client explicitly checks the connection before accepting new steering or showing a running countdown. A recent stream continues immediately, and a fresh accepted frame restores controls at the same seat. No pause, reconnect delay or action replay is imposed on the server.

## Local development: show confirmed spawn protection in every online mode

The free arena now shows the spawn-shield explanation on initial entry and respawn, as timed modes already do. The badge and training status hide immediately on device-offline and wait for an accepted game frame before returning. Shield duration, collision rules and online match authority stay unchanged.

## Local development: skip off-camera impact and pickup rings

On a cropped camera, fully invisible effects no longer build canvas paths. Rings close enough to overlap the edge, your own pickup number, and the full desktop view retain their visuals; effect lifetimes and game state are unchanged.

## Local development: show the right result when access expires in the shop

A known test-code refusal stops new account changes until the gate is checked again. An explicit refusal does not trigger a retry or a second profile lookup. When a purchase or equip response was actually lost, the profile still distinguishes an unknown outcome and asks the player to check after re-entry. Purchase request keys and existing items are preserved.

## Local development: distinguish test access from account sign-in

If the closed-test code expires while a profile is open, the account name and balance are not treated as signed out. The menu and profile explain which code is needed and offer an explicit return to the access screen. Nothing reloads or submits automatically. Only an authoritative account reply restores the profile controls.

## Local development: show the storage warning at the point of use

On the explicitly temporary closed setup, the profile calls out resettable accounts, coins, skins and history. The password field links to the notice, and the match-history shortcut shows its own warning below the focused heading. Persistent profile screens do not show a temporary-data warning. Storage, authentication and the gate are unchanged.

## Local development: show the complete live scoreboard

The compact scoreboard still starts with your own score and can scroll through every current player, not just four opponents. When the number of seats changes, the client retains existing list rows and scroll position where it still fits. Queued spectators remain outside the current round's table; no scoring or final standings changed.

## Local development: distinguish matching and passing a rival's score

Live guidance counts the extra point needed to pass the next score; equal leaders are marked as sharing the lead on the live board. Final results describe the deficit to tying the leader, not the points needed for sole first place. Actual scores, ranking, reward eligibility and match rules are unchanged.

## Local development: stop unrelated profile reads during matches

The online shell does not fetch balance or match history during a room or match where the profile cannot be opened, including on focus or tab return. It refreshes as soon as the menu or results are visible again. Authentication, confirmed rewards and the game stream are unchanged.

## Local development: show what eliminated your snake

After a verified defeat the player sees whether they hit a wall or another snake. The detail is retained on their timed-match results, or shown beside respawn in the free arena. Older frames without a reason keep the generic message. No changes to physics, scoring, rewards or collision priority.

## Local development: find rooms offering a seat for the next round

The room directory can show only timed rooms accepting a queue entry. Those cards distinguish direct registration from password-protected registration. Filters still only narrow the server-supplied list; the server alone decides whether to reserve a seat.

## Local development: find rooms by mode and arena

The room directory now combines mode and arena with search and access filters. The controls only filter rooms already shown by the server, never send a join request, and clear together with Reset. Room visibility, passwords, admission and rewards are unchanged.

## Local release work: fence account writes during controlled maintenance

The optional durable closed launcher stops accepting fresh account changes when maintenance begins and does not declare the drain complete until accepted account handlers finish. Profile reads and ongoing matches remain available. Match finals can still settle; this is not a database-level write freeze or a change to the stock temporary Render launcher.

## Local development: recheck the waiting roster on Start

The ordinary timed host sees if some room members are not yet connected. When the connected roster changes between the displayed roster and Start, the server refuses that request before preparing a match. The host can review the room and press again; action is not retried automatically. Older clients, training and Quick retain their previous start behavior.

## Local development: show the received snapshot format in the training report

Opted-in practice counts only accepted updates during visible active play. The copied report distinguishes ordinary, V2, V3 and unrecognized format without including addresses, account information or room codes. Counters stay in the current page and are not sent automatically; choosing to measure does not change the format or enable compact mode.

## Local development: reduce work per opt-in compact snapshot

The V3 encoder sizes its delta representation in the precision-validation pass, then writes identical signed bytes. Node turns those bytes into base64 without building an intermediate string; browsers keep the standard fallback. The protocol, decoder, exact legacy fallback and default-off settings are unchanged.

## Local development: skip off-camera snake heads without removing their visible tails

During a match the renderer no longer paints decorative heads of other snakes well outside the camera, retaining an edge margin for boosts and shields. A tail that crosses into view, and the player’s own or watched snake, still draw normally. Simulation, hitboxes and snapshots are unchanged.

## Local development: stop repainting a still arena

The game canvas now repaints on demand while waiting or displaying settled results, instead of drawing the same frame continuously. Countdown, active gameplay and the free arena keep continuous rendering. The client does not count parked time in the FPS meter; resizing or changing the visible game state still repaints.

## Local release work: check the PostgreSQL target without starting a second game

The optional closed launcher can validate the pinned PostgreSQL endpoint and schema using one read-only connection. It takes no match lock, performs no migration and opens no HTTP port. The game still uses the original explicit startup path.

## Local development: show room connection state before starting

A waiting room now distinguishes an admitted player still connecting from a player whose connection dropped. The indication clears after reconnecting to the same seat. It is not shown in public room listings and does not change match, Ready, or reward rules.

## Local development: show completed matches by arena

Signed-in players can filter the entire settled match history to Night or Ice. Pages keep the same filter when loading more. Switching arenas does not touch the wallet or expose another account’s history. Empty, failed and updated pages retain the appropriate section and controls.

## Local development: keep one-click copy separate from phone sharing

The room header offers one-click Copy Link on every browser and Share only when the system API is available. Cancelling Share does not copy or claim delivery. Both actions use just the room code; an error can show the same selected fallback link. Directory entry and password rules are unchanged.

## Local development: keep the active snake readable through overlaps

Draw the player’s head and name above other bodies, or the watched snake after elimination. On a portrait screen the minimap follows the watched snake with a cyan position and direction marker instead of the player’s own gold direction marker. It does not show other players or grant controls while spectating.

## Local release work: check the files behind release evidence

A local release review can now verify the exact bytes of sanitized witness files for the exact archived candidate. Missing, altered, oversized or linked files cannot support a release pass. This does not connect to a host or authorize deployment.

## Local development: share a room from the phone’s share sheet

The Invite button opens system sharing where supported. Cancelling leaves the game and clipboard alone; a system error shows a selectable link. Browsers without system sharing keep clipboard copy. The URL contains only the room code and does not include credentials, passwords or an automatic join.

## Local development: remember the preferred arena and show its practice record

Explicit arena selection persists in the browser. The training tile shows the selected arena’s local record before entry; an invite keeps its authoritative room arena and does not change the stored choice. No account or network changes.

## Local development: personal best per training arena

Ordinary training results now show a private record for Night or Ice in the current browser. Quick, regular, wide training and spectator results cannot set it. Only two numbers are saved, no changes to awards, accounts or rankings.

## Local development: open the training report directly from the lobby

After an opted-in training sample, the closed settings section gains an explicit lobby shortcut. Copy stays manual; the user can dismiss the current report without changing preferences or their clipboard.

## Local development: bind the training report to the running client

The package stamps the client and motion JavaScript separately before signing off its checksum manifest. The local report captures their labels with the training session and names its schema; an unknown module stays explicitly unknown. No user identity or network reporting.

## Local development: show confirmed steering response in the training report

Optional training diagnostics separately summarize recent server-confirmed control intervals. An early return can still show the control sample without inventing a frame window. No sent commands, room or identity data are exported, and gameplay is unchanged.

## Local development: optional touch steering marker

Players can enable an unobtrusive ring at the steering touch. It remains separate from the boost finger, hides on input cancellation and geometry changes, and never changes gameplay or sends extra data. Mouse and keyboard do not show it.

## Local diagnostics: pair snapshot offers with complete arrivals

The paced loopback witness now distinguishes long gaps in the sending loop from receipt gaps that happen after writes are offered. It records backpressure separately without assigning the residual to the network. No production transport changed in this block.

## Local development: distinguish stream arrival from compact payload size

Game SSE asks proxies not to transform the response. The bounded recipient check records complete-event gaps and bursts, alongside HTTP version, encoding and bytes. A smaller snapshot does not on its own demonstrate a smoother connection.

## Local development: show long render pauses in the training report

The optional local report separates completed 3-second frame timing from visible foreground pauses, so one severe stall is not hidden behind a good p95. No physical display claim, persistent report, or automatic sending.

## Local development: opt-in compact snapshots on the closed PostgreSQL launcher

Explicit V3 configuration lets authenticated clients receive compact frames while ordinary clients in the same room retain the existing stream. It remains off by default; no change to simulation, reward rules or current Render settings.

## Local development: show maintenance and finish ongoing matches

The persistent launcher can close admission without shutting the old process down. Existing matches can finish first; the lobby explains why new rounds are unavailable, keeps focus and only admits again after a confirmed fresh list and explicit action.

## Local development: closed PostgreSQL launcher

The optional dedicated launcher starts with a verified permanent database, separates readiness from liveness, and stops safely before a fresh owner can take over. Its real loopback HTTPS rehearsal keeps a purchased skin and balance after switching processes. Existing Render start command is unchanged.

## Local development: verify the persistent database connection

The opt-in PostgreSQL transport checks the certificate issuer and exact name, then the intended database and rights, for every new connection. Failed checks cannot silently fall back to empty accounts. No hosted database configured.

## Local development: fail closed on a PostgreSQL target mismatch

The temporary Render launcher rejects a persistent configuration before opening traffic. The separate read-only PostgreSQL preflight checks the intended database, restricted runtime role, migration prerequisites and economy policy before match ownership is acquired. No hosted database configured.

## Local development: rehearse a PostgreSQL owner handoff

The browser recovery check now proves a contender cannot serve before the old game stops, then checks the same saved progress after a fresh owner takes over. Documented a maintenance handoff and compatible code rollback; closed Render is unchanged.

## Local development: verify a PostgreSQL backup before restoring it

- The isolated logical-backup rehearsal checks the custom-format envelope and pins the digest and size. It demonstrates that a same-size damaged copy is rejected, then feeds the same verified file descriptor to pg_restore in a separate disposable cluster. No live database, permissions or accounts are changed.

## Local development: privately copy the last completed training frame measurement

- After returning to the lobby, the optional measurement can be read and copied from settings. It contains only numeric display/render values and the graphics mode. No account/player/room identifiers, automatic upload or saved history. Starting a new session clears the previous sample.

## Local development: show frame timing during practice

- Enable the separate frame detail setting to show the 95th-percentile interval between foreground frames in a three-second training window. The measurement restarts after rotation or backgrounding and is not monitor refresh rate or network ping. Match rules and frame scheduling are unchanged; nothing is sent off-device.

## Local development: opt-in lighter arena rendering

- Enable “Экономная графика” to draw the arena at a maximum of one backing pixel per CSS pixel rather than two. The default stays unchanged. Screen geometry, aim, game cadence, data traffic and controls are unchanged; actual frame rate still depends on device and browser.

## Local development: show the nearest remaining bonus objective

- The optional wide training challenge points toward the nearest available unfinished bonus or portal and outlines it on the minimap. The hint follows authoritative positions already visible to the client and clears when the last objective is done, the round ends, or connection is lost. No route, auto-steering, collisions or rewards change.

## Local development: three-bonus challenge on the large arena

- Where the existing optional large training arena is enabled, choose its bonus challenge to pick up a magnet and shield and traverse a portal in any order. The local checklist is marked only by accepted game state, survives same-round stream reconnect, and resets on the next round. The recap and retry remain in the current room. This changes neither collision rules nor rewards and does not enable the large arena on other servers.

## Local development: choose another surviving snake to watch

- An eliminated player can switch the camera with “Следующая змейка” while two or more other snakes are alive. The selected snake is named and outlined, and the control hides when only one remains or the round ends. Switching is local, sends no movement, and does not change match results.

## Local development: preview sound effects before a match

- The sound settings can play a single pickup cue on request. Muted effects and zero volume are explained without playing anything; a blocked preview can be retried. A delayed browser audio wake-up cannot replay an expired preview. Music remains active-play only.

## Local development: resolve invitation edits to the intended room

- Paste a same-origin invitation from this game page into the room code field. Only a single valid room code is extracted, and joining stays explicit. Editing an invitation to a different code removes only the old room parameter from the address, so refreshing can restore the new seat instead of pointing back to the old room.

## Local development: clearer online boost and collision effects

- A short twin wake distinguishes a boosted snake: warm gold in the Night biome and frosty blue on Ice. A confirmed collision gets a short colored spark ring. No old impact is replayed after reconnect or carried into the next phase; reduced-effects mode omits the decorative cues. Steering, collision geometry and scoring are unchanged.

## Local development: show practice progress and replay the lesson

- The bot lesson summarizes up to three server-observed practice actions at the end of a round. Skipping and acknowledging the wall tip are distinct. “Повторить урок” starts the next round within the same room and begins from the first instruction again. Standard training, match scores, rewards and wallet behavior are unchanged.

## Local development: find a room without an invitation

- The room list can search advertised titles, hosts and codes and show only rooms accepting players now, with or without a password. The search panel stays collapsed by default to keep the first room within reach. Clear all filters in one tap. Filtered empty results are distinct from an empty or unavailable room list. These filters never send join requests or expose private rooms.

## Local development: make arena choice explicit

- Choose the arena next to Quick and Training. Quick requires both players to pick the same arena, displays the confirmed arena while searching, and keeps the original arena when confirming a lost response. Quick rematch and explicit training handoff use the previous seat’s arena. Joining an existing room still takes that room’s arena.
- The match controls explain the handling of the actual arena. Queue matching, physics and rewards have not changed.

## Local development: show the gap to the next place during a match

- A live score hint shows how much food is needed to tie the next better score, or whether the player is leading or sharing the lead. It uses current scores only and hides while a player is waiting, spectating or disconnected. It does not change match ranking rules.

## Local development: show your direction on the minimap

- A short gold line shows which way your snake is facing. The marker stays inside the map and reveals no extra opponent information.

## Local development: keep Boost within reach when a connection warning wraps

- On short screens in either orientation, a multi-line connection notice no longer moves the Boost button down into the bottom system inset.

## Local development: keep the full Boost button above the bottom inset after rotation

- Very short portrait layouts with large system insets leave a little more room for the controls. The 56 px Boost button size is unchanged.

## Local development: confirm a manual room-list refresh

- Pressing «Обновить список» reports the number of listed rooms once the read succeeds. Opening the list or background refreshes do not add a counter announcement. Assistive technology can identify the pending list read without losing keyboard focus.

## Local development: expose a timer only while the round is timed

- Assistive technology reads the round label, saving state, or final instead of calling each of them the time remaining. Active time and an unavailable connection still have explicit clock labels. The status bar acknowledges that the round ended instead of showing the active goal.

## Local development: stop the arena animation when it is not visible

- The online arena does not request animation frames in the lobby or while the page is parked. Entering the arena or returning to it starts the renderer again and paints the latest food state instead of repainting intermediate hidden frames. Matchmaking and server timers are unchanged.

## Local development: reuse the food layer without per-frame string keys

- Incoming snapshots compare food positions and colors directly. A pellet removed, moved or recolored still invalidates the layer.

## Local development: avoid rewriting unchanged game indicators

- The score, equipped skin visibility, Boost availability, and Ready state stay in place until their values change. Score still updates when food is eaten and Boost still unlocks at the start.

## Local development: show room-action feedback beside its button

- Start and Respawn show waiting, refusal and uncertain-reply instructions beside the action on narrow screens. The same text is available as the keyboard control's description. No retries are automatic.

## Local development: keep round actions usable from the keyboard

- While Start or Respawn awaits a reply, the action keeps keyboard focus and blocks repeated presses. An ambiguous reply permits a manual retry on the same button. The arena only takes focus if the button actually disappears.

## Local development: keep the finished round readable during reconnection

- If the connection drops after the final, replay is unavailable until the game reconnects, but the result rows, their scroll position, and keyboard focus stay intact. No match or replay is sent automatically.

## Local development: make crowded rooms and leaderboards easier to read

- In a busy waiting room, readiness uses a compact count while the roster keeps each full name and readiness badge. The live leaderboard updates rank slots in place instead of recreating every row on a score change.

## Local development: distinguish leaving Quick from a confirmed cancel

- Leaving Quick still returns to the lobby. If the server's reply does not confirm the action, the lobby says so instead of implying a completed cancellation. No automatic replay.

## Local development: show unconfirmed round starts and respawns

- Incomplete replies no longer silently confirm a start or respawn. The game keeps the last server state, does not repeat the action, and clears the notice once a live snapshot confirms the change.

## Local development: show when readiness still needs confirmation

- The room explains when it is waiting for the server roster to confirm «Готов». If that update does not arrive, the last confirmed state stays visible and another click is offered without automatically sending a second request.

## Local development: wait for a fresh room list after a failed refresh

- A failed list refresh keeps the visible room cards and keyboard focus, but temporarily prevents joining from those unconfirmed cards. The first successful refresh restores eligible buttons without joining a room automatically.

## Local development: show only reliable room-directory entries

- A room marked as full no longer tries to admit a player even if its status says it is open. Incomplete entries are omitted until the list refreshes. Open and password-protected rooms and the next-round queue still work normally.

## Local development: reconnect after an incomplete stream welcome

- An incomplete or mismatched first stream message no longer breaks keyboard or touch input. The client discards that stream and reconnects to the same seat without admitting a second player.

## Local development: confirm shop results before changing the profile

- Buying, equipping or resetting a skin no longer replaces the confirmed wallet and inventory with a partial response. A missing result triggers one profile read, never another buy or equip request. If still uncertain, the panel keeps the purchase key and last confirmed view.

## Local development: retry a profile that took too long to open

- A background profile read now has a six-second deadline. A failed read offers a one-click retry in the panel without reopening it; repeated clicks while waiting do not send extra reads. The keyboard focus returns to the profile or sign-in when the retry succeeds.

## Local development: retain account details after an incomplete refresh

- In the profile panel, partial replies no longer replace the wallet, clear the shop or interrupt keyboard focus. A warning notes that the last confirmed details are still displayed. A fresh valid read clears the warning.

## Local development: retain the last confirmed profile summary

- A partial successful profile reply no longer replaces an account name or wallet in the lobby. The last confirmed summary stays in place until the profile reloads, or a confirmed sign-out switches to Guest.

## Local development: retry a match recovery from the lobby

- After a temporary failure during reload, «Вернуться в матч» retries the remembered seat without a full reload or a new admission. Repeated clicks while waiting do not send extra requests. An expired seat offers a new match instead.

## Local development: wait for a complete match recovery reply

- A reload no longer enters a room on an incomplete success reply. The lobby shows that recovery wasn't confirmed, preserves its saved room locator, and does not retry automatically. A later normal reload can recover the same seat.

## Local development: keep the snake visible beneath the minimap

- In portrait and wide training, the minimap moves to the other top corner if it would hide the player's head. It returns after the head clears the area, without changing steering, the camera, or which items the map shows.

## Local development: keep the current match when another tab opens

- A new tab with a copied room locator no longer takes the connected player's place during automatic recovery. Ordinary reload still resumes the seat. The second tab stays in the lobby and explains where to continue.

## Local development: show when the waiting room's host loses connection

- Visitors can still join the same listed room. Inside, they see why the round has not started while the host's seat is held. When the host returns, the cue clears without moving focus; if the seat expires, the existing handoff gives the remaining player control. The directory, lease and rewards do not change.

## Local development: make ordinary food easier to spot

- Ordinary food keeps its five colors and gains a steadier dark outline that remains visible on Night and Ice when optional effects are off. Food positions, collection radius and scoring do not change.

## Local development: show expired closed-test access at the room list

- If the closed-test gate expires between viewing a listed room and clicking it, the list removes stale cards and shows the code-entry action. It never navigates or retries the room entry on its own.

## Local development: show the version-update action beside the room list

- If the server refuses a room-list admission because the client needs an update, the list shows a focused reload button beside the error. Reloading is explicit and never replays the join.

## Local development: show that protected-room entry reserves the next round

- When a listed room is already playing, its password prompt and submit button say that the player is reserving a place for the next round, not joining the current one. Clearing the selection restores the ordinary action.

## Local development: identify the room at the password prompt

- The password prompt names the selected listed room and tells the player to enter its password before joining. Clearing the room code also clears the prompt and any typed password.

## Local development: keep a room-list refresh requested during a read

- Pressing Refresh while an older read is in flight schedules one fresh read, rather than silently dropping the request. Repeated presses while that older read is held don't create simultaneous requests.

## Local development: show lost connection in the room list

- While the browser is offline, already listed room cards cannot submit an entry. When connection returns, the list refreshes if it is open and re-enables eligible rooms from fresh data. No room is joined automatically.

## Local development: refresh the open room list on return

- When a player leaves a room or otherwise returns to the lobby, an expanded room list updates right away. Closed lists still make no request; stale cards disappear without replaying a join.

## Local development: show the room list on the first lobby screen

- The room list appears above the play shortcuts and loads only when opened. Listed rooms come before the refresh action, and a refused card join shows its message next to the list. Code-only remains the default when creating a room.

## Local development: return to the editable room-password field

- If a protected room asks for a password or rejects the entered password, focus returns to the field after it becomes editable, unless the player already moved to another control. No admission is retried automatically.

## Local development: tell a queued entrant when they become the room host

- If the previous host leaves and the queue entrant becomes host after settlement, their status says they can start the next round themselves. They still do not see a result for a round they did not play.

## Local development: enable match audio on a room-list join

- A trusted action on an available room card or the Ready button can unlock match audio, just like joining by code. Opening the list or waiting for the host does not start playback.

## Local development: show when an active room has no free seats

- A full active room says there are no seats, instead of only saying a round is underway. If a player cancels a reservation, its place is available for someone else in the next round.

## Local development: keep keyboard focus on Ready

- While the server confirms readiness, the button ignores repeat actions without losing focus. Keyboard players can change their mind after confirmation without tabbing back to the control.

## Local development: show the closed-test code when room-list access expires

- A confirmed closed-test access expiry clears stale room cards and offers the code-entry screen explicitly instead of showing an ordinary refresh error. It does not navigate or rejoin by itself.

## Local development: refresh an out-of-date room card after refused admission

- If a listed room starts or changes before the player enters, refresh the list immediately without replaying the join. A player can explicitly pick the updated next-round option.

## Local development: show only current-round players in the scoreboard

- A player reserving a seat for the next round does not appear in the current score table or claim a place. They appear normally once their round starts.

## Local development: keep boost accessible with long room names

- On short touch screens, long room titles truncate on the room-code row instead of pushing match controls down. The full title remains in the room list and accessible text.

## Local development: keep the room list fresh during keyboard navigation

- Room counts and availability update even while a card is focused without replacing that control. If the room closes, focus moves to the refresh button.

## Local development: disconnect and room readiness

- Hide readiness as soon as the connection drops. Discard in-flight readiness feedback from the old connection, and restore the control only after a fresh accepted room snapshot.

## Local development: named rooms, readiness and next-round entry

- Give manually created rooms a name. The list puts joinable rooms first and offers available seats for the next round in a match already underway. Existing room passwords still apply.
- Ordinary timed rooms show who is ready. Readiness is optional; the host starts the round. A late arrival waits without entering the active roster, earning its rewards or sending gameplay input. It joins normally when included in the next round.
- Account registration now accepts a password with at least six characters. Existing accounts still work, and the separate minimum for a recovery replacement password is unchanged.

## Local development: show open and password-protected rooms

- A manually created room can stay unlisted or be listed as open or password-protected. Room cards show the host’s match nickname, arena, mode, availability and seat count. Old invitations still work; password-protected rooms ask for the same password when reached by code. Quick and training stay out of the list.
- The game server alone checks room passwords. The directory does not include passwords, account data or session material, and the closed environment’s access gate remains in front of it. Explicitly leaving a listed sandbox releases its seat immediately.

## Local development: recover a temporarily unavailable account summary

- The visible lobby or final retries a failed guest or unresolved account-summary read once, without reloading. The last confirmed profile stays visible, and the recovery does not submit login or change balances.

## Local development: keep the profile dialog inside screen insets

- The profile opened from a match result stays inside the usable screen area, including its close button, when a short touch screen rotates. The Classic panel is unchanged.

## Local development: keep boost clear of the home indicator with an equipped skin

- On very short touch landscape, the invite and exit controls share one row without shrinking tap targets. That leaves room for boost even with the active skin label.

## Local development: keep touch controls clear of screen insets

- On compact touch screens, entering the arena or rotating no longer carries over lobby scroll that could hide the top controls. The board leaves room for the full boost button when safe insets reduce the available height.

## Local development: preserve keyboard position after a failed room entry

- A failed entry brings the keyboard back to the original action or the relevant recovery button. It does not steal focus from an input the player chose while waiting.

## Local development: keep the lobby usable when the optional lesson stalls

- If the guided lesson does not load, the lobby returns control and offers normal training. A late lesson download never joins a room by itself.

## Local development: make snake trails easier to see

- A wider, opaque edge separates light and shielded snake trails from the arena. Skin colors, shield rules and collision geometry are unchanged.

## Local development: open the profile without waiting on the skin catalog

- A slow catalog no longer blocks sign-in or match history. The shop explains a failed load and offers one explicit retry without reloading the profile.

## Local development: confirm skin selection after a lost reply

- Equipping a skin or resetting to the default no longer locks the profile when the reply is lost. After a bounded wait the panel reads the actual selection once, without automatically repeating the action or changing the wallet.

## Local development: recover a purchase whose reply never finishes

- Purchase-specific reads and writes have a bounded wait. If the purchase reply is missing, the profile checks the same account once and reflects a confirmed item without re-buying it or replaying the purchase sound. An explicit retry keeps the original purchase ID for the same item and price.

## Local development: reconnect when a queued game update meets a timeout

- A stream canceled by the freshness watchdog now reconnects even when its pending read completes with queued data. Late data from the canceled stream is ignored.

## Local development: verify a downloaded build without starting the game

- The extracted package can check its listed SHA-256 hashes with Node.js. No server starts and player saves are not read.

## Local development: trust a confirmed respawn over the delayed reply

- Once a game update shows the revived snake, a later collision cannot turn that respawn into a warning. A delayed reply does not reset steering after the game already showed the revival.

## Local development: release round controls if the HTTP reply never arrives

- Start and respawn no longer wait indefinitely for an HTTP reply. Confirmed game updates take priority over a missing reply, and the original command is never repeated automatically.

## Local development: show the room nickname before joining

- The lobby explains the 18-character server limit and previews longer names as they will appear in the room. Character counting handles supplementary Unicode symbols without cutting a surrogate pair.

## Local development: make the live leaderboard keyboard accessible

- Tab can reach the live scoreboard and shows a visible focus outline. Scroll keys on the list do not steer the snake.

## Local development: show complete names in the waiting room

- Long player names wrap in the room roster instead of being clipped. The waiting-room panel scrolls on short screens and the host can still reach Start with the keyboard.

## Local development: wait for the room connection before starting or replaying

- Start, replay and respawn stay unavailable while the room connection is down or unverified. Confirmed results remain readable, and restoring snapshots never resubmits a button press.

## Local development: re-enable controls only when the game connection returns

- At an offline signal the current boost is released and its button is disabled. Browser online status alone cannot send a new movement or boost command. The first accepted game frame restores input without moving the player to a different room.

## Local development: show when the round clock is unavailable

- A browser offline signal hides the countdown immediately and explains that play is not paused. Time returns only after a new accepted game update, not merely when the device reports that it is back online.

## Local development: explain when a room invitation can be used

- The manual link explains when friends can try to join an active round after it ends, and when its final is being saved. The same link stays available without admitting anyone automatically.

## Local development: show the interface build code in settings

- A short code distinguishes builds that share the same app version. A change to the stock interface files changes the code; reload on the same build does not. The code identifies the interface, not the database, hosting deployment, or optional networking modes.

## Local development: keep the arena in place when sharing a room

- On short touch screens, the manual room link opens over the upper part of the arena rather than pushing the arena and boost control down. The match keeps running while the link is open.

## Local development: omit completely off-screen snake trails

- Cropped cameras skip only trail paths entirely outside the viewport. Edge-crossing paths and the full desktop view are unchanged. This affects drawing only, not movement, collisions, or network data.

## Local development: keep the boost visible on short portrait screens

- At 320×480 CSS px the boost sits beside telemetry. Match scores and the tutorial can wrap below it rather than pushing the boost below the screen after rotation. The left-handed layout still swaps sides.

## Local development: show the right goal before a round

- A timed room no longer promises 60 seconds when it has not received a duration. Training gives practice instructions and states there are no rewards. Room phase and result wording share a Russian copy catalog.

## Local development: preserve keyboard navigation after choosing a skin

- Equipping a skin keeps focus on its card when the action becomes disabled. Switching back to the default look puts focus on the current-look label. A profile refresh preserves the active card.

## Local development: keep keyboard focus through account changes

- After registration or sign-in, focus moves from the disappearing form to the profile heading. After signing out, focus returns to the username field. Ordinary refreshes do not move focus.

## Local development: prevent accidental profile dismissal

- Dragging from inside an open profile or Classic dialog onto the backdrop no longer closes it. A deliberate backdrop click, Escape in the profile, and the close button keep their existing behavior.

## Local development: keyboard access to full round results

- The final ranking is a named tab stop. On a small screen, keyboard players can scroll all places before reaching the profile and replay buttons. A new final opens at the top.

## Local development: bind rendered markup in the pinned UI generation

- A server-rendered HTML-only change now produces a new UI generation even when all JS and CSS bytes stay the same.

## Local development: explain that an active match keeps running while the UI reloads

- The pinned UI fallback points to a manual refresh and makes the active-match behavior explicit. Browser regression covers same-seat resume and single settlement.

## Local development: open the pinned UI from the local launcher

- An explicit opt-in reuses the ordinary local origin and data without changing default launch or hosting. Short browser checks cover profile purchase, Classic and return to online.

## Local development: pin the stock game UI graph in the owned lab

- An explicit loopback-only stock fixture checks all versioned UI modules and offers manual reload after an interrupted load. The normal launcher and hosted configurations do not enable this experiment.

## Local development: refresh an incompatible client without losing the waiting room

- A refused round start offers a manual reload while the same room and phase still apply. The existing seat is resumed; the start request is not repeated.

## Local development: show a manual refresh action on a rejected client version

- A confirmed protocol refusal offers a keyboard-accessible page refresh in the lobby; it never retries a room admission automatically.

## Local development: reopen a running local installation

- A second launcher from the same directory verifies and opens the existing address. When the main port stays busy, try the last successful fallback before picking a new port. The production server is unchanged.

## Local development: reproducible release manifest

- The standalone package records source, protocol, rules, economy, catalog, Node and SQL source versions. Local packaging verification checks content and file modes before unpacking or launching.

## Local development: dismiss the old leave prompt at the end of a round

- Bind the leave confirmation to the active seat and round; an ended round clears the prompt without leaving the room.

## Local development: show browser offline state honestly

- Show a device offline hint immediately and wait for an accepted game frame before restoring the online label. The room, match clock and awards are unchanged.

## Local development: release controls when the page is parked

- Release held steering and boost independently on pagehide and offline events, and ignore new controls until the page can accept input again.

## Local diagnostics: duration-controlled native PostgreSQL load

- Added bounded 30-second, 60-minute and 120-minute loopback diagnostics. The long modes keep 16×8 real TLS connections through timed rounds and record exact acknowledgments, controlled resumptions, memory and the reward audit.
- Measurements start after enrollment, distinguish actual full-active ticks, and use disk-streamed timing. Local diagnostics cannot certify a dedicated host or a kernel network profile.

## Local acceptance: compact and legacy clients in the same full room

- Test the actual signed PostgreSQL match with eight 108-point bodies on Night and Ice. Compare equal decoded snapshots, fallback, reload, final and single rewards across both formats.
- Compact mode is still opt-in in the native loopback lab. The normal server and hosted configuration are unchanged.

## Local acceptance: PostgreSQL progress through update and recovery

- Added a signed browser acceptance fixture that upgrades the game, restarts the persistent database, and restores a logical backup to a separate disposable PostgreSQL cluster.
- Preserved progress and historical payouts while invalidating restored login sessions before traffic. The fixture makes no hosting or default-policy changes.

## Local development: prevent an accidental exit during an ordinary round

- The exit button asks before leaving a live ordinary timed match. Keep playing with “Остаться” or Escape; confirming returns to the lobby once.
- Opening the dialogue does not pause the match or change the server's departure rules. Training, Quick, spectators, the waiting room and finished rounds keep their existing exits.

## Local development: show the nearby wall in ordinary bot training

- The practice arena gives a static high-contrast border and a short text hint when the player's snake nears a wall. It clears when leaving the danger zone or after elimination.
- No hint in ordinary competitive matches or Quick, no change to wall collisions, and large-training bonuses remain exclusive to that mode.

## Local development: mouse-to-keyboard steering handoff online

- Moving on the board switches steering to the pointer. Releasing a previously held directional key no longer overrides that turn; a fresh key press returns control to the keyboard.
- The existing alias handling, boost controls, match authority, speed and rewards are unchanged.

## Local development: owner export inside the game

- Download an account copy from the embedded profile without loosening the game's frame policy. Closing or replacing the profile cancels delivery of an unfinished download.
- The owner-only export is still opt-in in the native local lab. No account data, CSV, history, wallet policy or access controls are expanded.

## Local development: fail closed when profile scripts are unavailable

- Account and export forms no longer use native browser submission. The profile page policy also blocks native form destinations; the existing same-origin JSON account API is unchanged.
- Creating an account now confirms that it was created and signed in. Existing sign-in keeps its own confirmation.

## Local development: keyboard controls in Classic

- Arrow keys and WASD steer the snake in Classic. Space boosts and P pauses or resumes. Starting or resuming puts keyboard focus back on the board, not the previous menu action.
- Touch, primary mouse and Space hold separate boost inputs. Pausing, leaving play focus or cancelling a touch clears the corresponding hold. Physics and original source backup are unchanged.

## Local development: make Classic copies portable from the game shell

- The Classic panel downloads local progress from the top-level same-origin page, without adding blob frames to the shell policy or uploading save data.
- A slower file read can no longer replace the latest file or pasted preview. The existing explicit Apply step and previous-copy backup still protect local progress.

## Local development: watch the remaining snakes after elimination

- In active timed matches a small spectator label replaces the dark full-board overlay. On narrow screens the camera follows a living snake and keeps the same target until it is no longer alive.
- The display does not revive or transfer controls. Ordinary results, reconnect and other modes retain their existing rules.

## Local development: show the points just collected

- The own snake displays a brief high-contrast +N on a confirmed pickup. Peer pickups keep their effect but do not produce floating score labels.
- Reconnect and reduced-effects mode do not replay points. The existing score, rules, collisions and rewards are unchanged.

## Local development: show when updates arrive too sparsely

- Live play can now show a separate warning when several accepted snapshots arrive too far apart. A single hitch or a burst of old updates cannot trigger or clear the warning on its own.
- The hint is not a packet-loss estimate. Reconnect, background tabs, end of play and normal sustained cadence clear old observations.

## Local development: do not queue stale snapshots on a slow client

- If Node signals a full write buffer, the server stops sending new snapshots until it drains. It then offers the current authoritative state, not the skipped frames. A healthy peer continues receiving normal updates.
- The existing hard byte bound and heartbeat expiry still close a persistently stalled stream. An already durable paid final gets a bounded delivery opportunity during graceful drain without repeatedly writing it to a healthy peer.

## Local development: show when the live clock is unavailable

- During a dropped active or countdown connection, the clock shows a dash instead of leaving apparently paused seconds on screen. The note explains that the match has not paused.
- Only a fresh accepted snapshot restores the live clock. Pending result persistence and an already accepted final remain distinct.

## Local development: confirm a previously submitted Quick search

- After an unconfirmed Quick entry, a manual action can recover the same not-yet-connected seat. It neither places a new request nor sends a second admission automatically.
- The one-instance confirmation expires, cannot restore an already claimed, cancelled or expired seat, and does not change match rewards. Legacy requests keep their existing behavior.

## Local development: show the room roster before starting

- Ordinary timed rooms and standard training show admitted people before the first start. The roster labels the current player and host from the accepted server snapshot, including after a host handoff.
- The room roster hides during reconnect, the countdown, play and results. Quick and free play retain their existing layouts and rules.

## Local development: invitation feedback independent of connectivity

- Copying a room invitation confirms the action without replacing the connection state. If clipboard access is denied or does not respond, a selectable link is offered without waiting indefinitely.
- Late clipboard responses cannot dismiss the manual link, change another room's UI, or claim a copy was blocked when its status is unknown.

## Local development: bounded waiting for a room admission

- The lobby explains a slow response after three seconds and restores manual controls after twelve seconds without a confirmation. It does not retransmit the request or claim that a timed-out server allocation was rolled back.
- Specific server rejections remain actionable; an invalid or incomplete reply cannot open a broken session.

## Local development: a visible and accessible final countdown cue

- In the last ten seconds of an active timed round, the goal changes to a text cue that does not depend on color or sound. The polite status announces this once without reading every second or changing the server timer.

## Local development: persistent own score in full rooms

- Pin the local player's row above the four leaders even when eight people share a room. During play the row includes the current place, respecting tied scores. The authoritative final and rewards remain unchanged.

## Local development: cancelled room admissions

- A response closed while account lookup is pending no longer consumes a new room or an invite seat.
- Healthy admissions are unchanged. No automatic retry or promise to undo an already-committed admission.

## Local development: host handoff on explicit exit

- Leaving an ordinary timed room or training now hands the next start to the earliest remaining player, without waiting for the reconnect lease.
- Leaving during an active round still keeps the player in that result; the next start transfers after the final. Pending settlement survives the last viewer leaving.

## Local development: sign in for your next match

- A confirmed ordinary guest result links to normal sign-in for future matches only. The current guest result is unchanged and remains unrewarded.
- The action is hidden for players who are already signed in, Quick, training and free play. Focus returns to a visible profile action when the dialog closes.

## Local development: room actions no longer affect the next room

- Late revive responses cannot clear steering, boost or status in a new room.
- Leaving a room releases its round-start and revive controls; only the current action may unlock its button. No changes to server rules or match settlement.

## Local development: accurate currency help in the profile

- Show the actual server-supplied per-match and per-UTC-day coin limits in the release profile. The demo retains test-currency wording and existing temporary-account warnings.
- Keep the shop help aligned with the same validated rules; login, rewards and wallet behavior are unchanged.

## Local development: rules and application version in the lobby

- Explain ordinary, Quick, training and sandbox rules inside «Как играть», with a separate offline Classic rule in unified builds.
- The standalone guest server no longer advertises account rewards; the closed-test warning still applies to temporary accounts and cosmetics.
- Show the package version and distinguish unified, guest and closed-test pages without any new protocol or admission flow.

## Local development: complete match history

- Name the expanded match history separately from the recent-results preview.
- Exercise 22 played rounds and verify pagination across a new result in signed Chromium and disposable PostgreSQL.

## Local development: release evidence and current Quick acceptance

- Verify same-room departure/requeue and explicit cancellation in real Quick browser flows with no newly awarded coins.
- Verify selected exact signed-gate asset bytes rather than drawing a release conclusion from HTTP health alone.
- Classify required release evidence offline; separate human review and authorization are still required.

## Local development: frame counter and settings feedback

- Invalidate old FPS after a room change, tab visibility switch, or long animation gap; count elapsed render intervals for a fresh honest sample. Older cached motion files still allow the game to run.
- Explain when browser storage access is denied. Settings remain usable in memory; malformed accessible data still falls back to safe defaults.
- Verify active portrait/landscape rotation, original seat and continuing peer timer in the real Chromium fixture, without claiming physical-device refresh.

## Local development: compact desktop match and operator rehearsal

- Keep boost beside the board in short wide desktop windows and verify tablet and desktop reflow without horizontal scrolling.
- Verify isolated operator intent and a native worker race, including rollback on a disconnected transaction. No mounted retry action.

## Local development: migration and cutover rehearsals

- Rechecked immutable SQLite source preparation, native rollback and post-commit reconciliation after a deliberately lost acknowledgement.
- Rehearsed isolated ingress cutover and controlled return; a healthy but not-ready process stays parked with no duplicate payment.
- Verified native blocked-retry atomicity in a separate disposable fixture and documented physical-device/ref-host release gates. No runtime operator action was added.

## Local development: aborted match diagnostics

- Add optional separate-code native PostgreSQL aggregate by abort reason in the read-only lab, no live defaults or mutable operator route.
- Verify typed retry readback and replay/rollback in distinct disposable fixtures only. No balances or grants are manually edited.

## Local development: short mobile portrait and full UI

- Keep the 56 CSS-pixel boost control visible in a short portrait match; preserve the lobby and desktop layout.
- Recheck Classic 5×3, narrow mobile/desktop timed rematch and purchased cosmetic rendering.
- Verify trusted touch cancellation, focus and keyboard boost release without pausing the online match.

## Local development: upgrade, lifecycle and simultaneous rooms

- Verified stock launcher update and code rollback with two purchased skins, wallets and settled results intact.
- Added a bounded 12-player, 3-room PostgreSQL round-and-payout smoke and a 100-cycle guest/SQLite lifecycle diagnostic.
- Documented which host, network, platform and rollback checks still block public release.

## Local development: disconnect recovery and compatible bundles

- Verified elapsed 5, 15 and 70 second local TCP cuts and a dangling stream with two temporary API failures. No duplicate match reward or unexpected automatic new seat.
- Verified current and prior local gameplay bundles share a room, while an unsupported protocol asks for a manual refresh.
- Clear stale maintenance status after a successful explicit start.
- Added a reproducible checksummed package and fresh-launch acceptance.

## Local development: compact snapshots and PostgreSQL recovery proof

- Re-integrated opt-in V3 transport while preserving default JSON and exact gated native TLS scope.
- Compared two Chromium clients in the same room and verified compact fallback keeps its seat, fresh touch input and authoritative reward.
- Restored the synthetic physical recovery test and ran real PostgreSQL logical and named-point recovery without duplicate rewards.

## Local development: private PostgreSQL account block

- Re-integrated opt-in recovery, own export and logout-all into one verified native HTTPS build, default off and not deployed.
- Browser verified recovery, four downloads, a saved cosmetic and both local sessions ending without interrupting the paid match.
- Separated low-cost export admission from password KDF admission to avoid locking users out after legitimate read actions. PostgreSQL transaction checkout loss returns a bounded error; the authority and unrelated account continue.

## Local development: PostgreSQL and operator status

- Restored the durable, gated local HTTPS test stack on the verified backup; no hosted files or data were changed.
- Added read-only match and queue status guarded by a separate session. Queue loss/overflow is explicit and refreshes share one bounded read.
- Fixed Chromium operator form navigation while retaining exact Origin, secure cookie flags and read-only authorization.
- Added an isolated PostgreSQL integration test and Chromium acceptance on desktop and emulated mobile widths.

# Журнал изменений

## Кандидат закрытого теста · профиль и урок

- В профиле доступны переходы к матчам, обликам и аккаунту. История открывает старые записи по 20.
- В подсказках доступен урок с ботами; профиль и Классика не пустеют при быстром повторном открытии.
- Код доступа, временные аккаунты, правила наград и размещение не меняются. Перезапуск сбрасывает тестовые аккаунты.

## Закрытый тест · мобильное управление и быстрый матч

- В поиске соперника виден таймер; через 20 секунд можно вручную перейти в тренировку с ботами.
- Касание учитывает текущую позицию арены, а результаты явно показывают режим и причину завершения.
- Код доступа и конфигурация стенда прежние. Тестовые аккаунты, монеты и облики остаются временными и сбрасываются при перезапуске.

## Закрытый тест · восстановление связи

- Временный ответ прокси не считается истечением игровой сессии. После зависшего потока клиент переподключается без сброса комнаты.
- Если истёк именно доступ к стенду, меню показывает отдельное действие «Открыть вход по коду». Ответ от старого потока больше не может закрыть новую комнату.
- Проверено двумя настоящими Chromium-клиентами; 94 автотеста.

## Закрытый тест · объединённая сборка

- Профиль, облики и тестовые награды работают за прежним кодом доступа. Аккаунты и монеты временные и сбрасываются при перезапуске. Номер версии для отката гостевого стенда: `d3ea16c`.

## Локальный кандидат · браузерная проверка · 4 декабря 2026

- Профиль закрывается по Esc и с фокусом внутри формы. Управление и пауза в одиночной классике не изменены.
- При выходе из аккаунта стирается только ник, автоматически подставленный из профиля. Ник, который игрок ввёл сам, сохраняется.
- На узком экране приглашение показывает короткую подсказку «6 символов», а «1 на 1» переносится целиком.
- Пройден тест миграции SQLite и восстановления PostgreSQL через `pg_dump` / `pg_restore`. Результаты реального Chromium и границы проверки см. `docs/RELEASE-QA.md`.
- GitHub, рабочий сервер и закрытый стенд не изменялись.

## Единая локальная игра · 4 декабря 2026

- Главный адрес открывает арену. В том же интерфейсе доступны профиль, баланс, покупка и выбор обликов, история матчей и одиночная классика. После входа и завершения матча сведения профиля обновляются без перезагрузки игры.
- Профиль открывается из меню и после финала; одиночная классика запускается только из меню. Управление не уходит в игру за открытой панелью. Изменение аккаунта или скина применяется при следующем входе в комнату; гостевые результаты не превращаются в оплачиваемые задним числом.
- Добавлен локальный launcher и кнопочные скрипты для Windows, macOS и Linux. Профили хранятся в `data` рядом с игрой; занятый порт заменяется свободным. Обычный запуск не требует npm-зависимостей.
- Правила наград и PostgreSQL-адаптер сохранены. GitHub, опубликованный сервер и закрытый стенд не изменялись.

## Локальный кандидат · совместимая сборка веток · 4 декабря 2026

- Объединены `render-staging` (`d3ea16c9`) и `qa/local-owned-match-skins` (`c60dc4e6`): быстрые матчи, сглаживание соперников, актуальное лобби и повторный поиск сохранены вместе с профилями, SQLite/PostgreSQL, очередью результатов и принадлежащими аккаунту скинами.
- Быстрый гостевой матч не создаёт наград или личной истории, в том числе с cookie вошедшего аккаунта. Обычные матчи на время сохраняют серверную проверку участников и однократное начисление. Тренировка и песочница остаются без наград.
- Асинхронная проверка аккаунта завершается до выбора места в быстрой очереди; комната ограничена двумя игроками. Активный матч не удаляется до фиксации финала при истечении всех сессий.
- Сохранён режим `settling`: до надёжной записи итога таблица скрыта, повторный старт и вход в комнату отклоняются. Клиент хранит номер тика кадра для корректного сброса сглаживания после разрыва доставки.
- Изменения подготовлены только локально. GitHub и опубликованный закрытый стенд не изменялись. Результаты текущей проверки см. `docs/LOCAL-MERGE-REVIEW.md`.

## Локальный кандидат · облики из профиля в игре

- При входе в комнату сервер применяет только выбранный облик, который принадлежит аккаунту. Гости и неизвестный или чужой облик получают базовое оформление. Облик одинаков у участников комнаты и остаётся прежним до повторного входа.
- Облик меняет цвет головы и тела, не физику. С одинаковыми командами и seed результаты двух симуляций совпали. 56 автотестов игры и SQLite, ещё 9 на PostgreSQL. На гостевой стенд не выкладывал.

## Локальный кандидат · дневной лимит матчевых наград

- В сборке PostgreSQL действует тестовый предел 50 матчевых монет за сутки UTC. День определяется временем завершения матча на сервере, не временем обработки очереди. Повтор не меняет ни день, ни итог начисления.
- Лимит проверяется при записи баланса внутри транзакции. Матч без монет остаётся в личной истории с местом, очками и причиной «Дневной лимит наград исчерпан». Положительный журнал валюты не получает нулевых записей.
- Проверены одновременные финалы в двух комнатах, задержка записи до следующего UTC-дня, сохранение нулевого результата в профиле и старые данные после импорта. Гостевой стенд не менялся.

## Локальный кандидат · аккаунты на PostgreSQL

- Тот же HTTP-сервер теперь можно локально запустить в тестах с PostgreSQL вместо SQLite: регистрация, сессии, кошелёк, личные итоги и инвентарь используют одну базу. Два реальных клиента сыграли матч, получили награду, проверили профиль и перезапуск. Повтор покупки списывает монеты только один раз.
- Результаты записываются до показа итогов. Конфликтующий повтор отклоняется, застрявший итог не блокирует остальные. У тестовой роли приложения нет права удалять журнал итогов или запускать внутреннюю процедуру начисления напрямую.
- На вымышленных аккаунтах проверены перенос согласованной копии SQLite и восстановление PostgreSQL через `pg_dump` / `pg_restore`. Сохранились ID, баланс, покупка, экипировка и старый итог. После восстановления ожидавшая награда пришла один раз. Старые сеансы намеренно не переносятся.
- Гостевой хостинг и режим SQLite по умолчанию не менялись. Перенос реальных данных и развёртывание не проводились.

## Локальный черновик · профиль и матчевые награды

- Профиль получает 10 тестовых монет за серверный финал обычного матча на время. Гостям, тренировке и песочнице монеты не начисляются. Один аккаунт получает одну награду за матч, даже с несколькими вкладками. Реальных платежей нет.
- Сервер записывает итог в очередь на диске до публикации финала, даже когда все зрители отключились. После сбоя обработчик подбирает очередь; запись финала, начисление и удаление из очереди проходят одной транзакцией SQLite. Повтор не начисляет монеты ещё раз. Защита действует с момента записи финала на диск, а не для незавершённых раундов.
- 54 автотеста, включая принудительную остановку дочернего сервера после записи финала, перезапуск, повторную доставку, сбой записи и восстановление очереди из согласованной резервной копии.
- Профиль показывает до 20 своих завершённых матчей: дату, арену, место, еду и награду. Для старых записей без привязки места показывает только известные данные.
- Открытый профиль перечитывает баланс при возврате фокуса, из истории и каждые пять секунд, пока виден. Устаревший ответ не отменяет выход из аккаунта. В Chrome баланс открытого профиля вырос со 100 до 110 после матча в отдельной вкладке без перезагрузки. Гостевой стенд не изменён.

## 2.0.0-alpha.11 · Повтор быстрого матча

- «Найти новый матч» после быстрого 1 на 1 возвращает в очередь этой арены, а не создаёт обычную комнату. Два Chrome-клиента прошли два быстрых матча подряд через эту кнопку.
- Основа и откат: `6a5d5dade78e01251159a17e8a51b8f53aa6e26a` / `dep-dc9fk51ksfps73d1lnl0`. Правила игры, код доступа и хостинг не изменены.

## 2.0.0-alpha.10 · Один стиль от меню до итогов

- Иллюстрированное меню, различимые Ночной биом и Лёд, новый HUD, выделение последних 10 секунд и обновлённая таблица мест. Управление, физика, частота сервера и доступ не менялись.
- 53 автотеста. В портретном Chrome проверены обе арены, итоги, кнопки от 44×44 и отсутствие горизонтальной прокрутки. [Сравнение кадров и ограничения](docs/VISUAL-2026-12-04.md).
- Точка отката: `3d8f86ac5c7aceabdfb7ca1c363e2007d3606cfd` / `dep-dc9ffhavcj2c739pjhjg`.

## 2.0.0-alpha.9 · Тренировка на первом экране

- «Тренировка с ботами» сразу создаёт комнату на выбранной арене без имени и кода друга. Раунд по-прежнему запускает хозяин, поэтому до старта можно позвать друга. С приглашением вместо создания показана кнопка «Войти в комнату».
- Быстрый матч и комнаты не изменили правила. 53 автотеста. В локальном Chrome два клиента присоединились к тренировке, пережили обрыв обоих потоков и автоматически получили общий итог. Не проверено на физическом iPhone.
- Основа и точка отката: `7a8cfc63be897741c3845018e333dbcc027ff28e` / `dep-dc9e10l9fdbs73efrag0`.

## 2.0.0-alpha.8 · Плавнее движение соперников

- Чужие змейки получают небольшой запас кадров, только когда сетевые обновления приходят неравномерно. При ровной доставке задержка отрисовки прежняя. Кнопки, предсказание своей змеи, камера и серверная частота не изменились.
- В одинаковом искусственном сценарии с пачками запоздавших кадров при частоте отрисовки 120 Гц число кадров с исчерпанным запасом снизилось с 232 до 12. Это тест алгоритма, не замер кадров или пинга на iPhone. Переподключение сбрасывает старый запас.
- 51 автотест. Основа и точка отката: `54eb93cfce46bd646d138f73235b89f8365b5ef2` / `dep-dc9dqidg1s2s73b5g9d0`.

## 2.0.0-alpha.7 · Быстрый матч

- «Быстрый матч 1 на 1» подбирает второго игрока на выбранной арене. Матч сам начинается, когда оба подключились. Поиск можно отменить; если второй игрок не подключился, его место освобождается. После итогов можно сразу начать новый поиск.
- Отдельные комнаты по коду, тренировка и свободная арена сохранены. Быстрые комнаты не принимают вход по коду; у быстрого матча нет рейтинга, аккаунтов или наград.
- 48 автотестов, включая реальные HTTP-потоки, переподключение в активном раунде, одинаковые итоги и освобождение заявки. На физическом iPhone не проверялось.
- Основа и точка отката: `063edfa844a4497f9d856edfcb28928725b64a40` / `dep-dc9bld7avr4c73clrfsg`.

## 2.0.0-alpha.6 · Воспроизводимые матчи

- На старте таймерного раунда сервер задаёт отдельный seed для еды и точек появления. Код комнаты и токены по-прежнему генерируются криптографически; seed не отправляется игрокам.
- Боты обновляют маршрут каждые пять тиков относительно старта текущего раунда. Сетевой номер тика продолжает расти и не ломает сглаживание.
- 45 локальных автотестов. На обеих аренах одинаковый seed, команды с номером тика и сценарий отключения дали одинаковые позиции, еду и итоговое место при разных начальных тиках и при параллельной работе другой комнаты. Реванш с тем же seed в одной комнате тоже воспроизвёл весь раунд, не сбрасывая номер сетевого тика.
- В портретном Chrome (390 и 320 CSS px) два независимых игровых подключения получили одинаковые итоги первого раунда и реванша. Горизонтальной прокрутки нет. Это проверка повторяемости, не запись сетевых матчей и не просмотр повторов. Физический iPhone не проверялся.

- Основа и точка отката: `6968ea7c0844fbf36446044d2f5383b78cc8f7a4` / `dep-dc99pku7bikc73a6aa2g`.

## 2.0.0-alpha.5 · Тренировка с ботами

- Отдельный режим «Тренировка» создаёт комнату на время с двумя явно подписанными ботами. Поддержаны обе арены. Приглашённые наследуют режим комнаты, в обычном онлайне ботов нет.
- Боты ищут еду и стараются обходить стены и соперников. Решения обновляются раз в пять тиков, движение, скорость и столкновения общие для всех.
- Боты не занимают человеческие места, не получают токены и не могут стать хозяевами. Пустая комната удаляется по прежнему таймауту. Флаг тренировки сохранён в финале; рейтинга, наград и экономики здесь нет.
- 42 локальных автотеста, включая два клиента на каждой арене, сохранение итогов и чистый реванш, окончание жизни комнаты без людей, выбор еды и избегание стен. В портретном Chrome и через HTTPS два клиента увидели одинаковый итог и реванш. Выкладка: `6968ea7c0844fbf36446044d2f5383b78cc8f7a4` / `dep-dc99pku7bikc73a6aa2g`. Физический iPhone не проверялся.
- Основа и точка отката: `14dcd4c4cff387298b8bbcd2e0f9d24372ae082b` / `dep-dc98be7avr4c73ccmqq0`.

## 2.0.0-alpha.4 · Лёд

- Хозяин выбирает «Ночной биом» или «Лёд» при создании комнаты. Приглашённые и реванш наследуют выбор комнаты. Оба режима доступны на обеих аренах.
- На льду змейка плавно набирает угловую скорость и при смене направления ещё немного продолжает прежний поворот. Сервер и локальное предсказание используют общую формулу; поворот на Ночном биоме не изменён. Добавлены ледяная палитра, трещины и подпись арены.
- 37 автотестов. Два HTTP-клиента сравнили координаты и угловую скорость одного тика. В Chrome при ширинах 320 и 390 CSS px проверены создание, вход по коду, общий итог, реванш и отсутствие горизонтальной прокрутки. Физический iPhone не проверялся.
- Основа и точка отката: `d8871f9d1f5141cd0ff537cfdefc028450e1bcf4` / `dep-dc980t7lk1mc73e3osl0`.

## 2.0.0-alpha.3 · Восстановление связи

- Таймер и отсчёт на сервере продолжаются, даже когда из комнаты пропали все соединения. По возвращении клиент показывает актуальное состояние или неизменённый итог раунда.
- Если кадры не приходят 6 секунд, клиент пересоздаёт соединение. Повторы не прекращаются раньше серверного окна хранения (60 секунд с закрытия потока); рывок отпускается и не включается до восстановления.
- 35 локальных автотестов. Через HTTP проверены два раздельных 5-секундных обрыва: соло-таймер потратил почти 5 секунд, а отключившийся игрок в комнате на двоих после дедлайна увидел тот же итог, что и оставшийся. В облачном Chrome проверено восстановление при открытом соединении без кадров. Физический iPhone не проверялся.
- Основа и точка отката: `25a9f3fd8a69c04ca5b52ed091bf99e0c7e3ac25` / `dep-dc96emgjo6nc73ble8e0`.

## 2.0.0-alpha.2 · Ночной биом · 4 декабря 2026 г.

- Обновлены лобби, поле, огоньки, змеи и таблица результатов: своя строка отмечена и текстом, и фоном. Цвет еды декоративный и не меняет очки.
- Рывок отмечается янтарным кольцом, серверное выбытие в ходе матча — коротким следом. Динамические эффекты учитывают настройку «Уменьшение движения». Серверные правила и формат снимков не поменялись.
- Сохранены портретная камера, мини-карта, предсказание своего хода и оба режима, включая общий результат и реванш. 32 автотеста, сквозной матч и реванш в Chrome при ширинах 390 и 320 CSS px. Физический iPhone для этой версии не проверялся.
- Сравнение с предыдущей версией `db62498a2d56dafe36c7b380e858151bcbbcec2b`: облачный Chrome, 390×760 CSS px, одинаковый поток (8 змей × 240 сегментов, 360 огоньков, рывок, выбытие, итог), 2 прогона × 250 интервалов на версию. Медиана / p95: 16,7 / 16,7 → 16,7 / 16,7 мс. Доля кадров >16,7 мс: 3,0% → 4,0% (порог рядом с шагом обновления браузера); >20 мс: 0% → 0%. Это сравнение, не замер 120 FPS на iOS.
- Точка отката на закрытом Render: `dep-dc95e9tg1s2s73ae446g`. Оригинальный HTML и домен не изменялись.

## 2.0.0-alpha.1 · 4 декабря 2026 г.

- Сохранён неизменённый исходный HTML, 43 987 байт. SHA‑256: `2560b8ba50fa215a8a77a9f854f147f4a4ea84ab9403473d6f461b814f9d42c9`.
- Исправлены симуляция в меню и на паузе, команда при возрождении, ничья в командном режиме, повторное возрождение, освобождение рывка, единичный перенос через портал. Исправлен разбор неполных локальных сохранений. Имена в таблице вставляются как текст. В меню используются настоящие кнопки.
- Сохранены пять офлайн-режимов и три арены. Все 15 сочетаний проверены на запуск и шаг, не на полный матч. В Chrome через интерфейс проверены выбор режима, ввод ника, старт, пауза и продолжение. На физических телефонах не проверялось.
- Отдельная онлайн-альфа: до 8 гостей в комнате, авторитетное движение, еда, столкновения, рывок и переподключение. Проверено двумя настоящими HTTP-клиентами; публичный хостинг и WAN не проверены.
- Отдельный модуль аккаунтов и косметики: SQLite, вход, сессии, инвентарь, покупка и экипировка. Тестируются сохранность после перезапуска, параллельные списания и идемпотентность. Матчевые награды не интегрированы.
- Локальный лаунчер объединяет три входа. Приватный опубликованный предпросмотр показывает только стабилизированный офлайн.
- Известные ограничения: не измерен FPS длинных змей; нет завершённых рейтинговых матчей, интегрированных онлайн-наград, production-восстановления аккаунта, нагрузочного прогона и эксплуатационного контура. Платежи, обмен и премиум не реализованы.

## Public beta upgrade proposal

- In the SQLite demo and open-beta launcher, a lone connected Quick player can meet a marked bot after 15 seconds. Human pairing still wins with two seats; quick matches still have no account reward or history.
- The guest leaderboard reports settled timed matches by period and arena. The older closed and native PostgreSQL launchers do not enable these new entry points.
- The public-beta template, CI checks and MIT notice are included. Deployment is separate from the code review.

## Progress and visible names (stacked review)

- SQLite progress reads settled ordinary matches. XP is participation + food + wins against another seat; UTC daily and quest grants are credited idempotently. The 10-coin match payout is unchanged.
- Choose a public display name separately from the account login; new lobby suggestions and leaderboard rows never substitute the account login. Existing leaderboard cache clears on a rename or removal.
- Filter guest nicknames and listed room names, and add six cosmetic skins. The closed and native PostgreSQL launchers do not enable the new progress routes.

## Fair play and operator tools (stacked review)

- Leaderboard and progress use a shared UTC fair-play count. The same opponents count up to three wins a day across arena filters, wins require five food and at least two seats, inactive matches do not advance quests, and XP caps at 1,500 per day.
- Normal match results retain their original 10-coin award. The separate beta starter caps credited match coins to 150 per UTC day; replay preserves the original award request even when its credited delta was zero.
- Optional admin endpoints require bearer authorization and are off without configuration. A ban removes existing sessions, blocks re-login and payment, and hides the public name. Backup rotation publishes only complete SQLite copies and leaves unrelated files alone.

## Local follow-up: steer without mass in the public beta

- Arrows and WASD work from the first moment at zero mass. The disabled Boost control still refuses keyboard boost when mass is unavailable.
