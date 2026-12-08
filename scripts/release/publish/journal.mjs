import { canonical, requireRelease, sha256 } from '../common/io.mjs'

export function journalNames(plan, target) {
    const stem = 'marketplace-vscode-' + target
    return { intent: stem + '-intent.json', ack: stem + '-ack.json', verified: stem + '-verified.json',
        ref: 'refs/tags/scad-marketplace-intent/' + plan.tag + '/vscode/' + target }
}

// The backend must implement immutable create-only asset writes and create-only Git refs.
// A fixed Git ref is an independent anchor against accidental deletion of an intent asset.
// Neither a local state file nor the return code of the upload is an authoritative receipt.
export function journal(backend, plan, artifact, freezeSha256, requestId) {
    const names = journalNames(plan, artifact.target)
    const binding = { schemaVersion: 1, releaseId: plan.releaseId, market: 'vscode',
        target: artifact.target, vsixSha256: artifact.sha256, freezeSha256 }
    const record = (event, extra = {}) => ({ ...binding, event, ...extra })
    const read = async (name, event) => {
        const bytes = await backend.read(name)
        if (bytes === null) return null
        let value
        try { value = JSON.parse(bytes.toString('utf8')) } catch { requireRelease(false, 'Invalid journal JSON', 4) }
        requireRelease(Object.entries(record(event)).every(([key, item]) => value[key] === item) &&
            bytes.equals(Buffer.from(canonical(value))), 'Journal binding mismatch', 4)
        return { value, sha256: sha256(bytes) }
    }
    const write = async (name, value) => {
        const bytes = Buffer.from(canonical(value))
        await backend.create(name, bytes)
        const after = await backend.read(name)
        requireRelease(after?.equals(bytes), 'Journal write not confirmed', 4)
        return sha256(bytes)
    }
    async function inspect() {
        const intent = await read(names.intent, 'intent')
        const ack = await read(names.ack, 'ack')
        const verified = await read(names.verified, 'verified')
        const anchor = await backend.anchor(names.ref)
        requireRelease(Boolean(intent) === Boolean(anchor) && (!anchor || anchor === plan.sourceCommit),
            'Journal intent/anchor missing or inconsistent; manual review required', 4)
        requireRelease((!ack || intent && ack.value.intentSha256 === intent.sha256) &&
            (!verified || intent && verified.value.intentSha256 === intent.sha256),
            'Journal event has no matching intent', 4)
        return { intent, ack, verified }
    }
    return {
        inspect,
        claim: async () => {
            const previous = await inspect()
            requireRelease(!previous.intent, 'Upload already attempted; never replay an unconfirmed intent', 4)
            const hash = await write(names.intent, record('intent', { requestId }))
            // A failed/ambiguous creation must stop, even if a later read sees the ref.
            await backend.createAnchor(names.ref, plan.sourceCommit)
            const state = await inspect()
            requireRelease(state.intent?.sha256 === hash, 'Intent anchor could not be verified', 4)
        },
        acknowledge: async () => {
            const state = await inspect()
            requireRelease(state.intent && !state.ack, 'Invalid acknowledgement state', 4)
            await write(names.ack, record('ack', { intentSha256: state.intent.sha256 }))
        },
        verify: async () => {
            const state = await inspect()
            requireRelease(state.intent, 'Missing verified package intent', 4)
            if (!state.verified) await write(names.verified, record('verified', { intentSha256: state.intent.sha256 }))
        },
    }
}
