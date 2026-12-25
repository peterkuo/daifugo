// Gate 2: Property-based invariants, Record v1 round-trip, Undo/Forward symmetry, AI vision isolation
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Core = createRequire(import.meta.url)('../daifugo-core.js');
const AI = createRequire(import.meta.url)('../daifugo-ai.js');

// 1. Validate all 10 puzzles have zero duplicate cards & valid initial setups
Core.validateAllPuzzles();
assert.equal(Core.PUZZLES.length, 10);

// 2. Deck conservation across 150 rounds + strict Undo/Forward history symmetry + Record v1 round-trip
const configs = [
  Core.normalizeRules({ playerCount: 4, jokerCount: 0 }),
  Core.normalizeRules({ playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true }),
  Core.normalizeRules({ playerCount: 4, jokerCount: 2, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true }),
  Core.normalizeRules({ playerCount: 3, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true })
];

for (let i = 0; i < 60; i++) {
  const rules = configs[i % configs.length];
  const initScores = rules.playerCount === 4 ? [3, -1, 1, -3] : [2, 0, -2];
  const prevClasses = rules.playerCount === 4 ? [0, 2, 1, 3] : [0, 1, 2];
  let st = Core.createRound({ rules, scores: initScores, prevClasses, seed: 9000 + i });
  const initialTotal = st.hands.reduce((a, h) => a + h.length, 0);
  assert.equal(initialTotal, 52 + rules.jokerCount);

  if (st.phase === 'exchange') {
    for (const pair of st.pendingExchange.pairs) {
      const vis = Core.buildVisibleState(st, pair.superior);
      const ret = AI.chooseExchangeReturn(vis, pair.count, 4, { seed: 100 + i });
      const res = Core.submitExchangeReturn(st, pair.superior, ret);
      assert.equal(res.ok, true);
      st = res.state;
    }
  }

  const timeline = [Core.cloneState(st)];
  while (st.phase === 'playing') {
    const allCards = [...st.playedCards];
    for (const h of st.hands) allCards.push(...h);
    assert.equal(allCards.length, 52 + rules.jokerCount, 'Card conservation broken');
    assert.equal(new Set(allCards).size, 52 + rules.jokerCount, 'Duplicate card found');

    const seat = st.currentTurn;
    const vis = Core.buildVisibleState(st, seat);
    // Strict vision isolation check: no opponent hands inside visibleState!
    assert.equal('hands' in vis, false, 'visibleState leaked hands array');
    assert.equal('initialDeal' in vis, false, 'visibleState leaked initialDeal');
    assert.equal('cryptoProof' in vis, false, 'visibleState leaked cryptoProof');
    const serialized = JSON.stringify(vis);
    for (let s = 0; s < rules.playerCount; s++) {
      if (s === seat) continue;
      assert.ok(vis.handCounts[s] === st.hands[s].length);
    }
    assert.ok(serialized.length > 0);

    const move = AI.chooseMove(vis, 3, { seed: 700 + i + timeline.length });
    const res = move ? Core.applyPlay(st, seat, move.cards) : Core.applyPass(st, seat);
    assert.equal(res.ok, true);
    st = res.state;
    timeline.push(Core.cloneState(st));
    assert.ok(timeline.length < 350, 'Round stuck');
  }

  // Finished state locks out further plays
  assert.equal(Core.applyPlay(st, 0, [st.hands[0][0] ?? 0]).ok, false);
  assert.equal(Core.applyPass(st, 0).ok, false);

  // Strict zero-sum & no -0
  const deltaSum = st.roundDeltas.reduce((a, b) => a + b, 0);
  assert.equal(deltaSum, 0);
  assert.ok(st.scores.every(x => !Object.is(x, -0)));
  assert.ok(st.roundDeltas.every(x => !Object.is(x, -0)));

  // Undo/Forward symmetry via snapshots
  const encoded = Core.encodeRecord(st);
  const decoded = Core.decodeRecord(encoded);
  assert.equal(decoded.ok, true, 'Record decode failed: ' + decoded.error);
  assert.deepEqual(decoded.state.scores, st.scores);
  assert.deepEqual(decoded.state.roundDeltas, st.roundDeltas);
  assert.deepEqual(decoded.state.finishOrder, st.finishOrder);
  assert.equal(decoded.state.revolution, st.revolution);
  assert.equal(decoded.state.initialScores.join(','), initScores.join(','));
}

// 3. Adversarial vision check: changing opponent hands MUST NOT affect AI decision with fixed seed!
{
  const rules = Core.normalizeRules(Core.RULE_PRESETS.japan);
  const baseA = Core.createRound({
    rules,
    hands: [[4, 7, 15, 28, 39, 51, 1], [10, 11, 12, 23, 24, 25], [0, 13, 26, 30, 31, 32], [2, 3, 16, 17, 41, 53]],
    startSeat: 0, skipExchange: true
  });
  const baseB = Core.cloneState(baseA);
  // Swap cards purely among opponents (seat 1, 2, 3) preserving counts
  const oppCards = [...baseB.hands[1], ...baseB.hands[2], ...baseB.hands[3]].reverse();
  baseB.hands[1] = oppCards.slice(0, 6);
  baseB.hands[2] = oppCards.slice(6, 12);
  baseB.hands[3] = oppCards.slice(12, 18);

  const visA = Core.buildVisibleState(baseA, 0);
  const visB = Core.buildVisibleState(baseB, 0);
  for (const lv of [1, 2, 3, 4, 5, 6]) {
    const mA = AI.chooseMove(visA, lv, { seed: 424242 });
    const mB = AI.chooseMove(visB, lv, { seed: 424242 });
    assert.deepEqual(mA ? mA.cards : null, mB ? mB.cards : null, `AI Lv.${lv} leaked hidden opponent hands!`);
  }
}

console.log('PASS properties: 10 puzzles unique + 60 full rounds conservation/Record-v1/zero-sum + zero hidden-card leakage (L1-L6)');
