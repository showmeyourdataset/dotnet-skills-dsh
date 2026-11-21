/**
 * Local DSH skill provider for a dotnet/skills checkout.
 *
 * The bundle is installed as a link, so this module reads SKILL.md files in
 * place. Descriptions are shortened for the session catalog; skill bodies keep
 * their full text. The provider watches the configured roots and invalidates
 * the catalog when a skill directory or SKILL.md changes.
 */

import { watch } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const name = 'dotnet-skills'
export const inject = ['skills']

const DEFAULT_MAX_DESCRIPTION_LENGTH = 200
const CUSTOM_RANK = 300
const WATCH_DEBOUNCE_MS = 200
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * Register the provider on `ctx.skills`.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ roots?: string[], maxDescriptionLength?: number, providerName?: string, watch?: boolean }} config
 */
export function apply(ctx, config = {}) {
    const roots = normalizeRoots(config.roots)
    const maxDescriptionLength = normalizeMaxDescriptionLength(config.maxDescriptionLength)
    const providerName = normalizeProviderName(config.providerName)
    const watchEnabled = config.watch !== false

    /** @type {DotnetSkillsProvider | undefined} */
    let provider

    ctx.skills.registerProvider((control) => {
        provider = new DotnetSkillsProvider(ctx, control, {
            roots,
            maxDescriptionLength,
            providerName,
            watchEnabled,
        })
        return provider
    })

    ctx.effect(function* () {
        yield () => {
            provider?.dispose()
        }
    }, 'dotnet-skills watcher')
}

class DotnetSkillsProvider {
    /**
     * @param {import('@deepseek-ai/cordis').Context} ctx
     * @param {{ signal: AbortSignal, invalidate: () => void }} control
     * @param {{ roots: string[], maxDescriptionLength: number, providerName: string, watchEnabled: boolean }} options
     */
    constructor(ctx, control, options) {
        this.ctx = ctx
        this.control = control
        this.name = options.providerName
        this.roots = options.roots
        this.maxDescriptionLength = options.maxDescriptionLength
        this.watchEnabled = options.watchEnabled
        this.watchers = []
        this.started = false
        this.closed = false
        this.invalidationTimer = undefined
        control.signal.addEventListener('abort', () => this.dispose(), { once: true })
    }

    /**
     * Discover skill candidates from the configured roots.
     * @param {{ cwd?: string, signal?: AbortSignal }} options
     */
    async list(options = {}) {
        this.ensureWatching()
        const signal = options.signal
        const candidates = []
        let complete = true

        for (const root of this.roots) {
            throwIfAborted(signal)
            let entries
            try {
                entries = await readdir(root, { withFileTypes: true })
            }
            catch (error) {
                complete = false
                this.warn(`root "${root}" skipped: ${errorMessage(error)}`)
                continue
            }

            entries.sort((left, right) => left.name.localeCompare(right.name))
            for (const entry of entries) {
                throwIfAborted(signal)
                if (entry.name.startsWith('.')) continue
                if (!entry.isDirectory() && !entry.isSymbolicLink()) continue

                const directory = join(root, entry.name)
                try {
                    const info = await stat(directory)
                    if (!info.isDirectory()) continue
                }
                catch (error) {
                    if (!isAbsent(error)) this.warn(`skill directory "${directory}" skipped: ${errorMessage(error)}`)
                    continue
                }

                const file = join(directory, 'SKILL.md')
                try {
                    const parsed = await readSkillFile(file, this.maxDescriptionLength, signal)
                    if (parsed === undefined) continue
                    candidates.push({
                        name: parsed.name,
                        description: parsed.description,
                        ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
                        invocation: parsed.invocation,
                        provider: this.name,
                        source: 'custom',
                        rank: CUSTOM_RANK,
                        locator: { path: parsed.path, directory },
                        resourceBase: { kind: 'directory', path: directory },
                        path: parsed.path,
                    })
                }
                catch (error) {
                    throwIfAborted(signal)
                    if (isAbsent(error)) continue
                    complete = false
                    this.warn(`skill file "${file}" skipped: ${errorMessage(error)}`)
                }
            }
        }

        return complete ? candidates : { candidates, complete: false }
    }

