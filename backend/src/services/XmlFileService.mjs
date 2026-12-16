import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { XMLBuilder, XMLParser, XMLValidator } from 'fast-xml-parser';

/**
 * Secure, atomic, lock-serialized XML storage engine.
 * - Disables DTD / external entity processing (XXE protection)
 * - Prevents path traversal outside dbRoot
 * - Serializes concurrent writes per canonical file path
 * - Writes atomically via temp file + rename
 * - Maintains automatic backups & integrity recovery
 */
export class XmlFileService {
  constructor(dbRoot) {
    if (!dbRoot) {
      throw new Error('XmlFileService requires a valid dbRoot directory');
    }
    this.dbRoot = path.resolve(dbRoot);
    this.backupsRoot = path.join(this.dbRoot, 'Backups');
    this.locks = new Map();

    this.parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      processEntities: true, // Standard 5 XML entities (&amp;, &lt;, etc.) only; DTD/DOCTYPE/ENTITY blocked in validateXmlString
      htmlEntities: false,
      trimValues: true,
      parseTagValue: false, // Keep strings predictable (e.g. phone numbers, dates, IDs)
    });

    this.builder = new XMLBuilder({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      format: true,
      indentBy: '    ',
      suppressEmptyNode: false,
      processEntities: true,
    });
  }

  /**
   * Resolves a relative path inside dbRoot and blocks traversal or invalid segments.
   */
  resolveSafePath(relativePath) {
    if (!relativePath || typeof relativePath !== 'string') {
      throw new Error('Invalid XML path');
    }
    if (relativePath.includes('\0')) {
      throw new Error('Null byte detected in path');
    }
    const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (path.isAbsolute(normalized)) {
      throw new Error('Absolute paths are not allowed');
    }
    const resolved = path.resolve(this.dbRoot, normalized);
    const rootWithSep = this.dbRoot.endsWith(path.sep)
      ? this.dbRoot
      : `${this.dbRoot}${path.sep}`;

    if (resolved !== this.dbRoot && !resolved.startsWith(rootWithSep)) {
      throw new Error(`Path traversal blocked: ${relativePath}`);
    }
    return resolved;
  }

  /**
   * Validates raw XML string and blocks DOCTYPE/ENTITY declarations (XXE prevention).
   */
  validateXmlString(xmlContent) {
    if (typeof xmlContent !== 'string' || !xmlContent.trim()) {
      throw new Error('XML content must be a non-empty string');
    }
    if (/<!DOCTYPE/i.test(xmlContent) || /<!ENTITY/i.test(xmlContent)) {
      throw new Error('Security violation: DOCTYPE and ENTITY declarations are forbidden');
    }
    const validation = XMLValidator.validate(xmlContent);
    if (validation !== true) {
      const msg = validation?.err?.msg || 'Malformed XML';
      throw new Error(`XML validation failed: ${msg}`);
    }
    return true;
  }

  /**
   * Serializes async operations per file path to prevent race conditions.
   */
  async withFileLock(relativePath, fn) {
    const safePath = this.resolveSafePath(relativePath);
    const previous = this.locks.get(safePath) || Promise.resolve();

    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.locks.set(safePath, chained);

    await previous;
    try {
      return await fn(safePath);
    } finally {
      release();
      if (this.locks.get(safePath) === chained) {
        this.locks.delete(safePath);
      }
    }
  }

  async ensureDatabaseDirectories() {
    const dirs = [
      'Users',
      'Employees',
      'Managers',
      'Indexes',
      'Departments',
      'Attendance',
      'Breaks',
      'Alerts',
      'Monitoring',
      'Settings',
      'AuditLogs',
      'Backups',
    ];
    await fs.mkdir(this.dbRoot, { recursive: true });
    await Promise.all(
      dirs.map((d) => fs.mkdir(path.join(this.dbRoot, d), { recursive: true })),
    );
  }

  async exists(relativePath) {
    const safePath = this.resolveSafePath(relativePath);
    try {
      await fs.access(safePath);
      return true;
    } catch {
      return false;
    }
  }

  async listXmlFiles(relativeDir) {
    const safeDir = this.resolveSafePath(relativeDir);
    try {
      const entries = await fs.readdir(safeDir, { withFileTypes: true });
      return entries
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.xml'))
        .map((e) => e.name)
        .sort();
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  buildXml(dataObject) {
    const body = this.builder.build(dataObject);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${body.trimEnd()}\n`;
    this.validateXmlString(xml);
    return xml;
  }

  parseXml(xmlString) {
    this.validateXmlString(xmlString);
    return this.parser.parse(xmlString);
  }

  async readXmlFile(relativePath, { defaultValue = null, recoverFromBackup = true } = {}) {
    const safePath = this.resolveSafePath(relativePath);
    try {
      const raw = await fs.readFile(safePath, 'utf8');
      return this.parseXml(raw);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return defaultValue;
      }
      if (recoverFromBackup) {
        const backupData = await this.readLatestBackup(relativePath);
        if (backupData !== null) {
          return backupData;
        }
      }
      throw err;
    }
  }

  async writeXmlFile(relativePath, dataObject, { createBackup = true } = {}) {
    return this.withFileLock(relativePath, async (safePath) => {
      await fs.mkdir(path.dirname(safePath), { recursive: true });

      if (createBackup) {
        await this.#backupExistingFile(relativePath, safePath);
      }

      const xml = this.buildXml(dataObject);
      await this.#atomicWrite(safePath, xml);
      return dataObject;
    });
  }

  async createXmlFile(relativePath, dataObject) {
    return this.withFileLock(relativePath, async (safePath) => {
      try {
        await fs.access(safePath);
        throw new Error(`XML file already exists: ${relativePath}`);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      await fs.mkdir(path.dirname(safePath), { recursive: true });
      const xml = this.buildXml(dataObject);
      await this.#atomicWrite(safePath, xml);
      return dataObject;
    });
  }

  async updateXmlFile(relativePath, updaterFn, { defaultValue = null } = {}) {
    return this.withFileLock(relativePath, async (safePath) => {
      let current = null;
      try {
        const raw = await fs.readFile(safePath, 'utf8');
        current = this.parseXml(raw);
      } catch (err) {
        if (err.code === 'ENOENT') {
          if (defaultValue === null) {
            throw new Error(`XML file not found for update: ${relativePath}`);
          }
          current = typeof defaultValue === 'function' ? defaultValue() : structuredClone(defaultValue);
        } else {
          throw err;
        }
      }

      const nextData = await updaterFn(structuredClone(current));
      await fs.mkdir(path.dirname(safePath), { recursive: true });
      await this.#backupExistingFile(relativePath, safePath);
      const xml = this.buildXml(nextData);
      await this.#atomicWrite(safePath, xml);
      return nextData;
    });
  }

  /**
   * Deletion requires explicit authorization metadata to prevent accidental data loss.
   */
  async deleteXmlFile(relativePath, authContext) {
    if (!authContext || authContext.authorized !== true || !authContext.reason) {
      throw new Error('Explicit authorization and reason required to delete XML files');
    }
    return this.withFileLock(relativePath, async (safePath) => {
      await this.#backupExistingFile(relativePath, safePath);
      await fs.unlink(safePath);
      return { deleted: true, path: relativePath, reason: authContext.reason };
    });
  }

  /**
   * Generates sequential unique IDs like EMP001, USR001, MGR001 using an atomic counter XML file.
   */
  async generateUniqueId(prefix, minDigits = 3) {
    const cleanPrefix = String(prefix).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanPrefix) {
      throw new Error('Invalid ID prefix');
    }

    const counterFile = 'Indexes/Counters.xml';
    let nextNumber = 1;

    await this.updateXmlFile(
      counterFile,
      (doc) => {
        const root = doc.Counters || {};
        const counters = this.ensureArray(root.Counter);
        const existing = counters.find((c) => c.Prefix === cleanPrefix);
        if (existing) {
          nextNumber = Number(existing.LastNumber || 0) + 1;
          existing.LastNumber = String(nextNumber);
          existing.UpdatedAt = new Date().toISOString();
        } else {
          nextNumber = 1;
          counters.push({
            Prefix: cleanPrefix,
            LastNumber: String(nextNumber),
            UpdatedAt: new Date().toISOString(),
          });
        }
        return { Counters: { Counter: counters } };
      },
      { defaultValue: { Counters: { Counter: [] } } },
    );

    return `${cleanPrefix}${String(nextNumber).padStart(minDigits, '0')}`;
  }

  /**
   * Ensures a parsed XML list field is always returned as an array.
   */
  ensureArray(value) {
    if (value === undefined || value === null || value === '') return [];
    return Array.isArray(value) ? value : [value];
  }

  async verifyIntegrity(relativePath) {
    const safePath = this.resolveSafePath(relativePath);
    const raw = await fs.readFile(safePath, 'utf8');
    this.validateXmlString(raw);
    const parsed = this.parser.parse(raw);
    const checksum = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    return { valid: true, path: relativePath, checksum, rootKeys: Object.keys(parsed) };
  }

  async readLatestBackup(relativePath) {
    try {
      const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const backupFile = path.join(this.backupsRoot, `${normalized}.bak`);
      const raw = await fs.readFile(backupFile, 'utf8');
      return this.parseXml(raw);
    } catch {
      return null;
    }
  }

  async restoreFromBackup(relativePath) {
    return this.withFileLock(relativePath, async (safePath) => {
      const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const backupFile = path.join(this.backupsRoot, `${normalized}.bak`);
      const raw = await fs.readFile(backupFile, 'utf8');
      this.validateXmlString(raw);
      await fs.mkdir(path.dirname(safePath), { recursive: true });
      await this.#atomicWrite(safePath, raw);
      return this.parser.parse(raw);
    });
  }

  async #backupExistingFile(relativePath, safePath) {
    try {
      const currentRaw = await fs.readFile(safePath, 'utf8');
      const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      const backupFile = path.join(this.backupsRoot, `${normalized}.bak`);
      await fs.mkdir(path.dirname(backupFile), { recursive: true });
      await this.#atomicWrite(backupFile, currentRaw);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        throw err;
      }
    }
  }

  async #atomicWrite(targetPath, content) {
    const dir = path.dirname(targetPath);
    const base = path.basename(targetPath);
    const tmpPath = path.join(
      dir,
      `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(tmpPath, targetPath);
  }
}
