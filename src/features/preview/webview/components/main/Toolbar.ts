import { consume } from '@lit/context'
import { css, html, LitElement, nothing, type PropertyValues } from 'lit'
import { customElement, query, state } from 'lit/decorators.js'
import { ActiveTool, ActiveToolContext, activeToolContext } from '../../contexts/ActiveToolContext'
import { viewOptionsContext, ViewOptionsContext } from '../../contexts/ViewOptionsContext'
import { modelContext, type ModelContext } from '../../contexts/ModelContext'
import { readPreviewTheme } from '../../preview/Theme'
import type { IconButton } from '../atoms/IconButton'
import type { IconName } from '../atoms/Icon'
import '../atoms/Icon'
import '../atoms/IconButton'

declare global {
    interface HTMLElementTagNameMap {
        'scad-toolbar': Toolbar
    }
}

interface ToolVariant {
    id: string
    icon: IconName
    label: string
}

interface Tool {
    id: ActiveTool
    icon: IconName
    label: string
    variants?: ToolVariant[]
    defaultVariant?: string
}

const groups: Tool[][] = [
    [{ id: ActiveTool.Select, icon: 'tool-select', label: 'Select' }],
    [
        {
            id: ActiveTool.Measure,
            icon: 'tool-measure',
            label: 'Measure',
            defaultVariant: 'vertex',
            variants: [
                { id: 'vertex', icon: 'snap-vertex', label: 'Vertex' },
                { id: 'edge', icon: 'snap-edge', label: 'Edge' },
                { id: 'face', icon: 'snap-face', label: 'Face' },
            ],
        },
    ],
]

@customElement('scad-toolbar')
export class Toolbar extends LitElement {
    static styles = css`
        :host {
            display: flex;
            flex-direction: column;
            position: absolute;
            top: 16px;
            left: 16px;
            gap: 8px;
            align-items: flex-start;
            z-index: 10;
        }

        .group {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 4px;
            padding: 4px;
            border-radius: 8px;
            background: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
        }

        input[type='color'] {
            position: absolute;
            width: 1px;
            height: 1px;
            opacity: 0;
            pointer-events: none;
        }

        .group.horizontal {
            flex-direction: row;
        }

        .tool {
            position: relative;
        }

        .variants {
            display: none;
            position: absolute;
            padding-left: 12px;
            left: 100%;
            top: -5px;
        }

        .tool:hover .variants {
            display: flex;
        }
    `

    @consume({ context: activeToolContext, subscribe: true })
    @state()
    private activeToolContext!: ActiveToolContext

    @consume({ context: viewOptionsContext, subscribe: true })
    @state()
    private viewSettings!: ViewOptionsContext

    @consume({ context: modelContext, subscribe: true })
    @state()
    private model?: ModelContext

    protected updated(changed: PropertyValues) {
        if (changed.has('model') && this.activeToolContext?.activeTool === ActiveTool.Measure) {
            const previous = changed.get('model') as ModelContext | undefined
            if (previous?.format !== this.model?.format) this.activeToolContext.setVariant(this.model?.format === 'csgp' ? 'face' : (this.rememberedVariants.get(ActiveTool.Measure) ?? 'vertex'))
        }
    }

    @query('#model-color')
    private colorInput!: HTMLInputElement

    private rememberedVariants = new Map<ActiveTool, string>()

    private setModelColor(color: string | null) {
        this.viewSettings.set('partColors', false)
        this.viewSettings.set('modelColor', color)
    }

    render() {
        return html`
            ${groups.map(
                (group) => html`
                    <div class="group">
                        ${group.map((tool) => this.renderTool(tool))}
                        ${
                            group.some((tool) => tool.id === ActiveTool.Measure)
                                ? html`<scad-icon-button
                                      label="Clear all measurements"
                                      @change=${() =>
                                          this.dispatchEvent(
                                              new CustomEvent('clear-measurements', {
                                                  bubbles: true,
                                                  composed: true,
                                              }),
                                          )}
                                  >
                                      <scad-icon name="clear-measurements"></scad-icon>
                                  </scad-icon-button>`
                                : nothing
                        }
                    </div>
                `,
            )}
            <div class="group" role="group" aria-label="Model color">
                <scad-icon-button label="Choose model color" @change=${() => this.colorInput.click()}>
                    <scad-icon name="model-color"></scad-icon>
                </scad-icon-button>
                <scad-icon-button label="Color parts separately" toggleable .checked=${!!this.viewSettings?.get('partColors')} @change=${() => this.viewSettings.set('partColors', !this.viewSettings.get('partColors'))}>
                    <scad-icon name="part-colors"></scad-icon>
                </scad-icon-button>
                <input id="model-color" type="color" tabindex="-1" aria-label="Model color" .value=${this.viewSettings?.get('modelColor') ?? `#${readPreviewTheme(getComputedStyle(document.body)).additive.getHexString()}`} @input=${(event: Event) => this.setModelColor((event.target as HTMLInputElement).value)} />
                ${this.viewSettings?.get('modelColor') ? html`<scad-icon-button label="Restore default model color" @change=${() => this.setModelColor(null)}><scad-icon name="color-reset"></scad-icon></scad-icon-button>` : nothing}
            </div>
            ${this.model && this.model.exportEnabled !== false
                ? html`<vscode-button title="Write Model to File System" @click=${() => this.model?.export()}>Export</vscode-button>`
                : nothing}
        `
    }

    private renderTool(tool: Tool) {
        const activeVariant = this.getActiveVariant(tool)

        return html`
            <div class="tool">
                <scad-icon-button
                    label=${tool.label}
                    toggleable
                    .checked=${this.activeToolContext?.activeTool === tool.id}
                    @change=${(event: Event) => {
                        const next = this.activeToolContext.activeTool === tool.id ? ActiveTool.Select : tool.id
                        this.activeToolContext.setActiveTool(next, next === ActiveTool.Select ? null : activeVariant)
                        ;(event.currentTarget as IconButton).checked = next === tool.id
                        this.requestUpdate()
                    }}
                >
                    <scad-icon name=${tool.icon}></scad-icon>
                </scad-icon-button>
                ${
                    tool.variants
                        ? html`
                              <div class="variants">
                                  <div class="group horizontal">
                                      ${tool.variants
                                          .filter((variant) => this.model?.format !== 'csgp' || variant.id === 'face')
                                          .map(
                                              (variant) => html`
                                                  <scad-icon-button
                                                      label=${variant.label}
                                                      toggleable
                                                      .checked=${this.activeToolContext?.activeTool === tool.id && activeVariant === variant.id}
                                                      @change=${(event: Event) => {
                                                          ;(event.currentTarget as IconButton).checked = true
                                                          this.rememberedVariants.set(tool.id, variant.id)
                                                          if (this.activeToolContext.activeTool === tool.id) {
                                                              this.activeToolContext.setVariant(variant.id)
                                                          } else {
                                                              this.activeToolContext.setActiveTool(tool.id, variant.id)
                                                          }
                                                          this.requestUpdate()
                                                      }}
                                                  >
                                                      <scad-icon name=${variant.icon}></scad-icon>
                                                  </scad-icon-button>
                                              `,
                                          )}
                                  </div>
                              </div>
                          `
                        : nothing
                }
            </div>
        `
    }

    private getActiveVariant(tool: Tool): string | undefined {
        if (!tool.variants) return undefined
        if (this.model?.format === 'csgp') return 'face'
        return this.rememberedVariants.get(tool.id) ?? tool.defaultVariant
    }
}
