import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { logger } from '../lib/logger.ts';

export interface BackupFileEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  backupId: string;
  createdAt: string;
  sourceDir: string;
  fileCount: number;
  totalBytes: number;
  files: BackupFileEntry[];
}

function collectFilesRecursively(baseDir: string, currentDir: string, out: string[]): void {
  if (!fs.existsSync(currentDir)) return;
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    // Never back up ephemeral signing secret key alongside data dumps
    if (entry.name === '.session-secret' || entry.name.endsWith('.tmp')) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursively(baseDir, fullPath, out);
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, fullPath));
    }
  }
}

function sha256File(filePath: string): { sha256: string; sizeBytes: number } {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length,
  };
}

export function createLocalDataBackup(options?: {
  dataDir?: string;
  backupRootDir?: string;
}): { backupDir: string; manifest: BackupManifest } {
  const dataDir = options?.dataDir || path.resolve(process.cwd(), '.data');
  const backupRootDir = options?.backupRootDir || path.resolve(process.cwd(), '.backups');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `backup_${stamp}`;
  const backupDir = path.join(backupRootDir, backupId);

  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const relativeFiles: string[] = [];
  collectFilesRecursively(dataDir, dataDir, relativeFiles);
  relativeFiles.sort();

  const manifestFiles: BackupFileEntry[] = [];
  let totalBytes = 0;

  for (const relPath of relativeFiles) {
    const src = path.join(dataDir, relPath);
    const dest = path.join(backupDir, 'data', relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    fs.copyFileSync(src, dest);
    const { sha256, sizeBytes } = sha256File(dest);
    totalBytes += sizeBytes;
    manifestFiles.push({
      relativePath: relPath.replace(/\\/g, '/'),
      sizeBytes,
      sha256,
    });
  }

  const manifest: BackupManifest = {
    backupId,
    createdAt: new Date().toISOString(),
    sourceDir: dataDir,
    fileCount: manifestFiles.length,
    totalBytes,
    files: manifestFiles,
  };

  fs.writeFileSync(
    path.join(backupDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );

  return { backupDir, manifest };
}

export function verifyLocalDataBackup(backupDir: string): {
  valid: boolean;
  checkedFiles: number;
  mismatches: string[];
} {
  const manifestPath = path.join(backupDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { valid: false, checkedFiles: 0, mismatches: ['manifest.json missing'] };
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
  const mismatches: string[] = [];

  for (const entry of manifest.files) {
    const filePath = path.join(backupDir, 'data', entry.relativePath);
    if (!fs.existsSync(filePath)) {
      mismatches.push(`missing:${entry.relativePath}`);
      continue;
    }
    const { sha256 } = sha256File(filePath);
    if (sha256 !== entry.sha256) {
      mismatches.push(`checksum:${entry.relativePath}`);
    }
  }

  return {
    valid: mismatches.length === 0,
    checkedFiles: manifest.files.length,
    mismatches,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { backupDir, manifest } = createLocalDataBackup();
  const verification = verifyLocalDataBackup(backupDir);
  if (!verification.valid) {
    logger.error('Backup verification failed', {
      backupDir,
      mismatches: verification.mismatches,
    });
    process.exit(1);
  }
  logger.info('Local database backup created and verified', {
    backupId: manifest.backupId,
    fileCount: manifest.fileCount,
    totalBytes: manifest.totalBytes,
    backupDir,
  });
}
