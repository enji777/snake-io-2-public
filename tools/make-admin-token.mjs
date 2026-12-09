#!/usr/bin/env node
// Создаёт случайный админ-токен и его SHA-256.
//   node tools/make-admin-token.mjs
// Токен сохрани в менеджере паролей — им входишь на /admin.
// На сервер (Render → Environment) кладёшь ТОЛЬКО хеш: SNAKE_ADMIN_TOKEN_SHA256=<хеш>.
import {randomBytes,createHash} from 'node:crypto';
const token=randomBytes(32).toString('base64url');
const hash=createHash('sha256').update(token).digest('hex');
console.log('Админ-токен (никому не отправляй, в Git не клади):');
console.log('  '+token);
console.log('\nДля Render → Environment:');
console.log('  SNAKE_ADMIN_TOKEN_SHA256='+hash);
