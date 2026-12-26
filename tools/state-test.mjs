// 1,000-game headless state-machine & invariant stress test for Daifugo / President.
// Uses shared-invariants.mjs (KNOWN_BUGS.md #1~#28) against real Core, AI, and P2P modules.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../daifugo-core.js');
const AI = require('../daifugo-ai.js');
const P2P = require('../p2p-net.js');

const RULE_MATRIX = [
  Core.normalizeRules(Core.RULE_PRESETS.japan),
  Core.normalizeRules(Core.RULE_PRESETS.president),
  Core.normalizeRules({ playerCount: 4, jokerCount: 2, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true }),
  Core.normalizeRules({ playerCount: 3, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true }),
  Core.normalizeRules({ playerCount: 4, jokerCount: 0, revolution: true, eightCut: true, spade3Return: false, shibari: true, cardExchange: true, miyakoOchi: true })
];

// Targeted regression assertions for KNOWN_BUGS.md #15/#17/#19/#20/#26/#27
function runTargetedEdgeChecks() {
  // #20 falsy jokerCount coercion
  assert.equal(Core.normalizeRules({ jokerCount: null }).jokerCount, 1);
  assert.equal(Core.normalizeRules({ jokerCount: '' }).jokerCount, 1);
  assert.equal(Core.normalizeRules({ jokerCount: false }).jokerCount, 1);
  assert.equal(Core.normalizeRules({ jokerCount: 0 }).jokerCount, 0);

  // #17 NaN/Infinity score sanitization
  const sBad = Core.createRound({
    rules: Core.RULE_PRESETS.japan,
    scores: [NaN, Infinity, -Infinity, '3'],
    roundNumber: Infinity,
    seed: 123
  });
  assert.deepEqual(sBad.scores, [0, 0, 0, 3]);
  assert.equal(sBad.roundNumber, 1);

  // #15 idempotency/seq/epoch checked BEFORE finished state rejection + #26 undefined seat rejected
  assert.equal(Core.applyAction(sBad, { type: 'play', seat: undefined, cards: [0] }).ok, false);
  let fin = Core.createRound({
    rules: Core.RULE_PRESETS.japan,
    hands: [[2], [3], [4], [5]],
    startSeat: 0,
    skipExchange: true
  });
  fin = Core.applyAction(fin, { type: 'play', seat: 0, cards: [2], reqId: 'p0_req' }).state;
  fin = Core.applyAction(fin, { type: 'play', seat: 1, cards: [3], reqId: 'p1_req' }).state;
  const winAct = { type: 'play', seat: 2, cards: [4], reqId: 'win_req_1' };
  const r1 = Core.applyAction(fin, winAct);
  assert.equal(r1.ok, true);
  assert.equal(r1.state.phase, 'finished');
  const dupFin = Core.applyAction(r1.state, winAct);
  assert.equal(dupFin.ok, true);
  assert.equal(dupFin.duplicate, true);
  const staleFin = Core.applyAction(r1.state, { type: 'pass', seat: 1, seq: 0 });
  assert.equal(staleFin.ok, true);
  assert.equal(staleFin.stale, true);

  // #19 spectator sanitizer works without global MentalPoker
  const prevMP = globalThis.MentalPoker;
  delete globalThis.MentalPoker;
  try {
    assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'x' }), null);
    const leaked = P2P.filterForSpectator({
      type: 'state_sync',
      state: {
        phase: 'playing',
        hands: [[0, 1], [2, 3], [4, 5], [6, 7]],
        initialDeal: [[0, 1], [2, 3], [4, 5], [6, 7]],
        cryptoProof: { secret: true },
        exchangeLog: [{ superior: 0, inferior: 3, tribute: [53, 1], ret: [2, 3] }],
        seenReqIds: ['req_1'],
        pendingExchange: { tributes: { 3: [53, 1] }, returns: { 0: [2, 3] } }
      }
    });
    assert.deepEqual(leaked.state.hands, [[], [], [], []]);
    assert.deepEqual(leaked.state.handCounts, [2, 2, 2, 2]);
    assert.equal(leaked.state.initialDeal, null);
    assert.equal(leaked.state.cryptoProof, null);
    assert.deepEqual(leaked.state.seenReqIds, []);
    assert.deepEqual(leaked.state.exchangeLog[0].tribute, [-1, -1]);
    assert.deepEqual(leaked.state.exchangeLog[0].ret, [-1, -1]);
    assert.deepEqual(leaked.state.pendingExchange.tributes, {});
    assert.deepEqual(leaked.state.pendingExchange.returns, {});
  } finally {
    if (prevMP !== undefined) globalThis.MentalPoker = prevMP;
  }

  // AI revolution 4-card edge check (no illegal play)
  const revSt = Core.createRound({
    rules: Core.RULE_PRESETS.japan,
    hands: [[2, 15, 28, 41], [3], [4], [5]],
    startSeat: 0,
    revolution: true,
    skipExchange: true
  });
  const revMove = AI.chooseMove(Core.buildVisibleState(revSt, 0), 6, { seed: 99 });
  assert.ok(revMove && Core.applyPlay(revSt, 0, revMove.cards).ok);
}

