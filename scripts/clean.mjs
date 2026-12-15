import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const targets = [
  'dist',
  'packages/core/dist',
  'packages/storage-sqlite/dist',
  'packages/adapter-grammy/dist',
  'apps/demo-bot/dist',
  'coverage',
];

for (const target of targets) {
  rmSync(resolve(target), { recursive: true, force: true });
}
console.log('cleaned build output');
