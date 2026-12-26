/*
 * Daifugo / President AI Engine (Lv.1–Lv.6) & Tactical Evaluation ("◎ Eval").
 * Strictly obeys visibleState isolation (zero peeking at opponent hidden hands).
 * L5-L6 use pre-drawn Common Random Numbers (CRN) fair-world rollouts + exact endgame kill detection.
 * Zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = typeof module !== 'undefined' && module.exports
    ? require('./daifugo-core.js')
    : root.DaifugoCore;

  const SPADE_3 = Core.SPADE_3;
  const FACE_EIGHT = Core.FACE_EIGHT;
  const CARD_SMALL_JOKER = Core.CARD_SMALL_JOKER;
  const CARD_BIG_JOKER = Core.CARD_BIG_JOKER;

  // Deterministic fast PRNG (Mulberry32)
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashVisibleState(v) {
    let h = 2166136261 >>> 0;
    const mix = x => { h = Math.imul(h ^ (x & 0xff), 16777619) >>> 0; };
    mix(v.seat);
    mix(v.revolution ? 1 : 0);
    mix(v.playedCards.length);
    for (let i = 0; i < v.hand.length; i++) mix(v.hand[i]);
    for (let i = 0; i < v.handCounts.length; i++) mix(v.handCounts[i]);
    if (v.tablePlay) {
      mix(v.tablePlay.count);
      mix(v.tablePlay.baseFace == null ? 99 : v.tablePlay.baseFace);
    }
    return h >>> 0;
  }

  function getUnseenCards(v) {
    const full = Core.buildDeck(v.rules);
    const seen = new Uint8Array(54);
    for (let i = 0; i < v.hand.length; i++) seen[v.hand[i]] = 1;
    for (let i = 0; i < v.playedCards.length; i++) seen[v.playedCards[i]] = 1;
    const unseen = [];
    for (let i = 0; i < full.length; i++) {
      const c = full[i];
      if (!seen[c]) unseen.push(c);
    }
    return unseen;
  }

  function countFaceGroups(hand) {
    const counts = new Int8Array(13);
    let jokers = 0;
    let hasSpade3 = false;
    const suitsByFace = Array.from({ length: 13 }, () => []);
    for (let i = 0; i < hand.length; i++) {
      const id = hand[i];
      if (id === CARD_SMALL_JOKER || id === CARD_BIG_JOKER) {
        jokers++;
      } else {
        const f = id % 13;
        counts[f]++;
        suitsByFace[f].push((id / 13) | 0);
        if (id === SPADE_3) hasSpade3 = true;
      }
    }
    return { counts, jokers, hasSpade3, suitsByFace };
  }

  // Evaluate overall hand strength & structure under a given revolution flag
  function scoreHand(hand, rules, revolution, unseenJokers) {
    if (hand.length === 0) return 500;
    const g = countFaceGroups(hand);
    let turns = 0;
    let power = 0;
    let lowSingles = 0;
    let quads = 0;
    let nearQuads = 0;

    for (let f = 0; f < 13; f++) {
      const cnt = g.counts[f];
      if (cnt === 0) continue;
      turns += 1;
      const r = Core.rankOfFace(f, revolution);
      // Non-linear rank value (high cards dominate trick control)
      const val = r * 1.6 + (r >= 10 ? (r - 9) * 3.8 : 0);
      power += val * (0.75 + 0.35 * cnt);

      if (cnt === 1) {
        if (r <= 3 && !(f === FACE_EIGHT && rules.eightCut)) lowSingles++;
      }
      if (cnt === 2) power += 2.2;
      if (cnt === 3) {
        power += 4.5;
        if (rules.revolution && g.jokers > 0) nearQuads++;
      }
      if (cnt === 4) {
        quads++;
        power += 7.5;
      }
    }

    // Joker bonus
    if (g.jokers > 0) power += g.jokers * 21;
    // 8-cut control value
    if (rules.eightCut && g.counts[FACE_EIGHT] > 0) {
      power += 11 + (g.counts[FACE_EIGHT] - 1) * 3.5;
    }
    // Spade-3 counter value when unseen jokers exist
    if (rules.spade3Return && g.hasSpade3 && unseenJokers > 0) {
      power += 9.5;
    }
    // Revolution synergy: if holding a quad (or triple+joker), evaluate flipped hand upside
    if (rules.revolution && (quads > 0 || nearQuads > 0)) {
      let flippedDelta = 0;
      for (let f = 0; f < 13; f++) {
        const cnt = g.counts[f];
        if (cnt === 0) continue;
        flippedDelta += (Core.rankOfFace(f, !revolution) - Core.rankOfFace(f, revolution)) * cnt;
      }
      if (flippedDelta > 4) power += flippedDelta * 0.48;
    }

    // Fewer turns = massively stronger in climbing games
    return power - turns * 13.5 - lowSingles * 4.8;
  }

  function hasExactWinLine(hand, rules, revolution, lockedSuits, tablePlay) {
    // Fast check: can we finish in 1 play right now?
    const len = hand.length;
    if (len === 0) return null;
    if (len <= 4) {
      const p = Core.classifyPlay(hand);
      if (p && Core.canBeat(p, tablePlay, rules, revolution, lockedSuits)) {
        return p;
      }
    }
    return null;
  }

  // Fast check: can we play an unbeatable lead/cut (8-cut, spade-3, dual-joker, or uncounterable joker) and immediately empty our hand next?
  function isTwoTurnKill(play, hand, rules, revolution, isS3, triggers8Cut, triggersRev, unseenJokers) {
    const playSet = new Set(play.cards);
    const rem = [];
    for (let i = 0; i < hand.length; i++) {
      if (!playSet.has(hand[i])) rem.push(hand[i]);
    }
    if (rem.length === 0) return true;
    const nextRev = triggersRev ? !revolution : revolution;
    const follow = Core.classifyPlay(rem);
    if (!follow || !Core.canBeat(follow, null, rules, nextRev, null)) return false;

    if (isS3 || triggers8Cut) return true;
    if (play.isJokerPair) return true; // Dual Joker pair is strictly unbeatable in Daifugo!
    if (play.isSingleJoker && (!rules.spade3Return || unseenJokers === 0)) return false;
    return false;
  }

  // Count how many distinct suit combos we need to evaluate (dedup equivalent plays)
  function dedupPlaysForSearch(plays, rules, lockedSuits, tablePlay, hand, revolution) {
    if (plays.length <= 14) return plays;
    const map = new Map();
    for (let i = 0; i < plays.length; i++) {
      const p = plays[i];
      const keepS3 = rules.spade3Return && p.isSpade3;
      const key = p.count + ':' + (p.baseFace == null ? 'J' : p.baseFace) + ':' + p.jokerUsed + ':' + (keepS3 ? 'S' : 'N') + ':' + (rules.shibari && (lockedSuits || (tablePlay && tablePlay.count === p.count)) ? p.suits.join(',') : '*');
      if (!map.has(key)) map.set(key, p);
    }
    const out = [];
    for (const v of map.values()) out.push(v);
    // Keep winning 1-turn play always included
    if (hand.length <= 4) {
      const full = Core.classifyPlay(hand);
      if (full && Core.canBeat(full, tablePlay, rules, Boolean(revolution), lockedSuits) && !out.some(x => x.cards.length === full.cards.length)) {
        out.push(full);
      }
    }
    return out;
  }

  function countUnseenJokers(v) {
    const total = v.rules.jokerCount;
    if (total === 0) return 0;
    let seen = 0;
    for (let i = 0; i < v.hand.length; i++) {
      if (v.hand[i] === CARD_SMALL_JOKER || v.hand[i] === CARD_BIG_JOKER) seen++;
    }
    for (let i = 0; i < v.playedCards.length; i++) {
      if (v.playedCards[i] === CARD_SMALL_JOKER || v.playedCards[i] === CARD_BIG_JOKER) seen++;
    }
    return Math.max(0, total - seen);
  }

  function maxOpponentThreat(v) {
    let minCards = 99;
    let kingDanger = false;
    for (let s = 0; s < v.rules.playerCount; s++) {
      if (s === v.seat || v.fallen[s] || v.handCounts[s] === 0) continue;
      if (v.handCounts[s] < minCards) minCards = v.handCounts[s];
      if (v.rules.miyakoOchi && v.prevClasses && v.prevClasses[s] === 0 && v.handCounts[s] <= 3) {
        kingDanger = true;
      }
    }
    return { minCards, kingDanger, urgent: minCards <= 2 };
  }

  // Deep heuristic scoring of a single legal play (or null for Pass)
  function scoreAction(v, play, baseScore, unseenJokers, threat, mode) {
    const rules = v.rules;
    const rev = v.revolution;
    const table = v.tablePlay;

    if (!play) {
      // Pass evaluation
      if (!table) return -99999;
      let passVal = 0;
      if (mode === 'mid') {
        passVal = Core.playEffectiveRank(table, rev) >= 11 ? 5.5 : -2.5;
        return passVal;
      }
      if (threat.minCards === 1) passVal -= 30;
      else if (threat.minCards === 2) passVal -= 14;
      else if (threat.urgent) passVal -= 10;
      else passVal += 4;
      const tr = Core.playEffectiveRank(table, rev);
      if (tr <= 3) passVal -= 10;
      if (tr >= 11) passVal += 9;
      if (table.isSingleJoker) passVal += 16;
      return passVal;
    }

    const playSet = new Set(play.cards);
    const rem = [];
    for (let i = 0; i < v.hand.length; i++) {
      if (!playSet.has(v.hand[i])) rem.push(v.hand[i]);
    }

    // Immediate win!
    if (rem.length === 0) {
      return 10000 + play.count;
    }

    const r = Core.playEffectiveRank(play, rev);
    const isS3 = Core.isSpade3Counter(play, table, rules);
    const triggersRev = rules.revolution && play.count >= 4;
    const triggers8Cut = rules.eightCut && play.hasEight;
    const nextRev = triggersRev ? !rev : rev;

    if (mode === 'greedy') {
      // L2 greedy: smallest legal rank, slightly save joker and 8
      let sc = 12 - r * 1.1;
      if (play.jokerUsed > 0) sc -= 12 * play.jokerUsed;
      if (triggers8Cut) sc -= 2;
      if (isS3) sc -= 1;
      return sc + play.count * 0.6;
    }

    if (mode === 'mid') {
      // L3 intermediate: knows pair grouping, winning immediately, basic 8-cut/S3, but slightly suboptimal pass/tempo control
      let sc = 11.5 + (play.count - 1) * 9 - r * 1.15;
      if (!table) sc += (12 - r) * 0.45;
      if (play.jokerUsed > 0 && rem.length > 1) sc -= 18 * play.jokerUsed;
      if (triggers8Cut) sc += (rem.length <= 2 ? 12 : -4);
      if (isS3) sc += 20;
      if (!play.isJokerOnly && table) {
        let orig = 0;
        for (let i = 0; i < v.hand.length; i++) {
          if (v.hand[i] < 52 && (v.hand[i] % 13) === play.baseFace) orig++;
        }
        if (orig > (play.count - play.jokerUsed)) sc -= 8;
      }
      return sc;
    }

    // Exact 2-turn winning chain (8-cut / spade-3 / dual-joker then empty hand!)
    if (isTwoTurnKill(play, v.hand, rules, rev, isS3, triggers8Cut, triggersRev, unseenJokers)) {
      return 8500 + play.count * 10;
    }

    // L4+ Strong Tempo + Structure Evaluator (NO double-counting card removal penalty!)
    const remScore = scoreHand(rem, rules, nextRev, unseenJokers);
    // Weight structure delta moderately so high cards aren't hoarded endlessly
    let delta = (remScore - baseScore) * 0.55;

    // Shedding count always rewards progress toward empty hand
    delta += play.count * 11.5;

    if (!table) {
      // Lead low weak singles / bundles first, save power for blocking or finishing
      delta += (play.count - 1) * 8.5;
      if (!threat.urgent && r <= 6 && !triggers8Cut && play.jokerUsed === 0) {
        delta += (8 - r) * 1.8;
      }
      if (threat.urgent && r >= 9) delta += 7;
      if (threat.urgent && r <= 3 && play.count === 1) delta -= 10;
    } else {
      // Follow with minimum sufficient rank, win trick when needed
      const tr = Core.playEffectiveRank(table, rev);
      delta += 10 - (r - tr) * 1.05;
      // Avoid breaking triples/pairs unnecessarily
      if (!play.isJokerOnly) {
        let origCount = 0;
        for (let i = 0; i < v.hand.length; i++) {
          if (v.hand[i] < 52 && (v.hand[i] % 13) === play.baseFace) origCount++;
        }
        const usedNormal = play.count - play.jokerUsed;
        if (origCount > usedNormal) {
          delta -= (origCount === 4 ? 14 : origCount === 3 ? 8 : 5);
        }
      }
      if (threat.minCards === 1 && play.count === 1 && r >= 9) delta += 16;
      if (threat.minCards === 2 && r >= 10) delta += 10;
      if (threat.kingDanger) delta += 6;
    }

    // Special tactical bonuses (calibrated cleanly without double-penalizing loss)
    if (isS3) {
      delta += 32 + (threat.urgent ? 20 : 0);
    }
    if (rules.spade3Return && !isS3 && play.isSpade3 && unseenJokers > 0 && rem.length > 2) {
      delta -= 8;
    }
    if (triggers8Cut) {
      if (rem.length <= 4 || threat.urgent) delta += 18;
      else if (table) delta += 9;
      else delta += 1;
    }
    if (triggersRev) {
      const remSameRev = scoreHand(rem, rules, rev, unseenJokers);
      const revGain = remScore - remSameRev;
      if (revGain > 0) delta += 20 + revGain * 0.7;
      else if (rem.length <= 3 && !threat.urgent) delta += 8;
      else delta -= 12;
    }
    if (play.jokerUsed > 0) {
      if (!triggersRev && !triggers8Cut && rem.length > 3) {
        delta -= (play.isJokerOnly ? 6 : 10) * play.jokerUsed;
        if (play.jokerUsed === 2 && table && table.count === 2) delta += 12;
      }
    }
    // Shibari lock synergy
    if (rules.shibari && !v.lockedSuits && table && Core.shouldLockSuits(table, play, rules)) {
      const lockSuit = play.suits[0];
      let hasHighInSuit = false;
      for (let i = 0; i < rem.length; i++) {
        const id = rem[i];
        if (id < 52 && ((id / 13) | 0) === lockSuit && Core.rankOfCard(id, nextRev) >= 9) {
          hasHighInSuit = true;
          break;
        }
      }
      delta += hasHighInSuit ? 10 : 2;
    }

    // Miyako-ochi defense
    if (rules.miyakoOchi && v.prevClasses && v.prevClasses[v.seat] === 0 && v.finishOrder.length === 0) {
      if (threat.minCards <= 3 && (triggers8Cut || isS3 || r >= 10)) delta += 12;
    }

    return delta;
  }

  // Zero-allocation fast rollout policy inside CRN worlds (no deep object cloning per ply!)
  function pickFastRolloutMove(hand, tablePlay, rules, revolution, lockedSuits, urgentOpp, rng) {
    // Fast scan by face counts
    const n = hand.length;
    if (n === 0) return null;

    // 1-turn finish check
    if (n <= 4) {
      const allP = Core.classifyPlay(hand);
      if (allP && Core.canBeat(allP, tablePlay, rules, revolution, lockedSuits)) return allP;
    }

    const legal = Core.generateLegalPlays(hand, tablePlay, rules, revolution, lockedSuits);
    if (legal.length === 0) return null;

    let best = null;
    let bestScore = tablePlay ? 2.5 : -9999; // threshold to beat Pass
    if (tablePlay && urgentOpp) bestScore = -12;

    // Track face frequency to avoid needlessly splitting pairs/triples
    const faceCnt = new Int8Array(13);
    for (let i = 0; i < n; i++) {
      if (hand[i] < 52) faceCnt[hand[i] % 13]++;
    }

    for (let i = 0; i < legal.length; i++) {
      const p = legal[i];
      if (p.count === n) return p; // instant win
      const r = Core.playEffectiveRank(p, revolution);
      let s = 0;
      if (!tablePlay) {
        s = (p.count - 1) * 14 + (11 - r) * 0.9;
        if (rules.eightCut && p.hasEight) s += (n <= 4 ? 14 : -4);
        if (rules.revolution && p.count >= 4) {
          let revDiff = 0;
          for (let j = 0; j < n; j++) {
            const c = hand[j];
            if (c < 52) revDiff += Core.rankOfFace(c % 13, !revolution) - Core.rankOfFace(c % 13, revolution);
          }
          s += revDiff > 0 ? 18 : -16;
        }
        if (p.jokerUsed > 0 && n > 2) s -= 15 * p.jokerUsed;
      } else {
        const isS3 = Core.isSpade3Counter(p, tablePlay, rules);
        if (isS3) s = 30;
        else {
          s = 12 - r * 1.1;
          if (rules.eightCut && p.hasEight) s += (urgentOpp || n <= 4 ? 16 : 3);
          if (p.jokerUsed > 0 && n > 2) s -= 18 * p.jokerUsed;
          if (!p.isJokerOnly && faceCnt[p.baseFace] > (p.count - p.jokerUsed)) s -= 8;
        }
      }
      if (rng) s += (rng() - 0.5) * 0.6;
      if (s > bestScore) {
        bestScore = s;
        best = p;
      }
    }
    return best;
  }

  // Pre-draw fair CRN worlds outside candidate loop!
  function sampleWorlds(v, count, rng) {
    const n = v.rules.playerCount;
    const unseen = getUnseenCards(v);
    const worlds = [];
    const oppSeats = [];
    for (let s = 0; s < n; s++) {
      if (s !== v.seat && !v.fallen[s] && v.handCounts[s] > 0) oppSeats.push(s);
    }
    const pool = unseen.slice();

    for (let w = 0; w < count; w++) {
      // Fisher-Yates shuffle pool in-place
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
      }
      const hands = Array.from({ length: n }, () => []);
      hands[v.seat] = v.hand.slice();
      let cursor = 0;
      for (let oi = 0; oi < oppSeats.length; oi++) {
        const os = oppSeats[oi];
        const need = v.handCounts[os];
        for (let k = 0; k < need && cursor < pool.length; k++) {
          hands[os].push(pool[cursor++]);
        }
      }
      worlds.push(hands);
    }
    return worlds;
  }

  // Fast rollout simulation from a concrete world state after hero's candidate action
  function simulateWorld(worldHands, v, firstAction, maxPlies) {
    const rules = v.rules;
    const n = rules.playerCount;
    const hands = worldHands.map(h => h.slice());
    let rev = Boolean(v.revolution);
    let tablePlay = v.tablePlay;
    let tableOwner = v.tableOwner;
    let lockedSuits = v.lockedSuits ? v.lockedSuits.slice() : null;
    const passed = new Uint8Array(n);
    for (let i = 0; i < v.passedSeats.length; i++) passed[v.passedSeats[i]] = 1;
    const fallen = v.fallen.slice();
    const finishOrder = v.finishOrder.slice();
    let miyakoOchiSeat = v.miyakoOchiSeat;
    let turn = v.seat;

    function countActive() {
      let c = 0;
      for (let s = 0; s < n; s++) if (hands[s].length > 0 && !fallen[s]) c++;
      return c;
    }
    function nextActive(from) {
      for (let step = 1; step <= n; step++) {
        const s = (from + step) % n;
        if (hands[s].length > 0 && !fallen[s]) return s;
      }
      return -1;
    }
    function applyRolloutStep(seat, play) {
      if (!play) {
        passed[seat] = 1;
        let remain = 0;
        let nextTurn = -1;
        for (let step = 1; step <= n; step++) {
          const s = (seat + step) % n;
          if (hands[s].length > 0 && !fallen[s] && s !== tableOwner && !passed[s]) {
            if (nextTurn === -1) nextTurn = s;
            remain++;
          }
        }
        if (remain === 0) {
          const lead = (tableOwner >= 0 && hands[tableOwner].length > 0 && !fallen[tableOwner])
            ? tableOwner
            : nextActive(Math.max(0, tableOwner));
          tablePlay = null; tableOwner = -1; lockedSuits = null;
          passed.fill(0);
          turn = lead;
        } else {
          turn = nextTurn;
        }
        return;
      }

      const prevT = tablePlay;
      const isS3 = Core.isSpade3Counter(play, prevT, rules);
      const tRev = rules.revolution && play.count >= 4;
      const t8 = rules.eightCut && play.hasEight;
      const newLock = (!isS3 && !lockedSuits) ? Core.shouldLockSuits(prevT, play, rules) : null;

      // Remove played cards
      for (let k = 0; k < play.cards.length; k++) {
        const idx = hands[seat].indexOf(play.cards[k]);
        if (idx !== -1) hands[seat].splice(idx, 1);
      }
      if (tRev) rev = !rev;
      if (hands[seat].length === 0) {
        finishOrder.push(seat);
        if (rules.miyakoOchi && finishOrder.length === 1 && v.prevClasses && v.prevClasses[seat] !== 0) {
          const oldKing = v.prevClasses.indexOf(0);
          if (oldKing !== -1 && hands[oldKing].length > 0 && !fallen[oldKing]) {
            fallen[oldKing] = true;
            miyakoOchiSeat = oldKing;
          }
        }
      }
      if (countActive() <= 1) return;

      if (isS3 || t8) {
        tablePlay = null; tableOwner = -1; lockedSuits = null;
        passed.fill(0);
        turn = (hands[seat].length > 0 && !fallen[seat]) ? seat : nextActive(seat);
      } else {
        tablePlay = play;
        tableOwner = seat;
        lockedSuits = newLock || lockedSuits;
        passed.fill(0);
        turn = nextActive(seat);
      }
    }

    // Apply hero's candidate action first
    applyRolloutStep(v.seat, firstAction);

    let plies = 0;
    while (countActive() > 1 && plies < maxPlies && turn >= 0) {
      let minOpp = 99;
      for (let s = 0; s < n; s++) {
        if (s !== turn && hands[s].length > 0 && !fallen[s] && hands[s].length < minOpp) minOpp = hands[s].length;
      }
      const p = pickFastRolloutMove(hands[turn], tablePlay, rules, rev, lockedSuits, minOpp <= 2, null);
      applyRolloutStep(turn, p);
      plies++;
    }

    // Finalize ranking score for hero
    let rankIdx = finishOrder.indexOf(v.seat);
    if (rankIdx === -1) {
      if (miyakoOchiSeat === v.seat) {
        rankIdx = n - 1;
      } else {
        // Estimate remaining position by hand size
        let ahead = finishOrder.length;
        const myLen = hands[v.seat].length;
        for (let s = 0; s < n; s++) {
          if (s === v.seat || finishOrder.includes(s) || fallen[s]) continue;
          if (hands[s].length < myLen) ahead++;
        }
        rankIdx = Math.min(n - 1, ahead);
      }
    }
    return Core.deltaForRank(n, rankIdx);
  }

  function rankCandidates(v, opts) {
    const o = opts || {};
    const level = Math.max(1, Math.min(6, Math.floor(Number(o.level) || 4)));
    const rng = mulberry32(o.seed != null ? o.seed : (hashVisibleState(v) ^ (level * 0x9e3779b1)));
    const legal = Core.generateLegalPlays(v.hand, v.tablePlay, v.rules, v.revolution, v.lockedSuits);

    if (legal.length === 0) {
      return [{ play: null, label: 'pass', ev: 0, winRate: 25, reasonKey: 'reasonPassForced', score: 0 }];
    }

    const unseenJokers = countUnseenJokers(v);
    const threat = maxOpponentThreat(v);
    const baseScore = scoreHand(v.hand, v.rules, v.revolution, unseenJokers);
    const candidates = dedupPlaysForSearch(legal, v.rules, v.lockedSuits, v.tablePlay, v.hand, v.revolution);

    // Always allow Pass as an option when following
    const actionList = candidates.slice();
    if (v.tablePlay) actionList.push(null);

    const scored = actionList.map(play => {
      const sMode = level === 2 ? 'greedy' : level === 3 ? 'mid' : 'deep';
      const hScore = scoreAction(v, play, baseScore, unseenJokers, threat, sMode);
      const isS3 = play ? Core.isSpade3Counter(play, v.tablePlay, v.rules) : false;
      const triggersRev = Boolean(play && v.rules.revolution && play.count >= 4);
      const triggers8Cut = Boolean(play && v.rules.eightCut && play.hasEight);
      const triggersLock = Boolean(play && v.rules.shibari && !v.lockedSuits && v.tablePlay && Core.shouldLockSuits(v.tablePlay, play, v.rules));
      let tag = 'play';
      let reasonKey = 'reasonTempo';
      if (!play) { tag = 'pass'; reasonKey = 'reasonPassSave'; }
      else if (play.count === v.hand.length) { tag = 'win_now'; reasonKey = 'reasonWinNow'; }
      else if (triggersRev) { tag = v.revolution ? 'rev_off' : 'rev_on'; reasonKey = v.revolution ? 'reasonRevOff' : 'reasonRevOn'; }
      else if (isS3) { tag = 'spade3'; reasonKey = 'reasonSpade3'; }
      else if (triggers8Cut) { tag = 'eight_cut'; reasonKey = 'reasonEightCut'; }
      else if (triggersLock) { tag = 'shibari'; reasonKey = 'reasonShibari'; }
      else if (threat.urgent && Core.playEffectiveRank(play, v.revolution) >= 9) { tag = 'block'; reasonKey = 'reasonBlock'; }
      else if (!v.tablePlay) { tag = 'lead'; reasonKey = 'reasonLead'; }
      return { play, hScore, ev: 0, winRate: 50, tag, reasonKey };
    });

    scored.sort((a, b) => b.hScore - a.hScore);

    // Immediate forced win? Return at top with 100% confidence (for L3+)
    if (level >= 3 && scored[0].tag === 'win_now') {
      scored[0].ev = Core.deltaForRank(v.rules.playerCount, 0);
      scored[0].winRate = 99;
      return scored;
    }

    // L5 & L6: CRN Pre-drawn Fair-World Rollouts!
    if (level >= 5 && scored.length > 1) {
      const topK = Math.min(level === 6 ? 10 : 4, scored.length);
      const worldCount = level === 6 ? 48 : 12;
      const maxPlies = level === 6 ? 96 : 48;
      const worlds = sampleWorlds(v, worldCount, rng);

      for (let i = 0; i < topK; i++) {
        let sumDelta = 0;
        let wins = 0;
        const cand = scored[i];
        if (cand.hScore >= 8000) {
          cand.ev = Core.deltaForRank(v.rules.playerCount, 0);
          cand.winRate = 97;
          cand.combined = 100000 + cand.hScore;
          continue;
        }
        for (let w = 0; w < worldCount; w++) {
          const d = simulateWorld(worlds[w], v, cand.play, maxPlies);
          sumDelta += d;
          if (d >= (v.rules.playerCount === 3 ? 2 : 3)) wins++;
        }
        const avgEv = sumDelta / worldCount;
        // L6 trusts exact CRN rollout EV far more strongly and evaluates wider candidate set
        cand.ev = Number(avgEv.toFixed(2));
        cand.combined = avgEv * 100 + cand.hScore * (level === 6 ? 0.12 : 0.85);
        cand.winRate = Math.max(4, Math.min(98, Math.round((wins / worldCount) * 100 * 0.7 + (avgEv + 3) * 10 * 0.3)));
      }
      // Unrolled tail gets scaled heuristic score
      for (let i = topK; i < scored.length; i++) {
        scored[i].combined = -9999 + scored[i].hScore;
        scored[i].ev = Number(Math.max(-3, Math.min(3, (scored[i].hScore - scored[0].hScore) / 40)).toFixed(2));
        scored[i].winRate = Math.max(2, Math.min(90, Math.round(50 + (scored[i].hScore - scored[0].hScore) * 0.6)));
      }
      scored.sort((a, b) => (b.combined ?? -99999) - (a.combined ?? -99999));
    } else {
      // Scale heuristic to readable EV & win-rate estimate
      const bestH = scored[0].hScore;
      const oppAdjust = o.opponentLevel ? (4 - o.opponentLevel) * 4 : 0;
      for (let i = 0; i < scored.length; i++) {
        const diff = scored[i].hScore - bestH;
        const rawPct = Math.round(58 + oppAdjust + diff * 0.9);
        scored[i].winRate = Math.max(3, Math.min(97, rawPct));
        scored[i].ev = Number(Math.max(-3, Math.min(3, 0.8 + diff / 28)).toFixed(2));
      }
    }

    return scored;
  }

  function chooseMove(visibleState, level, opts) {
    const lv = Math.max(1, Math.min(6, Math.floor(Number(level) || 4)));
    const o = opts || {};
    const rng = mulberry32(o.seed != null ? o.seed : (hashVisibleState(visibleState) ^ (lv * 2654435761)));
    const legal = Core.generateLegalPlays(visibleState.hand, visibleState.tablePlay, visibleState.rules, visibleState.revolution, visibleState.lockedSuits);

    if (legal.length === 0) return null; // must pass

    // Level 1 (Novice): often picks suboptimal legal moves or passes randomly
    if (lv === 1) {
      const options = legal.slice();
      if (visibleState.tablePlay) options.push(null);
      if (rng() < 0.72) {
        return options[Math.floor(rng() * options.length)];
      }
      // 28% play smallest card
      legal.sort((a, b) => Core.playEffectiveRank(a, visibleState.revolution) - Core.playEffectiveRank(b, visibleState.revolution));
      return legal[0];
    }

    // Level 2 (Beginner): greedy smallest play (may still miss revolution / 8-cut combos / pass poorly)
    if (lv === 2) {
      if (rng() < 0.16 && visibleState.tablePlay) return null;
      const ranked2 = rankCandidates(visibleState, { level: 2, seed: Math.floor(rng() * 1e9) });
      const pool = ranked2.slice(0, Math.min(3, ranked2.length));
      if (rng() < 0.25 && pool.length > 1) return pool[1].play;
      return pool[0].play;
    }

    // Level 3 (Intermediate): clean heuristic, never misses 1-turn win, occasionally picks #2
    if (lv === 3) {
      const ranked3 = rankCandidates(visibleState, { level: 3, seed: Math.floor(rng() * 1e9) });
      if (ranked3[0].tag !== 'win_now' && ranked3.length > 1 && rng() < 0.14 && (ranked3[0].hScore - ranked3[1].hScore) < 12) {
        return ranked3[1].play;
      }
      return ranked3[0].play;
    }

    // Level 4 (Advanced), Level 5 (Master CRN 20w), Level 6 (Grandmaster CRN 56w)
    const ranked = rankCandidates(visibleState, { level: lv, seed: o.seed != null ? o.seed : Math.floor(rng() * 1e9) });
    return ranked[0].play;
  }

  // Evaluate best cards to return during Class Exchange phase (Superior -> Inferior)
  function evaluateExchangeReturns(hand, count, rules, level) {
    const k = count === 2 ? 2 : 1;
    const combos = [];
    if (k === 1) {
      for (let i = 0; i < hand.length; i++) combos.push([hand[i]]);
    } else {
      for (let i = 0; i < hand.length; i++) {
        for (let j = i + 1; j < hand.length; j++) combos.push([hand[i], hand[j]]);
      }
    }
    const g = countFaceGroups(hand);
    const results = combos.map(cards => {
      const pickSet = new Set(cards);
      const rem = [];
      for (let i = 0; i < hand.length; i++) if (!pickSet.has(hand[i])) rem.push(hand[i]);
      const remScore = scoreHand(rem, rules, false, rules.jokerCount > 0 && g.jokers === 0 ? 1 : 0);
      // Penalty for giving away strong cards, jokers, 8s, Spade-3, or completing opponent's pair!
      let giftPenalty = 0;
      for (let i = 0; i < cards.length; i++) {
        const id = cards[i];
        if (Core.isJoker(id)) giftPenalty += 60;
        else {
          const f = id % 13;
          const r = Core.rankOfFace(f, false);
          giftPenalty += r * 2.2;
          if (rules.eightCut && f === FACE_EIGHT) giftPenalty += 18;
          if (rules.spade3Return && id === SPADE_3) giftPenalty += 15;
          if (g.counts[f] === 1 && r <= 7) giftPenalty -= 5; // love dumping weak singletons!
        }
      }
      // Bonus if returning two distinct weak singletons (don't give them a free pair!)
      if (k === 2 && !Core.isJoker(cards[0]) && !Core.isJoker(cards[1]) && (cards[0] % 13) === (cards[1] % 13)) {
        giftPenalty += 9;
      }
      return {
        cards: cards.slice().sort((a, b) => a - b),
        score: remScore - giftPenalty,
        reasonKey: giftPenalty < 10 ? 'reasonGiftJunk' : 'reasonGiftSafe'
      };
    });

    results.sort((a, b) => b.score - a.score);
    if (level === 1 && results.length > 3) {
      // Novice sometimes gives slightly better cards
      return results.slice(0, 5);
    }
    return results.slice(0, 6);
  }

  function chooseExchangeReturn(visibleState, count, level, opts) {
    const lv = Math.max(1, Math.min(6, Math.floor(Number(level) || 4)));
    const o = opts || {};
    const rng = mulberry32(o.seed != null ? o.seed : (hashVisibleState(visibleState) ^ 0x51a7c3));
    const options = evaluateExchangeReturns(visibleState.hand, count, visibleState.rules, lv);
    if (lv === 1 && options.length > 2) return options[Math.min(options.length - 1, Math.floor(rng() * options.length))].cards;
    if (lv === 2 && options.length > 1 && rng() < 0.3) return options[1].cards;
    return options[0].cards;
  }

  function evaluateMoves(visibleState, opts) {
    const o = opts || {};
    if (visibleState.phase === 'exchange') {
      const count = o.exchangeCount || 2;
      const ex = evaluateExchangeReturns(visibleState.hand, count, visibleState.rules, 6);
      return { mode: 'exchange', items: ex.slice(0, 5) };
    }
    const ranked = rankCandidates(visibleState, {
      level: o.evalLevel || 6,
      opponentLevel: o.opponentLevel || 4,
      seed: o.seed
    });
    return {
      mode: 'play',
      items: ranked.slice(0, 6).map(item => ({
        cards: item.play ? item.play.cards.slice() : null,
        tag: item.tag,
        ev: item.ev,
        winRate: item.winRate,
        reasonKey: item.reasonKey
      }))
    };
  }

  const api = {
    scoreHand,
    scoreAction,
    chooseMove,
    chooseExchangeReturn,
    evaluateExchangeReturns,
    evaluateMoves,
    rankCandidates,
    getUnseenCards
  };

  root.DaifugoAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
