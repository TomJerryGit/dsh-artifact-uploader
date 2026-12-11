# 文件上传器 · Artifact Uploader

[![npm](https://img.shields.io/npm/v/dsh-artifact-uploader)](https://www.npmjs.com/package/dsh-artifact-uploader) [![license](https://img.shields.io/npm/l/dsh-artifact-uploader)](LICENSE)

一个 [DSH（DeepSeek Harness）](https://github.com/deepseek-ai) 插件：把本地文件跨工作区共享、分片续传上传到 S3 / Cloudflare R2 / MinIO，或者一条命令发布 GitHub / Gitea Release。

在输入框下方还会出现一个可拖拽的「文件上传器」面板，文件落盘后直接给出路径和 SHA-256。

## 功能

| 入口 | 作用 |
| --- | --- |
| **GUI 拖拽面板** | 会话输入框下方的「文件上传器」区域，拖入文件或点「选择文件」。文件复制到 profile 共享目录，面板显示文件名与 SHA-256 前缀。只接受同源 POST 且校验自定义请求头，单个文件上限 2 GiB。 |
| `artifact_share_file` | 把任意本地文件复制进 profile 共享目录（`~/.dsh-shared-files`，或 `$DSH_HOME/shared-files`），返回绝对路径与 SHA-256。其他工作区和会话可以直接读取，不需要网络、不需要凭据。 |
| `artifact_s3_upload` | 上传到 S3 / R2 / MinIO，支持分片与断点续传。续传状态写在当前工作区的 `.dsh-upload-state/`，中断后重跑会自动跳过已完成的分片。 |
| `artifact_release_publish` | 按 `release.config.json` 推送分支与标签、创建或更新 GitHub / Gitea Release、上传新增或变更的资产并校验结果。支持 `dryRun`、`onlyAssets` 和显式指定 `tag`。 |

## 安装

要求：

- DSH 桌面版或 Web 版（插件宿主需支持 profile bundle 与 `link:` 依赖）；
- Windows PowerShell 5.1（发布工具依赖它，S3 工具本身跨平台）；
- `gh` 已登录（GitHub），或设置了 `BEEOFFICE_GITEA_TOKEN`（Gitea）；
- Python 与 `boto3`（仅 S3 上传需要）。

### 方式 A：从 npm 安装（推荐）

```powershell
npm i dsh-artifact-uploader
```

然后把包名登记到 profile 的 `dsh.profile.bundles`（依赖写 `"dsh-artifact-uploader": "1.0.0"`），重启 DSH。

### 方式 B：从源码安装（本地开发）

1. 克隆仓库到本地任意目录：

   ```powershell
   git clone https://github.com/TomJerryGit/dsh-artifact-uploader.git D:\beeofficeV\dsh-uploader
   ```

2. 在当前 profile 的 `package.json` 里加一条 `link:` 依赖，并把包名加入 bundles：

   ```json
   {
     "dsh": {
       "profile": {
         "bundles": [
           "@deepseek-ai/dsh-base",
           "@deepseek-ai/dsh-web-app",
           "dsh-artifact-uploader"
         ]
       }
     },
     "dependencies": {
       "dsh-artifact-uploader": "link:D:/beeofficeV/dsh-uploader"
     }
   }
   ```

3. 重启 DSH。插件加载后，输入框下方会出现「文件上传器」面板，同时向所有会话注册 3 个 `artifact_*` 工具。

> 从 npm 安装时依赖写 `"dsh-artifact-uploader": "1.0.0"`；上面的 `link:` 写法用于本地开发、直接改源码。

## 使用

### 1. 本地共享

```json
{ "files": ["report.docx", "C:\\logs\\build.log"], "label": "handoff" }
```

返回目标目录、每个文件的绝对路径、字节数和 SHA-256。其他工作区直接读返回的路径即可。

### 2. S3 / R2 / MinIO

先配置环境变量：

| 变量 | 说明 |
| --- | --- |
| `BEEOFFICE_S3_ENDPOINT` | 例如 `http://127.0.0.1:9000` 或 `https://<account>.r2.cloudflarestorage.com` |
| `BEEOFFICE_S3_ACCESS_KEY` | Access Key |
| `BEEOFFICE_S3_SECRET_KEY` | Secret Key |
| `BEEOFFICE_S3_REGION` | 默认 `us-east-1` |

调用：

```json
{
  "files": ["release-archive/v1.0.0/dsh-artifact-uploader-1.0.0.zip"],
  "bucket": "downloads",
  "prefix": "plugins/",
  "publicBaseUrl": "https://cdn.example.com"
}
```

### 3. 发布 Release

在仓库根目录放一个 `release.config.json`，按标签约定准备发布说明和资产目录：

```
release.config.json
docs/release-notes-v1.0.0.md
release-archive/v1.0.0/dsh-artifact-uploader-1.0.0.zip
```

```json
{
  "provider": "github",
  "repo": "TomJerryGit/dsh-artifact-uploader",
  "remote": "origin",
  "branch": "main",
  "tag": "v1.0.0",
  "title": "{repo} {version}",
  "notes": "docs/release-notes-v{version}.md",
  "assetsDir": "release-archive/{tag}",
  "prerelease": false
}
```

然后调用 `artifact_release_publish`：

```json
{ "tag": "v1.0.0", "dryRun": true }
```

去掉 `dryRun` 即真正执行。工具是幂等的：分支/标签已在远端且一致就跳过推送，Release 已存在就不重建，资产按 SHA-256 比对，只补差异；**永不 force push**，远端标签指向别的提交时直接报错。

Gitea 只需把 `provider` 改成 `gitea`，并设置 `BEEOFFICE_GITEA_TOKEN`。

#### 可选：同步一份到 S3

在 `release.config.json` 里追加 `s3` 段，发布时会先把资产镜像到对象存储，再生成 `S3-LINKS.md`：

```json
{
  "s3": {
    "endpoint": "https://<account>.r2.cloudflarestorage.com",
    "bucket": "downloads",
    "region": "auto",
    "prefix": "releases/v1.0.0/",
    "publicBaseUrl": "https://cdn.example.com/releases/v1.0.0",
    "replaceReleaseAssets": false
  }
}
```

## 目录结构

```
index.js              Host 侧：注册工具与 /artifact-uploader/upload 路由
client.js             客户端：注册会话输入框下方的拖拽面板
cordis.patch.yml      把插件插入 profile 的 patch
lib/release_tool.ps1  Release 发布流程（推送、创建、资产校验）
lib/release_providers.ps1  GitHub / Gitea 提供方适配
lib/s3_multipart.py   S3 分片续传
locale/{en,zh}.json  插件名称与说明
icon.svg              插件图标
docs/DETAIL.md        英文说明
```

## 限制

- GitHub / Gitea Release API 只接受整文件上传，断点续传只对 S3 生效；
- 插件不保存任何凭据，只沿用 DSH 宿主进程的环境变量；
- 发布工具依赖 Windows PowerShell 5.1，S3 工具跨平台。

## 安全说明

- 上传路由只接受同源请求并校验 `x-artifact-uploader` 头，避免被任意网页 POST；
- 代码中不写入 token，GitHub 访问完全交给 `gh` 的 keyring；
- 共享目录在用户 home 下，请勿把密钥类文件放进去。

## English

A DSH plugin with four entry points: a drag-and-drop upload panel under the composer, `artifact_share_file` (copy files into a profile-wide shared directory), `artifact_s3_upload` (resumable multipart upload to S3/R2/MinIO) and `artifact_release_publish` (idempotent GitHub/Gitea release: push refs, create the release, upload and verify assets).

Requires DSH, Windows PowerShell 5.1, `gh` (or `BEEOFFICE_GITEA_TOKEN`), and Python with `boto3` for S3. Install by cloning the repo, adding `"dsh-artifact-uploader": "1.0.0"` (or `link:<path>` for local development) to the profile `package.json` and listing the package in `dsh.profile.bundles`, then restarting DSH.

## License

MIT