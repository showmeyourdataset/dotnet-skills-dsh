# local-dotnet-skills

Локальный DSH-бандл, который отдаёт агентам навыки из этого форка
[dotnet/skills](https://github.com/dotnet/skills). Пакет приватный, в npm не
публикуется, сетевых запросов не выполняет и не содержит исполняемого кода:
навыки читаются с диска «на месте».

## Почему это bundle, а не repository plugin

В DSH Desktop 0.2.2-rc.5 нет пакета `@deepseek-ai/dsh-repository-plugin` и полей
`dsh.skills` / `dsh-plugin-prepare`; такого механизма в этой версии не
существует. Штатный способ подключить статические навыки — bundle-пакет с
`dsh.bundle.patch`, который включает `@deepseek-ai/dsh-skill-filesystem` и
задаёт `customSkillDirs`.

## Состав

| Файл | Назначение |
|---|---|
| `package.json` | Манифест бандла, `dsh.bundle.patch`, `private: true` |
| `cordis.patch.yml` | Включает `dsh-skill-filesystem` на 17 корнях `plugins/*/skills` |
| `locale/en.json`, `locale/ru.json` | Название и описание для страницы Plugins |
| `icon.svg` | Иконка бандла |
| `../scripts/sync-upstream.ps1` | Отчёт для ручного обновления из upstream |
| `../scripts/sync-upstream.cmd` | Запуск отчёта с обходом ExecutionPolicy |

Файловый провайдер DSH ищет только `SKILL.md` на один уровень:
`<root>/<skill>/SKILL.md`. Поэтому в `customSkillDirs` перечислен каждый
`plugins/<plugin>/skills`, а не общий каталог `plugins`.

`includeDefaultRoots: false` оставляет провайдеру только корни этого репозитория:
`.agents/skills`, `.github/skills` и фикстуры валидатора намеренно не попадают в
каталог.

## Установка

Профиль Desktop изолирован, поэтому профиль указывается явно:

```powershell
dsh plugin --profile desktop add "C:\Users\anton\source\githubrepos\dotnet-skills-dsh\.dsh-plugin"
```

Если команда `dsh` ещё не установлена, в DSH Desktop откройте
**Manage dsh Command… → Install**. При работающем Desktop установку можно
выполнить и через **Plugins → Add plugin** (локальный каталог): профиль получит
ту же зависимость `link:` и то же подключение бандла.

Проверка: **Settings → Plugins** → «Локальные навыки .NET», затем новая сессия.
В каталоге должны появиться навыки вроде `create-blazor-project`,
`csharp-expert`, `dotnet-trace-collect`.

## Обновление из upstream

Автоматического слияния нет — скрипт только готовит отчёт:

```powershell
scripts\sync-upstream.cmd
```

Обёртка `.cmd` запускает Windows PowerShell с `-ExecutionPolicy Bypass` для
текущего процесса: на этой машине политика по умолчанию запрещает `.ps1`.
Прямой запуск тоже возможен:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\sync-upstream.ps1
```

Скрипт:

1. добавляет remote `upstream`, если его нет, и делает `git fetch`;
2. показывает коммиты, затрагивающие `plugins/*/skills/*/SKILL.md`;
3. показывает список изменённых файлов и статистику;
4. проверяет, что все пути в `cordis.patch.yml` ещё существуют, и находит новые
   каталоги `plugins/*/skills`, которых в patch нет.

Дальше решение принимает разработчик:

```powershell
git diff HEAD upstream/main -- ":(glob)plugins/*/skills/*/SKILL.md"
git merge upstream/main          # или git cherry-pick <sha>
```

Если появился или исчез целый плагин, скрипт завершится с кодом 1 и покажет
готовые строки для `customSkillDirs`. После правки patch перезапустите DSH
Desktop (патч связанного бандла не перечитывается на лету). Если изменились
только существующие навыки, перезапуск не нужен: провайдер следит за корнями,
а тело навыка перечитывается при каждой загрузке.

## Ограничения

- Пути в `cordis.patch.yml` абсолютные. Если перенести форк, patch нужно
  обновить; скрипт сообщит об этом.
- Учитываются только `plugins/*/skills`; навыки из `.agents/skills`,
  `.github/skills` и тестовых фикстур не подключаются.
- Навыки с одинаковым `name` в разных плагинах разрешаются средствами DSH
  (ранг, порядок провайдера). На момент создания пакета дублей нет: 108 навыков.
- Изменение `SKILL.md` в форке видно в следующей сессии; уже загруженный в
  историю текст навыка не переписывается.

## Удаление

```powershell
dsh plugin --profile desktop remove local-dotnet-skills
```
