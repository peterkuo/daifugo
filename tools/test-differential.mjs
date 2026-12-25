// Gate 1: Independent Reference Model differential testing (no code shared with daifugo-core.js)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../daifugo-core.js');

// Independent reference definitions
const REF_NORMAL = [11, 12, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]; // face 0=A..12=K
const refIsJoker = id => id === 52 || id === 53;
const refSuit = id => refIsJoker(id) ? -1 : Math.floor(id / 13);
const refFace = id => refIsJoker(id) ? (id === 52 ? 13 : 14) : (id % 13);
const refRankFace = (f, rev) => rev ? 12 - REF_NORMAL[f] : REF_NORMAL[f];

function refClassify(cards) {
  if (!cards.length || cards.length > 4) return null;
  if (new Set(cards).size !== cards.length) return null;
  const jokers = cards.filter(refIsJoker);
  const normals = cards.filter(c => !refIsJoker(c));
  if (!normals.length) {
    if (jokers.length === 1) return { count: 1, baseFace: null, jokerOnly: true, singleJoker: true, suits: [], hasEight: false, isS3: false, jokerUsed: 1 };
    if (jokers.length === 2) return { count: 2, baseFace: null, jokerOnly: true, singleJoker: false, suits: [], hasEight: false, isS3: false, jokerUsed: 2 };
    return null;
  }
  const f0 = refFace(normals[0]);
  if (normals.some(c => refFace(c) !== f0)) return null;
  const suits = [...new Set(normals.map(refSuit))].sort((a, b) => a - b);
  return {
    count: cards.length,
    baseFace: f0,
    jokerOnly: false,
    singleJoker: false,
    suits,
    hasEight: f0 === 7,
    isS3: cards.length === 1 && normals[0] === 41,
    jokerUsed: jokers.length
  };
}

function refCanBeat(p, t, rules, rev, lock) {
  if (!p) return false;
  if (!t) return true;
  if (rules.spade3Return && t.singleJoker && p.isS3) return true;
  if (p.count !== t.count) return false;
  if (rules.shibari && lock && p.suits.some(s => !lock.includes(s))) return false;
  const pr = p.jokerOnly ? 13 : refRankFace(p.baseFace, rev);
  const tr = t.jokerOnly ? 13 : refRankFace(t.baseFace, rev);
  return pr > tr;
}

function refShouldLock(prev, next, rules) {
  if (!rules.shibari || !prev || !next) return null;
  if (prev.count !== next.count || prev.jokerUsed > 0 || next.jokerUsed > 0) return null;
  if (prev.suits.length !== prev.count || next.suits.length !== next.count) return null;
  if (JSON.stringify(prev.suits) === JSON.stringify(next.suits)) return next.suits.slice();
  return null;
}

// 1. Exhaustive rank ordering & revolution check
for (const rev of [false, true]) {
  for (let f = 0; f < 13; f++) {
    assert.equal(Core.rankOfFace(f, rev), refRankFace(f, rev));
  }
  assert.equal(Core.rankOfCard(52, rev), 13);
  assert.equal(Core.rankOfCard(53, rev), 13);
}
assert.equal(Core.rankOfCard(2, false), 0);   // C3 lowest normal
assert.equal(Core.rankOfCard(1, false), 12);  // C2 highest normal
assert.equal(Core.rankOfCard(2, true), 12);   // C3 highest in rev
assert.equal(Core.rankOfCard(1, true), 0);    // C2 lowest in rev
assert.equal(Core.SPADE_3, 41);

// 2. Differential check across 4,000 random play-vs-table matchups under both presets & custom rules
const rng = Core.makeRng(20261225);
const ruleSets = [
  Core.normalizeRules(Core.RULE_PRESETS.japan),
  Core.normalizeRules(Core.RULE_PRESETS.president),
  Core.normalizeRules({ playerCount: 3, jokerCount: 2, revolution: true, eightCut: false, spade3Return: true, shibari: true, miyakoOchi: false }),
  Core.normalizeRules({ playerCount: 4, jokerCount: 0, revolution: true, eightCut: true, spade3Return: false, shibari: false, miyakoOchi: true })
];

