# SPEC — OpenSCAD Fork 彻底退役与依赖迁移

| 项目 | 定义 |
| --- | --- |
| SPEC ID | SCAD-FORK-RETIREMENT-001 |
| 版本 | 2.0（替代 v1.0） |
| 日期 | 2026-12-02 |
| 主实施仓库 | `peterisdev42/scad-ai-ide` |
| 关联审查仓库 | `peterisdev42/openscad-cli-builder`、`peterisdev42/scad-registry`、`peterisdev42/WeMatrix`、`peterisdev42/openscad-LSP`、`peterisdev42/vscode-openscad-preview` |
| 退役对象 | `https://github.com/peterisdev42/openscad`（下称 Fork） |
| 替代来源 | `https://github.com/openscad/openscad`（下称 Upstream） |
| 验收环境 | macOS 本地；不新增 Linux CI，不要求远程 CI 作为本 SPEC 的验收门槛 |
| 交付目标 | `FORK_RETIREMENT_READY`：证明 Fork 可以删除；实际删除须单独获得用户授权 |

## 1. 最新代码基线与差量决策

2026-12-02 使用 GitHub 连接器重新列举账号仓库、读取默认分支提交和关键冻结文件。仍有 7 个仓库；IDE 和 CLI Builder 的 main 与 v1.0 基线相同，本次新增的是实际清理报告、历史冻结树、许可证 blob、活跃分支和最新上游差异的核验。不得误认为已有新的产品代码提交。

| 仓库 | 默认分支 | 审查 SHA |
| --- | --- | --- |
| scad-ai-ide | main | `bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3` |
| openscad-cli-builder | main | `b0e7474bb3ab5938ae6abe79e169fb3fb58e4ac3` |
| openscad | master | `77a103b912c69e86f6b1217bd68500d2926ed1b2` |
| openscad-LSP | master | `0955859bcbbbb77eca0f9f4f1e6ef09dc0e3410a` |
| vscode-openscad-preview | main | `5429e7ef2e499e77a2fb8613e781e859326abf90` |
| scad-registry | main | `d6bab4f01d071479fb9b838e65ee9deb9f928dd3` |
| WeMatrix | main | `44787fc0b40fb3a1cf05a8c1bb30f5f5ea062f58` |

### 1.1 已完成事项（不重复开发）

IDE 的 [Submodule-Cleanup-Report.md](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/Submodule-Cleanup-Report.md) 声明 `SUBMODULE_CLEANUP_PASS`，实现提交为 `ba9891eaa48e2c8fe1471eb9052d16f291e366b1`，报告提交为当前 main。报告称：A01–A09 均通过，npm 全量 455 pass / 3 既有条件 skip / 0 fail，Preview sync 21 pass，release 测试 26 pass；四目标诊断 VSIX 已构建并验证。初次 ARM64 smoke 因 IPC 路径过长失败，短路径复验通过；Linux/Windows 的原生运行证据沿用既有验收，不是本次重新原生运行。这些是仓库报告中的历史结果，本次未亲自执行。

| 已完成事项 | 本 SPEC 处理 |
| --- | --- |
| OpenSCAD、Preview 子模块移除 | 只做不变量验证，不重新移除 |
| LSP 固定 gitlink `4dad3079fb66dd17da2ef6d80ef46289e9f2d62d` | 原样保留 |
| COPYING、Preview LICENSE 纳入 IDE tracked resources | 原字节保留，不重新设计许可证收集 |
| 独立 Preview 工作副本及双向同步 | 原样保留，不再做同步迁移 |
| CLI Builder 已切换官方源 | 原则上只读检查，不再次迁移 |
| 当前发布构建与历史三模块兼容 | 保留冻结校验，只修正历史 OpenSCAD 的实际远端选择 |
| 已有 8 份子模块及递归 checkout bundle | 先审计、复用有效备份；不能把它们当作完整 Fork 远端备份 |

既有 QA 归档路径（报告记载，实际存在性待本地验证）：`/Users/q/Documents/Code/scad-v0.1.0-qa/submodule-cleanup-20261201`。报告记录 Clipper2 固定提交 `c7f820f6a03fa91f189b866d27bf40dfe47abaa6` 当时不在本地远端跟踪 refs 的可达范围，已经独立保护和恢复。不得删除 QA 归档、`.git/modules/sources/` 或清理这份独有对象。此风险属于嵌套组件，不等于 OpenSCAD Fork 拥有独有提交；如历史构建确需递归 checkout，另行核对来源。Preview 报告中的旧工作树 HEAD `4bbb851853bbf1780a568b70e06824a365c7dbe2` 曾无法 fetch，不得改写为另一个提交；实际许可证冻结来源 `5429e7e` 保持不变。

