// Read-only Marketplace diagnostics; manual upload is the only distribution path.
import { verifyArtifactSet } from './build/verify.mjs'
import { requireRelease, sha256 } from './common/io.mjs'
import { executionMarkets } from './common/schema.mjs'
import { marketHistory, remotePackage, validateMarketHistory } from './version/providers.mjs'

const report = (status, metadata = false, bytes = false) => ({
    status, remoteMetadataVerified: metadata, bytesVerified: bytes,
})

export async function queryMarket(provider, plan) {
    try {
        const history = await provider.query(plan.extension)
        return history.complete ? validateMarketHistory(history.versions).filter(item => item.version === plan.version) : null
    } catch {
        return null
    }
}

export async function compareMarket(provider, plan, artifact, versions) {
    if (!versions) return report('unknown')
    if (versions.some(item => !plan.targets.includes(item.target) || item.preRelease !== plan.preRelease)) {
        return report('conflict')
    }
    if (!versions.some(item => item.target === artifact.target)) return report('missing')
    try {
        const bytes = await provider.download(plan.extension, plan.version, artifact.target, artifact.sizeBytes + 1024 * 1024)
        if (bytes) return sha256(bytes) === artifact.sha256 ?
            report('present-matching', true, true) : report('conflict', true)
    } catch {
        // The listing can be valid while the original package is unavailable.
    }
    return report('present-unverifiable', true)
}

export async function reconcileRelease(plan, manifest, manifestPath, options = {}) {
    await verifyArtifactSet(plan, manifest, manifestPath)
    const scope = executionMarkets(plan, options.market)
    const selected = options.target ?? plan.targets
    requireRelease(selected.every(target => plan.targets.includes(target)), 'Target not in Plan')
    const results = {}
    for (const market of scope) {
        const provider = {
            query: extension => marketHistory(market, extension),
            download: (extension, version, target, maxBytes) =>
                remotePackage(market, extension, version, target, { maxBytes }),
        }
        const versions = await queryMarket(provider, plan)
        const entries = await Promise.all(manifest.artifacts.filter(item => selected.includes(item.target))
            .map(async item => [item.target, await compareMarket(provider, plan, item, versions)]))
        results[market] = Object.fromEntries(entries)
    }
    const checks = Object.values(results).flatMap(Object.values)
    return { releaseId: plan.releaseId, version: plan.version, markets: results,
        code: checks.every(item => item.status === 'present-matching') ? 0 : 4 }
}
