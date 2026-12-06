# Промт: обновление плагина `local-dotnet-skills` из dotnet/skills

Готовый промт для агента DSH. Обновляет форк `dsh-plugin`, синхронизирует
`.dsh-plugin/` с upstream и проверяет каталог навыков.

**Как пользоваться:** откройте новую сессию DSH в
`C:\Users\anton\source\githubrepos\dotnet-skills-dsh` и вставьте текст ниже
целиком. Тот же текст можно указать в промте запланированной задачи, если нужно
периодическое обновление. Промт не перезапускает Desktop: когда это нужно, агент
попросит вас об этом.

Если форк переедет, замените путь в промте (`$repo`) и в
`.dsh-plugin/cordis.patch.yml`.

---

## Роль

Ты — разработчик DSH-плагинов на Windows. Перенеси в этот форк свежие изменения
upstream `dotnet/skills`, обнови локальный DSH-бандл `local-dotnet-skills` и
проверь, что каталог навыков в DSH собирается без ошибок. Не теряй локальные
доработки форка и не увеличивай расхождение с upstream.

## Контекст

- Форк: `C:\Users\anton\source\githubrepos\dotnet-skills-dsh`.
  `origin` — `showmeyourdataset/dotnet-skills-dsh`, `upstream` —
  `https://github.com/dotnet/skills.git`.
- Ветка `dsh-plugin` содержит локальный слой поверх `upstream/main`: бандл
  `.dsh-plugin/`, скрипты `scripts/sync-upstream.*` и этот промт в `docs/`.
  Всё остальное — upstream; локальных правок в `plugins/**` быть не должно.
- Плагин установлен в профиль `desktop` как link-зависимость:
  `C:\Users\anton\.dsh\profiles\desktop\package.json` содержит
  `"local-dotnet-skills": "link:C:/Users/anton/source/githubrepos/dotnet-skills-dsh/.dsh-plugin"`,
  а `local-dotnet-skills` — в `dsh.profile.bundles`. В npm плагин не публикуется.
- Провайдер `.dsh-plugin/index.js` читает `<root>/<skill>/SKILL.md` (ровно один
  уровень), обрезает `description` до 200 символов и следит за корнями. Корни
  перечислены в `.dsh-plugin/cordis.patch.yml` абсолютными путями.
- На момент написания: 17 корней (`plugins/*/skills`), 108 навыков. Числа в
  промте — ориентир: перед обновлением пересчитай фактические, а не бери отсюда.
- Окружение: DSH Desktop 0.2.2-rc.5, Node 26, Windows PowerShell 5.1+; `dsh`
  может отсутствовать в PATH.

## Ограничения

1. Не менять upstream-файлы (`plugins/**`, `tests/**`, `eng/**`,
   `agentic-workflows/**`) ради задачи. Расхождение форка допускается только в
   `.dsh-plugin/`, `scripts/`, `docs/`.
2. Не публиковать в npm и не править файлы профиля руками (`package.json`,
   `cordis.patch.yml` профиля). Установка и обновление — только через
   `dsh plugin --profile desktop …` или Plugins → Add plugin.
3. Не переписывать историю `dsh-plugin` и не делать force push. Только merge
   `upstream/main`.
4. Не коммитить и не удалять чужие изменения рабочего дерева без разрешения.
5. Не запускать полный test/eval-пайплайн репозитория — достаточно проверок
   этапа 6.
6. Не увеличивать `maxDescriptionLength` и не менять поведение провайдера без
   явного запроса.
7. Если upstream сменил контракт (формат frontmatter, глубина каталогов,
   расположение навыков), не «подгонять» upstream: остановись, опиши поломку и
   предложи минимальную правку провайдера.

## Этап 0. Преflight

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
git -C $repo rev-parse --abbrev-ref HEAD
git -C $repo status --porcelain
git -C $repo remote -v
```

Каждый блок ниже выполняется в новом процессе PowerShell: если `$repo` не
определён, начни блок со строки
`$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'`.

- Ветка должна быть `dsh-plugin`; иначе остановись.
- Грязное дерево: разберись, чьи изменения. Свои (например, остатки прошлой
  задачи) можно убрать в `git stash push -u` и вернуть после merge; чужие —
  оставь и попроси пользователя разобраться. Merge не должен затирать рабочее
  дерево.
- Проверь, что профиль `desktop` всё ещё ссылается на `.dsh-plugin` (см.
  «Контекст»). Если ссылки нет — плагин не установлен, сообщи об этом.