### 1.2 已核实的当前依赖与剩余缺口

- IDE 当前 `.gitmodules` blob `1f6ea578854da941d8c9dd079c35ef095e9de184` 和完整 Git Tree 都只有 LSP；旧 OpenSCAD 和 Preview 不存在 gitlink。
- CLI Builder 当前 `.gitmodules` 官方 URL，gitlink `d7a210ed01e5db9f09a8164894b0d0b07d7f2c67`。IDE Customizer 固定上游测试也使用官方仓库；CLI Builder 上游发现使用 `UPSTREAM = "openscad/openscad"`。
- `scripts/release/build/build.mjs` blob `da308eea014cdc06764d99c16a90db6d86a4d4f8`：`frozenSubmodules()` 校验单 LSP / 历史三模块布局；`initializeStage()` 仅对有效本地 checkout 写 override，否则按冻结 `.gitmodules` 的旧 URL 初始化。因此冷启动历史构建仍依赖退役 Fork；它必须迁移而不能通过旧对象缓存绕过。
- 真实历史代表提交 `bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37` 已重新核对，恰有 `sources/openscad` → `bcf45a22caa954ca56ca287994cb6dbc368c67b2`、LSP → `4dad3079fb66dd17da2ef6d80ef46289e9f2d62d`、Preview → `5429e7ef2e499e77a2fb8613e781e859326abf90`。冻结 `.gitmodules` blob `c270fa9c6126f4197ddedf9e816d01e7797a7923`。旧 `scripts/prepare-licenses.cjs` 确实从三个模块目录读取许可，因此不能简单跳过旧 OpenSCAD 初始化。
- `resources/legal/source-provenance.json` 仍记录 Fork 为历史 repository；已分别通过 GitHub API 读取官方上游 `bcf45a2:COPYING` 与 IDE 当前 tracked COPYING，两者 Git blob 均为 `627c964a841a48896bf9c779e7b051dd3cbfd2d7`。尚需本地独立 fetch 与 SHA-256 验证。
- OpenSCAD Fork 的 master 最新对比：领先 0、落后 31（上次为 24）。分支接口返回 95 项；不能据此断言所有 ref 都无独有对象。IDE/Fork Release API 返回空；Tag API 受限未成功读取，必须在本地用 Git 完成。
- IDE 远端另有 `codex/cla-security-privacy`（`372fc70655e62761babf68ad4ceccd8ff33835a8`，仅 LSP）与 `cla-signatures`（`e12a534adc1e65b67fc88ac3b17ba874b5dbb0fd`，无 gitlink）。后者为签名数据分支，不是产品构建目标；不得修改其历史。前者须检查实际引用与未来合并回归，不得替用户合并 CLA 或修改法律文本。

### 1.3 实施优先级

P0：历史构建实际 URL 迁移、全部必需历史对象的官方可获取性、无 Fork 网络验收。P1：溯源字段澄清、完整远端 refs/资产备份、跨仓库引用审计。P2：最小文档更新及证据汇总。当前仍为 `FORK_RETIREMENT_BLOCKED`（尚未运行本专项验收），不能以已有 `SUBMODULE_CLEANUP_PASS` 替代本 SPEC 的删除门槛。

## 2. 目标、非目标和约束

### 2.1 必须实现

1. 当前和明确支持的历史 IDE 源码提交均不再需要访问 Fork 的网络地址即可初始化 OpenSCAD 相关依赖。
2. 保持历史源码、gitlink、固定 SHA、许可证内容和已发布资产的身份不变；不得重写已有 Git 历史或 Tag。
3. 保持现有发布系统的冻结提交、安全 URL 校验、构建与验收逻辑；替换下载来源而不是替换历史源版本。
4. 建立可审计的 Fork 引用分类、Git ref 差异与对象可达性报告，保存独有成果及必要历史对象。
5. 提供单命令、无人值守、失败关闭（fail-closed）的 macOS 验收；证据不足时禁止宣称退役通过。
6. 最终由用户决定是否删除 Fork；实现者、Agent 和验收脚本均不得自动删除、归档或更改其可见性。

### 2.2 不属于本次范围

- 不删除或替换 `openscad-LSP`、`vscode-openscad-preview`，不移除 Preview 双向同步机制。
- 不重新引入 IDE OpenSCAD 子模块，不把 OpenSCAD 二进制纳入 IDE VSIX。
- 不调整 CLI Builder 发布命名、Channel、调度、历史 Release 或 Windows 兼容补丁。
- 不改变 Runtime/Registry API、CLA、许可证本身、产品功能与用户配置。
- 不重复执行已通过的子模块迁移验收；不因退役而重跑完整跨平台发布验收、发布 Marketplace 或上传真实 Release；本 SPEC 是依赖退役专项，原有平台发布门槛继续有效。
- 不创建 Linux CI 或强制新增 GitHub Actions 工作流；可复用既有测试。

