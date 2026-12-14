import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export async function zipEntries(path) {
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($env:KAIZHI_RELEASE_ZIP)
$hash = [Security.Cryptography.SHA256]::Create()
try {
  $rows = foreach ($entry in $archive.Entries) {
    $name = $entry.FullName.Replace('\', '/')
    if ($name.EndsWith('/')) { continue }
    $digest = ''
    if ($name -match '^[^/]+-portable/(native-host|browser-extension)/') {
      $stream = $entry.Open()
      try { $digest = [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
      finally { $stream.Dispose() }
    }
    @{ path = $name; bytes = $entry.Length; sha256 = $digest }
  }
  ConvertTo-Json -InputObject @($rows) -Compress
} finally { $hash.Dispose(); $archive.Dispose() }
`], { windowsHide: true, env: { ...process.env, KAIZHI_RELEASE_ZIP: path } });
  return JSON.parse(stdout);
}

function contents(entries, prefix) {
  const files = new Map();
  for (const entry of entries) {
    const path = entry.path.slice(prefix.length);
    if (!entry.path.startsWith(prefix) || files.has(path) || path.split('/').includes('..')) {
      throw new Error('Invalid ZIP entry: ' + entry.path);
    }
    files.set(path, entry);
  }
  return files;
}

export function verifyPortable(entries, manifest, assets) {
  const prefix = manifest.productName + '-portable/';
  const files = contents(entries, prefix);
  const listed = new Map(manifest.files.map(file => [file.path, file]));
  for (const path of assets.keys()) {
    const file = files.get(path);
    const expected = listed.get(prefix + path);
    if (!file?.bytes || !file.sha256 || file.bytes !== expected?.bytes || file.sha256 !== expected.sha256) {
      throw new Error('Missing or mismatched portable resource: ' + path);
    }
  }
  for (const path of files.keys()) {
    if (/^(browser-extension|native-host)\//i.test(path) && !assets.has(path)) {
      throw new Error('Unexpected portable resource: ' + path);
    }
  }
}

export function verifySource(entries, prefix, required) {
  const files = contents(entries, prefix);
  for (const path of required) {
    if (!files.get(path)?.bytes) throw new Error('Missing source file: ' + path);
  }
  for (const path of files.keys()) {
    if (/\.(exe|dll|pdb|pem|pfx|key)$/i.test(path) || path.startsWith('desktop/src-tauri/resources/')) {
      throw new Error('Unexpected source archive file: ' + path);
    }
  }
}