let checks = 0;
for (let i = 0; i < 4000; i++) {
  const rules = ruleSets[i % ruleSets.length];
  const rev = rng() < 0.5;
  const sz1 = 1 + Math.floor(rng() * 4);
  const sz2 = 1 + Math.floor(rng() * 4);
  const deck = Core.buildDeck(rules);
  const pick = sz => {
    const sh = Core.shuffleDeck(deck, Math.floor(rng() * 1e9));
    return sh.slice(0, sz);
  };
  const c1 = pick(sz1);
  const c2 = pick(sz2);
  const core1 = Core.classifyPlay(c1);
  const ref1 = refClassify(c1);
  assert.equal(Boolean(core1), Boolean(ref1));
  const core2 = Core.classifyPlay(c2);
  const ref2 = refClassify(c2);
  assert.equal(Boolean(core2), Boolean(ref2));
  if (core1 && core2) {
    const lock = rng() < 0.35 ? [Math.floor(rng() * 4)] : null;
    assert.equal(Core.canBeat(core1, core2, rules, rev, lock), refCanBeat(ref1, ref2, rules, rev, lock));
    assert.deepEqual(Core.shouldLockSuits(core2, core1, rules), refShouldLock(ref2, ref1, rules));
    checks++;
  }
}

// 3. Explicit edge-case checks: Revolution flip, Counter-Revolution, 8-Cut, Spade-3 Return, Shibari, Miyako-ochi, Trick pass-to-next
{
  const rules = Core.normalizeRules(Core.RULE_PRESETS.japan);
  // Revolution flips mid-trick so 4xK loses to 4x4!
  let st = Core.createRound({
    rules,
    hands: [[2, 15, 28, 41, 0], [3, 16, 29, 42], [12, 25, 38, 51], [1, 14]],
    startSeat: 0, skipExchange: true
  });
  let r = Core.applyPlay(st, 0, [2, 15, 28, 41]); // quad 3s -> Revolution ON!
  assert.equal(r.ok, true);
  assert.equal(r.state.revolution, true);
  // In revolution, quad Ks (rank 2) CANNOT beat quad 3s (rank 12)
  assert.equal(Core.applyPlay(r.state, 1, [12, 25, 38, 51]).ok, false);
  // Pass back around? Wait seat 1 actually holds quad 4s [3,16,29,42] (rank 11 < 12) -> also cannot beat quad 3!
  assert.equal(Core.applyPlay(r.state, 1, [3, 16, 29, 42]).ok, false);

  // Counter-revolution: start rev=false, lead quad 6s (rank 3 -> rev rank 9), quad 3s beats it (rev rank 12)!
  let st2 = Core.createRound({
    rules,
    hands: [[5, 18, 31, 44, 0], [2, 15, 28, 41, 1], [7], [8]],
    startSeat: 0, skipExchange: true
  });
  r = Core.applyPlay(st2, 0, [5, 18, 31, 44]); // rev turns ON, table is 6s (rev rank 9)
  assert.equal(r.state.revolution, true);
  const r2 = Core.applyPlay(r.state, 1, [2, 15, 28, 41]); // quad 3s (rev rank 12) beats 6s, and flips rev back OFF!
  assert.equal(r2.ok, true);
  assert.equal(r2.state.revolution, false);

  // Spade-3 beats single Joker even under suit lock & clears trick
  let st3 = Core.createRound({
    rules,
    hands: [[41, 4], [53, 5], [6], [7]],
    startSeat: 1, skipExchange: true
  });
  st3 = Core.applyPlay(st3, 1, [53]).state;
  st3 = Core.applyPass(st3, 2).state;
  st3 = Core.applyPass(st3, 3).state;
  st3.lockedSuits = [2]; // even with heart lock!
  const s3res = Core.applyPlay(st3, 0, [41]);
  assert.equal(s3res.ok, true);
  assert.equal(s3res.state.tablePlay, null);
  assert.equal(s3res.state.currentTurn, 0);

  // 8-Cut clears trick and keeps turn
  let st4 = Core.createRound({
    rules,
    hands: [[7, 2], [1], [12], [11]],
    startSeat: 0, skipExchange: true
  });
  const e8 = Core.applyPlay(st4, 0, [7]);
  assert.equal(e8.ok, true);
  assert.equal(e8.state.tablePlay, null);
  assert.equal(e8.state.currentTurn, 0);

  // 4x8 triggers BOTH revolution AND 8-cut!
  let st5 = Core.createRound({
    rules,
    hands: [[7, 20, 33, 46, 2], [1], [12], [11]],
    startSeat: 0, skipExchange: true
  });
  const r8 = Core.applyPlay(st5, 0, [7, 20, 33, 46]);
  assert.equal(r8.ok, true);
  assert.equal(r8.state.revolution, true);
  assert.equal(r8.state.tablePlay, null);
  assert.equal(r8.state.currentTurn, 0);

  // Miyako-ochi: seat 1 was Daifugo, seat 0 empties first -> seat 1 drops to Daihinmin (4th place)!
  let st6 = Core.createRound({
    rules,
    prevClasses: [1, 0, 2, 3],
    hands: [[4], [1, 14], [12], [11, 24]],
    startSeat: 0, skipExchange: true
  });
  const mo = Core.applyPlay(st6, 0, [4]).state;
  assert.equal(mo.fallen[1], true);
  assert.equal(mo.miyakoOchiSeat, 1);
  assert.equal(mo.phase, 'playing');
  // Seat 2 finishes 2nd -> Seat 3 left active gets 3rd -> Seat 1 gets 4th!
  assert.equal(mo.currentTurn, 2); // skips fallen seat 1!
  const mo2 = Core.applyPlay(mo, 2, [12]).state;
  assert.equal(mo2.phase, 'finished');
  assert.deepEqual(mo2.finishOrder, [0, 2, 3, 1]);
  assert.deepEqual(mo2.roundDeltas, [3, -3, 1, -1]);

  // Trick flow when lastPlaySeat emptied their hand and everyone else passed
  let st7 = Core.createRound({
    rules: Core.normalizeRules(Core.RULE_PRESETS.president),
    hands: [[2], [0, 1], [12, 25], [11, 24]],
    startSeat: 0, skipExchange: true
  });
  st7 = Core.applyPlay(st7, 0, [2]).state;
  st7 = Core.applyPass(st7, 1).state;
  st7 = Core.applyPass(st7, 2).state;
  st7 = Core.applyPass(st7, 3).state;
  assert.equal(st7.tablePlay, null);
  assert.equal(st7.currentTurn, 1); // next active clockwise after emptied seat 0!

  // Shibari lock triggered by two consecutive Hearts plays
  let st8 = Core.createRound({
    rules,
    hands: [[26 + 3, 5], [26 + 8, 12], [26 + 11, 11], [1, 14]],
    startSeat: 0, skipExchange: true
  });
  st8 = Core.applyPlay(st8, 0, [26 + 3]).state; // H4
  st8 = Core.applyPlay(st8, 1, [26 + 8]).state; // H9 -> lock Hearts!
  assert.deepEqual(st8.lockedSuits, [2]);
  assert.equal(Core.applyPlay(st8, 2, [11]).ok, false); // CQ rejected by Shibari
  assert.equal(Core.applyPlay(st8, 2, [26 + 11]).ok, true); // HQ accepted!

  // Class Exchange tribute must strictly pick strongest cards (normal rank order)
  const st9 = Core.createRound({
    rules,
    prevClasses: [0, 1, 2, 3],
    hands: [[2, 3, 4, 5], [6, 7, 8, 9], [10, 0, 11, 12], [1, 28, 53, 16]],
    skipExchange: false
  });
  assert.equal(st9.phase, 'exchange');
  assert.deepEqual(st9.pendingExchange.tributes[3], [53, 1]); // Daihinmin tributes JR & C2!
  assert.deepEqual(st9.pendingExchange.tributes[2], [0]);     // Hinmin tributes CA!
}

