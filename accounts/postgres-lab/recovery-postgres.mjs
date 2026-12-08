import {canonicalRecoveryCode, RECOVERY_CODE_COUNT, recoveryCodeDigest} from '../recovery-code.mjs';
import {PASSWORD_KDF} from '../password-kdf.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
const LOWER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]+$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const hex = (value, length) => typeof value === 'string' && value.length === length && HEX.test(value);
const accountName = value => typeof value === 'string' && value.length >= 3 && value.length <= 24 && !/[^a-zA-Z0-9_]/.test(value);
const unavailable = () => Error('recovery_repository_unavailable');
const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

// Do not infer driver-wide parsers. pg's standard text decoder for int8 is
// used by this adapter; a differently configured executor must adapt first.
function int8(value, min) {
 if (typeof value !== 'string' || value.length < 1 || value.length > 16 ||
     !DECIMAL.test(value) || /[^0-9]/.test(value)) throw unavailable();
 const number = Number(value);
 if (!Number.isSafeInteger(number) || number < min) throw unavailable();
 return number;
}

const SQL = Object.freeze({
 issueRead: 'SELECT id,salt,verifier,password_kdf,auth_epoch,generation FROM snake_lab.recovery_issue_snapshot_v1($1::uuid,$2::text)',
 issue: 'SELECT snake_lab.recovery_issue_v1($1::uuid,$2::bigint,$3::text,$4::bigint,$5::bigint,$6::text,$7::text,$8::text,$9::bytea[]) AS generation',
 redeemRead: 'SELECT id,name_key,auth_epoch,generation FROM snake_lab.recovery_redeem_snapshot_v1($1::uuid,$2::text)',
 codeReady: 'SELECT snake_lab.recovery_code_ready_v1($1::uuid,$2::bigint,$3::bigint,$4::bytea) AS ready',
 consume: 'SELECT snake_lab.recovery_consume_v1($1::uuid,$2::bigint,$3::text,$4::bigint,$5::bigint,$6::bytea,$7::text,$8::text,$9::text) AS changed'
});

