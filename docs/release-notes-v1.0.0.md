## 文件上传器 v1.0.0

首个公开发布。

### 功能

- **GUI 拖拽面板**：会话输入框下方的「文件上传器」，拖入即上传，显示路径与 SHA-256 前缀，单文件上限 2 GiB。
- **`artifact_share_file`**：把本地文件复制进 profile 共享目录，跨工作区、跨会话可读，无需网络与凭据。
- **`artifact_s3_upload`**：S3 / Cloudflare R2 / MinIO 分片续传，状态落盘，中断后自动续传。
- **`artifact_release_publish`**：按 `release.config.json` 幂等发布 GitHub / Gitea Release —— 推送分支与标签、创建 Release、上传并校验资产，支持 `dryRun` 与 `onlyAssets`。

### 安装

下载 `dsh-artifact-uploader-1.0.0.zip` 解压到任意目录，在 DSH profile 的 `package.json` 中加入 `"@local/artifact-uploader": "link:<解压目录>"` 并登记到 `dsh.profile.bundles`，重启 DSH。

### 要求

DSH；Windows PowerShell 5.1；`gh`（或 `BEEOFFICE_GITEA_TOKEN`）；Python 与 `boto3`（仅 S3）。