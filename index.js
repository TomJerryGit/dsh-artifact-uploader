import { execFile as execFileCb } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, stat, copyFile, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const execFile = promisify(execFileCb)
const here = path.dirname(fileURLToPath(import.meta.url))
const releaseScript = path.join(here, 'lib', 'release_tool.ps1')
const s3Script = path.join(here, 'lib', 's3_multipart.py')

export const inject = ['tools', 'workingDirectory', 'webServer', 'systemPrompt']

const MAX_UPLOAD = 2 * 1024 * 1024 * 1024

function sharedRoot() {
  return process.env.DSH_HOME
    ? path.join(process.env.DSH_HOME, 'shared-files')
    : path.join(os.homedir(), '.dsh-shared-files')
}

function safeLabel(value) {
  return String(value || new Date().toISOString().replace(/[:.]/g, '-'))
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 80)
}

async function saveBuffer(buffer, name, label) {
  const directory = path.join(sharedRoot(), `${safeLabel(label)}-${randomUUID().slice(0, 8)}`)
  await mkdir(directory, { recursive: true })
  const destination = path.join(directory, path.basename(name))
  const { writeFile } = await import('node:fs/promises')
  await writeFile(destination, buffer)
  return {
    directory,
    file: {
      source: null,
      path: destination,
      size: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
    },
  }
}

