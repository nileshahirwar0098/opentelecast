import assert from 'node:assert/strict';
import { pick, weigh } from '../public/director.js';
import { highlight, summary, tally, valid } from '../public/score.js';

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

assert.equal(weigh(0.2), 0.2, 'no reports: no penalty');
assert.equal(weigh(0.2, { steady: null }), 0.2, 'no motion sensor: no penalty');
assert.equal(weigh(0.2, { steady: false }), 0.05, 'shaking');
assert.equal(weigh(0.2, { steady: true, upright: true }), 0.1, 'upright');
const shaky = { id: 'h', score: weigh(0.06, { steady: false }) }, tripod = { id: 't', score: weigh(0.03, { steady: true }) };
assert.equal(pick('action', [shaky, tripod], null, 0), 't', 'a steady camera beats a shaking one that moves twice as much');
console.log('director ok');

assert.deepEqual(tally(['1', '4', 'wd0', 'W', 'nb6', 'b2', '0', 'lb1']), {
  runs: 16, wkts: 1, balls: 6, overs: '1.0', over: ['1', '4', 'Wd', 'W', 'Nb+6', '2b', '0', '1lb'],
}, 'extras cost a run and are bowled again; byes count as balls');
assert.deepEqual(tally(['1', '1', '1', '1', '1', '1', 'wd2']).over, ['Wd+2'], 'a new over starts at the next delivery');
assert.equal(tally(['1', '1', '1', '1', '1', '1', 'wd2']).overs, '1.0', 'a wide is not a ball of the over');
assert.equal(tally([]).overs, '0.0');
const match = { teams: ['Rangers', 'Strikers'], overs: 2, inns: [['6', '6', '1'], ['4']] };
assert.deepEqual(summary(match), { bat: 'Strikers', runs: 4, wkts: 0, overs: '0.1', over: ['4'], note: 'Need 10 off 11' });
assert.equal(summary({ ...match, inns: [['6'], ['4', '4']] }).note, 'Strikers won');
assert.equal(summary({ ...match, inns: [['6'], ['2', '2', '2']], done: true }).note, 'Match tied');
assert.equal(summary({ ...match, inns: [['6', '4'], ['2', '2']], done: true }).note, 'Rangers won by 6 runs', 'ended early');
assert.equal(summary({ ...match, inns: [['6', '6'], ['1', '1', '1', '1', '1', '1', '1', '1', '1', '1', '1', '0']] }).note, 'Rangers won by 1 run', 'overs used up');
assert.equal(summary({ ...match, overs: 0, inns: [['6'], ['1']] }).note, 'Need 6', 'no overs limit');
assert.equal(summary({ ...match, inns: [['6', 'W']] }).note, '', 'first innings');
assert.deepEqual([highlight('4'), highlight('nb6'), highlight('W'), highlight('2'), highlight('wd0')], ['FOUR', 'SIX', 'WICKET', '', '']);
assert.deepEqual(['0', 'W', 'lb4', 'wd0', '7', 'x1', 'w', ''].map(valid), [true, true, true, true, false, false, false, false]);
console.log('score ok');
