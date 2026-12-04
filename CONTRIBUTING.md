# 开发说明

SCAD AI IDE 是 VS Code workspace 扩展。Node.js 代码运行在 Extension Host，Preview Webview 运行在浏览器环境；运行时、语言服务和原生导出器运行在扩展所在主机（包括 SSH、WSL 和容器）。

## 准备环境

使用 Node.js 24、npm，以及满足 `package.json` 中 `engines.vscode` 要求的 VS Code。构建语言服务还需要 Rust stable 和 Cargo。

```sh
git submodule update --init -- sources/openscad-LSP
npm ci
npm run prepare:lsp
npm run compile
```

F5 的 **Run Extension** 使用 `.vscode/tasks.json` 先准备 LSP，再启动 TypeScript 和 esbuild watch。**Run Extension + Codex** 从本机已安装的 Codex 扩展准备开发宿主，在独立 VS Code 配置中启动并附加调试。该窗口通过 `.build/codex-dev/` 保存开发配置。`prepare:lsp` 可以复用当前平台已暂存的可运行程序；正式发布的 `vscode:prepublish` 始终从子模块源码构建 LSP。

## 目录职责

```text
src/
  extension.ts           激活入口与服务组合
  core/                  Runtime、Customizer、格式和 Preview 数据处理
  platform/              文件系统、进程、GitHub、安装和通知适配
  features/              VS Code 功能注册、面板、语言服务和 Markdown
    preview/
      extension/         Preview 的 Extension Host 会话、渲染和编辑器
      shared/            Host 与 Webview 的消息和数据类型
      webview/           Lit 界面、Three.js 场景和 Goldfeather 渲染
  test/                  Node 单元测试、VS Code 集成测试及夹具
    preview/             由 tsx 执行的 Preview 测试
    editor/              真实编辑器测试的宿主入口
media/                   面板、Customizer、Markdown 的静态界面资源
resources/               扩展和语言图标
syntaxes/                TextMate 语法与 Markdown 注入规则
snippets/                OpenSCAD 补全片段
scripts/                 构建、浏览器测试、性能测试和同步工具
  helpers/               浏览器测试共享夹具
  preview-sync/          手动双向同步实现、配置、测试和说明
sources/                 三个独立管理的 Git 子模块
.preview-sync/           受版本控制的同步基线和内容对象
examples/                手工验收与用户示例
docs/                    现行功能、架构、安全边界与验证指南
```

`dist/`、`out/`、`.build/`、`server/`、`licenses/` 和 `.vscode-test/` 都是本地生成目录，不提交版本控制。`dist/`、`server/`、`licenses/` 中的必要产物会随 VSIX 分发；不要因为 Git 忽略它们就从打包规则中排除。静态界面资源和语言贡献路径由 manifest、构建脚本及 Host 代码共同引用。

保持已有 `core / platform / features` 边界：核心处理不依赖 VS Code 界面，平台适配提供宿主能力，功能层负责注册与交互。Preview 子树还承担与上游独立扩展的同步职责，不应仅为了统一命名而搬动。两个 `CustomizerPresets.ts` 分别负责纯数据处理和 VS Code 文件 I/O，不是重复实现。

## 验证命令

| 命令                                                  | 覆盖范围与前置条件                                                                |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| `npm run check:agents`                                | Agent 工具、manifest、资源与生成目录的一致性                                      |
| `npm run test:capabilities`                           | 共享服务、权限与工具适配器契约                                                    |
| `npm run check-types`                                 | Host 和 Webview 各自的 TypeScript 配置                                            |
| `npm run lint`                                        | `src/` 静态检查                                                                   |
| `npm test`                                            | 编译 Node 测试、运行核心测试及 Preview 单元测试；部分真实导出器测试缺少程序时跳过 |
| `npm run test:libraries`                              | Registry、Store、项目事务、链接、环境、清理及 CLI smoke；已纳入 npm test          |
| `npm run test:libraries:ui`                           | Libraries 三页浏览器交互；需要 Playwright Chromium                                |
| `npm run test:libraries:online`                       | 在线 Registry/BOSL2 下载、真实渲染及离线恢复；需要 SCAD_OPENSCAD_EXECUTABLE       |
| `npm run test:preview-sync`                           | 同步引擎测试，真实双仓库用例需要 Preview 工作副本                                 |
| `npm run test:customizer`                             | Customizer 浏览器测试                                                             |
| `npm run test:markdown`                               | Markdown 单元与浏览器测试                                                         |
| `npm run test:fast-preview`                           | 快速预览单元与浏览器测试                                                          |
| `npm run test:preview-gpu`                            | Goldfeather WebGPU / WebGL2 真实画布测试                                          |
| `npm run test:integration`                            | VS Code Extension Host 测试，可能下载测试版 VS Code                               |
| `npm run test:preview-editor`                         | 真实编辑器测试；需要 `SCAD_VSCODE_EXECUTABLE`                                     |
| `npm run test:markdown-host`                          | 真实 Markdown Webview；需要 `SCAD_VSCODE_EXECUTABLE`                              |
| `node --test scripts/preview-switch-webview.test.mjs` | 真实预览切换；需要 `SCAD_VSCODE_EXECUTABLE` 和 `SCAD_OPENSCAD_CSG_EXECUTABLE`     |
| `npm run package`                                     | 类型检查、lint、生产 bundle、第三方许可证暂存；不生成 VSIX，也不构建 LSP          |
| `npm run build:lsp`                                   | 构建并暂存当前宿主平台的 LSP                                                      |

