# Artifact uploader

Three tools are available in every workspace of this profile.

## GUI drag-and-drop panel

Below the composer, **Artifact uploader** accepts dropped files or a file
picker. Each file is posted to the Host route `/artifact-uploader/upload` and
copied into the profile shared directory; the panel shows the resulting name
and SHA-256 prefix. The route accepts only same-origin POST requests carrying
the uploader header, and caps a single file at 2 GiB.

## `artifact_share_file`

Copies any local file into a profile-wide shared directory
(`~/.dsh-shared-files`, or `$DSH_HOME/shared-files`) and returns absolute paths
and SHA-256 hashes. Other workspaces and sessions can read the returned path
without credentials or network access.

## `artifact_s3_upload`

Uploads arbitrary local files to S3, Cloudflare R2, or MinIO with resumable
multipart upload.

Environment:

```powershell
$env:BEEOFFICE_S3_ENDPOINT = "http://127.0.0.1:9000"
$env:BEEOFFICE_S3_ACCESS_KEY = "..."
$env:BEEOFFICE_S3_SECRET_KEY = "..."
$env:BEEOFFICE_S3_REGION = "us-east-1"
```

The Python executable must have `boto3` installed. State files are written under
`.dsh-upload-state/` in the session workspace, so re-running the tool resumes
completed parts.

## `artifact_release_publish`

Runs the bundled `release_tool.ps1` against the workspace's
`release.config.json`:

- pushes the branch and tag;
- creates the GitHub/Gitea release;
- uploads missing or changed assets;
- supports `dryRun`, `onlyAssets`, and an explicit `tag`.

GitHub requires `gh auth status`; Gitea requires `BEEOFFICE_GITEA_TOKEN`.

## Requirements

- Windows PowerShell 5.1;
- `gh` for GitHub, or Python plus `BEEOFFICE_GITEA_TOKEN` for Gitea;
- Python with `boto3` for S3;
- network access to the selected provider.

## Limits

- GitHub and Gitea release APIs only accept whole-file uploads; resume applies
  to the S3 tool only.
- The plugin does not store credentials; it inherits the Host process
  environment.
- The release tool is Windows-specific. The S3 tool is cross-platform.