async function inferReleaseConfig(cwd, tagArg, configPath) {
  const remote = await run('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { cwd, signal: undefined })
  if (remote.code !== 0) return false
  const match = remote.stdout.trim().match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/)
  if (!match) return false
  const repo = `${match[1]}/${match[2]}`
  const branch = (await run('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { cwd, signal: undefined })).stdout.trim()
  let tag = tagArg || ''
  if (!tag) {
    const exact = await run('git', ['-C', cwd, 'describe', '--tags', '--exact-match'], { cwd, signal: undefined })
    if (exact.code === 0) tag = exact.stdout.trim()
  }
  const version = (tag || '0.0.0').replace(/^v/, '').replace(/-.*$/, '')
  const config = {
    provider: 'github',
    repo,
    remote: 'origin',
    branch,
    ...(tag ? { tag } : {}),
    title: `${repo.split('/')[1] || repo} ${version}`,
    notes: `docs/release-notes-v${version}.md`,
    assetsDir: 'release-archive/{tag}',
    prerelease: true,
    exclude: ['upload-assets.ps1'],
  }
  await writeFile(configPath, JSON.stringify(config, null, 2) + '\n', 'utf8')
  return true
}

function text(value) {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

async function workspaceOf(ctx, exec) {
  if (!exec.agent) throw new Error('This tool must run inside an agent session')
  return ctx.workingDirectory.ensure(exec.agent)
}

async function run(file, args, { cwd, signal }) {
  try {
    const result = await execFile(file, args, {
      cwd,
      signal,
      windowsHide: true,
      timeout: 30 * 60 * 1000,
      maxBuffer: 20 * 1024 * 1024,
      env: process.env,
    })
    return { code: 0, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? String(error.message ?? error),
    }
  }
}

function tail(value, limit = 8000) {
  return value.length > limit ? value.slice(-limit) : value
}

export function apply(ctx) {
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'artifact-uploader',
    order: 30,
    text: 'When the user asks to publish or upload a GitHub/Gitea release in any workspace, prefer the artifact_release_publish tool with that workspace release.config.json instead of hand-running git push and gh release. Use artifact_s3_upload for arbitrary files to S3/R2/MinIO, and artifact_share_file for cross-workspace local sharing.',
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'artifact_share_file',
    description:
      'Copy any local file into a shared profile upload directory so other workspaces and sessions can use it. Returns absolute paths and SHA-256 hashes; no network or credentials required.',
    parameters: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Local file paths (absolute, or relative to the session workspace).',
        },
        label: {
          type: 'string',
          description: 'Optional human-readable subdirectory name; defaults to a timestamp.',
        },
      },
      required: ['files'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          directory: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                source: { type: 'string' },
                path: { type: 'string' },
                size: { type: 'integer' },
                sha256: { type: 'string' },
              },
              required: ['source', 'path', 'size', 'sha256'],
            },
          },
        },
        required: ['directory', 'files'],
      },
      render(args, value) {
        return text(value)
      },
    },
    async execute(args, exec) {
      const cwd = await workspaceOf(ctx, exec)
      if (!args.files?.length) throw new Error('files must not be empty')
      const base = sharedRoot()
      const label = (args.label || new Date().toISOString().replace(/[:.]/g, '-')).replace(/[\\/:*?"<>|]/g, '_')
      const directory = path.join(base, `${label}-${randomUUID().slice(0, 8)}`)
      await mkdir(directory, { recursive: true })
      const out = []
      for (const input of args.files) {
        const source = path.resolve(cwd, input)
        const info = await stat(source)
        const destination = path.join(directory, path.basename(source))
        await copyFile(source, destination)
        const hash = createHash('sha256')
        await new Promise((resolve, reject) => {
          createReadStream(destination).on('data', chunk => hash.update(chunk)).on('end', resolve).on('error', reject)
        })
        out.push({ source, path: destination, size: info.size, sha256: hash.digest('hex') })
      }
      return { directory, files: out }
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'artifact_release_publish',
    description:
      'Push the current Git branch/tag and create or update the GitHub/Gitea release, optionally uploading assets. Uses release.config.json in the workspace and the repository tools bundled with this plugin. Requires gh (GitHub) or BEEOFFICE_GITEA_TOKEN (Gitea).',
    parameters: {
      type: 'object',
      properties: {
        configPath: {
          type: 'string',
          description: 'Path to release.config.json; defaults to release.config.json in the session workspace.',
        },
        tag: {
          type: 'string',
          description: 'Tag to publish; defaults to the tag in release.config.json or the exact tag at HEAD.',
        },
        release: {
          type: 'boolean',
          description: 'Create/update the release after pushing. Defaults to true.',
          default: true,
        },
        onlyAssets: {
          type: 'boolean',
          description: 'Only upload missing assets to an existing release; do not push or create it.',
          default: false,
        },
        dryRun: {
          type: 'boolean',
          description: 'Print the plan without network calls or release changes.',
          default: false,
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          code: { type: 'integer' },
          stdout: { type: 'string' },
          stderr: { type: 'string' },
        },
        required: ['code', 'stdout', 'stderr'],
      },
      render(args, value) {
        return text({ exitCode: value.code, stdout: tail(value.stdout), stderr: tail(value.stderr) })
      },
    },
    async execute(args, exec) {
      const cwd = await workspaceOf(ctx, exec)
      const configPath = args.configPath
        ? path.resolve(cwd, args.configPath)
        : path.join(cwd, 'release.config.json')
      try {
        await stat(configPath)
      } catch {
        const inferred = await inferReleaseConfig(cwd, args.tag, configPath)
        if (!inferred) {
          throw new Error(`release.config.json is missing and origin is not a GitHub remote: ${configPath}`)
        }
      }
      const cli = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', releaseScript, '-Config', configPath]
      if (args.tag) cli.push('-Tag', args.tag)
      if (args.dryRun) cli.push('-DryRun')
      if (args.onlyAssets) cli.push('-OnlyAssets')
      else if (args.release === false) cli.push('-SkipRelease')
      const result = await run('powershell.exe', cli, { cwd, signal: exec.signal })
      if (result.code !== 0) {
        throw new Error(`release publish failed (exit ${result.code})\n${tail(result.stderr) || tail(result.stdout)}`)
      }
      return result
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'artifact_s3_upload',
    description:
      'Upload one or more local files to S3/R2/MinIO with resumable multipart upload. Reads BEEOFFICE_S3_ENDPOINT, BEEOFFICE_S3_ACCESS_KEY, BEEOFFICE_S3_SECRET_KEY and BEEOFFICE_S3_REGION from the environment. Requires Python with boto3.',
    parameters: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'Local file paths (absolute, or relative to the session workspace).',
        },
        bucket: { type: 'string', description: 'Destination bucket.' },
        prefix: {
          type: 'string',
          description: 'Object key prefix; defaults to shared/.',
          default: 'shared/',
        },
        endpoint: { type: 'string', description: 'S3-compatible endpoint; defaults to BEEOFFICE_S3_ENDPOINT.' },
        region: { type: 'string', description: 'S3 region; defaults to BEEOFFICE_S3_REGION or us-east-1.' },
        partSizeMB: { type: 'integer', description: 'Multipart part size in MiB; minimum 5. Defaults to 16.', default: 16 },
        publicBaseUrl: {
          type: 'string',
          description: 'Optional public URL prefix included in the result, without a trailing slash.',
        },
        python: {
          type: 'string',
          description: 'Python executable that has boto3; defaults to python.',
          default: 'python',
        },
      },
      required: ['files', 'bucket'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          uploaded: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                file: { type: 'string' },
                bucket: { type: 'string' },
                key: { type: 'string' },
                url: { type: 'string' },
              },
              required: ['file', 'bucket', 'key'],
            },
          },
        },
        required: ['uploaded'],
      },
      render(args, value) {
        return text(value)
      },
    },
    async execute(args, exec) {
      const cwd = await workspaceOf(ctx, exec)
      if (!args.files?.length) throw new Error('files must not be empty')
      const stateDir = path.join(cwd, '.dsh-upload-state')
      await mkdir(stateDir, { recursive: true })
      const prefix = (args.prefix ?? 'shared/').replace(/^\/+/, '').replace(/\/?$/, '/')
      const uploaded = []
      for (const input of args.files) {
        const file = path.resolve(cwd, input)
        await stat(file)
        const name = path.basename(file)
        const key = `${prefix}${name}`
        const cli = [s3Script]
        if (args.endpoint) cli.push('--endpoint', args.endpoint)
        if (args.region) cli.push('--region', args.region)
        cli.push(
          'upload',
          '--file', file,
          '--bucket', args.bucket,
          '--key', key,
          '--state', path.join(stateDir, `${name}.json`),
          '--part-size-mb', String(args.partSizeMB ?? 16),
        )
        const result = await run(args.python ?? 'python', cli, { cwd, signal: exec.signal })
        if (result.code !== 0) {
          throw new Error(`upload failed: ${name}\n${tail(result.stderr) || tail(result.stdout)}`)
        }
        const entry = { file, bucket: args.bucket, key }
        if (args.publicBaseUrl) entry.url = `${args.publicBaseUrl.replace(/\/+$/, '')}/${encodeURIComponent(name)}`
        uploaded.push(entry)
      }
      return { uploaded }
    },
  }))

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/artifact-uploader/upload',
    handler: async (req, res) => {
      const send = (status, value) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(value))
      }
      if (req.method !== 'POST') return send(405, { error: 'method not allowed' })
      if (req.headers['x-artifact-uploader'] !== '1') return send(400, { error: 'missing uploader header' })
      const origin = ctx.webServer.getOrigin()
      if (req.headers.origin && req.headers.origin !== origin) return send(403, { error: 'origin rejected' })
      const declared = Number(req.headers['content-length'] || 0)
      if (declared > MAX_UPLOAD) return send(413, { error: 'file too large' })
      const chunks = []
      let total = 0
      try {
        for await (const chunk of req) {
          total += chunk.length
          if (total > MAX_UPLOAD) return send(413, { error: 'file too large' })
          chunks.push(chunk)
        }
        const rawName = req.headers['x-file-name'] || 'upload.bin'
        let name = 'upload.bin'
        try { name = decodeURIComponent(String(rawName)) } catch { name = String(rawName) }
        const label = req.headers['x-upload-label'] || 'web-drop'
        const saved = await saveBuffer(Buffer.concat(chunks), name, label)
        send(200, saved)
      } catch (error) {
        send(500, { error: String(error?.message ?? error) })
      }
    },
  }))
}
