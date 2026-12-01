# SCAD AI IDE 子模块清理报告

验收日期为 2026-12-01（北京时间）。实现提交为 `ba9891eaa48e2c8fe1471eb9052d16f291e366b1`，位于本地分支 `codex/submodule-cleanup`。执行 `git fetch origin` 后确认远端 `main`、原本地 `HEAD` 与 SPEC 基线均为 `bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37`。原工作树的 porcelain 状态为空。报告单独提交，四份诊断包均绑定到上述实现提交。

```text
结果: SUBMODULE_CLEANUP_PASS
范围: SUB-00 至 SUB-06，A01 至 A09
发布: 仅离线草案及本地诊断 VSIX
```

## Git 与本地工作保护

| 路径 | 原固定 SHA | 清理结果 |
| --- | --- | --- |
| `sources/openscad` | `bcf45a22caa954ca56ca287994cb6dbc368c67b2` | 已移除 |
| `sources/vscode-openscad-preview` | `5429e7ef2e499e77a2fb8613e781e859326abf90` | 已移除 |
| `sources/openscad-LSP` | `4dad3079fb66dd17da2ef6d80ef46289e9f2d62d` | 唯一 gitlink，URL 为 `https://github.com/peterisdev42/openscad-LSP.git` |

两个待移除模块及 OpenSCAD 的六个递归 checkout 已逐个检查 HEAD、本地分支、未提交、未跟踪及 Git 忽略文件。八个工作树均干净。Clipper2 的固定 HEAD `c7f820f6a03fa91f189b866d27bf40dfe47abaa6` 未出现在本地远端跟踪引用的可达范围，按独有提交保护。其他七个 HEAD 和本地分支均可从各自的本地远端跟踪引用到达。

三个主项目以外的 [QA 归档](/Users/q/Documents/Code/scad-v0.1.0-qa/submodule-cleanup-20261201) 中有八份 `--all HEAD` bundle、引用清单、工作树和索引 diff、状态记录及镜像恢复仓库。逐份执行 `git bundle verify`、镜像恢复、固定提交对象检查及 `git fsck --no-reflogs`。Clipper2 另有独立 [恢复工作树](/Users/q/Documents/Code/scad-v0.1.0-qa/submodule-cleanup-20261201/sources/openscad/submodules/Clipper2/worktree)，已从备份检出该提交并验证工作树干净。

先在独立 clone 完成许可证、同步、构建与文档迁移，再执行无强制选项的 `git submodule deinit` 和 `git rm`。候选提交验证通过后，原工作目录停用两个已备份子模块并检出清理分支。本地 submodule 配置只剩 LSP。两个旧对象库仍在 `.git/modules/sources/`，可用于本地恢复。

## 改动清单

| 范围 | 文件及行为 |
| --- | --- |
| Git 与 VSIX 文件规则 | `.gitmodules`、`sources/*` 两项旧 gitlink、`.gitattributes`、`.vscodeignore`。保留 LSP 原 SHA/URL，固定两份许可的 checkout 字节，排除本报告。 |
| 许可 | `resources/legal/openscad/COPYING`、`resources/legal/vscode-openscad-preview/LICENSE.md`、`resources/legal/source-provenance.json`、`scripts/prepare-licenses.cjs`。包内保留既有 `licenses/` 路径、LSP 许可和 npm notices。 |
| Preview 同步 | `scripts/preview-sync.mjs` 及 `scripts/preview-sync/{config,engine,engine.test}.mjs`。显式工作副本和根目录校验、审阅计划的工作副本校验、实际目标的格式配置查找。 |
| Release | `scripts/release/build/{assets,build,verify}.mjs`、`scripts/release/prepublish.mjs`、`scripts/release/test/build.test.mjs`。从冻结树和冻结配置选择三模块或单 LSP 布局。新包验证迁移许可、LSP 许可及 npm notices，历史包保留原资产验证契约。 |
| 开发与 CI | `scripts/{build-lsp,prepare-lsp}.cjs`，`.github/workflows/{agent-parity,lsp-native}.yml`。前置指引明确初始化 LSP，Agent parity 加入同步测试，LSP 原生 CI 增加 Git 模块配置触发。 |
| 指南 | `README.md`、`CONTRIBUTING.md`、`docs/{development-caches,preview-integration,release-system}.md`、`scripts/preview-sync/README.md`、`site/index.html` 和 Customizer Skill 的参考语法。 |

