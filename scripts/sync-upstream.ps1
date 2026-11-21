#requires -Version 5.1
<#
.SYNOPSIS
    Готовит отчёт об изменениях dotnet/skills для ручного слияния в этот форк.

.DESCRIPTION
    Скрипт ничего не сливает и не коммитит. Он добавляет remote upstream (если
    его нет), получает изменения, показывает затронутые SKILL.md и проверяет,
    что список корней в .dsh-plugin/cordis.patch.yml всё ещё соответствует
    каталогам plugins/*/skills.

    Код возврата 1 означает, что структура плагинов изменилась и patch нужно
    обновить вручную.
#>
[CmdletBinding()]
param(
    [string]$UpstreamRemote = 'upstream',
    [string]$UpstreamUrl = 'https://github.com/dotnet/skills.git',
    [string]$UpstreamBranch = 'main'
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
}
catch {
    # Older hosts may not allow changing the console encoding; output still works.
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$patchFile = Join-Path $repoRoot '.dsh-plugin\cordis.patch.yml'
$skillSpec = ':(glob)plugins/*/skills/*/SKILL.md'

function Write-Head {
    param([string]$Text)
    Write-Host ''
    Write-Host "=== $Text ===" -ForegroundColor Cyan
}

# --- 1. git ---------------------------------------------------------------
$gitCommand = Get-Command git -ErrorAction SilentlyContinue
if (-not $gitCommand) {
    $candidates = @(
        'C:\Program Files\Git\cmd\git.exe',
        'C:\Program Files (x86)\Git\cmd\git.exe',
        (Join-Path $env:LOCALAPPDATA 'Programs\Git\cmd\git.exe')
    )
    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate) {
            $env:PATH = (Split-Path -Path $candidate -Parent) + ';' + $env:PATH
            $gitCommand = Get-Command git -ErrorAction SilentlyContinue
            break
        }
    }
}
if (-not $gitCommand) {
    throw 'git не найден. Установите Git for Windows или добавьте git.exe в PATH.'
}
Write-Host "git: $($gitCommand.Source)"

Push-Location -LiteralPath $repoRoot
try {
    # --- 2. upstream ------------------------------------------------------
    $remotes = @(& git remote)
    if ($remotes -notcontains $UpstreamRemote) {
        Write-Host "Добавляю remote '$UpstreamRemote' -> $UpstreamUrl"
        & git remote add $UpstreamRemote $UpstreamUrl
        if ($LASTEXITCODE -ne 0) { throw "git remote add завершился с кодом $LASTEXITCODE" }
    }

    Write-Host "Получаю изменения из $UpstreamRemote..."
    & git fetch $UpstreamRemote --prune --quiet
    if ($LASTEXITCODE -ne 0) { throw "git fetch завершился с кодом $LASTEXITCODE" }

    $target = "$UpstreamRemote/$UpstreamBranch"
    & git rev-parse --verify --quiet $target | Out-Null
    if ($LASTEXITCODE -ne 0) {
        $headRef = & git symbolic-ref --quiet --short "refs/remotes/$UpstreamRemote/HEAD" 2>$null
        if ($LASTEXITCODE -eq 0 -and $headRef) {
            $target = $headRef.Trim()
        }
        else {
            throw "Не найдена ветка '$target'. Укажите её: -UpstreamBranch <name>."
        }
    }
    Write-Host "Сравниваю HEAD с $target"

    # --- 3. commits -------------------------------------------------------
    Write-Head "Коммиты в $target, затрагивающие SKILL.md"
    $commits = @(& git log --oneline --no-decorate -n 20 "HEAD..$target" -- $skillSpec)
    if ($commits.Count -eq 0) {
        Write-Host 'Новых коммитов по SKILL.md нет.' -ForegroundColor Green
    }
    else {
        $commits | ForEach-Object { Write-Host "  $_" }
        $commitCount = (& git rev-list --count "HEAD..$target" -- $skillSpec).Trim()
        Write-Host "Всего коммитов: $commitCount (показаны последние 20)"
    }

    # --- 4. changed files -------------------------------------------------
    Write-Head 'Изменённые SKILL.md (по сравнению с текущей веткой)'
    $nameStatus = @(& git diff --name-status HEAD $target -- $skillSpec)
    if ($nameStatus.Count -eq 0) {
        Write-Host 'Файлы SKILL.md не отличаются.' -ForegroundColor Green
    }
    else {
        $nameStatus | ForEach-Object { Write-Host "  $_" }
    }

    Write-Head 'Статистика изменений'
    $stat = @(& git diff --stat HEAD $target -- $skillSpec)
    if ($stat.Count -eq 0) {
        Write-Host 'Изменений нет.' -ForegroundColor Green
    }
    else {
        $stat | ForEach-Object { Write-Host "  $_" }
    }

    # --- 5. skill roots ---------------------------------------------------
    Write-Head 'Проверка корней навыков и .dsh-plugin/cordis.patch.yml'
    if (-not (Test-Path -LiteralPath $patchFile)) {
        throw "Не найден $patchFile"
    }

    $patchText = Get-Content -Raw -LiteralPath $patchFile
    $listed = @(
        [regex]::Matches($patchText, "(?m)^\s*-\s*'([^']+)'\s*$") |
            ForEach-Object { $_.Groups[1].Value }
    )

    $pluginsDir = Join-Path $repoRoot 'plugins'
    $actual = @()
    if (Test-Path -LiteralPath $pluginsDir) {
        $actual = @(
            Get-ChildItem -LiteralPath $pluginsDir -Directory |
                ForEach-Object {
                    $skillsDir = Join-Path $_.FullName 'skills'
                    if (Test-Path -LiteralPath $skillsDir) { $skillsDir }
                }
        )
    }

    $missing = @($listed | Where-Object { -not (Test-Path -LiteralPath $_) })
    $new = @($actual | Where-Object { $listed -notcontains $_ })

    $totalSkills = 0
    foreach ($root in $actual) {
        $skillCount = @(
            Get-ChildItem -LiteralPath $root -Directory |
                Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'SKILL.md') }
        ).Count
        $totalSkills += $skillCount
        if ($listed -contains $root) {
            Write-Host ("  {0}  ({1})" -f $root, $skillCount)
        }
    }
    Write-Host "Корней в репозитории: $($actual.Count); навыков: $totalSkills; корней в patch: $($listed.Count)"

    foreach ($path in $missing) {
        Write-Host "  [ОТСУТСТВУЕТ] $path" -ForegroundColor Red
    }

    if ($new.Count -gt 0) {
        Write-Host 'Новые корни, которых нет в customSkillDirs:'
        foreach ($path in $new) {
            Write-Host "      - '$path'" -ForegroundColor Yellow
        }
    }

    # --- 6. working tree --------------------------------------------------
    $dirty = @(& git status --porcelain)
    if ($dirty.Count -gt 0) {
        Write-Host ''
        Write-Host 'Внимание: рабочее дерево не чистое. Закоммитьте или спрячьте изменения перед merge.' -ForegroundColor Yellow
    }

    Write-Head 'Дальнейшие действия (вручную)'
    Write-Host "  git diff HEAD $target -- `"$skillSpec`""
    Write-Host "  git merge $target"
    Write-Host '  или git cherry-pick <sha> для выборочного переноса'
    Write-Host 'После merge перезапустите DSH Desktop, только если менялся список корней;'
    Write-Host 'изменения существующих навыков подхватываются без перезапуска.'

    if ($missing.Count -gt 0 -or $new.Count -gt 0) {
        Write-Host ''
        Write-Host 'Структура плагинов изменилась: обновите customSkillDirs в .dsh-plugin/cordis.patch.yml.' -ForegroundColor Yellow
        exit 1
    }

    Write-Host ''
    Write-Host 'Список корней в patch совпадает со структурой репозитория.' -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