// 4. All 10 puzzles verified valid with zero duplicate cards
Core.validateAllPuzzles();

// 5. Simulate 200 full games under Japan, President, 3-player & 2-joker rules (zero crashes/errors)
for (let g = 0; g < 200; g++) {
  const rules = ruleSets[g % ruleSets.length];
  let prevClasses = null;
  let scores = new Array(rules.playerCount).fill(0);
  for (let round = 1; round <= 2; round++) {
    let st = Core.createRound({ rules, prevClasses, scores, roundNumber: round, seed: 5000 + g * 10 + round });
    if (st.phase === 'exchange') {
      for (const pair of st.pendingExchange.pairs) {
        const ret = st.hands[pair.superior].slice(0, pair.count);
        const res = Core.submitExchangeReturn(st, pair.superior, ret);
        assert.equal(res.ok, true);
        st = res.state;
      }
      assert.equal(st.phase, 'playing');
    }
    let steps = 0;
    while (st.phase === 'playing' && steps < 400) {
      const seat = st.currentTurn;
      const legal = Core.generateLegalPlays(st.hands[seat], st.tablePlay, st.rules, st.revolution, st.lockedSuits);
      if (legal.length === 0) {
        const p = Core.applyPass(st, seat);
        assert.equal(p.ok, true);
        st = p.state;
      } else {
        const pick = legal[Math.floor(rng() * legal.length)];
        const res = Core.applyPlay(st, seat, pick.cards);
        assert.equal(res.ok, true);
        st = res.state;
      }
      steps++;
    }
    assert.equal(st.phase, 'finished', 'Game ' + g + ' round ' + round + ' did not finish');
    const sumDelta = st.roundDeltas.reduce((a, b) => a + b, 0);
    assert.equal(sumDelta, 0, 'Zero-sum violated');
    assert.ok(st.roundDeltas.every(d => !Object.is(d, -0)), 'Negative zero detected');
    prevClasses = st.classes.slice();
    scores = st.scores.slice();
  }
}

console.log(`PASS differential: ${checks} random matchup checks + 8 rule edge cases + 10 puzzles + 400 full rounds`);
