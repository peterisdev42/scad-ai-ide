# OpenSCAD Fork 退役验收

运行 [SCAD-FORK-RETIREMENT-001 v2](specs/openscad-fork-retirement.md) 前，从 IDE 实施分支提交候选改动。验收读取当前工作区的本地分支，并重新克隆 GitHub 上的七个仓库。已准备独立远端镜像时，可传入 `--audit-mirrors-dir`，脚本会先与实时远端 refs 核对。所需工具包括 macOS、Git、GitHub CLI、Node.js、npm、Rust、Cargo、Python 3、OpenSSL 和 VS Code。GitHub CLI 需要有只读元数据访问权限。允许访问公开的 Git 和构建依赖。macOS 子进程隔离需要允许 `sandbox-exec` 和本地回环。

```sh
npm run verify:openscad-fork-retirement -- \
  --workspace /path/to/repository-workspace \
  --backup-dir /path/to/persistent-backup \
  --prior-evidence-dir /path/to/submodule-cleanup-20261201 \
  --report-dir /path/to/retirement-evidence
```

`--vscode-executable` 可指定应用里的 `Contents/MacOS/Code`。如保留了冻结发布 Plan 或发布状态，用 `--retained-plans-dir` 提供目录。验收在新的报告子目录保存 `acceptance.json`、`acceptance.md`、日志和本机 VSIX。仓库外的 `--backup-dir` 由所有者指定，脚本在新子目录写入镜像、bundle、refs 和平台元数据。复验时可用 `--existing-backup` 指向该目录下的一份备份，脚本会重新比对实时 refs、校验 SHA-256 并从 bundle 独立恢复。

验收先只读盘点 Fork，随后在受限网络中运行发布构建。构建 Git 请求经过本地代理，代理仅转发允许仓库的只读 upload-pack 请求。公共 npm 和 Cargo 注册表有独立的出站允许规则。发布命令使用离线草案，以及本机目标。报告保留故意的拒绝探针和实际构建网络记录。

检查完成后审阅 `owner-confirmation-request.json`，核对未推送工作、发布计划、外部消费者、独有资产、候选提交和备份可恢复性。所有者可将确认记录通过 `--owner-confirmation` 提供给下一次验收。记录必须匹配候选、远端 refs 和已恢复 bundle 的校验值。退出码 0 表示 `FORK_RETIREMENT_READY`，1 表示门槛阻塞或检查失败，2 表示参数、环境或报告错误。删除 Fork 需独立授权。

## 历史 CLI Builder 工作流

CLI Builder 切换官方源前的 workflow 和已关闭 PR 快照保留旧 checkout 配置。这些快照不能作为退役后的构建入口。需要重建官方历史版本时，在当前 CLI Builder 上选择对应的官方 Tag 或 Snapshot，并核对 resolver 给出的精确提交。旧归档和 Release 保留原有构建身份。

验收期间如新增或更新 IDE 的非受保护分支或 PR ref，脚本会重扫改变的提交并重新获取相关元数据。默认分支、CLA 分支、候选 SHA、Tag 或其他仓库的快照变更时，保留证据并阻断本轮结论。
