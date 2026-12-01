import * as vscode from 'vscode'
import { probeCustomizerTextLimits } from '../../platform/runtime/CustomizerTextLimits'
import type { registerRuntime } from '../runtime/registerRuntime'
import type { CustomizerDomainService } from './CustomizerDomainService'

export function registerCustomizerTextLimits(context: vscode.ExtensionContext, runtime: ReturnType<typeof registerRuntime>, domain: CustomizerDomainService, refreshPreview: () => void) {
    let identity: string | undefined
    let pending: AbortController | undefined
    let wasInstalling = false
    const apply = (widenTextLimits: boolean) => {
        if (domain.service.widenTextLimits === widenTextLimits) return
        domain.service.widenTextLimits = widenTextLimits
        domain.refreshRuntimeTextLimits()
        refreshPreview()
    }
    const update = () => {
        const state = runtime.getState()
        wasInstalling ||= !!state.installing
        if (state.busy || state.selectingId || state.installing || state.deletingId) return
        const active = vscode.workspace.isTrusted ? runtime.getActiveRuntime() : undefined
        const next = active && JSON.stringify([active.id, active.version, active.command])
        if (next === identity && !wasInstalling) return
        identity = next
        wasInstalling = false
        pending?.abort()
        if (!active) {
            apply(false)
            return
        }
        const abort = new AbortController()
        pending = abort
        void probeCustomizerTextLimits(active.command, abort.signal)
            .then(profile => profile === 'widened', () => false)
            .then(widenTextLimits => { if (!abort.signal.aborted) apply(widenTextLimits) })
    }
    context.subscriptions.push(runtime.onDidChange(update), vscode.workspace.onDidGrantWorkspaceTrust(update), { dispose: () => pending?.abort() })
    update()
}
