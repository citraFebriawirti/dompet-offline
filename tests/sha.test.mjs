import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { sha256Js } from '../assets/js/utils.js';

test('sha256Js sama dengan SHA-256 standar', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 200_000]) {
    const d = randomBytes(n);
    assert.equal(Buffer.from(sha256Js(new Uint8Array(d))).toString('hex'), createHash('sha256').update(d).digest('hex'), `panjang ${n}`);
  }
});