## 3. 依赖资产盘点（实施阶段 A）

### A1. 建立可复现清单

对当前 7 个仓库重新获取默认分支、HEAD、远端、分支、Tag、Release 及可见 PR/Issue。若发现仓库数量变化，以实际结果为准，记录变化原因。其他项目原则上只读；只有查出实际阻断引用时才修改相应仓库，并单独记录差异。

从干净 clone 对所有默认分支的 Git 跟踪文件进行内容扫描（含隐藏目录、配置、锁文件、脚本、工作流、文档、生成配置源、嵌套 `.gitmodules`），不依赖 GitHub code search。使用 `git grep`/等效二进制安全扫描并检查退出状态；不得将扫描失败视为零匹配。检查大小写、HTTPS、SSH、`git@github.com`、`api.github.com/repos`、`raw.githubusercontent.com`、`codeload.github.com`、`.git` 后缀及由 owner/repo 拼接形成的地址。仓库名须精确匹配，不能把 `openscad-LSP` 或 `openscad-cli-builder` 当作退役 Fork。

覆盖 IDE 发布系统、构建/测试入口、Release 锁、源码溯源、文档及 CI；覆盖 CLI Builder 上游发现与解析、checkout、打包脚本、Release 元数据和外部验证工作流。扫描所有相关历史分支、Tag、已发布/保留的冻结发布计划与发布状态中引用的 sourceCommit；本地未推送分支、计划和工作副本若无法访问，列为未审查项，删除门槛保持阻塞，直到所有者确认处理。

### A2. 逐条分类，不做全局替换

| 类别 | 处理 |
| --- | --- |
| `ACTIVE_NETWORK` | 任何可触发 Fork 网络访问的活动代码或配置：必须迁移 |
| `LEGACY_NETWORK` | 历史提交构建、旧 gitlink 远程初始化：必须提供兼容重定向或显式阻断 |
| `PROVENANCE` | 真实历史来源、提交、哈希：保留原事实，补充可获取来源 |
| `HISTORICAL_TEXT` | 已归档报告、历史记录：原样保留，允许说明退役状态 |
| `TEST_FIXTURE` | 用于拒绝非法 URL、验证旧布局的测试数据：允许保留，不能触发网络 |
| `UNRESOLVED` | 尚不能确定是否运行时引用：阻断验收 |

每个匹配输出 repo、ref、path、line（可定位时）、原始引用、类别、是否会网络访问、迁移方案及验证证据。禁止无理由的全路径忽略规则。历史 Git 对象中的旧地址允许存在，但所有支持的恢复/构建入口均不得访问已退役 Fork。历史提交直接运行原生 `git clone --recurse-submodules` 仍会读取历史 URL；不得声称它天然可用。文档须提供受支持的历史重建入口（现有 release builder 或经验证的逐路径初始化方式），说明不重写历史的限制；若外部消费者依赖原始 URL，则 G6 必须处理，不能靠全局重写掩盖。

### A3. 检查 Fork 是否存在独有资产

- 使用 Git 获取 Fork 的完整可见 `refs/heads/*`、`refs/tags/*`，包括 annotated tag 的指向对象；同时获取 Upstream 对应 refs。保存 ref 名称、对象 SHA、peeled SHA 与枚举完整性。API 分页必须完整；优先使用 `git ls-remote`。
- 对每个 Fork 分支 tip、Tag 对象及 IDE/CLI Builder 相关历史 gitlink，分类为：Upstream 同名相同、Upstream 其他 ref 可达、Upstream 可达但 ref 名称独有、Fork 独有对象、未知。
- 在全新仅包含 Upstream 的仓库中验证提交对象类型和可达性。仅在 Fork/Upstream 共享对象网络中可用 API 查询、或已有本地对象命中，不足以通过。
- 对独有 ref、提交、Tag、Release 及必要 PR/Issue 内容输出清单。没有同名 ref 不等于独有代码；独有 annotated tag 元数据仍应保存。无法验证来源时不得忽略。
- 如存在历史 gitlink 只在 Fork 可达：必须将精确对象迁移到经用户认可的持久 Git 来源，或保留 Fork；不得改用相近 commit，也不得自动放弃已有承诺的历史版本构建。默认仅支持 Upstream；新增持久来源需要单独批准和显式 allowlist。

## 4. 发布系统迁移（实施阶段 B）