浏览器测试需要安装与锁定 Playwright 对应的 Chromium（`npx playwright install chromium`）；WebGPU 测试还需要可用图形后端。真实 Preview Exporter 验收使用 `SCAD_PREVIEW_EXPORTER`，环境要求与渲染边界见 [Preview 架构](docs/preview-exporter-architecture.md)。测试日志、截图和性能采样输出到 `.build/` 或临时目录。跨平台路径测试不能代替在 Windows、Linux 和 macOS 上分别运行原生程序。

`npm run format` 会格式化整个仓库，应只在明确需要时执行。局部整理优先对修改过的文件运行 Prettier，避免混入无关格式变更。

## 子模块、同步与打包

不要修改第三方源码或重新初始化同步基线来消除差异。Preview 同步必须显式运行 `npm run preview:sync -- status`、`to-ide` 或 `to-preview`；完整边界与冲突处理见 [同步说明](scripts/preview-sync/README.md)。删除同步树里的文件会保留为待同步差异，不应手工更新基线来隐藏它。

常规 VSIX 打包通过 `vscode:prepublish` 构建宿主 LSP。正式发布通过冻结 Plan 和 `npm run release:build` 分平台构建、暂存并验包。版本管理、双市场命令和恢复步骤见 [发布手册](docs/release-system.md)。检查 `.vscodeignore` 时保留 LICENSE、原始第三方声明、Webview、WASM、worker 和 `server/<platform>-<arch>/`。


## GUI 与 Agent 业务能力对等

共享服务覆盖 Runtime、Customizer、Libraries、More，以及 CAD 诊断、网格测量、冻结 PNG、静态装配、报告差异、空间反馈与基础打印筛查。各项验收状态见 [CAD 总体进度](docs/cad/overall-progress.md)。任何新增或修改的 GUI 业务功能必须同时提供调用同一领域服务的 Agent 能力，以及与真实语义一致的参数、结果和权限。不得仅因已有一个相似名称的工具就认定覆盖。导航、折叠、滚动等纯展示行为可以标为 UI-only，但不能以此排除查询、状态、刷新、取消、安装、删除等业务动作。

按 [AI 能力架构指南](docs/ai-feature-architecture.md) 添加类型化能力声明。在 `src/core/capabilities/gui-actions.json` 为每个 GUI 业务动作提供 capability 和符合其输入 schema 的 examples，运行 `npm run generate:agents` 更新 [生成的对等表](docs/gui-agent-parity.md)。`check:agents` 拒绝未分类 GUI 动作、无 Agent 参数契约、无效 schema 和过期生成物。业务测试还必须验证实际服务调用与后置状态；模型能否正确发现/选择工具必须单独验收。GUI 发起的任务也必须可以经共享服务取消。删除、授权、Workspace Trust、受管目录限制与缓存脱敏规则在两种入口保持一致。

CAD 诊断开发需在功能分支进行，`npm run check:cad:branch` 验证分支。使用 `test:cad:unit`、`test:cad:real` 和 `test:cad:host` 验证诊断服务、真实官方 CLI 和隔离的 Extension Host。按 [CAD 收尾台账](docs/cad/acceptance-closeout.md#统一验收顺序) 运行 `test:cad:closeout -- baseline`。真实模型与人工交互使用 [CAD 手动验收清单](docs/cad/manual-acceptance.md)。

## Contributor licensing

External copyrightable contributions are on hold pending approval of the [Chinese CLA draft](CLA.md) ([English reference](CLA.en.md)) and the [Chinese privacy notice draft](CLA-PRIVACY.md) ([English reference](CLA-PRIVACY.en.md)). The Chinese agreement controls. Keep drafts unsigned and share identity or employment evidence only through an approved private channel. Bug reports, suggestions and ordinary discussion remain welcome.

The intended signing tool is the unmodified, pinned StepSecurity Contributor Assistant Action. After approval, use the exact declaration naming SCAD AI IDE and the full commit SHA of the approved agreement. The acceptance comment remains public. The Action stores signature metadata in the `scad-ai-ide` branch of a private records repository under `signatures/<approved SHA>/cla.json`, accessible to authorized people only. A maintainer verifies identity, rights and complete authorization before merging.

### Maintainer activation and review

1. Privately document the Project Owner's identity and GitHub ID association. Review the agreement, patent terms, privacy notice, public disclosure, cross-border processing, and retention. Approve the legal and privacy documents explicitly. If prior separate consent is required and cannot be assured before any automatic recording, keep the Action disabled and arrange a lawful private manual acceptance instead.
2. Commit the approved Chinese texts and English references together on main. Before setting `CLA_DOCUMENT_SHA` to that full commit SHA, verify ordinary writes to the correct private branch using this project’s scoped `CLA_STORAGE_TOKEN` and confirm the agreed protection, access and backup controls. Keep prior versions and evidence. Let the Action create the JSON file.
3. Test with a genuine, voluntary external fork PR: unsigned check, signing, record persistence, recheck, and new commits. Require the actual observed check on main only after validating that it covers the current PR head. Keep other checks; do not treat a skipped check as a signature.
4. Before merging, review the latest PR commits and all actual rights holders, including co-authors, bots, unlinked authors, and PR openers who contributed. The upstream Action reads at most the first 100 commits and does not establish full author coverage; review larger or ambiguous PRs independently or hold them. Verify each applicable signature record, original comment, account ID, approved document SHA, privacy requirements and current successful run. Review source, third-party and corporate rights. If anything is missing or disputed, do not merge.
5. Back up authorization evidence and approved agreement versions securely. Do not edit signature JSON by hand or bypass CLA checks. Handle changes, withdrawal, correction and deletion requests under applicable law.

No custom CLA validation code or modified upstream Action is deployed. The privileged workflow never checks out or executes external PR code.
