import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BackupRecord,
  FileChangeAttribution,
  LiveStudioActivityEvent,
  OperationRecord,
  WorkspaceFileEntry,
  WorkspaceProject,
  WorkspaceSearchMatch,
} from './types.ts';

function resolveDataRoot(): string {
  const envDir = process.env.MINATO_DATA_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  const home = os.homedir();
  if (home && home !== '/' && fs.existsSync(home)) {
    const candidate = path.join(home, '.minato');
    try {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    } catch {
      // Fallback to /tmp if home directory is read-only
    }
  }
  return '/tmp';
}

const DATA_ROOT = resolveDataRoot();
export const IS_EPHEMERAL_TMP_STORAGE = DATA_ROOT === '/tmp';
export const SANDBOX_ROOT = path.resolve(DATA_ROOT, 'minato-workspaces');
export const BACKUPS_ROOT = path.resolve(DATA_ROOT, 'minato-backups');

interface BackupManifest {
  id: string;
  relative_path: string;
  timestamp: string;
  size: number;
  sha256: string;
  project_path: string;
}

function computeFileSha256(filePath: string): string {
  const bytes = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function writeBackupManifest(backupPath: string, manifest: BackupManifest): void {
  const manifestPath = `${backupPath}.manifest.json`;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
}

export const IGNORED_DIRS = new Set([
  '.git',
  '.venv',
  '__pycache__',
  'node_modules',
  'dist',
  'build',
  '.pytest_cache',
  '.mypy_cache',
]);

function buildForbiddenSystemPaths(): string[] {
  const base = [
    '/',
    '/bin',
    '/boot',
    '/dev',
    '/etc',
    '/lib',
    '/lib64',
    '/proc',
    '/root',
    '/run',
    '/sbin',
    '/sys',
    '/usr',
    '/var',
  ];
  const home = os.homedir();
  if (home && home !== '/') {
    base.push(
      path.join(home, '.ssh'),
      path.join(home, '.aws'),
      path.join(home, '.gnupg'),
      path.join(home, '.config'),
      path.join(home, '.kube'),
      path.join(home, '.docker')
    );
  }
  return Array.from(new Set(base.map((p) => path.resolve(p))));
}

export const FORBIDDEN_SYSTEM_PATHS: string[] = buildForbiddenSystemPaths();

export function isForbiddenSystemPath(resolvedPath: string): boolean {
  const normalized = path.resolve(resolvedPath);
  if (normalized.startsWith(`${SANDBOX_ROOT}${path.sep}`)) {
    return false;
  }
  return FORBIDDEN_SYSTEM_PATHS.some((forbidden) => {
    if (forbidden === '/') {
      return normalized === '/';
    }
    return normalized === forbidden || normalized.startsWith(`${forbidden}${path.sep}`);
  });
}

export const SENSITIVE_FILENAMES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'providers.json',
  'secrets.json',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
]);

export const SENSITIVE_SUFFIXES = ['.pem', '.key'];

export function isSensitiveFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    SENSITIVE_FILENAMES.has(filename) ||
    lower.startsWith('.env.') ||
    SENSITIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  );
}