### B1. 冻结配置与实际下载来源分离

修改 `scripts/release/build/build.mjs` 及必要的独立 helper，建立显式、按路径与原始 URL 匹配的迁移规则：

| path | 允许的冻结历史 URL | 有效网络来源 |
| --- | --- | --- |
| `sources/openscad` | `https://github.com/peterisdev42/openscad.git` | `https://github.com/openscad/openscad.git` |
| `sources/openscad` | `https://github.com/openscad/openscad.git` | 原样使用（如经审查确有此冻结布局） |
| `sources/openscad-LSP` | `https://github.com/peterisdev42/openscad-LSP.git` | 原样使用 |
| `sources/vscode-openscad-preview` | `https://github.com/peterisdev42/vscode-openscad-preview.git` | 原样使用 |

必须满足：

- 保留当前单子模块与已支持历史三子模块布局校验；未知布局、额外/重复键、非预期 path/URL、协议和本地路径均拒绝。
- 从冻结 sourceCommit 读取 Git Tree 和 `.gitmodules`；不能使用当前工作区的 URL 猜测历史来源。
- 对 OpenSCAD 历史路径，在 `git submodule update` 前，在隔离 stage 的本地 Git 配置设置 `submodule.sources/openscad.url` 为有效来源；不得修改冻结 `.gitmodules`，不得写入全局 `insteadOf`，不得在 override 之后执行会恢复旧 URL 的 `git submodule sync`。
- 默认对历史 OpenSCAD 路径直接设置官方 URL，避免复用旧 Fork checkout；LSP 和 Preview 仍保留现有本地 checkout 优化。若确实保留 OpenSCAD 本地优化，必须先取得独立 Upstream 可达性证据，且冷启动路径强制官方远端。不要引入用户必须手工配置的全局 URL rewrite。
- 初始化后验证实际 HEAD 与冻结 gitlink 完全相等，验证实际 Git origin/有效 URL（允许已批准的本地优化）；失败明确报错、非零退出，无旧 Fork fallback。
- 控制子模块嵌套行为；若历史构建入口确实需要递归初始化，审查嵌套 `.gitmodules` 及 URL 并同样避免旧 Fork。
- 对 `GIT_CONFIG_*`、global/system config、remote helper、`insteadOf`、环境代理等影响实际网络目标的因素，在验收沙箱内隔离或审计。禁止将 URL 校验放宽为任意 GitHub 地址。

优先在现有 `frozenSubmodules()` 的严格校验之后、`initializeStage()` 内的 stage-local URL 选择处实现；不必重构整个发布系统。建议新增小型可测试的纯函数（命名可调整）：`resolveFrozenSubmoduleSource(path, declaredUrl)`，返回 `{ path, declaredUrl, effectiveUrl, policyId }`。运行日志/证据中同时记录原始与有效来源及固定 commit，不记录凭据。

### B2. 历史版本兼容政策

从全部 Release/Tag、保留计划、发布分支及发布工具当前支持的历史布局推导历史候选，去重后按布局/冻结 gitlink/必要构建差异分类。不要因当前 Release 为空就删除兼容逻辑。

对所有被明确承诺支持的冻结版本验证全部 OpenSCAD gitlink 在 Upstream 可获取。必须实际运行本次已确认的历史代表 `bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37` 和当前候选提交的干净 stage 初始化；若发现其他受支持布局，再增加代表版本；每个不同 OpenSCAD gitlink 都必须独立进行获取及身份验证。若发现历史版本无法被现有代码构建，先记录原本已存在的失败，与 Fork 迁移失败区分；若其属于支持范围，仍为阻断项，不得自行降级为不支持。

发布脚本针对历史源码进行 hook overlay 的既有行为必须保持；不得重写源 commit 或给历史产物替换版本身份。对既有发布计划/产物/锁文件不做隐式更新。

## 5. 许可证与源码溯源迁移（实施阶段 C）

处理 `resources/legal/source-provenance.json`、`resources/legal/openscad/COPYING`、`scripts/release/build/assets.mjs`、release prepublish/verify 逻辑及相关测试。

必须保留原始历史事实：原 checkout 来源是 Fork、referenceCommit 为 `bcf45a22caa954ca56ca287994cb6dbc368c67b2`、sourcePath 为 `COPYING`。优先保留原 `repository` 语义，仅为 OpenSCAD 条目新增 `retrievalRepository: "https://github.com/openscad/openscad"`，文档明确历史来源与当前可获取来源的区别；不得把旧字段静默改义。检查 `scripts/prepare-licenses.cjs`、`scripts/release/build/{assets,verify}.mjs` 及 `scripts/release/prepublish.mjs` 的实际读取方式，仅在必要时修改，保证不因为新增字段引入运行时网络访问。已有冻结产物和旧 provenance 不改写。

