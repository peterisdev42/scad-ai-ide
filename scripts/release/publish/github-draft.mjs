import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canonical, requireRelease, sha256 } from '../common/io.mjs'
import { exceptionVariable, isCommit, productionPolicy, repository, workflow, workflowPath } from './production-policy.mjs'

export { repository } from './production-policy.mjs'
const base = 'repos/' + repository
const maxBytes = 128 * 1024 * 1024
export const safeId = value => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
export const safeName = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,179}$/.test(value) && !value.includes('..')
export const isHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function githubClient({ environment = process.env, invoke = spawnSync, readOnly = false } = {}) {
    const env = Object.fromEntries(['PATH', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TMP', 'TEMP',
        'LANG', 'LC_ALL', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_CONFIG_DIR']
        .filter(key => environment[key] !== undefined).map(key => [key, environment[key]]))
    Object.assign(env, { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' })
    function api(endpoint, { method = 'GET', data, file, binary = false, limit = maxBytes, allowMissing = false } = {}) {
        requireRelease(!readOnly || (method === 'GET' && data === undefined && file === undefined),
            'Workflow validation permits only read-only GitHub API operations', 4)
        requireRelease(endpoint.startsWith(base + '/') || endpoint === base ||
            endpoint.startsWith('https://uploads.github.com/' + base + '/releases/'),
        'Unexpected GitHub API endpoint', 4)
        const args = ['api', '--hostname', 'github.com', '--method', method, endpoint,
            '-H', 'X-GitHub-Api-Version: 2022-11-28',
            '-H', binary ? 'Accept: application/octet-stream' : 'Accept: application/vnd.github+json']
        if (data !== undefined) args.push('--input', '-', '-H', 'Content-Type: application/json')
        if (file !== undefined) args.push('--input', file, '-H', 'Content-Type: application/octet-stream')
        const result = invoke('gh', args, { env, input: data === undefined ? undefined : canonical(data),
            timeout: 180_000, maxBuffer: limit + 64 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })
        const http = /\(HTTP ([0-9]{3})\)\s*$/.exec(String(result.stderr))?.[1]
        if (allowMissing && result.status === 1 && http === '404') return null
        requireRelease(result.status === 0, 'GitHub API ' + method + (http ? ' returned HTTP ' + http : ' operation failed or outcome is unconfirmed'), 3)
        const bytes = Buffer.from(result.stdout ?? '')
        requireRelease(bytes.length <= limit, 'GitHub response too large', 4)
        if (binary) return bytes
        if (!bytes.length) return null
        try { return JSON.parse(bytes.toString('utf8')) } catch { requireRelease(false, 'Invalid GitHub API response', 3) }
    }
    const list = endpoint => {
        const all = []
        for (let page = 1; page <= 100; page++) {
            const entries = api(endpoint + (endpoint.includes('?') ? '&' : '?') + 'per_page=100&page=' + page)
            requireRelease(Array.isArray(entries) && entries.length <= 100, 'Invalid GitHub list response', 3)
            all.push(...entries)
            if (entries.length < 100) return all
        }
        requireRelease(false, 'Incomplete GitHub list response', 3)
    }
    return { api, list }
}

export function releaseRecord(client, id, plan) {
    requireRelease(safeId(id), 'Invalid draft release ID', 4)
    const item = client.api(base + '/releases/' + id)
    requireRelease(item?.id === id && item.draft === true && item.name === plan.releaseId &&
        item.tag_name === plan.tag && item.prerelease === plan.preRelease, 'Draft release identity mismatch or no longer private', 4)
    return item
}

export function findDraft(client, plan, { create = false } = {}) {
    const matches = client.list(base + '/releases').filter(item => item.tag_name === plan.tag)
    requireRelease(matches.length <= 1, 'Ambiguous GitHub Release', 4)
    if (matches.length) return releaseRecord(client, matches[0].id, plan)
    requireRelease(create, 'Draft release is missing', 4)
    const item = client.api(base + '/releases', { method: 'POST', data: {
        tag_name: plan.tag, name: plan.releaseId, target_commitish: plan.sourceCommit,
        draft: true, prerelease: plan.preRelease, body: 'Private Marketplace staging; do not publish or delete journal assets.',
    } })
    return releaseRecord(client, item?.id, plan)
}

export function verifyReleaseUnoccupied(client, tag) {
    requireRelease(!client.list(base + '/releases').some(item => item.tag_name === tag),
        'A GitHub Release or private draft already occupies this version', 4)
}

export function draftBackend(client, releaseId, plan, beforeWrite = () => {}) {
    const assetPath = base + '/releases/' + releaseId + '/assets'
    function listAssets() {
        releaseRecord(client, releaseId, plan)
        const entries = client.list(assetPath)
        const names = new Set(), ids = new Set()
        for (const item of entries) {
            requireRelease(safeName(item.name) && safeId(item.id) && item.state === 'uploaded' &&
                Number.isSafeInteger(item.size) && item.size > 0 && item.size <= maxBytes &&
                !names.has(item.name.toLowerCase()) && !ids.has(item.id), 'Invalid or duplicate draft asset', 4)
            names.add(item.name.toLowerCase()); ids.add(item.id)
        }
        return entries
    }
    function get(name) {
        requireRelease(safeName(name), 'Invalid asset name', 4)
        return listAssets().find(item => item.name === name) ?? null
    }
    function download(item) {
        requireRelease(safeId(item.id) && item.size <= maxBytes, 'Invalid asset locator', 4)
        const bytes = client.api(base + '/releases/assets/' + item.id, { binary: true, limit: item.size })
        requireRelease(bytes.length === item.size && (!item.digest || item.digest === 'sha256:' + sha256(bytes)),
            'Draft asset size or digest mismatch', 4)
        return bytes
    }
    function create(name, bytes) {
        requireRelease(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= maxBytes && !get(name),
            'Asset exists or has invalid size; never overwrite', 4)
        const temp = mkdtempSync(join(tmpdir(), 'scad-marketplace-asset-'))
        try {
            const path = join(temp, name)
            writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
            beforeWrite()
            const item = client.api('https://uploads.github.com/' + base + '/releases/' + releaseId +
                '/assets?name=' + encodeURIComponent(name), { method: 'POST', file: path })
            const actual = get(name)
            requireRelease(actual && actual.id === item?.id && download(actual).equals(bytes), 'Asset creation not confirmed', 4)
            return actual
        } finally { rmSync(temp, { recursive: true, force: true }) }
    }
    function anchor(ref) {
        requireRelease(/^refs\/tags\/scad-marketplace-intent\/v[0-9.]+\/vscode\/[a-z0-9-]+$/.test(ref), 'Invalid journal ref', 4)
        const matches = client.api(base + '/git/matching-refs/' + ref.slice(5))
        requireRelease(Array.isArray(matches), 'Invalid journal reference listing', 4)
        const exact = matches.filter(item => item.ref === ref)
        requireRelease(exact.length <= 1 && (!exact.length || exact[0].object?.type === 'commit' &&
            /^[0-9a-f]{40}$/.test(exact[0].object.sha)), 'Invalid journal reference', 4)
        return exact[0]?.object.sha ?? null
    }
    function createAnchor(ref, sha) {
        requireRelease(!anchor(ref) && sha === plan.sourceCommit, 'Intent reference already exists or has wrong source', 4)
        beforeWrite()
        const result = client.api(base + '/git/refs', { method: 'POST', data: { ref, sha } })
        requireRelease(result?.ref === ref && result.object?.sha === sha && anchor(ref) === sha,
            'Intent reference creation not confirmed', 4)
    }
    return { list: listAssets, get, download, create, anchor, createAnchor,
        read: name => { const item = get(name); return item ? download(item) : null } }
}

export function verifyTagObject(client, tag, expectedObject) {
    const ref = client.api(base + '/git/ref/tags/' + tag)
    requireRelease(ref?.ref === 'refs/tags/' + tag && ref.object?.type === 'tag' && ref.object.sha === expectedObject,
        'Remote annotated reservation changed', 4)
}

export function mainBranch(client) {
    const branch = client.api(base + '/branches/main')
    requireRelease(typeof branch?.protected === 'boolean' && isCommit(branch.commit?.sha), 'Unable to verify main branch state', 4)
    return branch
}

export function productionConfig(client, plan) {
    const branch = mainBranch(client)
    const workflowCommit = branch.commit.sha
    const rawException = branch.protected ? undefined : client.api(base + '/actions/variables/' + exceptionVariable, { allowMissing: true })?.value
    const mode = productionPolicy({ protectedRef: branch.protected, rawException, plan, workflowCommit })
    const setting = name => client.api(base + '/actions/variables/' + name)?.value
    requireRelease(setting('SCAD_MARKETPLACE_ENABLE_VSCODE') === 'true' &&
        setting('SCAD_MARKETPLACE_PUBLISHER') === plan.extension.publisher, 'Owner must configure production Publisher and enablement', 4)
    const wf = client.api(base + '/actions/workflows/' + workflow)
    requireRelease(wf?.state === 'active' && wf.path === workflowPath, 'Publishing workflow is not active', 4)
    return { workflowCommit, protectedRef: branch.protected, mode }
}

export function dispatch(client, inputs) {
    client.api(base + '/actions/workflows/' + workflow + '/dispatches', {
        method: 'POST', data: { ref: 'main', inputs },
    })
}

export function requestStatus(client, releaseId, requestId) {
    const title = 'Marketplace ' + releaseId + ' ' + requestId
    for (let page = 1; page <= 20; page++) {
        const result = client.api(base + '/actions/workflows/' + workflow + '/runs?event=workflow_dispatch&per_page=100&page=' + page)
        requireRelease(Array.isArray(result?.workflow_runs), 'Invalid workflow run listing', 3)
        const matches = result.workflow_runs.filter(item => item.display_title === title && item.head_branch === 'main')
        requireRelease(matches.length <= 1, 'Duplicate dispatch request; manual review required', 4)
        if (matches.length) {
            const { id, status, conclusion, html_url: url, head_sha: sha } = matches[0]
            let publicationVerified = false
            if (status === 'completed' && conclusion === 'success') {
                requireRelease(safeId(id), 'Invalid workflow run ID', 3)
                const jobs = client.api(base + '/actions/runs/' + id + '/jobs?filter=latest&per_page=100')
                requireRelease(Array.isArray(jobs?.jobs) && jobs.total_count === jobs.jobs.length, 'Incomplete workflow jobs', 3)
                publicationVerified = ['validate', 'publish'].every(name => {
                    const matches = jobs.jobs.filter(job => job.name === name)
                    return matches.length === 1 && matches[0].conclusion === 'success'
                })
            }
            return { releaseId, requestId, id, status, conclusion, url, sha, publicationVerified,
                code: publicationVerified ? 0 : 6 }
        }
        if (result.workflow_runs.length < 100) break
    }
    return { releaseId, requestId, status: 'not-found-or-not-visible', code: 6 }
}
