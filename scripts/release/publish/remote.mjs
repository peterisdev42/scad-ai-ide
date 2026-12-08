import { randomUUID } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { canonical, git, readJson, requireRelease, sha256, ReleaseError } from '../common/io.mjs'
import { digest, validatePlan, validateArtifacts } from '../common/schema.mjs'
import { verifyArtifactSet, readVsix } from '../build/verify.mjs'
import { officialRemote, extensionIdentity } from '../version/version.mjs'
import { remoteReservation, repositoryFor } from '../version/git.mjs'
import { compareMarket, queryMarket, verifyRuntime } from './publish.mjs'
import { trustedVscodeProvider } from './providers.mjs'
import { journal, journalNames } from './journal.mjs'
import { githubClient, repository, safeId, safeName, isHash, findDraft, draftBackend, mainBranch, productionConfig, verifyTagObject, dispatch, requestStatus } from './github-draft.mjs'
import { assertExceptionCheckout, workflowIdentity, workflowPolicy } from './production-policy.mjs'

const freezeName = 'marketplace-freeze.json'
const planName = 'release-plan.json'
const manifestName = 'release-artifacts.json'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const maxJson = 4 * 1024 * 1024
const idPattern = /^scad-ai-ide-v[0-9]+\.[0-9]+\.[0-9]+$/
const requestPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join() === expected.split(' ').sort().join()

function readSmall(path) {
    const stat = lstatSync(path)
    requireRelease(stat.isFile() && stat.size > 0 && stat.size <= maxJson, 'Invalid JSON input file', 4)
    return readFileSync(path)
}

function cleanJson(value) {
    const text = canonical(value)
    requireRelease(!/github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]+PRIVATE KEY-----|\/Users\/|\/home\/|[A-Za-z]:\\\\Users\\\\/i.test(text),
        'Private path or credential detected in staged JSON', 4)
    return Buffer.from(text)
}

function parse(bytes) {
    requireRelease(Buffer.isBuffer(bytes) && bytes.length <= maxJson, 'Invalid or oversized JSON asset', 4)
    let value
    try { value = JSON.parse(bytes.toString('utf8')) } catch { requireRelease(false, 'Malformed JSON asset', 4) }
    requireRelease(bytes.equals(cleanJson(value)), 'Noncanonical or unsafe JSON asset', 4)
    return value
}

function checkedPlan(plan) {
    validatePlan(plan)
    requireRelease(plan.schemaVersion === 2 && !plan.status && !plan.offlineMock &&
        plan.repository === repository && plan.extension.name === 'scad-ai-ide' &&
        plan.plannedMarkets.join() === 'vscode', 'Phase 1 requires a frozen Microsoft-only Plan', 4)
    return plan
}

function exactReservation(plan) {
    const reservation = remoteReservation(officialRemote(plan), plan)
    requireRelease(reservation?.planSha256 === digest(plan), 'No matching remote version reservation', 4)
    return reservation
}

export function validateFreeze(value) {
    requireRelease(keys(value, 'schemaVersion releaseId releaseDatabaseId repository planSha256 artifactsSha256 tagObject files') &&
        value.schemaVersion === 1 && value.repository === repository && idPattern.test(value.releaseId) &&
        safeId(value.releaseDatabaseId) && isHash(value.planSha256) && isHash(value.artifactsSha256) &&
        typeof value.tagObject === 'string' && /^[0-9a-f]{40}$/.test(value.tagObject) &&
        Array.isArray(value.files) && value.files.length >= 3 && value.files.length <= 22,
    'Invalid freeze descriptor', 4)
    const names = new Set(), ids = new Set()
    for (const item of value.files) {
        requireRelease(keys(item, 'name id size sha256') && safeName(item.name) && safeId(item.id) &&
            isHash(item.sha256) && Number.isSafeInteger(item.size) && item.size > 0 && item.size <= 128 * 1024 * 1024 &&
            !names.has(item.name.toLowerCase()) && !ids.has(item.id), 'Invalid or duplicate frozen asset', 4)
        names.add(item.name.toLowerCase()); ids.add(item.id)
    }
    requireRelease(names.has(planName) && names.has(manifestName) && !names.has(freezeName), 'Missing descriptor input', 4)
    return value
}

