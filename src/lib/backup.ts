import { db, getMeta, setMeta } from './db';

const KEY = 'backupDir';

export function supportsFSA(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function getBackupDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await getMeta<FileSystemDirectoryHandle | null>(KEY, null);
  } catch {
    return null;
  }
}

export async function chooseBackupDir(): Promise<FileSystemDirectoryHandle> {
  if (!supportsFSA()) throw new Error('此瀏覽器不支援直接寫入資料夾（請用 Chrome / Edge 桌面版）');
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'clinic-scheduler-backup' });
  await setMeta(KEY, handle);
  return handle;
}

export async function clearBackupDir(): Promise<void> {
  await db.meta.delete(KEY);
}

export async function ensurePermission(handle: FileSystemDirectoryHandle, request: boolean): Promise<boolean> {
  const q = await handle.queryPermission({ mode: 'readwrite' });
  if (q === 'granted') return true;
  if (!request) return false;
  const r = await handle.requestPermission({ mode: 'readwrite' });
  return r === 'granted';
}

export type BackupResult = 'ok' | 'no-dir' | 'no-permission' | 'error';

export async function writeBackupFile(filename: string, blob: Blob, requestPermission = false): Promise<{ result: BackupResult; message?: string }> {
  const dir = await getBackupDir();
  if (!dir) return { result: 'no-dir' };
  try {
    const ok = await ensurePermission(dir, requestPermission);
    if (!ok) return { result: 'no-permission' };
    const fh = await dir.getFileHandle(filename, { create: true });
    const w = await fh.createWritable();
    await w.write(blob);
    await w.close();
    return { result: 'ok' };
  } catch (e) {
    return { result: 'error', message: (e as Error).message };
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
