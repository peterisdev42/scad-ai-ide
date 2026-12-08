import { join } from 'node:path'
import { attempt, requireRelease } from '../common/io.mjs'
import { marketHistory, remotePackage } from '../version/providers.mjs'
import { workflowPolicy } from './production-policy.mjs'

const readOnly = market => ({
    query: extension => marketHistory(market, extension),
    download: (extension, version, target, maxBytes) => remotePackage(market, extension, version, target, { maxBytes }),
})

export function providers() {
    return Object.fromEntries(['vscode', 'openvsx'].map(market => [market, {
        ...readOnly(market),
        authenticate: async () => requireRelease(false, 'Local market authentication is disabled; use trusted publishing', 4),
        upload: async () => requireRelease(false, 'Local market uploads are disabled', 4),
    }]))
}

// This is a context preflight, not proof of Marketplace authorization.
// Actual authorization is the short-lived exchange performed by VSCE.
export function trustedVscodeProvider(root, { plan, workflowCommit, environment = process.env, invoke = attempt } = {}) {
    let approved = false
    function preflight(publisher) {
        requireRelease(plan && !plan.status && !plan.offlineMock && plan.extension.publisher === publisher &&
            environment.ACTIONS_ID_TOKEN_REQUEST_URL && environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
        'Trusted publishing context or publisher configuration is missing', 4)
        workflowPolicy(environment, plan, workflowCommit)
    }
    return {
        ...readOnly('vscode'),
        authenticate: async publisher => {
            approved = false
            preflight(publisher)
            approved = true
        },
        upload: async (path, preRelease = false) => {
            requireRelease(approved, 'Trusted publishing preflight required', 4)
            preflight(plan.extension.publisher)
            requireRelease(plan.preRelease === preRelease, 'Upload channel differs from the frozen Plan', 4)
            // Deliberately exclude PATs, GitHub API token, Open VSX credentials, NODE_OPTIONS,
            // proxy overrides and custom Marketplace endpoints.
            const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL',
                'SystemRoot', 'GITHUB_ACTIONS', 'ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN']
                .filter(key => environment[key] !== undefined).map(key => [key, environment[key]]))
            env.VSCE_MARKETPLACE_URL = 'https://marketplace.visualstudio.com'
            const result = await invoke(process.execPath, [join(root, 'node_modules', '@vscode/vsce/vsce'),
                'publish', '--oidc', '--packagePath', path, ...(preRelease ? ['--pre-release'] : [])], { env, timeout: 120_000 })
            requireRelease(result.pass, 'Trusted Marketplace upload outcome is unconfirmed', 6)
        },
    }
}