export function validateInputs(inputs) {
    requireRelease(keys(inputs, 'release_id release_database_id freeze_asset_id freeze_sha256 request_id workflow_sha plan_sha256 artifacts_sha256 market') &&
        idPattern.test(inputs.release_id) && /^[1-9][0-9]*$/.test(inputs.release_database_id) &&
        /^[1-9][0-9]*$/.test(inputs.freeze_asset_id) &&
        safeId(Number(inputs.release_database_id)) && safeId(Number(inputs.freeze_asset_id)) &&
        isHash(inputs.freeze_sha256) && isHash(inputs.plan_sha256) && isHash(inputs.artifacts_sha256) &&
        requestPattern.test(inputs.request_id) && /^[0-9a-f]{40}$/.test(inputs.workflow_sha) &&
        inputs.market === 'vscode', 'Invalid workflow dispatch contract', 4)
    return inputs
}

const dispatchPattern = /^marketplace-dispatch-[0-9]{6}\.json$/
const dispatchName = sequence => 'marketplace-dispatch-' + String(sequence).padStart(6, '0') + '.json'
const runClaimName = requestId => 'marketplace-run-' + requestId + '.json'

export function dispatchRecords(backend, expected) {
    const names = backend.list().map(item => item.name).filter(name => dispatchPattern.test(name)).sort()
    requireRelease(names.length < 10000, 'Too many dispatch records', 4)
    const seen = new Set()
    return names.map((name, index) => {
        requireRelease(name === dispatchName(index + 1), 'Dispatch record sequence is incomplete', 4)
        const item = parse(backend.read(name))
        requireRelease(keys(item, 'schemaVersion inputs') && item.schemaVersion === 1, 'Invalid dispatch record', 4)
        const inputs = validateInputs(item.inputs)
        requireRelease(Object.entries(expected).every(([key, value]) => inputs[key] === value) &&
            !seen.has(inputs.request_id), 'Dispatch record binding mismatch', 4)
        seen.add(inputs.request_id)
        return inputs
    })
}

function assetRecord(item, bytes) {
    return { name: item.name, id: item.id, size: bytes.length, sha256: sha256(bytes) }
}

function verifyFileRecord(record, item, bytes) {
    requireRelease(item && item.id === record.id && item.name === record.name && bytes.length === record.size &&
        sha256(bytes) === record.sha256, 'Frozen asset ID, size or digest mismatch', 4)
}

