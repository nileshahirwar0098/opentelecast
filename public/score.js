// Cricket scoring for the scorer's pad. A delivery is a short code: '0' to '6' runs off the bat, 'W' a wicket,
// or an extra followed by the runs taken on it: 'wd0' a wide, 'nb4' a no ball hit for four, 'b2' two byes, 'lb1' one leg bye.
const CODE = /^(wd|nb|lb|b)?([0-6])$/;
const LABEL = { '': (n) => `${n}`, wd: (n) => (n ? `Wd+${n}` : 'Wd'), nb: (n) => (n ? `Nb+${n}` : 'Nb'), b: (n) => `${n}b`, lb: (n) => `${n}lb` };

export const valid = (code) => code === 'W' || CODE.test(code);

// Totals for one innings. over: the deliveries of the over in progress, or of the last full over until the next ball.
export function tally(balls) {
  let runs = 0, wkts = 0, legal = 0, over = [], full = false;
  for (const code of balls) {
    if (full) [over, full] = [[], false];
    let fair = true;
    if (code === 'W') {
      wkts++;
      over.push('W');
    } else {
      const [, x = '', r] = CODE.exec(code);
      fair = x !== 'wd' && x !== 'nb'; // wides and no balls cost a run and get bowled again
      runs += Number(r) + (fair ? 0 : 1);
      over.push(LABEL[x](Number(r)));
    }
    if (fair) full = ++legal % 6 === 0;
  }
  return { runs, wkts, balls: legal, overs: `${Math.floor(legal / 6)}.${legal % 6}`, over };
}

// What viewers see. match: { teams: [batting first, bowling first], overs: limit or 0, inns: [codes, codes], done }.
export function summary({ teams, overs, inns, done }) {
  const i = inns.length - 1, now = tally(inns[i]);
  const bat = teams[i], bowl = teams[1 - i];
  let note = '';
  if (i === 1) {
    const need = tally(inns[0]).runs + 1 - now.runs, left = overs * 6 - now.balls;
    if (need <= 0) note = `${bat} won`;
    else if (done || (overs && left <= 0)) note = need === 1 ? 'Match tied' : `${bowl} won by ${need - 1} run${need === 2 ? '' : 's'}`;
    else note = overs ? `Need ${need} off ${left}` : `Need ${need}`;
  }
  return { bat, runs: now.runs, wkts: now.wkts, overs: now.overs, over: now.over, note };
}

// The moments worth a caption and a replay.
export function highlight(code) {
  if (code === 'W') return 'WICKET';
  const r = CODE.exec(code)?.[2];
  return r === '4' ? 'FOUR' : r === '6' ? 'SIX' : '';
}
