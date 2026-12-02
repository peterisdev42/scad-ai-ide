# CI 与官网专项维护报告

执行日期为 2026-12-02（北京时间）。工作范围为 SCAD AI IDE 的 Library Manager CI 和官网 Workbench。

## Git 基线与既有状态

| 项目 | 记录 |
| --- | --- |
| 执行前工作分支 | `codex/openscad-fork-retirement`，`01a56f4491fd6b295a8298b0518beee907f12b5f`，工作树干净 |
| 实际远端 main 基线 | `bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3` |
| 专项分支 | `codex/ci-website-maintenance` |
| TASK-01 提交 | `55636432839c5382307358826c12a12e3a9cea39` |
| 既有技术验收 | `TECHNICAL_ACCEPTANCE_PASS` |
| 既有子模块清理 | `SUBMODULE_CLEANUP_PASS` |
| 市场发行 | `PENDING_PUBLISHER_CONFIGURATION` |

Git 树仅含 `sources/openscad-LSP` 子模块，固定于 `4dad3079fb66dd17da2ef6d80ef46289e9f2d62d`。本次未执行正式插件发布或重复运行全量技术验收。

## TASK-01 · Library Manager CI

Windows 原生门禁使用了含 Unicode 路径缺陷的公开 RC1 工件，导致中文工作目录、include、STL 写入和 CAD 进程检查失败。Library Manager 是现行 Runtime Lock 的唯一消费者。官网通过 Ubuntu 包生成 3MF。候选 Lock 属于历史验收证据，旧版 Customizer 固定工件和 Windows 路径对照仍用于兼容性检查。

