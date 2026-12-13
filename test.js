import assert from 'node:assert/strict';
import { pick } from './public/director.js';

const quiet = { id: 'a', score: 0.01 }, busy = { id: 'b', score: 0.2 }, alsoBusy = { id: 'c', score: 0.21 };
assert.equal(pick('action', [quiet, busy], null, 0), 'b', 'nothing on air: take the busiest');
assert.equal(pick('action', [quiet, busy], 'gone', 0), 'b', 'the camera on air left');
assert.equal(pick('action', [], 'a', 0), null, 'no cameras');
assert.equal(pick('action', [quiet, busy], 'a', 1), 'a', 'hold the shortest shot');
assert.equal(pick('action', [quiet, busy], 'a', 4), 'b', 'cut to the action');
assert.equal(pick('action', [busy, alsoBusy], 'b', 10), 'b', 'about as busy: no cut');
assert.equal(pick('action', [busy, alsoBusy], 'b', 21), 'c', 'longest shot reached: cut anyway');
assert.equal(pick('action', [busy], 'b', 99), 'b', 'one camera');
assert.equal(pick('action', [{ id: 'a', score: 0 }, { id: 'b', score: 0.003 }], 'a', 5), 'a', 'sensor noise is not action');
assert.equal(pick('fast', [quiet, busy], 'a', 2), 'b', 'fast cuts sooner');
assert.equal(pick('action', [quiet, busy], 'a', 2), 'a', '...than follow the action');
assert.equal(pick('calm', [quiet, busy], 'a', 5), 'a', 'calm holds longer');
assert.equal(pick('manual', [quiet, busy], 'a', 99), 'a', 'manual never cuts');
assert.equal(pick('grid', [quiet, busy], null, 0), 'b', 'grid still keeps a camera on air for the sound');
console.log('director ok');