export async function stageAndDispatch(project, plan, manifest, manifestPath, options, client = githubClient()) {
    checkedPlan(plan)
    requireRelease(options.market === 'vscode' && options.confirmRelease === plan.releaseId &&
        options.confirmPlanSha256 === digest(plan) && options.confirmArtifactsSha256 === digest(manifest) &&
        !options.target && !options.offline, 'Apply needs exact release, market, Plan and Manifest digest confirmation; no target override', 4)
    requireRelease(repositoryFor(project) === repository && extensionIdentity(project, options).publisher === plan.extension.publisher,
        'Configure the verified Publisher and official repository', 4)
    await verifyArtifactSet(plan, manifest, manifestPath)
    verifyRuntime(manifest, options.smoke)
    const policy = productionConfig(client, plan)
    const workflowSha = policy.workflowCommit
    if (policy.mode === 'exception') assertExceptionCheckout(project, plan, workflowSha)
    const reservation = exactReservation(plan)
    const guard = () => {
        if (policy.mode !== 'exception') return
        const current = productionConfig(client, plan)
        requireRelease(current.workflowCommit === workflowSha && current.mode === policy.mode, 'Production policy changed during staging', 4)
        verifyTagObject(client, plan.tag, reservation.tagObject)
    }
    const files = new Map([[planName, cleanJson(plan)], [manifestName, cleanJson(manifest)]])
    for (const item of manifest.artifacts) {
        const bytes = readVsix(join(dirname(resolve(manifestPath)), item.file))
        requireRelease(sha256(bytes) === item.sha256 && bytes.length === item.sizeBytes, 'Artifact changed during staging', 4)
        files.set(item.file, bytes)
    }
    const smoke = options.smoke ?? []
    requireRelease(smoke.length <= 16, 'Too many runtime reports')
    for (const [index, path] of smoke.entries()) {
        const value = JSON.parse(readSmall(path).toString('utf8'))
        files.set('runtime-' + (index + 1) + '.json', cleanJson(value))
    }
    // Validate the captured evidence bytes again, not just the original paths.
    const temp = mkdtempSync(join(tmpdir(), 'scad-marketplace-evidence-'))
    try {
        const localSmoke = []
        for (const [name, bytes] of files) if (/^runtime-[0-9]+\.json$/.test(name)) {
            const path = join(temp, name); writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' }); localSmoke.push(path)
        }
        verifyRuntime(manifest, localSmoke, { requireNativeReports: policy.mode === 'exception' })
    } finally { rmSync(temp, { recursive: true, force: true }) }
    guard()
    const release = findDraft(client, plan, { create: true })
    const backend = draftBackend(client, release.id, plan, guard)
    const prior = backend.get(freezeName)
    const base = { schemaVersion: 1, releaseId: plan.releaseId, releaseDatabaseId: release.id, repository,
        planSha256: digest(plan), artifactsSha256: digest(manifest), tagObject: reservation.tagObject }
    let descriptor, descriptorItem
    if (prior) {
        descriptor = validateFreeze(parse(backend.download(prior)))
        requireRelease(Object.entries(base).every(([key, value]) => descriptor[key] === value) &&
            descriptor.files.length === files.size, 'Existing freeze descriptor conflicts', 4)
        for (const record of descriptor.files) {
            const bytes = files.get(record.name)
            requireRelease(bytes, 'Unexpected frozen file', 4)
            const item = backend.get(record.name)
            verifyFileRecord(record, item, bytes)
            requireRelease(backend.download(item).equals(bytes), 'Frozen remote bytes differ', 4)
        }
        descriptorItem = prior
    } else {
        requireRelease(backend.list().every(item => files.has(item.name)), 'Unexpected pre-freeze draft assets', 4)
        const records = []
        for (const [name, bytes] of files) {
            const item = backend.get(name) ?? backend.create(name, bytes)
            requireRelease(backend.download(item).equals(bytes), 'Existing asset differs; never overwrite', 4)
            records.push(assetRecord(item, bytes))
        }
        descriptor = validateFreeze({ ...base, files: records })
        descriptorItem = backend.create(freezeName, cleanJson(descriptor))
    }
    const requestId = randomUUID()
    const inputs = validateInputs({ release_id: plan.releaseId, release_database_id: String(release.id),
        freeze_asset_id: String(descriptorItem.id), freeze_sha256: sha256(cleanJson(descriptor)),
        request_id: requestId, workflow_sha: workflowSha, plan_sha256: base.planSha256,
        artifacts_sha256: base.artifactsSha256, market: 'vscode' })
    const binding = { ...inputs }
    delete binding.request_id
    delete binding.workflow_sha
    const previous = dispatchRecords(backend, binding)
    if (previous.length) {
        requireRelease(options.resume === true && options.previousRequestId === previous.at(-1).request_id,
            'Existing dispatch record: use release:resume with the last --previous-request-id', 4)
        for (const old of previous) {
            const state = requestStatus(client, old.release_id, old.request_id)
            requireRelease(state.status === 'completed' && state.sha === old.workflow_sha && !state.publicationVerified,
                'Previous dispatch is active, unconfirmed or already completed successfully', 4)
        }
    } else {
        requireRelease(!options.resume && !options.previousRequestId, 'No dispatch exists to resume', 4)
    }
    // One immutable, contiguous sequence slot per request. Competing staging processes
    // cannot both claim the same slot. Ambiguous dispatch outcomes are never replayed.
    const requestName = dispatchName(previous.length + 1)
    const requestBytes = cleanJson({ schemaVersion: 1, inputs })
    try { backend.create(requestName, requestBytes) } catch {
        return { requestId, releaseId: plan.releaseId, status: 'dispatch-record-write-unconfirmed', code: 6,
            guidance: 'Do not dispatch. Inspect whether the original request record was created.' }
    }
    try {
        guard()
        requireRelease(backend.read(requestName)?.equals(requestBytes) && backend.read(freezeName)?.equals(cleanJson(descriptor)),
            'Durable request or freeze changed before dispatch', 4)
    } catch {
        return { requestId, releaseId: plan.releaseId, status: 'durable-request-not-dispatched', code: 6,
            guidance: 'Final dispatch checks failed. Keep the durable request and do not redispatch.' }
    }
    try { dispatch(client, inputs) } catch {
        return { requestId, releaseId: plan.releaseId, status: 'dispatch-outcome-unconfirmed', code: 6,
            guidance: 'Query release:status using this request ID; do not blindly redispatch.' }
    }
    return { requestId, releaseId: plan.releaseId, status: 'dispatched', freezeSha256: inputs.freeze_sha256, code: 6,
        guidance: 'Query release:status using this request ID. Dispatch is not proof of publication.' }
}

export function status(options, client = githubClient()) {
    requireRelease(idPattern.test(options.releaseId ?? '') && requestPattern.test(options.requestId ?? ''),
        'Status requires --release-id and --request-id')
    return requestStatus(client, options.releaseId, options.requestId)
}