function formatTimestamp(): string {
  const now = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const micro = String(now.getMilliseconds() * 1000).padStart(6, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}_${micro}`;
}

export interface WorkspaceActor {
  agentId?: string;
  agentName?: string;
  summary?: string;
}

export class WorkspaceManager {
  private activePath = '';
  private projects: WorkspaceProject[] = [];
  private operations: OperationRecord[] = [];
  private backupIndex = new Map<string, BackupRecord>();
  private events = new EventEmitter();
  private fileAttributions = new Map<string, FileChangeAttribution>();
  private activityLog: LiveStudioActivityEvent[] = [];

  constructor() {
    fs.mkdirSync(SANDBOX_ROOT, { recursive: true });
    fs.mkdirSync(BACKUPS_ROOT, { recursive: true });
    if (IS_EPHEMERAL_TMP_STORAGE && process.env.NODE_ENV !== 'test') {
      console.warn(
        '[Minato Workspace] ADVERTENCIA: El directorio de datos usa almacenamiento efímero en /tmp. Configura MINATO_DATA_DIR para persistencia durable entre reinicios.'
      );
    }
    this.seedDefaultWorkspace();
  }

  subscribeActivity(listener: (ev: LiveStudioActivityEvent) => void): () => void {
    this.events.on('activity', listener);
    return () => {
      this.events.off('activity', listener);
    };
  }

  emitActivity(
    ev: Omit<LiveStudioActivityEvent, 'id' | 'timestamp'>
  ): LiveStudioActivityEvent {
    const full: LiveStudioActivityEvent = {
      ...ev,
      id: `act-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
    };
    this.activityLog.unshift(full);
    if (this.activityLog.length > 150) {
      this.activityLog.length = 150;
    }
    this.events.emit('activity', full);
    return full;
  }

  listActivity(limit = 80): LiveStudioActivityEvent[] {
    return this.activityLog.slice(0, limit);
  }

  private setFileAttribution(
    root: string,
    relPath: string,
    status: FileChangeAttribution['status'],
    actor?: WorkspaceActor,
    defaultSummary = ''
  ): void {
    const cleanRel = relPath.split(/[\\/]+/).join('/');
    const key = `${root}::${cleanRel}`;
    this.fileAttributions.set(key, {
      path: cleanRel,
      status,
      agentId: actor?.agentId || 'user',
      agentName: actor?.agentName || 'Usuario',
      timestamp: new Date().toISOString(),
      summary: actor?.summary || defaultSummary,
    });
  }

  listAttributions(workspacePath?: string): FileChangeAttribution[] {
    const root = workspacePath ? this.validateProjectDir(workspacePath) : this.activePath;
    if (!root) return [];
    const prefix = `${root}::`;
    const items: FileChangeAttribution[] = [];
    for (const [key, val] of this.fileAttributions.entries()) {
      if (key.startsWith(prefix)) {
        items.push(val);
      }
    }
    return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  private seedDefaultWorkspace() {
    const demoDir = path.join(SANDBOX_ROOT, 'minato-demo-api');
    const srcDir = path.join(demoDir, 'src');
    const testsDir = path.join(demoDir, 'tests');

    if (!fs.existsSync(demoDir)) {
      fs.mkdirSync(srcDir, { recursive: true });
      fs.mkdirSync(testsDir, { recursive: true });

      fs.writeFileSync(
        path.join(demoDir, 'README.md'),
        `# Minato Demo Project\n\nProyecto de demostración dentro del sandbox de MINATO AI STUDIO.\nPuedes editar archivos, generar diffs, ejecutar pruebas y probar el Coding Agent.\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(srcDir, 'calculator.py'),
        `def add(a: float, b: float) -> float:\n    return a + b\n\n\ndef subtract(a: float, b: float) -> float:\n    return a - b\n\n\ndef divide(a: float, b: float) -> float:\n    if b == 0:\n        raise ValueError("Cannot divide by zero")\n    return a / b\n`,
        'utf-8'
      );

      fs.writeFileSync(
        path.join(testsDir, 'test_calculator.py'),
        `import unittest\nfrom src.calculator import add, subtract, divide\n\n\nclass TestCalculator(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n\n    def test_subtract(self):\n        self.assertEqual(subtract(10, 4), 6)\n\n    def test_divide(self):\n        self.assertEqual(divide(8, 2), 4)\n        with self.assertRaises(ValueError):\n            divide(5, 0)\n\n\nif __name__ == "__main__":\n    unittest.main()\n`,
        'utf-8'
      );
    }

    this.authorizeProject(demoDir);
  }

  private getBackupBucket(workspacePath?: string): string {
    const base = workspacePath || this.activePath;
    return crypto.createHash('sha1').update(base).digest('hex').slice(0, 12);
  }

  recordOperation(
    action: string,
    target = '',
    detail = '',
    status = 'ok',
    project = ''
  ): OperationRecord {
    const entry: OperationRecord = {
      timestamp: new Date().toISOString().slice(0, 19),
      action,
      project: project || this.activePath,
      target,
      detail,
      status,
    };
    this.operations.unshift(entry);
    if (this.operations.length > 200) {
      this.operations.length = 200;
    }
    return entry;
  }

  listOperations(limit = 50): OperationRecord[] {
    return this.operations.slice(0, limit);
  }

  getActivePath(): string {
    return this.activePath;
  }

  listProjects(): WorkspaceProject[] {
    return [...this.projects];
  }

  validateProjectDir(folderPath: string): string {
    const raw = String(folderPath || '').trim();
    if (!raw) {
      throw new Error('La carpeta seleccionada está vacía.');
    }
    if (fs.existsSync(raw) && fs.lstatSync(raw).isSymbolicLink()) {
      throw new Error('No se permite autorizar enlaces simbólicos como proyecto.');
    }
    const resolved = path.resolve(raw);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error('La carpeta seleccionada no existe.');
    }
    const canonical = fs.realpathSync(resolved);
    if (isForbiddenSystemPath(resolved) || isForbiddenSystemPath(canonical)) {
      throw new Error(`Ruta de sistema restringida: ${resolved}`);
    }
    return canonical;
  }

  authorizeProject(folderPath: string): string {
    const resolved = this.validateProjectDir(folderPath);
    const name = path.basename(resolved) || resolved;
    this.projects = [
      { name, path: resolved },
      ...this.projects.filter((p) => p.path !== resolved),
    ].slice(0, 20);
    this.activePath = resolved;
    this.recordOperation(
      'authorize_project',
      resolved,
      'Proyecto autorizado',
      'ok',
      resolved
    );
    return resolved;
  }

  createSandboxProject(name: string): string {
    const clean = String(name || '')
      .trim()
      .replace(/[^A-Za-z0-9._-]/g, '-');
    if (!clean || clean === '.' || clean === '..') {
      throw new Error('Nombre de proyecto inválido.');
    }
    const targetDir = path.join(SANDBOX_ROOT, clean);
    fs.mkdirSync(targetDir, { recursive: true });
    const readme = path.join(targetDir, 'README.md');
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(
        readme,
        `# ${clean}\n\nProyecto creado en el sandbox de MINATO AI STUDIO.\n`,
        'utf-8'
      );
    }
    return this.authorizeProject(targetDir);
  }

  switchProject(folderPath: string): string {
    return this.authorizeProject(folderPath);
  }

  removeProject(folderPath: string): string {
    const targetStr = folderPath ? path.resolve(folderPath) : '';
    this.projects = this.projects.filter((p) => p.path !== targetStr);
    if (this.activePath === targetStr) {
      this.activePath = this.projects[0]?.path || '';
    }
    this.recordOperation(
      'remove_project',
      targetStr,
      'Proyecto quitado de la lista',
      'ok',
      targetStr
    );
    return this.activePath;
  }

  activeRoot(workspacePath?: string): string {
    const base = workspacePath || this.activePath;
    if (!base) {
      throw new Error('No hay ningún proyecto autorizado.');
    }
    return this.validateProjectDir(base);
  }

  safePath(
    relativePath: string,
    workspacePath?: string,
    allowSensitive = false
  ): string {
    const root = this.activeRoot(workspacePath);
    const rawRel = String(relativePath || '').trim();
    if (!rawRel) {
      throw new Error('Ruta vacía.');
    }
    if (path.isAbsolute(rawRel)) {
      throw new Error('No se permiten rutas absolutas.');
    }

    const parts = rawRel.split(/[\\/]+/).filter(Boolean);
    if (parts.length === 0) {
      throw new Error('Ruta vacía.');
    }

    let current = root;
    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') {
        throw new Error('No se permiten rutas ascendentes.');
      }
      if (part === '.git') {
        throw new Error('Acceso restringido al directorio .git.');
      }
      current = path.join(current, part);
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
        throw new Error('No se permiten enlaces simbólicos.');
      }
    }

    const target = path.resolve(root, ...parts);
    const relCheck = path.relative(root, target);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error('Ruta fuera del proyecto autorizado.');
    }

    if (fs.existsSync(target)) {
      const canonicalTarget = fs.realpathSync(target);
      const relReal = path.relative(root, canonicalTarget);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        throw new Error('La ruta real escapa del proyecto autorizado.');
      }
    }

    const baseName = path.basename(target);
    if (!allowSensitive && isSensitiveFilename(baseName)) {
      throw new Error(`Archivo sensible protegido: ${baseName}`);
    }

    return target;
  }

  listFiles(
    query = '',
    workspacePath?: string,
    maxFiles = 500
  ): WorkspaceFileEntry[] {
    const root = this.activeRoot(workspacePath);
    const needle = query.trim().toLowerCase();
    const items: WorkspaceFileEntry[] = [];

    const walk = (dir: string) => {
      if (items.length >= maxFiles) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      for (const entry of entries) {
        if (items.length >= maxFiles) return;
        if (IGNORED_DIRS.has(entry.name)) continue;
        if (entry.isSymbolicLink()) continue;

        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (needle && !rel.toLowerCase().includes(needle)) continue;
          try {
            const stat = fs.statSync(full);
            items.push({ path: rel, size: stat.size });
          } catch {
            continue;
          }
        }
      }
    };

    walk(root);
    return items;
  }

  readFile(relativePath: string, workspacePath?: string): string {
    const target = this.safePath(relativePath, workspacePath, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }
    if (fs.statSync(target).size > 2_000_000) {
      throw new Error('Límite de lectura: 2 MB.');
    }
    return fs.readFileSync(target, 'utf-8');
  }

  createFile(
    relativePath: string,
    content = '',
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor
  ): string {
    if (!approved) {
      throw new Error('Creación de archivo requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const target = this.safePath(relativePath, root, false);
    if (fs.existsSync(target)) {
      throw new Error('El archivo ya existe.');
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    this.recordOperation(
      'create_file',
      cleanRel,
      actor?.agentName ? `Creado por ${actor.agentName}` : 'Archivo creado',
      'ok',
      root
    );
    this.setFileAttribution(root, cleanRel, 'created', actor, 'Archivo creado');
    this.emitActivity({
      type: 'file_created',
      agentId: actor?.agentId,
      agentName: actor?.agentName || 'Usuario',
      path: cleanRel,
      status: 'ok',
      message: actor?.summary || `Archivo creado: ${cleanRel}`,
    });
    return target;
  }

  saveFile(
    relativePath: string,
    content: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor
  ): { saved: string; backup: string } {
    if (!approved) {
      throw new Error('Modificación de archivo requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const target = this.safePath(relativePath, root, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo no existe.');
    }

    const timestamp = formatTimestamp();
    const bucket = this.getBackupBucket(root);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(target, backupPath);

    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const backupSize = fs.statSync(backupPath).size;
    const backupSha256 = computeFileSha256(backupPath);
    const record: BackupRecord = {
      id: `${timestamp}/${cleanRel}`,
      path: backupPath,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      project_path: root,
    };
    writeBackupManifest(backupPath, {
      id: record.id,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      sha256: backupSha256,
      project_path: root,
    });
    this.backupIndex.set(`${bucket}:${record.id}`, record);

    const tmp = `${target}.minato-tmp`;
    try {
      fs.writeFileSync(tmp, content, 'utf-8');
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    this.recordOperation(
      'save_file',
      cleanRel,
      actor?.agentName ? `Editado por ${actor.agentName} · Backup: ${timestamp}` : `Backup: ${timestamp}`,
      'ok',
      root
    );
    this.setFileAttribution(root, cleanRel, 'modified', actor, `Backup: ${timestamp}`);
    this.emitActivity({
      type: 'file_modified',
      agentId: actor?.agentId,
      agentName: actor?.agentName || 'Usuario',
      path: cleanRel,
      status: 'ok',
      message: actor?.summary || `Archivo modificado: ${cleanRel}`,
    });
    return { saved: target, backup: backupPath };
  }

  createFolder(
    relativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor
  ): string {
    if (!approved) {
      throw new Error('Creación de carpeta requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const target = this.safePath(relativePath, root, false);
    if (fs.existsSync(target)) {
      throw new Error('La ruta ya existe.');
    }
    fs.mkdirSync(target, { recursive: true });
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    this.recordOperation('create_folder', cleanRel, 'Carpeta creada', 'ok', root);
    this.emitActivity({
      type: 'folder_created',
      agentId: actor?.agentId,
      agentName: actor?.agentName || 'Usuario',
      path: cleanRel,
      status: 'ok',
      message: `Carpeta creada: ${cleanRel}`,
    });
    return target;
  }

  renameEntry(
    oldRelativePath: string,
    newRelativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor
  ): { from: string; to: string } {
    if (!approved) {
      throw new Error('Renombrar archivo o carpeta requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const srcTarget = this.safePath(oldRelativePath, root, false);
    const dstTarget = this.safePath(newRelativePath, root, false);
    if (!fs.existsSync(srcTarget)) {
      throw new Error('El elemento origen no existe.');
    }
    if (fs.existsSync(dstTarget)) {
      throw new Error('Ya existe un archivo o carpeta con el nombre destino.');
    }
    fs.mkdirSync(path.dirname(dstTarget), { recursive: true });
    fs.renameSync(srcTarget, dstTarget);
    const cleanOld = oldRelativePath.split(/[\\/]+/).join('/');
    const cleanNew = newRelativePath.split(/[\\/]+/).join('/');
    this.recordOperation('rename_entry', cleanOld, `-> ${cleanNew}`, 'ok', root);
    this.setFileAttribution(root, cleanNew, 'modified', actor, `Renombrado desde ${cleanOld}`);
    this.emitActivity({
      type: 'path_renamed',
      agentId: actor?.agentId,
      agentName: actor?.agentName || 'Usuario',
      path: cleanNew,
      status: 'ok',
      message: `Renombrado ${cleanOld} → ${cleanNew}`,
    });
    return { from: cleanOld, to: cleanNew };
  }

  deleteEntry(
    relativePath: string,
    approved = false,
    workspacePath?: string,
    actor?: WorkspaceActor
  ): { deleted: string; backup: string | null } {
    if (!approved) {
      throw new Error('Eliminar archivo o carpeta requiere aprobación explícita.');
    }
    const root = this.activeRoot(workspacePath);
    const target = this.safePath(relativePath, root, false);
    if (!fs.existsSync(target)) {
      throw new Error('El archivo o carpeta no existe.');
    }
    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    let backup: string | null = null;
    if (fs.statSync(target).isFile()) {
      backup = this.createBackupRecord(cleanRel, target, root, 'before-delete-');
      fs.unlinkSync(target);
    } else {
      fs.rmSync(target, { recursive: true, force: false });
    }
    this.recordOperation('delete_entry', cleanRel, 'Eliminado con respaldo previo', 'ok', root);
    this.setFileAttribution(root, cleanRel, 'deleted', actor, 'Eliminado');
    this.emitActivity({
      type: 'path_deleted',
      agentId: actor?.agentId,
      agentName: actor?.agentName || 'Usuario',
      path: cleanRel,
      status: 'warning',
      message: `Eliminado: ${cleanRel}`,
    });
    return { deleted: cleanRel, backup };
  }

  searchInProject(
    query: string,
    workspacePath?: string,
    maxMatches = 120
  ): WorkspaceSearchMatch[] {
    const clean = String(query || '').trim();
    if (!clean) return [];
    const root = this.activeRoot(workspacePath);
    const files = this.listFiles('', root, 400);
    const lowerNeedle = clean.toLowerCase();
    const matches: WorkspaceSearchMatch[] = [];

    for (const entry of files) {
      if (matches.length >= maxMatches) break;
      if (entry.size > 400_000) continue;
      const lowerPath = entry.path.toLowerCase();
      if (/\.(png|jpg|jpeg|webp|gif|ico|woff2?|ttf|pdf|zip|lock)$/i.test(lowerPath)) {
        continue;
      }
      try {
        const text = this.readFile(entry.path, root);
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const lineText = lines[i];
          const col = lineText.toLowerCase().indexOf(lowerNeedle);
          if (col !== -1) {
            matches.push({
              path: entry.path,
              line: i + 1,
              column: col + 1,
              preview: lineText.trim().slice(0, 200),
            });
            if (matches.length >= maxMatches) break;
          }
        }
      } catch {
        continue;
      }
    }
    return matches;
  }

  readBackupContent(
    backupId: string,
    workspacePath?: string
  ): { relative_path: string; content: string; timestamp: string } {
    const root = this.activeRoot(workspacePath);
    const bucket = this.getBackupBucket(root);
    const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
    const cleanId = String(backupId || '').trim();
    const parts = cleanId.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Identificador de backup inválido.');
    }
    const backupFile = path.resolve(bucketDir, ...parts);
    const relFromBucket = path.relative(bucketDir, backupFile);
    if (relFromBucket.startsWith('..') || path.isAbsolute(relFromBucket)) {
      throw new Error('Backup fuera del directorio autorizado.');
    }
    if (
      !fs.existsSync(backupFile) ||
      fs.lstatSync(backupFile).isSymbolicLink() ||
      !fs.statSync(backupFile).isFile()
    ) {
      throw new Error('Backup inexistente.');
    }
    return {
      relative_path: parts.slice(1).join('/'),
      timestamp: parts[0],
      content: fs.readFileSync(backupFile, 'utf-8'),
    };
  }

  createBackupRecord(
    relativePath: string,
    sourceFile: string,
    workspacePath?: string,
    prefix = ''
  ): string {
    const root = this.activeRoot(workspacePath);
    const timestamp = `${prefix}${formatTimestamp()}`;
    const bucket = this.getBackupBucket(root);
    const backupPath = path.join(
      BACKUPS_ROOT,
      bucket,
      timestamp,
      ...relativePath.split(/[\\/]+/)
    );
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    fs.copyFileSync(sourceFile, backupPath);

    const cleanRel = relativePath.split(/[\\/]+/).join('/');
    const backupSize = fs.statSync(backupPath).size;
    const backupSha256 = computeFileSha256(backupPath);
    const record: BackupRecord = {
      id: `${timestamp}/${relativePath}`,
      path: backupPath,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      project_path: root,
    };
    writeBackupManifest(backupPath, {
      id: record.id,
      relative_path: cleanRel,
      timestamp,
      size: backupSize,
      sha256: backupSha256,
      project_path: root,
    });
    this.backupIndex.set(`${bucket}:${record.id}`, record);
    return backupPath;
  }

  listBackups(workspacePath?: string, includeSafety = false): BackupRecord[] {
    const root = workspacePath ? this.validateProjectDir(workspacePath) : this.activePath;
    if (!root) return [];
    const bucket = this.getBackupBucket(root);
    const bucketDir = path.join(BACKUPS_ROOT, bucket);
    if (!fs.existsSync(bucketDir)) return [];

    const records: BackupRecord[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          if (entry.name.endsWith('.manifest.json')) continue;
          const rel = path.relative(bucketDir, full).split(path.sep);
          if (rel.length < 2) continue;
          const timestamp = rel[0];
          if (
            !includeSafety &&
            (timestamp.startsWith('before-restore-') ||
              timestamp.includes('_before_restore'))
          ) {
            continue;
          }
          const relativePath = rel.slice(1).join('/');
          records.push({
            id: `${timestamp}/${relativePath}`,
            path: full,
            relative_path: relativePath,
            timestamp,
            size: fs.statSync(full).size,
            project_path: root,
          });
        }
      }
    };

    walk(bucketDir);
    return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  restoreBackup(
    backupId: string,
    approved = false,
    workspacePath?: string
  ): { restored: string; safety_backup: string } {
    if (!approved) {
      throw new Error('Restauración no autorizada.');
    }
    const root = this.activeRoot(workspacePath);
    const bucket = this.getBackupBucket(root);
    const bucketDir = path.resolve(BACKUPS_ROOT, bucket);
    const cleanId = String(backupId || '').trim();
    const parts = cleanId.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Ruta de backup inválida.');
    }

    const backupFile = path.resolve(bucketDir, ...parts);
    const relFromBucket = path.relative(bucketDir, backupFile);
    if (relFromBucket.startsWith('..') || path.isAbsolute(relFromBucket)) {
      throw new Error('Backup fuera del directorio autorizado.');
    }
    if (
      !fs.existsSync(backupFile) ||
      fs.lstatSync(backupFile).isSymbolicLink() ||
      !fs.statSync(backupFile).isFile()
    ) {
      throw new Error('Backup inexistente.');
    }

    const manifestPath = `${backupFile}.manifest.json`;
    if (fs.existsSync(manifestPath)) {
      let manifest: BackupManifest;
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as BackupManifest;
      } catch {
        throw new Error('Integridad de backup comprometida: manifiesto SHA-256 corrupto.');
      }
      const actualSize = fs.statSync(backupFile).size;
      const actualSha256 = computeFileSha256(backupFile);
      if (manifest.sha256 !== actualSha256 || manifest.size !== actualSize) {
        throw new Error(
          'Integridad de backup comprometida: el checksum SHA-256 o tamaño no coincide.'
        );
      }
    }

    const relTarget = parts.slice(1).join('/');
    const target = this.safePath(relTarget, root, false);
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new Error('El archivo que se restaurará no existe.');
    }

    const safetyBackup = this.createBackupRecord(
      relTarget,
      target,
      root,
      'before-restore-'
    );

    const tmp = `${target}.minato-restore-tmp`;
    try {
      fs.copyFileSync(backupFile, tmp);
      fs.renameSync(tmp, target);
    } catch (err) {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      throw err;
    }

    this.recordOperation('restore_backup', cleanId, target, 'ok', root);
    this.setFileAttribution(root, relTarget, 'restored', undefined, `Restaurado desde ${parts[0]}`);
    this.emitActivity({
      type: 'backup_restored',
      agentName: 'Usuario',
      path: relTarget,
      status: 'ok',
      message: `Versión restaurada: ${relTarget} (${parts[0]})`,
    });
    return { restored: target, safety_backup: safetyBackup };
  }
}