// Dormant and internal. Only a trusted dedicated executor may call this
// factory: it owns query deadlines, bounded checkout and autocommit. Do not
// retain bind values in logs/traces. Do not reuse the match authority client
// or set the incarnation from a request, a query against the DB or a fallback.
export function makePostgresRecoveryRepository({execute, ownerIncarnation} = {}) {
 if (typeof execute !== 'function' || typeof ownerIncarnation !== 'string' ||
     ownerIncarnation.length !== 36 || !LOWER_UUID.test(ownerIncarnation) ||
     ownerIncarnation === '00000000-0000-0000-0000-000000000000') throw Error('recovery_repository_configuration_invalid');

 const issueBindings = new WeakMap(), redeemBindings = new WeakMap();

 async function rowFor(sql, values, fields, optional = false) {
  try {
   const result = await execute(sql, [ownerIncarnation, ...values]);
   const rows = result?.rows;
   if (!Array.isArray(rows) || result.rowCount !== rows.length || rows.length > 1 || (!optional && rows.length !== 1))
    throw unavailable();
   if (rows.length === 0) return null;
   const row = rows[0];
   if (!record(row) ||
       Object.keys(row).length !== fields.length || !fields.every(field => Object.hasOwn(row, field))) throw unavailable();
   return row;
  } catch {
   // A driver error, broken row or unacknowledged commit is not retry-safe.
   // Do not leak driver text, binds, query or SQLSTATE to callers.
   throw unavailable();
  }
 }

 async function readIssueSnapshot(sessionDigest) {
  if (!hex(sessionDigest, 64)) return null;
  const row = await rowFor(SQL.issueRead, [sessionDigest],
   ['id','salt','verifier','password_kdf','auth_epoch','generation'], true);
  if (!row) return null;
  const id = int8(row.id, 1), auth_epoch = int8(row.auth_epoch, 0), generation = int8(row.generation, 0);
  if (typeof row.salt !== 'string' || typeof row.verifier !== 'string' ||
      !(row.password_kdf === null || typeof row.password_kdf === 'string')) throw unavailable();
  // Unsupported or damaged text records share the ordinary denied path.
  // The service still runs one verification using its dummy record.
  if (!hex(row.salt, 32) || !hex(row.verifier, 128) ||
      !(row.password_kdf === null || row.password_kdf === PASSWORD_KDF)) return null;
  const snapshot = Object.freeze({id, salt:row.salt, verifier:row.verifier, password_kdf:row.password_kdf, auth_epoch, generation});
  issueBindings.set(snapshot, sessionDigest);
  return snapshot;
 }

 async function issueFromVerifiedSnapshot(input) {
  if (!record(input)) return null;
  const {sessionDigest, snapshot, digests} = input;
  if (!hex(sessionDigest, 64) || issueBindings.get(snapshot) !== sessionDigest ||
      snapshot.generation >= MAX || !Array.isArray(digests) || digests.length !== RECOVERY_CODE_COUNT) return null;
  const batch = [...digests];
  if (batch.some(d => !hex(d, 64)) || new Set(batch).size !== RECOVERY_CODE_COUNT) return null;
  issueBindings.delete(snapshot); // One attempt per verified snapshot, including uncertain receipt.
  const row = await rowFor(SQL.issue, [
   String(snapshot.id), sessionDigest, String(snapshot.auth_epoch), String(snapshot.generation),
   snapshot.salt, snapshot.verifier, snapshot.password_kdf, batch.map(d => Buffer.from(d, 'hex'))
  ], ['generation']);
  if (row.generation === null) return null;
  const generation = int8(row.generation, 1);
  if (generation !== snapshot.generation + 1) throw unavailable();
  return {generation};
 }

 async function readRedeemSnapshot(name, code) {
  if (!accountName(name)) return null;
  const canonical = canonicalRecoveryCode(code);
  if (canonical === null) return null;
  const nameKey = name.toLowerCase();
  const row = await rowFor(SQL.redeemRead, [nameKey], ['id','name_key','auth_epoch','generation'], true);
  let snapshot = null, digest = null;
  if (row) {
   if (row.name_key !== nameKey) throw unavailable();
   snapshot = Object.freeze({
    id: int8(row.id, 1), name_key: nameKey, auth_epoch: int8(row.auth_epoch, 0), generation: int8(row.generation, 1)
   });
   digest = recoveryCodeDigest(snapshot.id, snapshot.generation, canonical);
   if (digest === null) throw unavailable();
  }
  // Same number of bounded statements for well-shaped missing/invalid input.
  // This is not a timing-equality claim. Zero IDs cannot match the SQL tables.
  const ready = await rowFor(SQL.codeReady, [
   snapshot ? String(snapshot.id) : '0',
   snapshot ? String(snapshot.generation) : '0',
   snapshot ? Buffer.from(digest, 'hex') : Buffer.alloc(32)
  ], ['ready']);
  if (typeof ready.ready !== 'boolean' || (ready.ready && !snapshot)) throw unavailable();
  if (!ready.ready) return null;
  redeemBindings.set(snapshot, digest);
  return snapshot;
 }

 async function consumeFromSnapshot(input) {
  if (!record(input)) return false;
  const {snapshot, code, credential} = input;
  const checkedDigest = redeemBindings.get(snapshot);
  if (!checkedDigest || snapshot.auth_epoch >= MAX || !record(credential)) return false;
  const {salt, verifier, password_kdf: kdf} = credential;
  if (kdf !== PASSWORD_KDF || !hex(salt, 32) || !hex(verifier, 128)) return false;
  const digest = recoveryCodeDigest(snapshot.id, snapshot.generation, code);
  if (digest !== checkedDigest) return false;
  redeemBindings.delete(snapshot);
  const row = await rowFor(SQL.consume, [
   String(snapshot.id), snapshot.name_key, String(snapshot.auth_epoch), String(snapshot.generation),
   Buffer.from(checkedDigest, 'hex'), salt, verifier, kdf
  ], ['changed']);
  if (typeof row.changed !== 'boolean') throw unavailable();
  return row.changed;
 }

 return Object.freeze({readIssueSnapshot, issueFromVerifiedSnapshot, readRedeemSnapshot, consumeFromSnapshot});
}