`git diff --check bfc67c0 ba9891e` 返回 0。实现提交变更 30 个文件，完整 `git diff --stat` 和引用审计见验收日志。Preview 产品源码、同步基线、固定 OpenSCAD CI 与 Customizer 参考 fixture 逐字节相同。Runtime、Library、CLI 哈希和锁、根 GPLv3 许可、CLA、依赖锁、LSP 发布目标以及安全与 Customizer 修复沿用基线。

## 许可与同步

| 许可 | Git blob | SHA-256 |
| --- | --- | --- |
| OpenSCAD `COPYING` | `627c964a841a48896bf9c779e7b051dd3cbfd2d7` | `1805a29c3bccbc0428ce0048a1dfdeb9b1867677410e99c89c3c30932ae8c7d5` |
| Preview `LICENSE.md` | `750fa2fa4858c5fb0411216540b3a26bfaf4cbd2` | `2821448a5414ece4451669e8660102ed1827e3f0e4fde01d6556735cf83a678b` |

两份许可均从原固定 Git 对象提取。OpenSCAD 上游为 `openscad/openscad`，IDE 的公开 Runtime 提供方分开提供 OpenSCAD CLI 及相应源码和归属。IDE VSIX 继续携带 OpenSCAD 许可。Preview 的作者版权及 MIT 许可来自 `thijsdaniels/vscode-openscad-preview`，IDE 树包含实际改编源码和资源。核对 IDE 导入提交 `a6afa03bd09503a87106fca44bb31a30d1fcf9ab`、Preview 可达历史中的许可引入提交 `bc7dda9323f91ff076f6ac2e11aca4bae4571488`、版权与第三方声明及映射树。打印平台 STL 在 IDE 导入提交和冻结 Preview 树中的 Git blob 相同，均为 `e2124d3cea6c986f261b5431a8f23071313d67f1`。历史记录中的工作树 HEAD `4bbb851853bbf1780a568b70e06824a365c7dbe2` 无法在当前对象库读取，Preview 远端按 SHA 获取返回 `not our ref`。来源清单记录此历史 HEAD，同时把实际可核验的固定许可证来源指向 `5429e7e`。现有 npm notices 与 saxes 兜底沿用。 [来源清单](resources/legal/source-provenance.json)

```sh
git clone https://github.com/peterisdev42/vscode-openscad-preview.git ../vscode-openscad-preview
export PREVIEW_SYNC_PREVIEW_ROOT=../vscode-openscad-preview
npm run preview:sync -- status
npm run preview:sync -- to-ide
npm run preview:sync -- to-preview
```

`apply`、`ack-host`、旧基线保护、双基线、冲突与回滚语义沿用。切换工作副本或沿用迁移前计划时重新生成计划。共享 `.preview-sync` 树为 `0f6cdf58825979dfedd01c7e48613c96e4aff16d`，包含 88 个 tracked 文件，迁移前后内容相同。`state.json` SHA-256 为 `1413e3508758c456f9afeb2078fc9cfe1c87d8845bc644503f7a5225b72e3a1d`。

## 定向验收

