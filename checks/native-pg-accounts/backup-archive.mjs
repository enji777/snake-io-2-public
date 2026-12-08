import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const MAX_BYTES = 64 * 1024 * 1024;
const MIN_BYTES = 16;
const PGDMP = Buffer.from('PGDMP');
const MISMATCH = 'backup_archive_integrity_mismatch';

function mismatch() {
  const err = new Error(MISMATCH);
  err.code = MISMATCH;
  return err;
}

function isOwner(stat) {
  return typeof process.geteuid !== 'function' || stat.uid === BigInt(process.geteuid());
}

function isPrivateDirectory(stat) {
  return stat.isDirectory() && isOwner(stat) && (stat.mode & 0o7077n) === 0n;
}

function isPrivateFile(stat) {
  return stat.isFile() && isOwner(stat) && stat.nlink === 1n && (stat.mode & 0o7177n) === 0n;
}

function sameNode(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function sameFileVersion(left, right) {
  return sameNode(left, right) && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

async function inspectArchive(root, filename, receipt, keepOpen) {
  let file;
  try {
    if (typeof filename !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,247}\.backup$/u.test(filename) ||
        // In JavaScript, the dollar anchor also accepts a trailing newline.
        !filename.endsWith('.backup') || typeof constants.O_NOFOLLOW !== 'number') {
      throw mismatch();
    }

    const directory = resolve(root);
    const path = join(directory, filename);
    const beforeDir = await lstat(directory, { bigint: true });
    if (!isPrivateDirectory(beforeDir)) throw mismatch();
    const beforePath = await lstat(path, { bigint: true });
    if (!isPrivateFile(beforePath) ||
        beforePath.size < BigInt(MIN_BYTES) || beforePath.size > BigInt(MAX_BYTES)) {
      throw mismatch();
    }

    // O_NONBLOCK prevents waiting on a pipe substituted between lstat and open.
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const beforeFile = await file.stat({ bigint: true });
    if (!isPrivateFile(beforeFile) || !sameFileVersion(beforePath, beforeFile)) {
      throw mismatch();
    }

    const bytes = Number(beforeFile.size);
    let expectedDigest;
    if (keepOpen) {
      const expectedBytes = receipt?.bytes;
      const sha256 = receipt?.sha256;
      if (!Number.isSafeInteger(expectedBytes) || expectedBytes !== bytes ||
          typeof sha256 !== 'string' || sha256.length !== 64 || !/^[a-f0-9]{64}$/u.test(sha256)) {
        throw mismatch();
      }
      expectedDigest = Buffer.from(sha256, 'hex');
    }

    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(Math.min(bytes, 64 * 1024));
    let offset = 0;
    while (offset < bytes) {
      const length = Math.min(buffer.length, bytes - offset);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await file.read(buffer, filled, length - filled, offset + filled);
        if (!bytesRead) throw mismatch();
        filled += bytesRead;
      }
      if (!offset && !buffer.subarray(0, PGDMP.length).equals(PGDMP)) throw mismatch();
      hash.update(buffer.subarray(0, filled));
      offset += filled;
    }

    const [afterFile, afterPath, afterDir] = await Promise.all([
      file.stat({ bigint: true }), lstat(path, { bigint: true }), lstat(directory, { bigint: true }),
    ]);
    if (!isPrivateFile(afterFile) || !isPrivateFile(afterPath) || !isPrivateDirectory(afterDir) ||
        !sameFileVersion(beforeFile, afterFile) || !sameFileVersion(beforeFile, afterPath) ||
        !sameNode(beforeDir, afterDir)) {
      throw mismatch();
    }

    const digest = hash.digest();
    if (keepOpen) {
      if (!timingSafeEqual(digest, expectedDigest)) throw mismatch();
      const verifiedFile = file;
      file = undefined;
      return verifiedFile;
    }

    await file.close();
    file = undefined;
    return { sha256: digest.toString('hex'), bytes };
  } catch {
    // All filesystem, format, and digest failures intentionally look the same.
    await file?.close().catch(() => {});
    throw mismatch();
  }
}

/** Seal a local fixture archive; pg_restore is responsible for parsing the archive. */
export async function sealBackupArchive(root, filename) {
  return inspectArchive(root, filename, undefined, false);
}

/**
 * Open and verify a local fixture archive. The returned read-only descriptor is
 * at offset zero. Use it directly (no path re-open) and always close it.
 * The private workspace must not have a concurrent writer during restore.
 */
export async function openVerifiedBackupArchive(root, filename, receipt) {
  return inspectArchive(root, filename, receipt, true);
}