唯一修改是 `.github/runtime-cli-lock.json`。新锁固定公开 Snapshot `openscad-2026.11.30`，Release ID `464265027`，OpenSCAD 上游 `edbc49b3e4ada43b4cb7762b43e233d30cf870c2`，Builder `5e180b3e10ed2abe2138f5d86a79d45cc5974132`。现有工作流继续交叉校验发布方校验文件、归档 SHA256、包内构建来源和二进制 SHA256，并执行版本探针。[公开发行](https://github.com/peterisdev42/openscad-cli-builder/releases/tag/openscad-2026.11.30) · [Builder 发行运行](https://github.com/peterisdev42/openscad-cli-builder/actions/runs/46570831978) · [原始 RC1 失败](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46619847041)

| 目标 / Asset ID | 归档 SHA256 | 二进制 SHA256 | 可执行入口 / 二进制 / ABI |
| --- | --- | --- | --- |
| macOS arm64 / `815695881` | `c39df874d2518eb095c19eebd4952d4e09daaad32d3961ef890e62548a89b19b` | `373537e899c3b057305a817f79fb6bc6273002c7ebbb33ce5faceabb4f618047` | `bin/openscad` / `OpenSCAD.app/Contents/MacOS/OpenSCAD` / Mach-O arm64 |
| macOS x64 / `815695882` | `2901afa5e71baf6b884b0c44852cb4598d7422a95b09ea33bdc7e085d48ef644` | `bb56e77e6f784af8763c1ffe216bc2fc7e1bd8af5e52c0ab404f60bb0b8bafa6` | `bin/openscad` / `OpenSCAD.app/Contents/MacOS/OpenSCAD` / Mach-O x86_64 |
| Linux x64 / `815695910` | `bd61f01ec965e256848e994ee73f981937e9807ebdabeca9d89cd62416c913c5` | `c470ecdbd6cc79ea4791413377ab1d09026dd80b160d68eb448edc676a62697d` | `bin/openscad` / `bin/openscad-bin` / ELF x86_64，glibc 2.35 |
| Windows x64 / `815695884` | `1e238bb2dee6cbb01a2a01e01558da5c4ee07c1720da297318ad54e25968f7f6` | `e777d371edda60c2b8115c2445600b01f38ab9718836e8414fd75374696e64bd` | `bin/openscad.exe` / `bin/openscad.exe` / PE32+ x86-64，MSVC 14.44.35112 |

四份归档均从公开下载地址获取。现场计算的归档校验值与 GitHub Release API 提供的 digest 和发行方的 `.sha256` 一致。二进制校验值来自解压后的每份工件。ABI 经文件头和包内 `build-info.json` 核对。两个 macOS 目标本地实测、Linux 与 Windows 的发行运行日志均显示 `OpenSCAD version 2026.11.30`。

本地 macOS ARM64 的类型检查、lint 和测试编译均通过。Library 27 通过并按原配置跳过 Fast Preview 与在线 BOSL2 共 2 项，CAD 1/1，Customizer 一致性 42/42、原生导入 10/10。[Library Manager 三平台运行](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46805500058)

| GitHub Actions 作业 | 终态 | 原生验证 |
| --- | --- | --- |
| `macos-latest` | PASS | Library 27 通过、2 项按原配置跳过。CAD 1/1。Customizer 42/42、导入 10/10。 |
| `ubuntu-latest` | PASS | Library 27 通过、2 项按原配置跳过。CAD 1/1。Customizer 42/42、导入 10/10。 |
| `windows-2025` | PASS | Unicode 57/57。Library 27 通过、2 项按原配置跳过。CAD 1/1。Customizer 42/42、导入 10/10。 |

三平台的安装步骤均通过来源、哈希与版本探针。Windows 兼容性对照继续使用 `2026.11.23`；门禁用的是当前锁定的 `2026.11.30`。

## TASK-02 · 官网 Workbench 刷新滚动

原版在 Linux Chromium 再现了同一个轨迹。无 URL fragment、父页面焦点为 `BODY` 时，刷新在 2896.6 ms 从顶部跳到 81 px，并在 3515.1 ms 回到顶部。刷新前浏览器记录的位置为 0，`history.scrollRestoration` 为 `auto`。Chromium 跟踪捕获到 `ScrollAnchor::RestoreAnchor` 选择首页的 `.hero-copy`。带采样的运行扰动了时序，跟踪运行没有触发用户可见的滚动断言，因此用原版运行确认复现，用跟踪确认浏览器的还原路径。初次采样检查了 iframe 位置、字体与布局、焦点事件和 JS 滚动调用。父页面标题区和 iframe 的版式保持稳定，记录到的父页面字体变化是导航栏横向调整。[原版复现](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46806174255) · [布局与焦点采样](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46805702528) · [Chromium 原生锚点跟踪](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46806168944) · [Chromium 滚动锚点恢复实现](https://chromium.googlesource.com/chromium/src/+/af3159f6b882f925733a6dae791cd2f075937e80/third_party/blink/renderer/core/layout/scroll_anchor.cc#731)

`site/styles.css` 在首页根滚动容器设置 `overflow-anchor: none`。Chromium 在该容器关闭滚动锚定时跳过 DOM 锚点恢复，回退到已保存的数值滚动位置。选中 URL fragment 和用户主动滚动仍由浏览器处理。Workbench 的 iframe、inert、焦点保护及 Preview 不使用这份首页样式。`site/website.browser.test.mjs` 增加回归，验证用户主动滚动后刷新会回到原位置。`site/demo/browser.test.mjs` 保留首次访问、刷新的完整滚动轨迹和焦点断言。[Chromium 还原数值位置的实现](https://chromium.googlesource.com/chromium/src/+/4471a6ca25b563f9259f9b9d423e7ed3541566a8/third_party/blink/renderer/core/paint/paint_layer_scrollable_area.cc) · [Chromium 检查滚动容器锚定设置的实现](https://chromium.googlesource.com/chromium/src/third_party/+/75d337208257a84e4e2fafff284af52179174fc1/blink/renderer/core/paint/paint_layer_scrollable_area.cc)

本地 macOS ARM64 构建了真实 Workbench、3MF、社交卡与优化 Pages 产物。官网静态及产物测试 17/17，共享 3MF 外观 3/3，两个现有 Playwright 套件均通过。真实 Demo 覆盖首次访问、顶部刷新、被动焦点、主动滚动、Source/Preview 切换、实际画布与移动端。营销页测试覆盖滚动后刷新、锚点、响应式布局与主题；额外用直接鼠标输入验证了从滚动后的位置进入 fragment、后退恢复原位置、前进恢复 fragment。定位器点击会干预测试的历史滚动位置，历史对照使用直接鼠标输入。

首次修复验证的新增刷新断言已通过。随后，同一个测试页面保留的非零滚动位置影响了移动端 `#comparison` 对齐检查，导致该运行在 Workbench 步骤前结束。将新增刷新检查放到独立页面后，原有锚点用例通过。该轮 Workbench 仍观测到 `169 → 0 px`，说明只排除 `.hero-copy` 会改变浏览器的恢复目标，跳动仍可发生。因此最终将规则放在首页滚动容器。使用带 lease 的推送更新了维护分支的官网修复提交，两项修复仍各自是一个提交。最终官网修复为 `b16f07165480f49eaacb798f63834ce8677c56ad`。[首次修复验证](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46817589073) · [单一锚点排除复验](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46818027193)

## 最终 CI 与部署状态

| 项目 | 实际终态 | 运行记录 |
| --- | --- | --- |
| Library Manager，最终代码提交 | PASS，macOS、Linux 和 Windows 全部成功 | [46818578239](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46818578239) |
| Validate product website，最终代码提交 | PASS，静态检查、优化产物、响应式官网和真实 Workbench 测试通过 | [46818579990](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46818579990) |
| Validate product website，维护前基线 | FAIL，顶部刷新短暂滚动 | [46619847081](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46619847081) |
| Deploy product website，维护前基线 | FAIL，部署前的顶部刷新测试失败 | [46619847475](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46619847475) |
| Deploy product website，修复后 | `PENDING_MAIN_MERGE`，`github-pages` 环境仅允许 `main` 部署 | 合入后由现有 Pages 工作流触发 |

Linux Chromium 的最终 Workbench 检查覆盖了首次访问、顶部刷新无瞬时滚动、被动焦点、用户交互、实际 Preview 和同一个源文件的重开。自动由分支推送触发的 Agent capability parity 也已成功，未额外触发 Agent 场景复验。[Agent capability parity](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46818578281)

## 变更清单与合入条件

| 文件 | 用途 |
| --- | --- |
| `.github/runtime-cli-lock.json` | 四个现有目标切换至已校验的固定公开 Snapshot。 |
| `site/styles.css` | 首页使用浏览器保存的数值偏移完成滚动恢复。 |
| `site/website.browser.test.mjs` | 增加用户主动滚动后刷新的位置恢复断言。 |
| `CI-Website-Maintenance-Report.md` | 记录修复、验证与部署状态。 |

专项范围内的合入检查已通过。已验证的代码提交为 `b16f07165480f49eaacb798f63834ce8677c56ad`。报告作为独立提交随 `codex/ci-website-maintenance` 推送。远端 `main` 仍为基线，合入由维护者执行。诊断分支已清理，运行日志保留。未发现本次修改影响已验收核心功能的回归。

尚待执行的是合入后的正式 Pages 部署。市场发行仍为 `PENDING_PUBLISHER_CONFIGURATION`。

专项状态为 `CI_WEBSITE_MAINTENANCE_PASS`。