对 Upstream 干净 clone 执行：

```sh
git cat-file -t bcf45a22caa954ca56ca287994cb6dbc368c67b2
git rev-parse bcf45a22caa954ca56ca287994cb6dbc368c67b2:COPYING
git show bcf45a22caa954ca56ca287994cb6dbc368c67b2:COPYING | shasum -a 256
```

预期：对象类型 `commit`；Git blob `627c964a841a48896bf9c779e7b051dd3cbfd2d7`；SHA-256 `1805a29c3bccbc0428ce0048a1dfdeb9b1867677410e99c89c3c30932ae8c7d5`。同时核对 IDE 跟踪的 COPYING 以及最终 VSIX 中 `licenses/openscad/COPYING` 字节哈希；不一致直接失败，不能修改预期值绕过。

Preview 的来源、哈希、许可证和 LSP Apache 许可证不得改变。CLI Builder 自身的 OpenSCAD 对应源码、补丁与分发声明继续维持原有语义。本 SPEC 不作额外法律结论。

## 6. 备份与删除防护（实施阶段 D）

先核对既有 QA 归档的 bundle、ref 清单及恢复记录；可以复用满足同一验收标准的资产，但原子模块 checkout 备份未证明当前远端完整。对当前 Fork 远端缺失覆盖的资产，在独立目录（不进入产品 Git 跟踪文件）创建完整镜像备份及 Git bundle，保存 ref 清单、哈希、重要元数据和必要 Release 资产。示例：

```sh
git clone --mirror https://github.com/peterisdev42/openscad.git openscad-fork.git
git -C openscad-fork.git fsck --full
git -C openscad-fork.git bundle create ../openscad-fork.bundle --all
git -C openscad-fork.git bundle verify ../openscad-fork.bundle
shasum -a 256 openscad-fork.bundle
```

示例须以实际工具版本与对象覆盖情况验证。另在全新目录从 bundle 恢复并比较所有已备份 refs、peeled SHA 和必要对象。Git bundle 不等于 GitHub 全量备份：单独记录 Issue、PR、Release、Wiki（若存在）、LFS 对象（若存在）及相关外部链接；不将 secrets、token、个人凭据写入报告。未公开或无法获取的数据须列明。

备份应存放在用户可长期访问的独立位置，由用户确认路径与可恢复性；临时目录不能视为持久备份。若没有持久备份或尚有未处理的独有资产，结果为 `FORK_RETIREMENT_BLOCKED`，不要自动删除任何仓库。删除前再次核对所有相关 HEAD 与 ref 快照，若变化需重跑受影响验收。

## 7. 自动化测试与无人值守验收（实施阶段 E）

### E1. 测试矩阵