| 编号 | 结果 | 命令、退出码和关键证据 |
| --- | --- | --- |
| A01 | PASS | `git ls-tree -r HEAD`、`git config -f .gitmodules --list`、`git submodule status --recursive` 均为 0。候选和实际清理分支均只剩原 LSP。 |
| A02 | PASS | `git clone --no-local --no-recurse-submodules --branch codex/submodule-cleanup` 及 `git submodule update --init -- sources/openscad-LSP` 均为 0。使用 LSP 原始远端，初始化后核对 gitlink。开发与打包期间未设置 Preview 根，两个旧目录及初始 `node_modules/`、`dist/`、`server/`、`licenses/` 均不存在。 |
| A03 | PASS | `npm ci --no-audit --no-fund`、`npm run check:agents`、`check-types`、`lint`、`compile`、`prepare:lsp`、`build:lsp`、`package`、`npm test` 均为 0。全量 npm 测试合计 455 通过、3 个既有条件跳过、0 失败。跳过的是未配置 Runtime 的 Library 集成、实验 Fast Preview 和在线 BOSL2。 |
| A04 | PASS | `git hash-object`、`shasum -a 256` 与 `diff -qr` 均为 0，64 份生成许可与原工作区文件逐字节一致。隔离夹具运行 `node scripts/prepare-licenses.cjs`，缺失与损坏各返回 1 并指出对应文件。四个新包均核对迁移许可、归属清单、LSP 许可及 npm notices。 |
| A05 | PASS | `npm run test:preview-sync` 返回 0，21 通过、0 跳过。未配置根时的 `status` 和错误路径下的 `to-preview` 各返回 1，源码和共享基线无写入。固定 Preview 副本上的 `status`、`to-ide`、`to-preview` 均返回 0，计划只做审阅，外部副本状态为空且前后一致。真实同步 round-trip 在临时双工作副本执行。 |
| A06 | PASS | `npm run test:release` 返回 0，26 通过、0 跳过。覆盖历史三模块、新布局仅 LSP、冻结父提交和 gitlink、本地来源回退、缺失 LSP、未知布局、错误 URL、不具备冻结对象，以及特殊 VSIX 路径和许可证完整性。最初沙箱禁止测试回环监听，允许回环后的单次复验通过。 |
| A07 | PASS | `release:version:plan --offline … --publisher scad-acceptance-fixture --channel preview --change fix --commit ba9891e…` 返回 0。`release:build --allow-unreserved` 实构建和验包四目标并写出完整清单，因 ARM64 宿主 IPC 路径过长返回 5。在较短隔离路径执行 `release:verify --vscode-executable … --smoke-out …` 返回 0 并复核原四包及 ARM64 激活。同一套原始 VSIX 满足本次打包验收，初次失败值保留在原始清单中。 |
| A08 | PASS | ARM64 新包在 VS Code 1.148.0 实际安装和激活，版本探测、LSP stdio 的诊断生命周期均通过。独立宿主对归档 SHA-256 已核验的实际 Runtime 2026.11.30 执行 Preview，WebGPU 首帧完成，导出有效 12 三角形 STL，源码保持相同。ARM64 两个 smoke 命令均为 0。新 darwin-x64 VSIX 在 Rosetta 下的 VS Code 1.140.0 安装、激活及提取的实际 LSP stdio 诊断均返回 0。 Linux/Windows 新包执行真实编译和静态资源校验，原生安装、激活与 CLI 兼容性沿用相同 LSP 固定版本的既有证据。 |
| A09 | PASS | `git grep` 检查字面路径和分段构造，覆盖 package、esbuild/TS、VS Code 调试配置、workflow、Release、站点、测试及开发指引。工作流 YAML 解析和 `git diff --check` 均为 0。旧路径剩余引用为历史导入和历史 Release 布局。`resources/openscad.svg` 是跟踪的产品图标。现行构建仅用 LSP，固定 Customizer CI 仍从官方上游单独 checkout。 |

四目标计划摘要为 `7426429833ed3d58b91fe36adf9935d1c602f4bd97be3e2cb547d02fe83756a4`。静态验包覆盖版本与目标、LSP 二进制 ABI 和哈希、原始许可证、notices、Agent contract、workers 与 WASM。

| 目标 | 诊断 VSIX SHA-256 |
| --- | --- |
| darwin-arm64 | `894c6b59097a00b4e47bbc53278046c951eac340c3cc8644afe4321525d48e3b` |
| darwin-x64 | `465da5760869d79102c7069cc6e649a8fac17ac835bfa00c8cedfc37d8da25de` |
| linux-x64 | `3a19840914e5e7a2fe3f45464f0d017787e2b81904c1f49098d92a1740f47baf` |
| win32-x64 | `de3771907992da38b7078ed3cf15455d2952d2b6851dd88f35b789911a63c348` |

本轮直接复用 Linux 与 Windows 已有原生安装/激活、CLI 和路径证据。候选产品源码、LSP gitlink、固定 Customizer 参考、Runtime 选择及执行路径保持基线一致，四个新包已各自完成静态资源检查。 [Linux 原生 CI](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46386188484) · [Windows 原生 VSIX 生命周期](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46386758260) · [公开 Windows Runtime 专项](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46573369698) · [Customizer Windows 定向验收](https://github.com/peterisdev42/scad-ai-ide/actions/runs/46588920589)

[验收日志与新 VSIX 归档](/Users/q/Documents/Code/scad-v0.1.0-qa/submodule-cleanup-20261201/evidence)

## v0.1.0 交付状态

历史 `TECHNICAL_ACCEPTANCE_PASS` 和 G1、G2、G3 关闭结论继续有效，延期事项与 `PENDING_PUBLISHER_CONFIGURATION` 沿用原记录。本次产物为隔离诊断 VSIX。GitHub 远端、两个市场、openscad-cli-builder、scad-registry 及各独立上游仓库均未写入。 [原 Final Acceptance 报告](/private/tmp/scad-consolidate.etCHEg3K/Final-Acceptance-Report.md)
