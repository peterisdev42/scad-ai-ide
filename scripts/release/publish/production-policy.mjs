import { git, requireRelease } from '../common/io.mjs'
import { targetNames } from '../common/target-matrix.mjs'

export const repository = 'peterisdev42/scad-ai-ide'
export const workflow = 'release-publish.yml'
export const workflowPath = '.github/workflows/' + workflow
export const exceptionVariable = 'SCAD_MARKETPLACE_UNPROTECTED_RELEASE_EXCEPTION'
const scope = { schemaVersion: 1, repository, market: 'vscode', releaseId: 'scad-ai-ide-v0.1.0', version: '0.1.0', channel: 'preview' }
const exceptionKeys = [...Object.keys(scope), 'sourceCommit', 'workflowCommit', 'expiresAt'].sort().join()
const day = 24 * 60 * 60 * 1000
export const isCommit = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)

export function productionPolicy({ protectedRef, rawException, plan, workflowCommit }, now = Date.now()) {
    if (protectedRef === true) return 'protected'
    requireRelease(protectedRef === false && typeof rawException === 'string' && rawException.length > 0 &&
        rawException.length <= 2048, 'Unprotected main requires an active release exception', 4)
    let exception
    try { exception = JSON.parse(rawException) } catch { requireRelease(false, 'Malformed release exception', 4) }
    requireRelease(exception && Object.keys(exception).sort().join() === exceptionKeys &&
        Object.entries(scope).every(([key, value]) => exception[key] === value) &&
        isCommit(exception.sourceCommit) && isCommit(exception.workflowCommit), 'Invalid release exception scope', 4)
    // All fields use ASCII literals without escapes. Counting keys also rejects duplicates.
    requireRelease((rawException.match(/"[^"\\]+"\s*:/g) ?? []).length === Object.keys(exception).length &&
        !rawException.includes('\\'), 'Invalid release exception JSON fields', 4)
    const iso = exception.expiresAt
    const expiry = typeof iso === 'string' ? Date.parse(iso) : NaN
    requireRelease(expiry > now && expiry - now <= day &&
        (new Date(expiry).toISOString() === iso || new Date(expiry).toISOString().replace(/\.000Z$/, 'Z') === iso),
    'Release exception expired or outside the permitted UTC window', 4)
    requireRelease(plan?.schemaVersion === 2 && plan.repository === scope.repository && plan.releaseId === scope.releaseId &&
        plan.version === scope.version && plan.channel === scope.channel && plan.preRelease === true &&
        plan.plannedMarkets?.join() === scope.market && plan.targets?.join() === targetNames.join() && !plan.offlineMock &&
        plan.sourceCommit === exception.sourceCommit && workflowCommit === exception.workflowCommit,
    'Release Plan or workflow commit does not match the exception', 4)
    return 'exception'
}

export function workflowIdentity(env, workflowCommit, publisher) {
    requireRelease(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === repository &&
        env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' &&
        isCommit(workflowCommit) && env.GITHUB_SHA === workflowCommit && env.GITHUB_WORKFLOW_SHA === workflowCommit &&
        env.GITHUB_WORKFLOW_REF === repository + '/' + workflowPath + '@refs/heads/main' &&
        env.SCAD_MARKETPLACE_ENABLE_VSCODE === 'true' && typeof publisher === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/.test(publisher) && env.SCAD_MARKETPLACE_PUBLISHER === publisher,
    'Unexpected trusted publishing context or publisher configuration', 4)
}

export function workflowPolicy(env, plan, workflowCommit) {
    workflowIdentity(env, workflowCommit, plan.extension.publisher)
    const protectedRef = env.GITHUB_REF_PROTECTED === 'true' || (env.GITHUB_REF_PROTECTED === 'false' ? false : undefined)
    return productionPolicy({ protectedRef,
        rawException: env[exceptionVariable], plan, workflowCommit })
}

export function assertExceptionCheckout(root, plan, workflowCommit) {
    requireRelease(git(root, ['symbolic-ref', 'HEAD'], 4) === 'refs/heads/main' &&
        git(root, ['rev-parse', 'HEAD'], 4) === workflowCommit, 'Exception requires a checkout of the exact main workflow commit', 4)
    git(root, ['merge-base', '--is-ancestor', plan.sourceCommit, workflowCommit], 4)
}