| ID | 场景 | 通过条件 |
| --- | --- | --- |
| T01 | 当前 IDE Git Tree | 仅 LSP gitlink；LSP 固定提交及 URL 不变 |
| T02 | CLI Builder Git Tree / resolver | 官方 Upstream；上游发现、解析、checkout 均未回退到 Fork |
| T03 | 当前单子模块布局 | 冻结配置验证与 stage 初始化通过，不需要 OpenSCAD/Preview 子模块 |
| T04 | 历史三子模块布局 | 旧 OpenSCAD URL 精确映射至官方来源，原 gitlink 与冻结配置不变；LSP、Preview 原样初始化 |
| T05 | 历史官方 OpenSCAD URL（若受支持） | 直接使用官方来源，固定提交一致 |
| T06 | 非法 URL / owner / path / 协议 | 拒绝；不得执行网络 checkout |
| T07 | 重复键、额外键、缺失 LSP、未知布局 | 拒绝；不得降低原有安全校验 |
| T08 | 官方 commit 缺失或不可达 | 非零退出；不尝试 Fork、不替换 commit |
| T09 | stage 已有或本地缓存的旧 Fork | 冷启动仍从官方来源获取；不因缓存掩盖依赖 |
| T10 | Git 全局 URL 重写或恶意环境配置 | 验收环境隔离/拒绝；有效来源不得被改变 |
| T11 | 网络禁用目标 Fork | 当前构建及历史代表 stage 初始化通过；运行中无目标 Fork 访问尝试 |
| T12 | 许可证三方字节一致性 | 官方历史 blob、IDE 跟踪 COPYING、VSIX COPYING 哈希一致 |
| T13 | 溯源记录 | 保留历史来源、commit、blob、哈希；有效来源可验证；Preview/LSP 不变 |
| T14 | 所有相关冻结历史 gitlink | 在仅官方来源的全新 Git 环境可获取并验证 commit 类型、SHA、ref 可达性；例外须有明确授权 |
| T15 | IDE 发布构建回归 | 现有 `npm run test:release`（基线报告 26 通过）及新增用例通过，prepublish/verify、macOS 本机目标 VSIX 构建和验证通过，不上传 |
| T16 | IDE 常规构建回归 | 现有 `npm ci`、`npm run package`、`npm test`、相关 LSP 编译/测试通过；现有合法跳过与失败明确区分 |
| T17 | CLI Builder 回归 | 上游解析/发现及打包相关 Python 测试通过；只读 live discovery（不得 dispatch 构建）确认使用官方源 |
| T18 | 引用扫描 | 0 个未解决引用、0 个运行时 Fork 网络引用（备份与审查阶段除外）；所有保留匹配有可审计分类 |
| T19 | Fork ref 盘点及恢复 | 完整 refs 比对、独有资产处置、bundle 校验及独立恢复通过 |
| T20 | 脚本故障及报告 | 模拟缺少工具、网络错误、引用未分类、备份失败，均非零退出且输出 `FORK_RETIREMENT_BLOCKED` |
| T21 | 删除保护 | 测试脚本无仓库删除、归档、真实发布、dispatch 或远程写入操作 |
| T22 | 历史完整构建回归 | 必测 `bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37`；对其他承诺支持的历史布局选代表版本，使用现有本机目标发布构建入口，验证 VSIX 或等效原有产物门槛；任何新增回归阻断 |
| T23 | 既有 QA 归档只读验证 | 核对有效备份及 Clipper2 独立恢复记录；不得删除旧对象或覆盖备份；不可访问则 BLOCKED（除非有等效持久恢复证据） |
| T24 | CLA 分支保护 | CLA 功能分支和签名分支不被修改；审查未来合并方向不会重新引入目标 Fork 网络依赖；分支无法核对则 BLOCKED |

T05 不适用时必须附冻结布局清单证据。除此之外，核心退役门槛不得以 skip 代替 PASS。现有不相关平台测试可按原规则跳过，且不得宣称跨平台发布已通过。

### E2. 冷启动与禁止访问目标 Fork

- 盘点和备份阶段允许只读访问 Fork；迁移验收阶段禁止访问，二者在报告中分开记录。
- 建立隔离的临时目录、全新 IDE clone（待验收的精确 commit）、全新 stage、独立 Git 配置。不得共享 OpenSCAD 对象库、旧 submodule cache、alternates 或旧工作副本；禁止交互式认证提示。
- 使用可审计的 Git 调用拦截/网络策略拦截精确目标 repo 的所有地址变体，同时记录实际调用和拒绝事件；覆盖动态 URL、子进程、Git remote 配置和其他下载路径。可使用本地代理/网络审计与 Git trace 配合；仅检查字符串或仅屏蔽某一个 URL 不够。验证拦截机制自身能拒绝模拟目标访问，并允许官方仓库、LSP、Preview 等合法来源。不得记录敏感 header 或 token。
- 在受限环境执行当前发布 stage 初始化、历史代表版本 stage 初始化、实际 macOS 本机 VSIX 构建和测试。预期用于正常构建的旧 Fork 访问尝试数为 0；负向测试故意产生的拒绝应单独计数。
- 至少验证历史 OpenSCAD gitlink 实际由官方 remote 获取，而不是仅验证已经存在的对象；历史源 commit 与原 `.gitmodules` 内容哈希在初始化前后必须一致。
- CLI Builder 的 dry-run discovery 只读，禁止调用 dispatch、发布或改动 GitHub 仓库。

### E3. 统一入口（建议实现位置）

先检查是否已有等效验收入口；若没有，在 IDE 仓库新增 `scripts/verify-openscad-fork-retirement.mjs` 或等效脚本，以及 package.json 命令 `verify:openscad-fork-retirement`。使用项目既有 Node.js 工程风格；必要时调用 Git、Cargo、Python。实际命名可调整，但只能有一个文档化的顶层验收入口。

建议接口：

```sh
npm run verify:openscad-fork-retirement -- \
  --workspace /path/to/repository-workspace \
  --backup-dir /path/to/persistent-backup \
  --prior-evidence-dir /path/to/submodule-cleanup-20261201 \
  --report-dir /path/to/retirement-evidence
```

