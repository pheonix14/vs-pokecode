import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';

export type JsonReadResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'missing'; data: null }
  | { status: 'corrupt'; data: null; error: unknown };

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SLEEP_ARR = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(SLEEP_ARR, 0, 0, ms);
  } catch (_) {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

/**
 * Atomically write JSON via unique temp file + bounded rename retry on Windows locks.
 * Never falls back to truncating the target file in place.
 */
export function atomicWriteJsonSync(targetPath: string, data: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  }
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  const tempPath = `${targetPath}.${suffix}.tmp`;
  const jsonStr = JSON.stringify(data, null, 2);

  try {
    fs.writeFileSync(tempPath, jsonStr, 'utf-8');
    let lastErr: unknown;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        fs.renameSync(tempPath, targetPath);
        return;
      } catch (err: any) {
        lastErr = err;
        if (!RETRYABLE_FS_CODES.has(err?.code) || attempt === 7) {
          break;
        }
        sleepSyncMs(8 * (attempt + 1));
      }
    }
    throw lastErr;
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch (_) {}
    }
    throw new Error(`[PokeFS] Failed to atomic-write ${path.basename(targetPath)}: ${err}`);
  }
}

/**
 * Read JSON with brief retry on transient lock/swap errors, distinguishing missing vs corrupt files.
 */
export function readJsonDetailedSync<T>(targetPath: string): JsonReadResult<T> {
  if (!fs.existsSync(targetPath)) {
    return { status: 'missing', data: null };
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const raw = fs.readFileSync(targetPath, 'utf-8');
      if (!raw || raw.trim() === '') {
        throw new SyntaxError('Empty JSON file');
      }
      return { status: 'ok', data: JSON.parse(raw) as T };
    } catch (err: any) {
      if (err?.code === 'ENOENT') {
        return { status: 'missing', data: null };
      }
      lastErr = err;
      const retryable = RETRYABLE_FS_CODES.has(err?.code) || err instanceof SyntaxError;
      if (!retryable || attempt === 4) {
        break;
      }
      sleepSyncMs(10 * (attempt + 1));
    }
  }

  return { status: 'corrupt', data: null, error: lastErr };
}

/**
 * PokeFileSystem - Specialized File System and Storage Engine for VS POKECODE
 */
export class PokeFileSystem {
  private baseDir: string;
  private sessionsDir: string;
  private backupsDir: string;

  constructor(customPath?: string) {
    if (customPath) {
      this.baseDir = customPath;
    } else {
      this.baseDir = path.join(os.homedir(), '.pokecode');
    }
    this.sessionsDir = path.join(this.baseDir, 'sessions');
    this.backupsDir = path.join(this.baseDir, 'backups');

    this.initializeDirectories();
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public getFileMtimeMs(filename: string): number {
    try {
      const targetPath = path.join(this.baseDir, filename);
      if (!fs.existsSync(targetPath)) return 0;
      return fs.statSync(targetPath).mtimeMs;
    } catch (_) {
      return 0;
    }
  }

  private initializeDirectories(): void {
    const dirs = [this.baseDir, this.sessionsDir, this.backupsDir];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
      }
    }
  }

  public atomicWriteJson<T>(filename: string, data: T): void {
    atomicWriteJsonSync(path.join(this.baseDir, filename), data);
  }

  public readJsonDetailed<T>(filename: string): JsonReadResult<T> {
    return readJsonDetailedSync<T>(path.join(this.baseDir, filename));
  }

  public readJson<T>(filename: string): T | null {
    const res = this.readJsonDetailed<T>(filename);
    if (res.status === 'corrupt') {
      console.error(`[PokeFS] Error reading JSON file ${filename}:`, res.error);
    }
    return res.data;
  }

  public readLatestValidBackup<T>(namePrefix: string): T | null {
    try {
      if (!fs.existsSync(this.backupsDir)) return null;
      const prefix = `backup_${namePrefix}_`;
      const candidates = fs
        .readdirSync(this.backupsDir)
        .filter(f => f.startsWith(prefix) && f.endsWith('.json'))
        .map(file => ({
          file,
          time: fs.statSync(path.join(this.backupsDir, file)).mtimeMs
        }))
        .sort((a, b) => b.time - a.time);

      for (const c of candidates) {
        const res = readJsonDetailedSync<T>(path.join(this.backupsDir, c.file));
        if (res.status === 'ok' && res.data) {
          return res.data;
        }
      }
    } catch (_) {}
    return null;
  }

  public createBackup(filename: string): string | null {
    const sourcePath = path.join(this.baseDir, filename);
    if (!fs.existsSync(sourcePath)) {
      return null;
    }

    try {
      const content = fs.readFileSync(sourcePath, 'utf-8');
      const hash = crypto.createHash('sha256').update(content).digest('hex').substring(0, 8);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFilename = `backup_${path.parse(filename).name}_${timestamp}_${hash}.json`;
      const backupPath = path.join(this.backupsDir, backupFilename);

      fs.writeFileSync(backupPath, content, 'utf-8');
      this.pruneOldBackups(10);
      return backupPath;
    } catch (err) {
      console.error(`[PokeFS] Backup creation failed:`, err);
      return null;
    }
  }

  private pruneOldBackups(maxKeep: number): void {
    try {
      const files = fs.readdirSync(this.backupsDir)
        .map(file => ({
          file,
          time: fs.statSync(path.join(this.backupsDir, file)).mtimeMs
        }))
        .sort((a, b) => b.time - a.time);

      if (files.length > maxKeep) {
        for (let i = maxKeep; i < files.length; i++) {
          fs.unlinkSync(path.join(this.backupsDir, files[i].file));
        }
      }
    } catch (e) {
      // Ignore prune errors
    }
  }

  public logSession(sessionData: Record<string, any>): void {
    const dateStr = new Date().toISOString().split('T')[0];
    const sessionFile = path.join(this.sessionsDir, `session_${dateStr}.jsonl`);
    const line = JSON.stringify({ timestamp: Date.now(), ...sessionData }) + '\n';
    fs.appendFileSync(sessionFile, line, 'utf-8');
  }

  public exportData(targetFilePath: string, fullData: Record<string, any>): void {
    const exportPayload = {
      exportVersion: '1.0.0',
      exportedAt: new Date().toISOString(),
      data: fullData
    };
    fs.writeFileSync(targetFilePath, JSON.stringify(exportPayload, null, 2), 'utf-8');
  }

  public importData(sourceFilePath: string): Record<string, any> {
    const raw = fs.readFileSync(sourceFilePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed.data) {
      throw new Error('Invalid export format: missing "data" key.');
    }
    return parsed.data;
  }
}