async function remoteRun(mode, env = process.env, client = githubClient({ readOnly: mode === 'validate' })) {
    const inputs = validateInputs(readJson(env.GITHUB_EVENT_PATH).inputs)
    workflowIdentity(env, inputs.workflow_sha, env.SCAD_MARKETPLACE_PUBLISHER)
    // Bootstrap by release ID and asset ID, then validate the exact draft against the Plan.
    const releaseId = Number(inputs.release_database_id)
    const release = client.api('repos/' + repository + '/releases/' + releaseId)
    requireRelease(release?.id === releaseId && release.draft === true && release.name === inputs.release_id,
        'Dispatch does not identify a private draft', 4)
    const candidatePlan = { releaseId: inputs.release_id, tag: release.tag_name, preRelease: release.prerelease }
    const bootstrap = draftBackend(client, releaseId, candidatePlan)
    const freezeItem = bootstrap.get(freezeName)
    requireRelease(freezeItem?.id === Number(inputs.freeze_asset_id), 'Freeze asset ID mismatch', 4)
    const freezeBytes = bootstrap.download(freezeItem)
    requireRelease(sha256(freezeBytes) === inputs.freeze_sha256, 'Freeze descriptor SHA mismatch', 4)
    const descriptor = validateFreeze(parse(freezeBytes))
    requireRelease(descriptor.releaseDatabaseId === releaseId && descriptor.releaseId === inputs.release_id &&
        descriptor.planSha256 === inputs.plan_sha256 && descriptor.artifactsSha256 === inputs.artifacts_sha256,
        'Freeze descriptor dispatch binding mismatch', 4)
    const temp = mkdtempSync(join(tmpdir(), 'scad-marketplace-run-'))
    try {
        for (const record of descriptor.files) {
            const item = bootstrap.get(record.name)
            requireRelease(item?.id === record.id, 'Frozen asset missing', 4)
            const bytes = bootstrap.download(item)
            verifyFileRecord(record, item, bytes)
            writeFileSync(join(temp, record.name), bytes, { mode: 0o400, flag: 'wx' })
        }
        const plan = checkedPlan(parse(readSmall(join(temp, planName))))
        const policy = workflowPolicy(env, plan, inputs.workflow_sha)
        if (policy === 'exception') requireRelease(env.GITHUB_RUN_ATTEMPT === '1' && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? ''),
            'Exception requires the first attempt of a GitHub run', 4)
        const manifestPath = join(temp, manifestName)
        const manifest = parse(readSmall(manifestPath))
        validateArtifacts(manifest, plan)
        requireRelease(plan.releaseId === descriptor.releaseId && plan.extension.publisher === env.SCAD_MARKETPLACE_PUBLISHER &&
            digest(plan) === descriptor.planSha256 && digest(manifest) === descriptor.artifactsSha256 &&
            plan.tag === release.tag_name && plan.preRelease === release.prerelease, 'Frozen release identity mismatch', 4)
        requireRelease(exactReservation(plan).tagObject === descriptor.tagObject, 'Remote reservation changed', 4)
        git(root, ['merge-base', '--is-ancestor', plan.sourceCommit, env.GITHUB_SHA], 4)
        const backend = draftBackend(client, releaseId, plan, () => guard())
        const smokeNames = descriptor.files.map(item => item.name).filter(name => /^runtime-[1-9][0-9]*\.json$/.test(name))
        const names = new Set([planName, manifestName, ...manifest.artifacts.map(item => item.file), ...smokeNames])
        requireRelease(names.size === descriptor.files.length && descriptor.files.every(item => names.has(item.name)),
            'Unexpected frozen files', 4)
        const allowed = new Set([...names, freezeName, ...manifest.artifacts.flatMap(item => {
            const { intent, ack, verified } = journalNames(plan, item.target); return [intent, ack, verified]
        })])
        const binding = { ...inputs }; delete binding.request_id; delete binding.workflow_sha
        const requests = dispatchRecords(backend, binding)
        requireRelease(requests.length && canonical(requests.at(-1)) === canonical(inputs), 'Dispatch has no current exact durable request record', 4)
        for (const request of requests) allowed.add(runClaimName(request.request_id))
        const claimName = runClaimName(inputs.request_id)
        if (policy === 'exception') requireRelease(!backend.get(claimName), 'Dispatch already claimed by a GitHub run', 4)
        const requestName = dispatchName(requests.length)
        function guard() {
            if (policy !== 'exception') return
            workflowPolicy(env, plan, inputs.workflow_sha)
            const branch = mainBranch(client)
            requireRelease(branch.protected === false && branch.commit.sha === inputs.workflow_sha, 'Main changed during exception release', 4)
            verifyTagObject(client, plan.tag, descriptor.tagObject)
            const currentFreeze = backend.get(freezeName)
            requireRelease(currentFreeze?.id === freezeItem.id && backend.download(currentFreeze).equals(freezeBytes) &&
                backend.read(requestName)?.equals(cleanJson({ schemaVersion: 1, inputs })), 'Freeze or request changed during release', 4)
        }
        requireRelease(backend.list().every(item => allowed.has(item.name) || dispatchPattern.test(item.name)), 'Unexpected draft assets', 4)
        await verifyArtifactSet(plan, manifest, manifestPath)
        verifyRuntime(manifest, smokeNames.map(name => join(temp, name)), { requireNativeReports: policy === 'exception' })
        const provider = trustedVscodeProvider(root, { plan, workflowCommit: inputs.workflow_sha, environment: env })
        const history = await queryMarket(provider, plan)
        const cells = []
        for (const artifact of manifest.artifacts) {
            const entry = journal(backend, plan, artifact, inputs.freeze_sha256, inputs.request_id)
            const state = await entry.inspect()
            const observed = await compareMarket(provider, plan, artifact, history)
            requireRelease(['missing', 'present-matching'].includes(observed.status) &&
                !(observed.status === 'missing' && state.intent), 'Market or journal conflict; manual reconciliation required', 4)
            cells.push({ artifact, entry, state, observed })
        }
        guard()
        const audit = { policy, protectedRef: env.GITHUB_REF_PROTECTED === 'true' }
        if (mode === 'validate') return { status: 'validated', releaseId: plan.releaseId, requestId: inputs.request_id, ...audit, code: 0 }
        if (policy === 'exception') backend.create(claimName, cleanJson({ schemaVersion: 1, runId: env.GITHUB_RUN_ID, inputs }))
        await provider.authenticate(plan.extension.publisher)
        const completed = []
        for (const { artifact, entry } of cells) {
            const state = await entry.inspect()
            const observed = await compareMarket(provider, plan, artifact, await queryMarket(provider, plan))
            if (observed.status === 'present-matching') {
                if (!state.intent) await entry.claim()
                await entry.verify()
                completed.push(artifact.target)
                continue
            }
            requireRelease(observed.status === 'missing' && !state.intent, 'Target is not safe to upload; manual review required', 4)
            const path = join(temp, artifact.file)
            const bytes = readVsix(path)
            requireRelease(bytes.length === artifact.sizeBytes && sha256(bytes) === artifact.sha256, 'Artifact changed before upload', 4)
            await entry.claim()
            guard()
            console.log(JSON.stringify({ event: 'vscode-publish-invocation', target: artifact.target, requestId: inputs.request_id }))
            let acknowledged = false
            try { await provider.upload(path, plan.preRelease); acknowledged = true } catch { /* Outcome is unknown; never retry. */ }
            console.log(JSON.stringify({ event: acknowledged ? 'vscode-publish-acknowledged' : 'vscode-publish-outcome-unknown',
                target: artifact.target, requestId: inputs.request_id }))
            if (acknowledged) await entry.acknowledge()
            let result
            for (const wait of [0, 2000, 5000, 10000, 20000, 30000, 60000]) {
                if (wait) await delay(wait)
                result = await compareMarket(provider, plan, artifact, await queryMarket(provider, plan))
                if (['present-matching', 'conflict'].includes(result.status)) break
            }
            requireRelease(result.status === 'present-matching', 'Upload outcome not verified; use read-only reconciliation, never replay', 6)
            await entry.verify()
            completed.push(artifact.target)
        }
        return { status: 'marketplace-verified', releaseId: plan.releaseId, requestId: inputs.request_id, targets: completed, ...audit, code: 0 }
    } finally { rmSync(temp, { recursive: true, force: true }) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        requireRelease(['validate', 'publish'].includes(process.argv[2]), 'Expected remote validate or publish')
        const result = await remoteRun(process.argv[2])
        console.log(JSON.stringify(result))
        process.exitCode = result.code
    } catch (error) {
        console.log(JSON.stringify({ error: error instanceof ReleaseError ? error.message : 'Remote marketplace operation failed',
            code: error instanceof ReleaseError ? error.code : 5 }))
        process.exitCode = error instanceof ReleaseError ? error.code : 5
    }
}