- `workspace` 为存放各项目干净 clone 的根目录；脚本自动检查所需仓库及其精确 HEAD，不擅自重置用户工作树。
- `prior-evidence-dir` 指定已有 QA 归档，只读核验 SHA、refs、恢复记录，不要求重建已经有效的对象备份；未提供时列为阻断项，除非从其他持久位置证明等效恢复能力。
- `backup-dir` 必须是用户指定的可持久保存位置；缺少时允许生成技术审查报告，但不能通过最终删除门槛。
- `report-dir` 保存报告、日志、清单、产物校验信息；禁止写入仓库跟踪源文件或覆盖已有备份。
- 预检 macOS、Node/npm、Git、Rust/Cargo、Python 及 VS Code（既有 smoke 测试需要时）；识别本机 `arm64` 或 `x86_64`，只构建本机支持的目标，不假设用户 Mac 架构。工具缺失、版本不符、超时、网络/权限错误均可诊断并非零退出。
- 所有过程非交互执行，使用有限重试和明确超时；不等待手工输入，不启动后台服务等待用户，不自动安装系统工具，不使用真实发布凭据。
- 即使中途失败也要输出报告；如果报告无法写入，stderr 输出明确阻断原因。临时目录可清理，但持久备份与报告不得清除。
- 不新增 Linux CI；现有 Linux/Windows workflow 和发布平台要求不做变更。

### E4. 证据格式和判定

建议输出：

```text
retirement-evidence/
  acceptance.json
  acceptance.md
  repository-baseline.json
  references.json
  fork-refs.json
  historical-build-targets.json
  upstream-reachability.json
  provenance-verification.json
  backup-verification.json
  prior-evidence-verification.json
  branch-invariants.json
  network-audit.json
  logs/
  artifacts/
```

`acceptance.json` 必须包含 schemaVersion、specId、验收时间、host（OS/architecture/tool versions）、参与 repo/commit、各测试 ID 的 `PASS|FAIL|BLOCKED|NOT_APPLICABLE`、证据路径、阻断原因、限制、备份路径及校验值。`NOT_APPLICABLE` 仅允许 T05 等 SPEC 明确允许且有证据的情况；退出码与最终状态保持一致。示意：

```json
{
  "schemaVersion": 1,
  "specId": "SCAD-FORK-RETIREMENT-001",
  "status": "FORK_RETIREMENT_BLOCKED",
  "tests": [],
  "blockers": ["example: persistent backup not yet verified"],
  "forkNetworkAttemptsDuringBuild": null,
  "deletionPerformed": false
}
```

示例仅用于展示格式，不是实际验收结果；不能将未知填成 0 或 PASS。

| 退出码 | 状态 |
| --- | --- |
| 0 | `FORK_RETIREMENT_READY`：所有适用门槛通过，删除仍需人工批准 |
| 1 | `FORK_RETIREMENT_BLOCKED`：任何测试失败、证据缺失、备份未完成或未解决引用 |
| 2 | `FORK_RETIREMENT_BLOCKED`：参数、环境或报告生成错误 |

状态不得仅依赖命令成功退出；必须验证报告结构、适用测试齐全、证据可读、SHA 一致。报告应区分本次新增迁移回归和已有故障，不能通过修改预期结果隐藏失败。

## 8. 最终删除门槛与回滚

| Gate | 条件 |
| --- | --- |
| G1 — 依赖 | 现行项目、历史构建计划、工作流、运行时配置中无未解决 Fork 网络依赖 |
| G2 — Git | 完整 refs/Tag/独有资产清单通过；所需历史对象可由认可来源重现 |
| G3 — Legal | 许可证内容及来源证据完整，Preview/LSP 未被误改 |
| G4 — Build | 冷启动、历史兼容、macOS 现行构建及专项回归通过 |
| G5 — Backup | 用户可持久访问的镜像、bundle、元数据经独立恢复验证 |
| G6 — Owner | 所有者确认本地未推送工作、外部引用及独有资产已处理，并核对验收 HEAD |

技术验收可先输出独立字段 `technicalStatus: PASS`（仅 G1–G5 全通过时），此时若所有者确认仍缺失，总体状态依然 `FORK_RETIREMENT_BLOCKED`。G1–G6 均满足才能输出 `FORK_RETIREMENT_READY`。G6 允许通过显式用户提供的确认记录（例如验收输入文件）在无人值守执行前完成，不在脚本运行中弹出交互问题；缺失则阻断。READY 不等于已删除。用户可在单独的操作中选择先归档观察或直接删除；本 SPEC 不授权 Agent 代为执行。

若验收失败，保留 Fork，回滚迁移补丁或修复后重新验收。若用户后续删除后发现外部未审查引用，从已验证备份恢复 Git 对象/refs 至获认可的仓库，并调整有效来源映射；原 GitHub Issue/PR/URL 等平台身份不保证恢复，不能把重建仓库等同于完全撤销删除。