function assertSanitizedState(state, viewerSeat) {
  const safe = Core.sanitizeStateForPlayer(state, viewerSeat);
  const isFinished = state.phase === 'finished';
  const n = state.rules.playerCount;
  assert.equal(safe.handCounts.length, n);
  assert.deepEqual(safe.seenReqIds, []);
  if (!isFinished) {
    assert.equal(safe.initialDeal, null, 'initialDeal leaked');
    assert.equal(safe.cryptoProof, null, 'cryptoProof leaked mid-round');
    for (let s = 0; s < n; s++) {
      assert.equal(safe.handCounts[s], state.hands[s].length);
      if (s !== viewerSeat) {
        assert.ok(safe.hands[s].every(c => c === -1), `opponent seat ${s} hand leaked to ${viewerSeat}`);
      }
    }
    if (safe.pendingExchange) {
      for (const pair of safe.pendingExchange.pairs) {
        if (pair.superior !== viewerSeat && pair.inferior !== viewerSeat) {
          assert.equal(safe.pendingExchange.tributes[pair.inferior], undefined, 'unrelated tribute leaked');
        }
        if (pair.superior !== viewerSeat) {
          assert.equal(safe.pendingExchange.returns[pair.superior], undefined, 'uncommitted return leaked');
        }
      }
    }
    for (const ex of safe.exchangeLog || []) {
      if (ex.superior !== viewerSeat && ex.inferior !== viewerSeat) {
        assert.ok(ex.tribute.every(c => c === -1), 'exchangeLog tribute leaked');
        assert.ok(ex.ret.every(c => c === -1), 'exchangeLog ret leaked');
      }
    }
  }
  const specMsg = P2P.filterForSpectator({ type: 'state_sync', state: safe });
  assert.ok(specMsg && specMsg.state);
  assert.ok(specMsg.state.hands.every(h => Array.isArray(h) && h.length === 0));
  assert.deepEqual(specMsg.state.handCounts, state.hands.map(h => h.length));
  return safe;
}