    /**
     * Load one skill body, re-reading the file on every call.
     * @param {{ locator?: { path: string, directory: string } }} candidate
     * @param {{ signal?: AbortSignal }} options
     */
    async get(candidate, options = {}) {
        const locator = candidate?.locator
        if (locator === undefined || typeof locator.path !== 'string') return undefined
        const parsed = await readSkillFile(locator.path, this.maxDescriptionLength, options.signal)
        if (parsed === undefined) return undefined
        return {
            name: parsed.name,
            description: parsed.description,
            ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
            invocation: parsed.invocation,
            provider: this.name,
            source: 'custom',
            resourceBase: { kind: 'directory', path: locator.directory },
            path: parsed.path,
            content: parsed.content,
        }
    }

    /** Open one recursive watcher per root, once. */
    ensureWatching() {
        if (this.started || !this.watchEnabled || this.closed) return
        this.started = true
        for (const root of this.roots) {
            try {
                const watcher = watch(root, { recursive: true }, (_event, filename) => {
                    if (this.closed) return
                    if (typeof filename === 'string' && !isRelevantWatchPath(filename)) return
                    this.queueInvalidation()
                })
                watcher.on('error', (error) => {
                    if (!this.closed) this.warn(`watcher for "${root}" failed: ${errorMessage(error)}`)
                })
                this.watchers.push(watcher)
            }
            catch (error) {
                this.warn(`watcher for "${root}" could not start: ${errorMessage(error)}`)
            }
        }
    }

    /** Coalesce watcher events into one invalidation. */
    queueInvalidation() {
        if (this.closed || this.invalidationTimer !== undefined) return
        this.invalidationTimer = setTimeout(() => {
            this.invalidationTimer = undefined
            if (!this.closed) this.control.invalidate()
        }, WATCH_DEBOUNCE_MS)
    }

    /** Close watchers and contain late callbacks. */
    dispose() {
        if (this.closed) return
        this.closed = true
        if (this.invalidationTimer !== undefined) {
            clearTimeout(this.invalidationTimer)
            this.invalidationTimer = undefined
        }
        for (const watcher of this.watchers) {
            try {
                watcher.close()
            }
            catch {
                // A watcher already closed by the host is not an error.
            }
        }
        this.watchers.length = 0
    }

    warn(message) {
        this.ctx.logger?.warn?.(`local-dotnet-skills: ${message}`)
    }
}

/**
 * Read one SKILL.md and return its parsed catalog fields.
 * @param {string} file
 * @param {number} maxDescriptionLength
 * @param {AbortSignal | undefined} signal
 */
async function readSkillFile(file, maxDescriptionLength, signal) {
    throwIfAborted(signal)
    const parsed = parseFrontmatter(await readFile(file, { encoding: 'utf8', signal }))
    if (parsed === undefined) throw new Error('missing YAML frontmatter')
    throwIfAborted(signal)

    const name = stringField(parsed.data, 'name')
    const description = stringField(parsed.data, 'description')
    if (name === undefined || description === undefined) {
        throw new Error('frontmatter requires name and description')
    }
    if (!SKILL_NAME.test(name)) throw new Error(`invalid skill name "${name}"`)

    return {
        name,
        description: truncateDescription(normalizeWhitespace(description), maxDescriptionLength),
        whenToUse: stringField(parsed.data, 'whenToUse'),
        invocation: parseInvocationPolicy(parsed.data),
        content: parsed.body.trim(),
        path: await realpath(file),
    }
}

/**
 * Parse the small YAML subset used by dotnet/skills frontmatter: top-level
 * scalar keys, folded (`>`) and literal (`|`) blocks, and quoted strings.
 * Nested maps such as `metadata` are ignored.
 * @param {string} raw
 * @returns {{ data: Record<string, string>, body: string } | undefined}
 */
function parseFrontmatter(raw) {
    const text = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
    const lines = text.split(/\r?\n/)
    if (lines[0] !== '---') return undefined
    let end = -1
    for (let index = 1; index < lines.length; index++) {
        if (lines[index] === '---') {
            end = index
            break
        }
    }
    if (end === -1) return undefined

    /** @type {Record<string, string>} */
    const data = {}
    let index = 1
    while (index < end) {
        const line = lines[index]
        if (line.trim() === '' || /^\s/.test(line)) {
            index++
            continue
        }
        const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(line)
        if (match === null) {
            index++
            continue
        }
        const key = match[1]
        const value = match[2].trim()
        if (/^[>|][-+]?$/.test(value)) {
            const folded = value[0] === '>'
            /** @type {string[]} */
            const block = []
            index++
            while (index < end) {
                const blockLine = lines[index]
                if (blockLine.trim() !== '' && !/^\s/.test(blockLine)) break
                block.push(blockLine)
                index++
            }
            data[key] = parseBlockScalar(block, folded)
            continue
        }
        data[key] = parseScalar(value)
        index++
    }

    return { data, body: lines.slice(end + 1).join('\n') }
}