## 9. 交付物与代码审查要求

- 从当前 main 建立独立实现分支（例如 `codex/openscad-fork-retirement`），不得重置或覆盖现有 CLA 分支；准备独立实现 PR，包含最小化的 IDE 发布路径/溯源修改、自动测试、验收入口与文档；若关联仓库发现阻断引用，单独列出必要修改及理由。
- 建议 SPEC 保存至 `docs/specs/openscad-fork-retirement.md`；验收摘要可保存至项目既有验收文档位置。持久备份、大型日志和二进制不提交至 Git。
- 交付 `acceptance.md` 与 `acceptance.json`，逐项列出实际 PASS/FAIL/BLOCKED、commit、执行命令、证据、已知限制和下一步人工操作。
- 代码审查重点：URL allowlist 未放宽、冻结 Git 历史未改变、原有发布工具未退化、网络拦截真实有效、所有 ref 扫描完整、无自动删除/发布逻辑。独立审查可纳入现有 PR 审核，无需另建大型 SPEC。
- 实施完成后仅汇报是否达到 `FORK_RETIREMENT_READY`，不得把代码合并、测试通过或默认分支无差异单独作为删除授权。

## 10. 与现有验收的衔接（执行顺序）

1. 锁定本 SPEC 的七仓库基线；若实际 HEAD 改变，先审查差异并更新证据，不能直接套用旧代码片段。
2. 复用 `Submodule-Cleanup-Report.md` 的 A01–A09 结果作为先前验收记录，并检查可访问的原始证据与实际产品不变量。只对本次变更影响的环节补测；不重复移除子模块，不重新构造 Preview 同步基线。
3. 先验证官方对象的独立可获取性，再实现历史 URL 映射、最小 provenance 修改及测试。新增负向 fixture 必须证明缺少对象时不会向旧 Fork 回退。
4. 运行现行和历史两个真实冻结提交的 release build/verify；使用 `release:version:plan --offline`、`release:build --allow-unreserved` 和现有离线流程，不创建远端 Tag。用短隔离路径避免已有 macOS IPC 问题；保留每次原始失败和复验记录。Linux/Windows 不要求本轮重新原生测试或新增 CI；其既有平台门槛不变。
5. 在独立网络约束下完成整套专项验收；先准备审计和备份证据，再进入禁止 Fork 访问的测试阶段。最后核验候选提交和远端 refs 未发生未审计变化，输出状态。
6. 提交实现与报告供用户审核，保留现有 7 个仓库直到全部门槛通过并获得明确的独立删除授权。不得通过本 SPEC 擅自归档 Preview 或删除其他仓库。

## 11. 已核实源码参考

- [最新子模块清理报告](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/Submodule-Cleanup-Report.md)
- [历史代表冻结配置](https://github.com/peterisdev42/scad-ai-ide/blob/bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37/.gitmodules)
- [历史许可证收集器](https://github.com/peterisdev42/scad-ai-ide/blob/bfc67c0ca65e97cdd082e7c55cd21a4f905e1d37/scripts/prepare-licenses.cjs)
- [当前 Release 测试](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/scripts/release/test/build.test.mjs)
- [官方 COPYING](https://github.com/openscad/openscad/blob/bcf45a22caa954ca56ca287994cb6dbc368c67b2/COPYING)
- [IDE .gitmodules](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/.gitmodules)
- [IDE Release build](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/scripts/release/build/build.mjs)
- [IDE 源码溯源](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/resources/legal/source-provenance.json)
- [IDE Release assets](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/scripts/release/build/assets.mjs)
- [IDE Customizer CI](https://github.com/peterisdev42/scad-ai-ide/blob/bfb6425c563d38f57e3a7bd9c7f5462b616aa5e3/.github/workflows/customizer-pinned.yml)
- [CLI Builder .gitmodules](https://github.com/peterisdev42/openscad-cli-builder/blob/b0e7474bb3ab5938ae6abe79e169fb3fb58e4ac3/.gitmodules)
- [CLI Builder 上游版本发现](https://github.com/peterisdev42/openscad-cli-builder/blob/b0e7474bb3ab5938ae6abe79e169fb3fb58e4ac3/scripts/openscad-ci/upstream_versions.py)
- [OpenSCAD 官方参考提交](https://github.com/openscad/openscad/commit/bcf45a22caa954ca56ca287994cb6dbc368c67b2)

**当前状态：SPEC 已定义，尚未实施。** 以上是验收要求，不是实际执行结果。现有 GitHub 读取不能代替本地冷启动、完整 refs/Tag 盘点、备份恢复和构建测试；未满足所有门槛前不得删除 Fork。