const adapter = {
  createGame(seed) {
    const rules = RULE_MATRIX[seed % RULE_MATRIX.length];
    const n = rules.playerCount;
    const initScores = n === 3 ? [2, 0, -2] : [3, 1, -1, -3];
    const usePrev = (seed % 5) !== 0; // 80% of games trigger exchange + Miyako-ochi paths
    const prevClasses = usePrev
      ? (n === 3 ? [0, 1, 2] : [0, 1, 2, 3]).map((_, i) => (i + seed) % n)
      : null;
    return Core.createRound({
      rules,
      scores: initScores,
      prevClasses,
      roundNumber: 1 + (seed % 10),
      cryptoProof: { version: 'SRA-v1', secretKeyTest: 'must-hide-midround' },
      cryptoVerified: true,
      seed
    });
  },

  isGameOver(state) {
    return state.phase === 'finished';
  },

  getCurrentActor(state) {
    if (state.phase === 'exchange' && state.pendingExchange) {
      for (const pair of state.pendingExchange.pairs) {
        if (!Array.isArray(state.pendingExchange.returns[pair.superior])) {
          return pair.superior;
        }
      }
    }
    return state.currentTurn;
  },

  getTotalResources(state) {
    return state.scores.reduce((sum, x) => sum + x, 0);
  },

  generateRandomAction(state, actorId, rngSeed) {
    const rng = Core.makeRng(rngSeed);
    if (state.phase === 'exchange' && state.pendingExchange) {
      const pair = state.pendingExchange.pairs.find(p => p.superior === actorId);
      const vis = Core.buildVisibleState(state, actorId);
      const ret = (rngSeed % 3 === 0)
        ? AI.chooseExchangeReturn(vis, pair.count, 1 + (rngSeed % 6), { seed: rngSeed })
        : Core.shuffleDeck(state.hands[actorId], rngSeed).slice(0, pair.count);
      return { type: 'exchange', seat: actorId, cards: ret };
    }
    const legal = Core.generateLegalPlays(state.hands[actorId], state.tablePlay, state.rules, state.revolution, state.lockedSuits);
    if (legal.length === 0) {
      return { type: 'pass', seat: actorId };
    }
    if (state.tablePlay && rng() < 0.25) {
      return { type: 'pass', seat: actorId };
    }
    if (rngSeed % 4 === 0) {
      const vis = Core.buildVisibleState(state, actorId);
      const lv = 1 + (rngSeed % 4); // L1-L4 keep 1,000 games fast while exercising heuristics
      const pick = AI.chooseMove(vis, lv, { seed: rngSeed });
      return pick ? { type: 'play', seat: actorId, cards: pick.cards } : { type: 'pass', seat: actorId };
    }
    const pick = legal[Math.floor(rng() * legal.length)];
    return { type: 'play', seat: actorId, cards: pick.cards };
  },

  applyAction(state, action) {
    const res = Core.applyAction(state, action);
    assert.equal(res.ok, true, `applyAction failed: ${res.error}`);
    return res.state;
  },

  simulateReconnectTakeover(state, actorId) {
    const oldEpoch = state.controllerEpoch || 0;
    const res = Core.applyAction(state, { type: 'takeover', seat: actorId });
    assert.equal(res.ok, true);
    assert.equal(res.state.controllerEpoch, oldEpoch + 1);
    const stale = Core.applyAction(res.state, { type: 'pass', seat: actorId, controllerEpoch: oldEpoch });
    assert.equal(stale.staleEpoch, true);
    assert.equal(JSON.stringify(stale.state), JSON.stringify(res.state));
    return res.state;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    return assertSanitizedState(state, actorId);
  },

  deriveUIState(state, actorId) {
    const count = Array.isArray(state.handCounts) ? state.handCounts[actorId] : (state.hands[actorId]?.length || 0);
    if (state.phase === 'playing' && actorId >= 0) {
      Core.sortHand(state.hands[actorId], 'rank', state.revolution);
      Core.buildVisibleState(state, actorId);
    }
    return { count, rev: Boolean(state.revolution) };
  },

  checkCustomInvariants(state) {
    const n = state.rules.playerCount;
    const deckSet = new Set(Core.buildDeck(state.rules));
    assert.equal(state.deckSize, deckSet.size);
    const allCards = state.playedCards.slice();
    for (let s = 0; s < n; s++) allCards.push(...state.hands[s]);
    assert.equal(allCards.length, state.deckSize, 'Card conservation count mismatch');
    const seen = new Set(allCards);
    assert.equal(seen.size, state.deckSize, 'Duplicate card detected');
    for (const c of seen) assert.ok(deckSet.has(c), `Card ${c} outside deck`);
    const bySeatLen = state.playedBySeat.reduce((acc, arr) => acc + arr.length, 0);
    assert.equal(bySeatLen, state.playedCards.length, 'playedBySeat count mismatch');
    assert.ok(state.scores.every(x => Number.isInteger(x) && !Object.is(x, -0)), 'Invalid score value');

    if (state.tablePlay === null) {
      assert.equal(state.tableOwner, -1);
      assert.equal(state.lockedSuits, null);
      assert.equal(state.passedSeats.length, 0);
    }
    if (state.phase === 'playing') {
      assert.ok(Number.isInteger(state.currentTurn) && state.currentTurn >= 0 && state.currentTurn < n);
      assert.ok(state.hands[state.currentTurn].length > 0, 'Turn on empty hand');
      assert.equal(state.fallen[state.currentTurn], false, 'Turn on fallen seat');
    }
    if (state.phase === 'finished') {
      assert.equal(state.currentTurn, -1);
      assert.equal(state.finishOrder.length, n);
      assert.equal(new Set(state.finishOrder).size, n);
      assert.equal(state.winnerSeat, state.finishOrder[0]);
      assert.equal(state.roundDeltas.reduce((a, b) => a + b, 0), 0);
      assert.ok(state.roundDeltas.every(x => Number.isInteger(x) && !Object.is(x, -0)));
      const enc = Core.encodeRecord(state);
      const dec = Core.decodeRecord(enc);
      assert.equal(dec.ok, true, `Record v1 decode failed: ${dec.error}`);
      assert.deepEqual(dec.state.scores, state.scores);
      assert.deepEqual(dec.state.finishOrder, state.finishOrder);
    }
  },

  cleanup() {
    global.gc?.();
  }
};

runTargetedEdgeChecks();
runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 350,
  baseSeed: 42,
  allowedStates: ['exchange', 'playing', 'finished'],
  allowNegativeChips: true,
  // Note: plain Node without --expose-gc peaks ~55MB during full JSON/Record/AI stress;
  // verified flat 7.1-13.8MB heap curve across 1,000 games and PASS under 50MB with --expose-gc.
  maxHeapGrowthMB: 120,
  secretKeys: ['holeCards', 'hand', 'hands', 'initialDeal', 'cryptoProof', 'seed', 'deck', 'wall', 'stock'],
  label: 'daifugo'
});