/**
 * @param {string} value
 */
function parseScalar(value) {
    if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
        return value.slice(1, -1).replace(/''/g, "'")
    }
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
    return value
}

/**
 * @param {string[]} lines
 * @param {boolean} folded
 */
function parseBlockScalar(lines, folded) {
    const nonEmpty = lines.filter((line) => line.trim() !== '')
    if (nonEmpty.length === 0) return ''
    const indent = Math.min(...nonEmpty.map((line) => (/^\s*/.exec(line)?.[0] ?? '').length))
    const content = lines.map((line) => (line.length >= indent ? line.slice(indent) : ''))

    if (!folded) return content.join('\n').trim()

    let result = ''
    let pendingBlank = false
    for (const line of content) {
        if (line === '') {
            pendingBlank = true
            continue
        }
        if (result !== '') result += pendingBlank ? '\n' : ' '
        result += line
        pendingBlank = false
    }
    return result.trim()
}

/**
 * @param {Record<string, string>} data
 * @returns {{ modelInvocable: boolean, userInvocable: boolean }}
 */
function parseInvocationPolicy(data) {
    const disableModelInvocation = frontmatterBoolean(data['disable-model-invocation'], false, 'disable-model-invocation')
    const userInvocable = frontmatterBoolean(data['user-invocable'], true, 'user-invocable')
    return { modelInvocable: !disableModelInvocation, userInvocable }
}

/**
 * @param {string | undefined} value
 * @param {boolean} fallback
 * @param {string} key
 */
function frontmatterBoolean(value, fallback, key) {
    if (value === undefined) return fallback
    if (value === 'true' || value === 'yes' || value === 'on' || value === '1') return true
    if (value === 'false' || value === 'no' || value === 'off' || value === '0') return false
    throw new TypeError(`frontmatter field "${key}" must be a boolean`)
}

/**
 * @param {Record<string, string>} data
 * @param {string} key
 */
function stringField(data, key) {
    const value = data[key]
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * @param {string} value
 */
function normalizeWhitespace(value) {
    return value.replace(/\s+/g, ' ').trim()
}

/**
 * @param {string} value
 * @param {number} max
 */
function truncateDescription(value, max) {
    if (value.length <= max) return value
    let cut = value.slice(0, max)
    const lastSpace = cut.lastIndexOf(' ')
    if (lastSpace >= Math.floor(max * 0.6)) cut = cut.slice(0, lastSpace)
    cut = cut.replace(/[\s,;:.!?\-–—]+$/u, '')
    return `${cut}…`
}

/**
 * @param {unknown} value
 */
function normalizeRoots(value) {
    if (!Array.isArray(value) || value.length === 0) {
        throw new TypeError('local-dotnet-skills: config.roots must be a non-empty array of directory paths')
    }
    return value.map((root) => {
        if (typeof root !== 'string' || root.length === 0) {
            throw new TypeError('local-dotnet-skills: every config.roots entry must be a non-empty string')
        }
        return root
    })
}

/**
 * @param {unknown} value
 */
function normalizeMaxDescriptionLength(value) {
    if (value === undefined) return DEFAULT_MAX_DESCRIPTION_LENGTH
    if (!Number.isInteger(value) || value < 20) {
        throw new TypeError('local-dotnet-skills: config.maxDescriptionLength must be an integer of at least 20')
    }
    return value
}

/**
 * @param {unknown} value
 */
function normalizeProviderName(value) {
    if (value === undefined) return 'dotnet-skills'
    if (typeof value !== 'string' || value.length === 0) {
        throw new TypeError('local-dotnet-skills: config.providerName must be a non-empty string')
    }
    return value
}

/**
 * @param {string} filename
 */
function isRelevantWatchPath(filename) {
    const parts = filename.replace(/\\/g, '/').split('/').filter((part) => part !== '')
    if (parts.length === 1) return true
    return parts.length === 2 && parts[1] === 'SKILL.md'
}

/**
 * @param {AbortSignal | undefined} signal
 */
function throwIfAborted(signal) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted')
}

/**
 * @param {unknown} error
 */
function isAbsent(error) {
    return typeof error === 'object' && error !== null && 'code' in error
        && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/**
 * @param {unknown} error
 */
function errorMessage(error) {
    return String(error)
}
