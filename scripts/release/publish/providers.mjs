import { join } from 'node:path'
import { attempt, requireRelease } from '../common/io.mjs'
import { marketHistory, remotePackage } from '../version/providers.mjs'

const repository = 'peterisdev42/scad-ai-ide'
const workflowRef = repository + '/.github/workflows/release-publish.yml@refs/heads/main'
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
export function trustedVscodeProvider(root, { environment = process.env, invoke = attempt } = {}) {
    let approved = false
    return {
        ...readOnly('vscode'),
        authenticate: async publisher => {
            approved = false
            requireRelease(environment.GITHUB_ACTIONS === 'true' &&
                environment.GITHUB_REPOSITORY === repository &&
                environment.GITHUB_REF === 'refs/heads/main' &&
                environment.GITHUB_REF_PROTECTED === 'true' &&
                environment.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
                environment.GITHUB_WORKFLOW_REF === workflowRef &&
                environment.SCAD_MARKETPLACE_PUBLISHER === publisher &&
                environment.SCAD_MARKETPLACE_ENABLE_VSCODE === 'true' &&
                environment.ACTIONS_ID_TOKEN_REQUEST_URL && environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
            'Trusted publishing context or publisher configuration is missing', 4)
            approved = true
        },
        upload: async (path, preRelease = false) => {
            requireRelease(approved, 'Trusted publishing preflight required', 4)
            // Deliberately exclude PATs, GitHub API token, Open VSX credentials, NODE_OPTIONS,
            // proxy overrides and custom Marketplace endpoints.
            const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL',
                'SystemRoot', 'ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN']
                .filter(key => environment[key] !== undefined).map(key => [key, environment[key]]))
            env.VSCE_MARKETPLACE_URL = 'https://marketplace.visualstudio.com'
            const result = await invoke(process.execPath, [join(root, 'node_modules', '@vscode/vsce/vsce'),
                'publish', '--oidc', '--packagePath', path, ...(preRelease ? ['--pre-release'] : [])], { env, timeout: 120_000 })
            requireRelease(result.pass, 'Trusted Marketplace upload outcome is unconfirmed', 6)
        },
    }
}