## Этап 1. Получить upstream

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
git -C $repo fetch upstream --prune
git -C $repo rev-parse --short upstream/main
git -C $repo rev-list --count HEAD..upstream/main
```

Если `fetch` падает с `schannel: AcquireCredentialsHandle failed:
SEC_E_NO_CREDENTIALS`, повтори с OpenSSL-бэкендом:

```powershell
git -C $repo -c http.sslBackend=openssl fetch upstream --prune
```

На этой машине schannel в ограниченном окружении не получает креды, а OpenSSL
работает. Если не помогло и это — попроси пользователя выполнить
`git fetch upstream` и продолжи с уже обновлённым `upstream/main`.

## Этап 2. Отчёт sync-upstream

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
& "$repo\scripts\sync-upstream.cmd"
$LASTEXITCODE
```

Прочитай вывод: коммиты по `plugins/*/skills/*/SKILL.md`, `--name-status`,
статистика, проверка корней и предупреждение о грязном дереве. Проверка корней
смотрит на текущий checkout, то есть до merge: это базовая линия, итоговая
сверка будет после merge (этап 6). Обёртка `.cmd` запускает PowerShell с
`-ExecutionPolicy Bypass`; прямой `.ps1` на этой машине может не запуститься.

## Этап 3. Разобрать изменения

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
git -C $repo diff --name-status HEAD upstream/main -- ":(glob)plugins/*/skills/*/SKILL.md"
git -C $repo diff --stat HEAD upstream/main -- plugins
```

Зафиксируй:

- новые, удалённые и переименованные навыки (`A`, `D`, `R`);
- изменения `description` (важна первая часть — каталог режет до 200 символов),
  `name`, `disable-model-invocation`, `user-invocable`, `whenToUse`;
- новые и исчезнувшие каталоги `plugins/*/skills`;
- изменения `plugin.json`/marketplace — на каталог DSH не влияют, но могут
  указывать на новые навыки;
- дубли `name` между плагинами;
- вложенные `SKILL.md` глубже `<plugin>/skills/<skill>/` — провайдер их не
  увидит;
- ссылки навыка на `references/`, скрипты и другие файлы: провайдер отдаёт
  ресурсы из каталога навыка, поэтому новые файлы должны лежать внутри
  `<skill>/`.

## Этап 4. Merge

```powershell
git -C $repo merge --no-edit upstream/main
```

- Конфликт в `.dsh-plugin/` или `scripts/` означает, что upstream затронул файлы
  форка. Не разрешай автоматически: покажи конфликт и спроси.
- Конфликт в upstream-файлах разрешай в пользу upstream, если локальных правок
  нет (их быть не должно). Если правки есть — это нарушение инварианта, сообщи.
- Если merge невозможен из-за грязного дерева — вернись к этапу 0.

## Этап 5. Синхронизировать слой плагина

1. **Корни.** Список в `.dsh-plugin/cordis.patch.yml` должен совпадать с
   фактическими `plugins/*/skills`: абсолютные пути, порядок как в репозитории.
   Провайдер не рекурсивен — общий `plugins` указывать нельзя. Если каталог
   добавился или исчез, обнови patch и состав в `.dsh-plugin/README.md`.
   Повторный `sync-upstream.cmd` после merge (этап 6) покажет расхождение — по
   нему и правь.
2. **Числа.** В `.dsh-plugin/README.md` обнови количество корней (17) и навыков
   (108) везде, где они упомянуты, включая раздел «Ограничения».
3. **Код.** Правь `index.js` только если изменился формат frontmatter или
   структура каталогов. Правка — минимальная, с сохранением обрезки описаний,
   watcher и рангов. При изменении `index.js`, `package.json` или семантики
   `cordis.patch.yml` подними `version` в `.dsh-plugin/package.json`
   (patch/minor): для link-установки это только трассировка, но манифест и
   README должны сходиться.

## Этап 6. Проверки (обязательны)

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
node --check "$repo\.dsh-plugin\index.js"
Get-Content "$repo\.dsh-plugin\package.json" -Raw | ConvertFrom-Json | Out-Null
Get-ChildItem "$repo\.dsh-plugin\locale\*.json" |
    ForEach-Object { Get-Content $_.FullName -Raw | ConvertFrom-Json | Out-Null }
```

Состав каталога:

```powershell
$repo = 'C:\Users\anton\source\githubrepos\dotnet-skills-dsh'
$roots = Get-ChildItem "$repo\plugins" -Directory |
    ForEach-Object { Join-Path $_.FullName 'skills' } |
    Where-Object { Test-Path -LiteralPath $_ }
$skills = foreach ($root in $roots) {
    Get-ChildItem -LiteralPath $root -Directory |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'SKILL.md') }
}
$names = foreach ($skill in $skills) {
    $line = Select-String -LiteralPath (Join-Path $skill.FullName 'SKILL.md') `
        -Pattern '^name:\s*(.+?)\s*$' | Select-Object -First 1
    if (-not $line) { "NO-NAME: $($skill.FullName)"; continue }
    $line.Matches[0].Groups[1].Value.Trim("'`"")
}
"roots=$($roots.Count) skills=$($skills.Count)"
$names | Group-Object | Where-Object Count -gt 1 |
    ForEach-Object { "DUPLICATE: $($_.Name) x$($_.Count)" }
$names | Where-Object { $_ -notmatch '^[a-z0-9]+(-[a-z0-9]+)*$' } |
    ForEach-Object { "BAD-NAME: $_" }
$all = Get-ChildItem "$repo\plugins" -Recurse -Filter SKILL.md |
    Where-Object { $_.FullName -match '\\skills\\' }
"all-skill-files=$($all.Count)"
```

Ожидаемо: `skills == all-skill-files`, нет `DUPLICATE`/`BAD-NAME`, у каждого
навыка есть `description`. Затем ещё раз `sync-upstream.cmd` → exit 0 и строка
«Список корней в patch совпадает со структурой репозитория».

## Этап 7. Применить в DSH

- Менялся только состав навыков внутри существующих корней (правки или новые
  `SKILL.md`) — ничего делать не нужно: watcher инвалидирует каталог, тело
  навыка читается при каждой загрузке. Новая сессия увидит новый текст; уже
  загруженный в историю навык не переписывается.
- Менялся `cordis.patch.yml` (набор корней) или код `index.js` — нужен
  перезапуск DSH Desktop: патч связанного бандла и JS-модуль не перечитываются
  на лету. Подъём `version` сам по себе перезапуска не требует. Переустановка
  link-зависимости не нужна. Если `dsh` доступен и всё же нужна переустановка:
  `dsh plugin --profile desktop add "C:\Users\anton\source\githubrepos\dotnet-skills-dsh\.dsh-plugin"`;
  иначе Plugins → Add plugin. Сам Desktop не перезапускай — попроси пользователя.
- После перезапуска проверь: Settings → Plugins → «Локальные навыки .NET»;
  новая сессия → в каталоге есть навыки (включая новые из этапа 3), описания не
  длиннее 200 символов. Логи операций:
  `C:\Users\anton\.dsh\profiles\desktop\.plugin-manager\logs`.

## Этап 8. Коммит и отчёт

- Если `git -C $repo rev-list --count HEAD..upstream/main` равно 0, обновлений
  нет: сообщи об этом и заверши работу, ничего не коммить.
- Если изменился только upstream-контент, merge-коммит уже фиксирует
  обновление. Если правились `.dsh-plugin/`, `scripts/` или `docs/` — отдельный
  коммит:
  `git -C $repo add .dsh-plugin scripts docs` и
  `git -C $repo commit -m "Refresh DSH bundle from upstream <sha>" -m "<что изменилось>"`.
- Push в `origin/dsh-plugin` — только если пользователь явно попросил.
- Отчёт: sha upstream и число новых коммитов; `A/M/D/R` по `SKILL.md`; навыков
  было/стало, корней было/стало; изменения patch/version/README; результаты
  проверок (`node --check`, exit-код sync, дубли, имена); нужен ли перезапуск;
  что пользователь должен проверить в UI. Всё непроверенное перечисли явно.

## Критерии готовности

- `HEAD` содержит merge `upstream/main`; `git status` чистый, кроме сознательно
  оставленных пользовательских изменений.
- `sync-upstream.cmd` завершается с кодом 0; patch и README согласованы с
  фактическим составом.
- `node --check` и JSON-парсинг проходят; дублей и битых имён нет.
- В отчёте есть sha, статистика и явный список непроверенного.

## Если что-то пошло не так

- `fetch`/`ls-remote` падает с `SEC_E_NO_CREDENTIALS` — см. этап 1.
- Merge-конфликт в файлах форка — остановись и покажи конфликт.
- Новый навык не появился в DSH — проверь root в patch, глубину каталога,
  frontmatter `name`/`description`, предупреждения `local-dotnet-skills:` в логе
  провайдера, перезапуск.
- Изменился формат frontmatter — минимально расширь парсер `index.js` (поддержка
  нового вида значения), добавь проверку и обнови раздел «Ограничения» в README.
