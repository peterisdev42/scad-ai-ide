import * as vscode from 'vscode'
import { CapabilityError } from '../core/capabilities/CapabilityTypes'
import type { SourceTextEdit } from '../core/customizer/CustomizerSourceTypes'

export interface BufferEditPreview {
    range: { start: { line: number; character: number }; end: { line: number; character: number } }
    before: string
    after: string
}

export function copyBufferEditPreview(preview: BufferEditPreview): BufferEditPreview {
    return { ...preview, range: { start: { ...preview.range.start }, end: { ...preview.range.end } } }
}

export function previewBufferEdit(document: vscode.TextDocument, { start, end, text }: SourceTextEdit): BufferEditPreview {
    const position = (offset: number) => {
        const { line, character } = document.positionAt(offset)
        return { line, character }
    }
    return { range: { start: position(start), end: position(end) }, before: document.getText().slice(start, end), after: text }
}

export type ConfirmBufferEdit = (uri: vscode.Uri, preview: readonly BufferEditPreview[], signal?: AbortSignal) => Promise<boolean>

export const showBufferEditConfirmation: ConfirmBufferEdit = (uri, preview, signal) =>
    new Promise<boolean>((resolve) => {
        const picker = vscode.window.createQuickPick()
        const apply = { iconPath: new vscode.ThemeIcon('check'), tooltip: 'Apply' }
        const skip = { iconPath: new vscode.ThemeIcon('debug-step-over'), tooltip: 'Skip' }
        const cancel = { iconPath: new vscode.ThemeIcon('close'), tooltip: 'Cancel' }
        picker.title = `Review unsaved source edits to ${uri.fsPath}`
        picker.placeholder = 'Review the changes, then choose Apply or Skip.'
        picker.ignoreFocusOut = true
        picker.buttons = [apply, skip, cancel]
        picker.items = preview.flatMap(({ range, before, after }) => [
            { label: `Line ${range.start.line + 1}, column ${range.start.character + 1}`, kind: vscode.QuickPickItemKind.Separator },
            { label: 'Before', detail: JSON.stringify(before), alwaysShow: true },
            { label: 'After', detail: JSON.stringify(after), alwaysShow: true },
        ])

        let finished = false
        const finish = (approved: boolean) => {
            if (finished) return
            finished = true
            resolve(approved)
            signal?.removeEventListener('abort', abort)
            picker.dispose()
        }
        const abort = () => finish(false)
        picker.onDidTriggerButton((button) => finish(button === apply))
        picker.onDidHide(abort)
        signal?.addEventListener('abort', abort, { once: true })
        if (signal?.aborted) abort()
        else picker.show()
    })

export async function requireBufferEditApproval(
    confirm: ConfirmBufferEdit,
    uri: vscode.Uri,
    preview: readonly BufferEditPreview[],
    signal?: AbortSignal,
) {
    const cancelled = () => new CapabilityError('CANCELLED', 'Source edit cancelled.')
    if (signal?.aborted) throw cancelled()
    let onAbort: (() => void) | undefined
    try {
        const approved = await (signal ? Promise.race([
            new Promise<never>((_, reject) => {
                onAbort = () => reject(cancelled())
                signal.addEventListener('abort', onAbort, { once: true })
            }),
            confirm(uri, preview, signal),
        ]) : confirm(uri, preview))
        if (!approved || signal?.aborted) throw cancelled()
    } finally {
        if (onAbort) signal?.removeEventListener('abort', onAbort)
    }
}
