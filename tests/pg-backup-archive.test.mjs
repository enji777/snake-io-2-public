import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, link, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openVerifiedBackupArchive, sealBackupArchive } from '../checks/native-pg-accounts/backup-archive.mjs';

const FILENAME = 'fixture.backup';
const SAMPLE = Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(140 * 1024, 17)]);
const INVALID = { code: 'backup_archive_integrity_mismatch', message: 'backup_archive_integrity_mismatch' };
const options = { skip: typeof constants.O_NOFOLLOW !== 'number' };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pg-backup-archive-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, FILENAME), SAMPLE, { mode: 0o600 });
  return root;
}

test('seal produces exact receipt and verified open returns a read-only descriptor at offset zero', options, async t => {
  const root = await fixture(t);
  const receipt = await sealBackupArchive(root, FILENAME);
  assert.deepEqual(receipt, {
    bytes: SAMPLE.length,
    sha256: createHash('sha256').update(SAMPLE).digest('hex'),
  });
  const file = await openVerifiedBackupArchive(root, FILENAME, receipt);
  try {
    const header = Buffer.alloc(5);
    assert.equal((await file.read(header, 0, header.length, null)).bytesRead, 5);
    assert.equal(String(header), 'PGDMP');
    await assert.rejects(file.write(Buffer.from('x'), 0, 1, 0), { code: 'EBADF' });
  } finally {
    await file.close();
  }
});

test('same-size archive mutation and altered receipts fail verification', options, async t => {
  const root = await fixture(t);
  const receipt = await sealBackupArchive(root, FILENAME);
  const altered = Buffer.from(SAMPLE);
  altered[altered.length - 1] ^= 1;
  await writeFile(join(root, FILENAME), altered);
  await assert.rejects(openVerifiedBackupArchive(root, FILENAME, receipt), INVALID);
  await writeFile(join(root, FILENAME), SAMPLE);
  for (const bad of [null, { ...receipt, bytes: 42 }, { ...receipt, sha256: 'a'.repeat(64) },
    { ...receipt, sha256: receipt.sha256 + '\n' }]) {
    await assert.rejects(openVerifiedBackupArchive(root, FILENAME, bad), INVALID);
  }
  await assert.rejects(openVerifiedBackupArchive(root, FILENAME), INVALID);
});

test('unsafe basenames, symlinked root or files, and hardlinked files fail', options, async t => {
  const root = await fixture(t);
  const receipt = await sealBackupArchive(root, FILENAME);
  const alias = join(root, 'directory-alias');
  await symlink(root, alias, 'dir');
  await symlink(FILENAME, join(root, 'alias.backup'));
  await assert.rejects(openVerifiedBackupArchive(alias + '/', FILENAME, receipt), INVALID);
  for (const name of [join(root, FILENAME), '../' + FILENAME, './' + FILENAME, 'sub/' + FILENAME,
    '..\\' + FILENAME, FILENAME + '\n', 'alias.backup']) {
    await assert.rejects(sealBackupArchive(root, name), INVALID);
    await assert.rejects(openVerifiedBackupArchive(root, name, receipt), INVALID);
  }
  await link(join(root, FILENAME), join(root, 'hardlink.backup'));
  await assert.rejects(openVerifiedBackupArchive(root, FILENAME, receipt), INVALID);
});

test('rejects non-private modes, missing magic, truncated headers and archives above the limit', options, async t => {
  const root = await fixture(t);
  const path = join(root, FILENAME);
  const receipt = await sealBackupArchive(root, FILENAME);
  await chmod(path, 0o640);
  await assert.rejects(openVerifiedBackupArchive(root, FILENAME, receipt), INVALID);
  await chmod(path, 0o600);
  await chmod(root, 0o750);
  await assert.rejects(openVerifiedBackupArchive(root, FILENAME, receipt), INVALID);
  await chmod(root, 0o700);
  for (const data of [Buffer.alloc(64), Buffer.from('PGDMP'), SAMPLE.subarray(0, SAMPLE.length - 1)]) {
    await writeFile(path, data);
    await assert.rejects(openVerifiedBackupArchive(root, FILENAME, receipt), INVALID);
    if (data.length < 65) await assert.rejects(sealBackupArchive(root, FILENAME), INVALID);
  }
  await truncate(path, 64 * 1024 * 1024 + 1);
  await assert.rejects(sealBackupArchive(root, FILENAME), INVALID);
});
