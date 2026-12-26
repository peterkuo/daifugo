/*
 * Daifugo / President / Tycoon Core Rules Engine (UMD, zero external dependencies).
 * Supports 3 or 4 players, 52/53/54-card deck (0, 1=JR, or 2=JB+JR jokers),
 * Japan Daifugo & Western President presets, Revolution (4-of-a-kind incl. wildcards),
 * 8-Giri (8-Cut), Spade-3 Return vs Single Joker, Shibari (Suit Lock),
 * Class Hierarchy (Daifugo / Fugo / Hinmin / Daihinmin), Miyako-ochi (Capital Fall),
 * Card Exchange between rounds, Undo/Forward snapshots, Record v1 codec,
 * strict visibleState filtering (zero hidden-card leakage), and 10 classic puzzles.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Cards = typeof module !== 'undefined' && module.exports
    ? require('./poker-cards.js')
    : root.PokerCards;

  const CARD_SMALL_JOKER = Cards ? Cards.CARD_SMALL_JOKER : 52;
  const CARD_BIG_JOKER = Cards ? Cards.CARD_BIG_JOKER : 53;
  const SPADE_3 = 3 * 13 + 2;    // 41
  const DIAMOND_3 = 1 * 13 + 2;  // 15
  const CLUB_3 = 0 * 13 + 2;     // 2
  const FACE_EIGHT = 7;          // face index for '8'
  const FACE_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const RANK_FACES_NORMAL = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0, 1]; // 3..10,J,Q,K,A,2
  const NORMAL_RANK_BY_FACE = [11, 12, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]; // index=face (A=0..K=12)

  const RULE_PRESETS = {
    japan: {
      playerCount: 4,
      jokerCount: 1,
      revolution: true,
      eightCut: true,
      spade3Return: true,
      shibari: true,
      cardExchange: true,
      miyakoOchi: true
    },
    president: {
      playerCount: 4,
      jokerCount: 1,
      revolution: false,
      eightCut: false,
      spade3Return: false,
      shibari: false,
      cardExchange: true,
      miyakoOchi: false
    }
  };

  function isJoker(id) {
    return id === CARD_SMALL_JOKER || id === CARD_BIG_JOKER;
  }

  function suitOf(id) {
    if (isJoker(id)) return -1;
    return (id / 13) | 0;
  }

  function faceOf(id) {
    if (id === CARD_SMALL_JOKER) return 13;
    if (id === CARD_BIG_JOKER) return 14;
    return id % 13;
  }

  function rankOfFace(face, revolution) {
    const base = NORMAL_RANK_BY_FACE[face];
    return revolution ? (12 - base) : base;
  }

  function rankOfCard(id, revolution) {
    if (isJoker(id)) return 13;
    return rankOfFace(id % 13, revolution);
  }

  function normalizeZero(n) {
    return n === 0 ? 0 : n;
  }

  function cardCode(id) {
    if (Cards) return Cards.cardCode(id);
    if (id === 52) return 'JB';
    if (id === 53) return 'JR';
    return ['C', 'D', 'H', 'S'][suitOf(id)] + FACE_LABELS[faceOf(id)];
  }

  function cardLabel(id) {
    if (Cards) return Cards.cardLabel(id);
    if (id === 52) return '★JB';
    if (id === 53) return '♛JR';
    return SUIT_SYMBOLS[suitOf(id)] + FACE_LABELS[faceOf(id)];
  }

  function parseCard(str) {
    if (Cards) return Cards.parseCard(str);
    return -1;
  }

  function normalizeRules(input) {
    const opts = input || {};
    const playerCount = opts.playerCount === 3 ? 3 : 4;
    const rawVal = opts.jokerCount;
    const rawJokers = (rawVal === undefined || rawVal === null || rawVal === '' || typeof rawVal === 'boolean')
      ? NaN
      : Number(rawVal);
    const jokerCount = rawJokers === 0 ? 0 : rawJokers === 2 ? 2 : 1;
    const r = {
      playerCount,
      jokerCount,
      revolution: opts.revolution !== undefined ? Boolean(opts.revolution) : true,
      eightCut: opts.eightCut !== undefined ? Boolean(opts.eightCut) : true,
      spade3Return: opts.spade3Return !== undefined ? Boolean(opts.spade3Return) : true,
      shibari: opts.shibari !== undefined ? Boolean(opts.shibari) : true,
      cardExchange: opts.cardExchange !== undefined ? Boolean(opts.cardExchange) : true,
      miyakoOchi: opts.miyakoOchi !== undefined ? Boolean(opts.miyakoOchi) : true
    };
    r.preset = detectPreset(r);
    return r;
  }

  function detectPreset(rules) {
    const match = key => {
      const p = RULE_PRESETS[key];
      return rules.jokerCount === p.jokerCount &&
        rules.revolution === p.revolution &&
        rules.eightCut === p.eightCut &&
        rules.spade3Return === p.spade3Return &&
        rules.shibari === p.shibari &&
        rules.cardExchange === p.cardExchange &&
        rules.miyakoOchi === p.miyakoOchi;
    };
    if (match('japan')) return 'japan';
    if (match('president')) return 'president';
    return 'custom';
  }

  function buildDeck(rules) {
    const r = normalizeRules(rules);
    const deck = [];
    for (let i = 0; i < 52; i++) deck.push(i);
    if (r.jokerCount >= 1) deck.push(CARD_BIG_JOKER);
    if (r.jokerCount >= 2) deck.push(CARD_SMALL_JOKER);
    return deck;
  }

  function makeRng(seed) {
    if (typeof seed === 'function') return seed;
    let s = (seed === undefined || seed === null ? (Date.now() ^ (Math.random() * 0x100000000)) : Number(seed)) >>> 0;
    if (s === 0) s = 0x6d2b79f5;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rng) {
    const out = deck.slice();
    const rand = makeRng(rng);
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  function sortHand(hand, mode, revolution) {
    const rev = Boolean(revolution);
    const out = hand.slice();
    if (mode === 'suit') {
      out.sort((a, b) => {
        const aj = isJoker(a), bj = isJoker(b);
        if (aj || bj) {
          if (aj && bj) return a - b;
          return aj ? 1 : -1;
        }
        const sa = suitOf(a), sb = suitOf(b);
        if (sa !== sb) return sb - sa; // spades first
        return rankOfCard(a, rev) - rankOfCard(b, rev);
      });
    } else {
      out.sort((a, b) => {
        const ra = rankOfCard(a, rev), rb = rankOfCard(b, rev);
        if (ra !== rb) return ra - rb;
        const sa = suitOf(a), sb = suitOf(b);
        if (sa !== sb) return sa - sb;
        return a - b;
      });
    }
    return out;
  }

  function classifyPlay(cards) {
    if (!Array.isArray(cards) || cards.length === 0 || cards.length > 4) return null;
    const seen = new Set();
    const jokers = [];
    const normals = [];
    for (let i = 0; i < cards.length; i++) {
      const id = cards[i];
      if (!Number.isInteger(id) || id < 0 || id > 53 || seen.has(id)) return null;
      seen.add(id);
      if (isJoker(id)) jokers.push(id);
      else normals.push(id);
    }
    const sorted = cards.slice().sort((a, b) => a - b);
    if (normals.length === 0) {
      if (jokers.length === 1) {
        return {
          cards: sorted,
          count: 1,
          baseFace: null,
          isJokerOnly: true,
          isSingleJoker: true,
          isJokerPair: false,
          isSpade3: false,
          hasEight: false,
          jokerUsed: 1,
          suits: []
        };
      }
      if (jokers.length === 2) {
        return {
          cards: sorted,
          count: 2,
          baseFace: null,
          isJokerOnly: true,
          isSingleJoker: false,
          isJokerPair: true,
          isSpade3: false,
          hasEight: false,
          jokerUsed: 2,
          suits: []
        };
      }
      return null;
    }

    const baseFace = normals[0] % 13;
    for (let i = 1; i < normals.length; i++) {
      if (normals[i] % 13 !== baseFace) return null;
    }
    const suitSet = [];
    for (let i = 0; i < normals.length; i++) {
      const s = suitOf(normals[i]);
      if (!suitSet.includes(s)) suitSet.push(s);
    }
    suitSet.sort((a, b) => a - b);

    return {
      cards: sorted,
      count: sorted.length,
      baseFace,
      isJokerOnly: false,
      isSingleJoker: false,
      isJokerPair: false,
      isSpade3: sorted.length === 1 && normals[0] === SPADE_3,
      hasEight: baseFace === FACE_EIGHT,
      jokerUsed: jokers.length,
      suits: suitSet
    };
  }

  function suitsMatchLock(play, lockedSuits) {
    if (!lockedSuits || lockedSuits.length === 0) return true;
    for (let i = 0; i < play.suits.length; i++) {
      if (!lockedSuits.includes(play.suits[i])) return false;
    }
    return true;
  }

  function sameSuitSets(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function shouldLockSuits(prevPlay, nextPlay, rules) {
    if (!rules.shibari || !prevPlay || !nextPlay) return null;
    if (prevPlay.count !== nextPlay.count) return null;
    if (prevPlay.jokerUsed > 0 || nextPlay.jokerUsed > 0) return null;
    if (prevPlay.suits.length !== prevPlay.count || nextPlay.suits.length !== nextPlay.count) return null;
    if (sameSuitSets(prevPlay.suits, nextPlay.suits)) {
      return nextPlay.suits.slice();
    }
    return null;
  }

  function playEffectiveRank(play, revolution) {
    if (!play) return -1;
    if (play.isJokerOnly) return 13;
    return rankOfFace(play.baseFace, revolution);
  }

  function isSpade3Counter(play, tablePlay, rules) {
    return Boolean(rules && rules.spade3Return && tablePlay && tablePlay.isSingleJoker && play && play.isSpade3);
  }

  function canBeat(play, tablePlay, rules, revolution, lockedSuits) {
    if (!play) return false;
    if (!tablePlay) return true;
    if (isSpade3Counter(play, tablePlay, rules)) return true;
    if (play.count !== tablePlay.count) return false;
    if (rules.shibari && lockedSuits && !suitsMatchLock(play, lockedSuits)) return false;
    return playEffectiveRank(play, revolution) > playEffectiveRank(tablePlay, revolution);
  }

  function classNameForRank(playerCount, rankIdx) {
    if (playerCount === 3) {
      return ['daifugo', 'heimin', 'daihinmin'][rankIdx] || 'heimin';
    }
    return ['daifugo', 'fugo', 'hinmin', 'daihinmin'][rankIdx] || 'hinmin';
  }

  function deltaForRank(playerCount, rankIdx) {
    if (playerCount === 3) {
      return normalizeZero([2, 0, -2][rankIdx] || 0);
    }
    return normalizeZero([3, 1, -1, -3][rankIdx] || 0);
  }

  function getExchangePairs(rules, prevClasses) {
    const r = normalizeRules(rules);
    if (!r.cardExchange || !Array.isArray(prevClasses) || prevClasses.length !== r.playerCount) return [];
    const pairs = [];
    const king = prevClasses.indexOf(0);
    const scum = prevClasses.indexOf(r.playerCount - 1);
    if (king !== -1 && scum !== -1 && king !== scum) {
      pairs.push({ superior: king, inferior: scum, count: 2, label: 'top' });
    }
    if (r.playerCount === 4) {
      const vp = prevClasses.indexOf(1);
      const poor = prevClasses.indexOf(2);
      if (vp !== -1 && poor !== -1 && vp !== poor) {
        pairs.push({ superior: vp, inferior: poor, count: 1, label: 'mid' });
      }
    }
    return pairs;
  }

  function pickTopCards(hand, count) {
    const sorted = hand.slice().sort((a, b) => {
      const ra = rankOfCard(a, false), rb = rankOfCard(b, false);
      if (ra !== rb) return rb - ra;
      return b - a;
    });
    return sorted.slice(0, count);
  }

  function findFirstPlayer(hands, rules, prevClasses) {
    if (Array.isArray(prevClasses) && prevClasses.length === rules.playerCount) {
      const scum = prevClasses.indexOf(rules.playerCount - 1);
      if (scum !== -1) return scum;
    }
    for (let s = 0; s < hands.length; s++) {
      if (hands[s].includes(DIAMOND_3)) return s;
    }
    for (let s = 0; s < hands.length; s++) {
      if (hands[s].includes(CLUB_3)) return s;
    }
    return 0;
  }

  function activeSeatsOf(state) {
    const list = [];
    for (let s = 0; s < state.rules.playerCount; s++) {
      if (state.hands[s].length > 0 && !state.fallen[s]) list.push(s);
    }
    return list;
  }

  function nextActiveSeat(state, fromSeat) {
    const n = state.rules.playerCount;
    for (let step = 1; step <= n; step++) {
      const s = (fromSeat + step) % n;
      if (state.hands[s].length > 0 && !state.fallen[s]) return s;
    }
    return -1;
  }

  function cloneCardMap(obj) {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, arr] of Object.entries(obj)) {
      out[k] = Array.isArray(arr) ? arr.slice() : [];
    }
    return out;
  }

  function cloneState(state) {
    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      roundNumber: state.roundNumber,
      initialScores: state.initialScores.slice(),
      scores: state.scores.slice(),
      roundDeltas: state.roundDeltas ? state.roundDeltas.slice() : null,
      prevClasses: state.prevClasses ? state.prevClasses.slice() : null,
      classes: state.classes ? state.classes.slice() : null,
      hands: state.hands.map(h => h.slice()),
      playedCards: state.playedCards.slice(),
      playedBySeat: state.playedBySeat.map(p => p.slice()),
      currentTurn: state.currentTurn,
      tablePlay: state.tablePlay ? Object.assign({}, state.tablePlay, { cards: state.tablePlay.cards.slice(), suits: state.tablePlay.suits.slice() }) : null,
      tableOwner: state.tableOwner,
      lockedSuits: state.lockedSuits ? state.lockedSuits.slice() : null,
      passedSeats: state.passedSeats.slice(),
      revolution: Boolean(state.revolution),
      finishOrder: state.finishOrder.slice(),
      fallen: state.fallen.slice(),
      miyakoOchiSeat: state.miyakoOchiSeat,
      pendingExchange: state.pendingExchange ? {
        pairs: state.pendingExchange.pairs.map(p => Object.assign({}, p)),
        tributes: cloneCardMap(state.pendingExchange.tributes),
        returns: cloneCardMap(state.pendingExchange.returns),
        completed: state.pendingExchange.completed.slice(),
        firstTurn: state.pendingExchange.firstTurn
      } : null,
      exchangeLog: state.exchangeLog ? state.exchangeLog.map(e => Object.assign({}, e, { tribute: e.tribute.slice(), ret: e.ret.slice() })) : [],
      moveLog: state.moveLog.map(m => Object.assign({}, m, { cards: m.cards ? m.cards.slice() : [] })),
      events: state.events.map(e => Object.assign({}, e)),
      lastEvent: state.lastEvent ? Object.assign({}, state.lastEvent) : null,
      puzzleId: state.puzzleId || null,
      deckSize: state.deckSize,
      startSeat: state.startSeat,
      initialDeal: state.initialDeal ? state.initialDeal.map(h => h.slice()) : null,
      initialTablePlay: state.initialTablePlay ? Object.assign({}, state.initialTablePlay, { cards: state.initialTablePlay.cards.slice(), suits: state.initialTablePlay.suits.slice() }) : null,
      initialTableOwner: Number.isInteger(state.initialTableOwner) ? state.initialTableOwner : -1,
      initialLockedSuits: Array.isArray(state.initialLockedSuits) ? state.initialLockedSuits.slice() : null,
      initialRevolution: Boolean(state.initialRevolution),
      cryptoProof: state.cryptoProof || null,
      cryptoVerified: Boolean(state.cryptoVerified),
      winnerSeat: state.winnerSeat,
      seq: Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0,
      seenReqIds: Array.isArray(state.seenReqIds) ? state.seenReqIds.slice() : []
    };
  }

  function createRound(opts) {
    const o = opts || {};
    const rules = normalizeRules(o.rules);
    const n = rules.playerCount;
    const prevClasses = Array.isArray(o.prevClasses) && o.prevClasses.length === n ? o.prevClasses.slice() : null;
    const toSafeInt = x => (typeof x !== 'boolean' && x !== null && x !== '' && Number.isFinite(Number(x))) ? normalizeZero(Math.trunc(Number(x))) : 0;
    const prevScores = Array.isArray(o.scores) && o.scores.length === n ? o.scores.map(toSafeInt) : new Array(n).fill(0);
    const rawRound = Number(o.roundNumber);
    const roundNumber = Number.isFinite(rawRound) && rawRound >= 1 ? Math.floor(rawRound) : 1;

    let hands;
    if (Array.isArray(o.hands) && o.hands.length === n) {
      hands = o.hands.map(h => sortHand(h, 'rank', false));
    } else {
      const deck = shuffleDeck(buildDeck(rules), o.seed);
      hands = Array.from({ length: n }, () => []);
      const dealOffset = prevClasses ? Math.max(0, prevClasses.indexOf(n - 1)) : 0;
      for (let i = 0; i < deck.length; i++) {
        hands[(dealOffset + i) % n].push(deck[i]);
      }
      for (let s = 0; s < n; s++) hands[s] = sortHand(hands[s], 'rank', false);
    }

    const deckSize = hands.reduce((acc, h) => acc + h.length, 0);
    const startSeat = Number.isInteger(o.startSeat) && o.startSeat >= 0 && o.startSeat < n
      ? o.startSeat
      : findFirstPlayer(hands, rules, prevClasses);

    const exchangePairs = getExchangePairs(rules, prevClasses);
    let phase = 'playing';
    let pendingExchange = null;
    if (exchangePairs.length > 0 && !o.skipExchange) {
      phase = 'exchange';
      const tributes = {};
      for (const pair of exchangePairs) {
        tributes[pair.inferior] = pickTopCards(hands[pair.inferior], pair.count);
      }
      pendingExchange = {
        pairs: exchangePairs,
        tributes,
        returns: {},
        completed: [],
        firstTurn: startSeat
      };
    }

    const state = {
      rules,
      phase,
      roundNumber,
      initialScores: prevScores.slice(),
      scores: prevScores.slice(),
      roundDeltas: null,
      prevClasses,
      classes: null,
      hands,
      playedCards: [],
      playedBySeat: Array.from({ length: n }, () => []),
      currentTurn: startSeat,
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      passedSeats: [],
      revolution: false,
      finishOrder: [],
      fallen: new Array(n).fill(false),
      miyakoOchiSeat: null,
      pendingExchange,
      exchangeLog: [],
      moveLog: [],
      events: [],
      lastEvent: null,
      puzzleId: o.puzzleId || null,
      deckSize,
      startSeat,
      initialDeal: hands.map(h => h.slice()),
      initialTablePlay: null,
      initialTableOwner: -1,
      initialLockedSuits: null,
      initialRevolution: Boolean(o.revolution),
      cryptoProof: o.cryptoProof || null,
      cryptoVerified: Boolean(o.cryptoVerified),
      winnerSeat: -1,
      seq: 0,
      controllerEpoch: 0,
      seenReqIds: []
    };

    if (o.revolution) state.revolution = true;
    return state;
  }

  function applyExchangeIfComplete(state) {
    const ex = state.pendingExchange;
    if (!ex) return state;
    for (const pair of ex.pairs) {
      if (!Array.isArray(ex.returns[pair.superior]) || ex.returns[pair.superior].length !== pair.count) {
        return state;
      }
    }
    // Execute simultaneous private exchanges for all pairs
    for (const pair of ex.pairs) {
      const sup = pair.superior;
      const inf = pair.inferior;
      const trib = ex.tributes[inf].slice();
      const ret = ex.returns[sup].slice();
      state.hands[inf] = state.hands[inf].filter(c => !trib.includes(c));
      state.hands[sup] = state.hands[sup].filter(c => !ret.includes(c));
      state.hands[sup].push(...trib);
      state.hands[inf].push(...ret);
      state.hands[sup] = sortHand(state.hands[sup], 'rank', state.revolution);
      state.hands[inf] = sortHand(state.hands[inf], 'rank', state.revolution);
      state.exchangeLog.push({ superior: sup, inferior: inf, count: pair.count, tribute: trib, ret });
      ex.completed.push(sup);
    }
    state.currentTurn = ex.firstTurn;
    state.pendingExchange = null;
    state.phase = 'playing';
    state.lastEvent = { type: 'exchange_done' };
    state.events.push({ type: 'exchange_done' });
    return state;
  }

  function submitExchangeReturn(state, seat, cards) {
    if (!state || state.phase !== 'exchange' || !state.pendingExchange) {
      return { ok: false, error: 'not_exchange_phase' };
    }
    const pair = state.pendingExchange.pairs.find(p => p.superior === seat);
    if (!pair) return { ok: false, error: 'not_superior' };
    if (Array.isArray(state.pendingExchange.returns[seat])) return { ok: false, error: 'already_submitted' };
    if (!Array.isArray(cards) || cards.length !== pair.count) return { ok: false, error: 'wrong_exchange_count' };
    const seen = new Set();
    for (const c of cards) {
      if (seen.has(c) || !state.hands[seat].includes(c)) return { ok: false, error: 'card_not_in_hand' };
      seen.add(c);
    }
    const next = cloneState(state);
    next.pendingExchange.returns[seat] = cards.slice().sort((a, b) => a - b);
    applyExchangeIfComplete(next);
    next.seq = (Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0) + 1;
    return { ok: true, state: next, completed: next.phase === 'playing' };
  }

  function finalizeRoundIfDone(state) {
    const active = activeSeatsOf(state);
    if (active.length > 1) return false;
    if (active.length === 1 && !state.finishOrder.includes(active[0])) {
      state.finishOrder.push(active[0]);
    }
    if (state.miyakoOchiSeat !== null && !state.finishOrder.includes(state.miyakoOchiSeat)) {
      state.finishOrder.push(state.miyakoOchiSeat);
    }
    const n = state.rules.playerCount;
    // Safety guard: append any missing seats
    for (let s = 0; s < n; s++) {
      if (!state.finishOrder.includes(s)) state.finishOrder.push(s);
    }
    const classes = new Array(n).fill(n - 1);
    const deltas = new Array(n).fill(0);
    for (let r = 0; r < state.finishOrder.length; r++) {
      const s = state.finishOrder[r];
      classes[s] = r;
      deltas[s] = deltaForRank(n, r);
      state.scores[s] = normalizeZero(state.scores[s] + deltas[s]);
    }
    state.classes = classes;
    state.roundDeltas = deltas;
    state.winnerSeat = state.finishOrder[0];
    state.phase = 'finished';
    state.currentTurn = -1;
    state.lastEvent = { type: 'round_finished', winner: state.winnerSeat, miyakoOchi: state.miyakoOchiSeat };
    state.events.push({ type: 'round_finished', winner: state.winnerSeat, miyakoOchi: state.miyakoOchiSeat });
    return true;
  }

  function clearTrick(state, nextLead) {
    state.tablePlay = null;
    state.tableOwner = -1;
    state.lockedSuits = null;
    state.passedSeats = [];
    if (nextLead >= 0 && state.hands[nextLead].length > 0 && !state.fallen[nextLead]) {
      state.currentTurn = nextLead;
    } else {
      state.currentTurn = nextActiveSeat(state, state.tableOwner >= 0 ? state.tableOwner : Math.max(0, nextLead));
    }
  }

  function applyPlay(state, seat, cards) {
    if (!state || state.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (seat !== state.currentTurn) return { ok: false, error: 'not_your_turn' };
    if (!Array.isArray(cards) || cards.length === 0) return { ok: false, error: 'empty_play' };

    for (const c of cards) {
      if (!state.hands[seat].includes(c)) return { ok: false, error: 'card_not_in_hand' };
    }
    const play = classifyPlay(cards);
    if (!play) return { ok: false, error: 'invalid_combo' };
    if (!canBeat(play, state.tablePlay, state.rules, state.revolution, state.lockedSuits)) {
      return { ok: false, error: 'cannot_beat' };
    }

    const next = cloneState(state);
    const prevTable = next.tablePlay;
    const isS3 = isSpade3Counter(play, prevTable, next.rules);
    const triggersRev = next.rules.revolution && play.count >= 4;
    const triggers8Cut = next.rules.eightCut && play.hasEight;
    const newLock = (!isS3 && !next.lockedSuits) ? shouldLockSuits(prevTable, play, next.rules) : null;

    // Remove cards from hand
    const playSet = new Set(play.cards);
    next.hands[seat] = next.hands[seat].filter(c => !playSet.has(c));
    next.playedCards.push(...play.cards);
    next.playedBySeat[seat].push(...play.cards);

    const logEntry = {
      type: 'play',
      seat,
      cards: play.cards.slice(),
      count: play.count,
      baseFace: play.baseFace,
      isJokerOnly: play.isJokerOnly,
      revolution: false,
      eightCut: false,
      spade3: false,
      shibari: false
    };

    const fired = [];
    if (triggersRev) {
      next.revolution = !next.revolution;
      logEntry.revolution = true;
      fired.push({ type: next.revolution ? 'revolution_on' : 'revolution_off', seat });
    }
    if (isS3) {
      logEntry.spade3 = true;
      fired.push({ type: 'spade3', seat });
    }
    if (triggers8Cut) {
      logEntry.eightCut = true;
      fired.push({ type: 'eight_cut', seat });
    }
    if (newLock && !isS3 && !triggers8Cut) {
      next.lockedSuits = newLock;
      logEntry.shibari = true;
      fired.push({ type: 'shibari', seat, suits: newLock.slice() });
    }

    next.moveLog.push(logEntry);
    for (const ev of fired) next.events.push(ev);
    next.lastEvent = fired.length ? fired[fired.length - 1] : { type: 'play', seat };

    // Handle finishing & Miyako-ochi
    if (next.hands[seat].length === 0) {
      next.finishOrder.push(seat);
      if (
        next.rules.miyakoOchi &&
        next.finishOrder.length === 1 &&
        next.prevClasses &&
        next.prevClasses[seat] !== 0
      ) {
        const oldKing = next.prevClasses.indexOf(0);
        if (oldKing !== -1 && next.hands[oldKing].length > 0 && !next.fallen[oldKing]) {
          next.fallen[oldKing] = true;
          next.miyakoOchiSeat = oldKing;
          next.events.push({ type: 'miyako_ochi', seat: oldKing });
          next.lastEvent = { type: 'miyako_ochi', seat: oldKing };
        }
      }
      if (finalizeRoundIfDone(next)) {
        return { ok: true, state: next, events: fired };
      }
    }

    // Determine next trick state
    if (isS3 || triggers8Cut) {
      const lead = next.hands[seat].length > 0 && !next.fallen[seat]
        ? seat
        : nextActiveSeat(next, seat);
      next.tablePlay = null;
      next.tableOwner = -1;
      next.lockedSuits = null;
      next.passedSeats = [];
      next.currentTurn = lead;
    } else {
      next.tablePlay = play;
      next.tableOwner = seat;
      next.passedSeats = [];
      next.currentTurn = nextActiveSeat(next, seat);
    }

    next.seq = (Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0) + 1;
    return { ok: true, state: next, events: fired };
  }

  function applyPass(state, seat) {
    if (!state || state.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (seat !== state.currentTurn) return { ok: false, error: 'not_your_turn' };
    if (!state.tablePlay) return { ok: false, error: 'cannot_pass_lead' };

    const next = cloneState(state);
    if (!next.passedSeats.includes(seat)) next.passedSeats.push(seat);
    next.moveLog.push({ type: 'pass', seat, cards: [] });
    next.lastEvent = { type: 'pass', seat };

    // Check if everyone else who is active has passed
    const active = activeSeatsOf(next);
    const remainingToAct = active.filter(s => s !== next.tableOwner && !next.passedSeats.includes(s));

    if (remainingToAct.length === 0) {
      const lead = (next.tableOwner >= 0 && next.hands[next.tableOwner].length > 0 && !next.fallen[next.tableOwner])
        ? next.tableOwner
        : nextActiveSeat(next, next.tableOwner >= 0 ? next.tableOwner : seat);
      next.tablePlay = null;
      next.tableOwner = -1;
      next.lockedSuits = null;
      next.passedSeats = [];
      next.currentTurn = lead;
      next.lastEvent = { type: 'trick_clear', seat: lead };
      next.events.push({ type: 'trick_clear', seat: lead });
    } else {
      // Advance clockwise to the next active seat not yet passed (and not tableOwner)
      const n = next.rules.playerCount;
      let target = -1;
      for (let step = 1; step <= n; step++) {
        const s = (seat + step) % n;
        if (next.hands[s].length > 0 && !next.fallen[s] && s !== next.tableOwner && !next.passedSeats.includes(s)) {
          target = s;
          break;
        }
      }
      if (target === -1) {
        const lead = (next.tableOwner >= 0 && next.hands[next.tableOwner].length > 0 && !next.fallen[next.tableOwner])
          ? next.tableOwner
          : nextActiveSeat(next, next.tableOwner >= 0 ? next.tableOwner : seat);
        next.tablePlay = null;
        next.tableOwner = -1;
        next.lockedSuits = null;
        next.passedSeats = [];
        next.currentTurn = lead;
        next.lastEvent = { type: 'trick_clear', seat: lead };
      } else {
        next.currentTurn = target;
      }
    }

    next.seq = (Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0) + 1;
    return { ok: true, state: next };
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') {
      return { ok: false, error: 'invalid_action', state };
    }
    const curSeq = Number.isInteger(state.seq) && state.seq >= 0 ? state.seq : 0;
    const curEpoch = Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0 ? state.controllerEpoch : 0;
    const reqId = (typeof action.reqId === 'string' && action.reqId.length > 0) ? action.reqId : null;
    if (reqId && Array.isArray(state.seenReqIds) && state.seenReqIds.includes(reqId)) {
      return { ok: true, state, duplicate: true };
    }
    if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < curSeq) {
      return { ok: true, state, stale: true };
    }
    if (typeof action.controllerEpoch === 'number' && Number.isFinite(action.controllerEpoch) && action.controllerEpoch < curEpoch) {
      return { ok: true, state, staleEpoch: true };
    }

    const recordReq = st => {
      if (!reqId) return st;
      const list = Array.isArray(st.seenReqIds) ? st.seenReqIds.slice() : [];
      list.push(reqId);
      if (list.length > 200) list.splice(0, list.length - 200);
      st.seenReqIds = list;
      return st;
    };

    if (action.type === 'takeover') {
      const next = cloneState(state);
      next.controllerEpoch = curEpoch + 1;
      next.seq = curSeq + 1;
      recordReq(next);
      return { ok: true, state: next };
    }

    if (!Number.isInteger(action.seat)) {
      return { ok: false, error: 'invalid_seat', state };
    }

    let res;
    if (action.type === 'play') {
      res = applyPlay(state, action.seat, action.cards);
    } else if (action.type === 'pass') {
      res = applyPass(state, action.seat);
    } else if (action.type === 'exchange') {
      res = submitExchangeReturn(state, action.seat, action.cards);
    } else {
      return { ok: false, error: 'unknown_action', state };
    }

    if (!res.ok) return Object.assign({}, res, { state });
    res.state.controllerEpoch = curEpoch;
    res.state.seq = curSeq + 1;
    recordReq(res.state);
    return res;
  }

  // Authoritative exit sanitizer for P2P / spectator / UI snapshots (zero hidden-card leakage).
  function sanitizeStateForPlayer(state, viewerSeat) {
    if (!state || typeof state !== 'object') return null;
    const isFinished = state.phase === 'finished';
    const hasViewer = Number.isInteger(viewerSeat) && viewerSeat >= 0;
    const clone = cloneState(state);
    clone.handCounts = Array.isArray(state.hands) ? state.hands.map(h => Array.isArray(h) ? h.length : 0) : [];
    clone.hands = Array.isArray(clone.hands)
      ? clone.hands.map((h, i) => ((hasViewer && i === viewerSeat) || isFinished) ? h.slice() : h.map(() => -1))
      : [];
    if (!isFinished) {
      clone.initialDeal = null;
      clone.cryptoProof = null;
      if (Array.isArray(clone.exchangeLog)) {
        clone.exchangeLog = clone.exchangeLog.map(e => {
          const involved = hasViewer && (e.superior === viewerSeat || e.inferior === viewerSeat);
          if (involved) return Object.assign({}, e, { tribute: e.tribute.slice(), ret: e.ret.slice() });
          return Object.assign({}, e, {
            tribute: Array.isArray(e.tribute) ? e.tribute.map(() => -1) : [],
            ret: Array.isArray(e.ret) ? e.ret.map(() => -1) : []
          });
        });
      }
    }
    if ('seed' in clone) clone.seed = null;
    clone.seenReqIds = [];
    if (clone.pendingExchange) {
      const safeTrib = {};
      const safeRet = {};
      for (const pair of clone.pendingExchange.pairs) {
        if (hasViewer && (pair.superior === viewerSeat || pair.inferior === viewerSeat)) {
          safeTrib[pair.inferior] = (clone.pendingExchange.tributes[pair.inferior] || []).slice();
        }
        if (hasViewer && pair.superior === viewerSeat && Array.isArray(clone.pendingExchange.returns[pair.superior])) {
          safeRet[pair.superior] = clone.pendingExchange.returns[pair.superior].slice();
        }
      }
      clone.pendingExchange.tributes = safeTrib;
      clone.pendingExchange.returns = safeRet;
    }
    return clone;
  }

  function combinations(arr, k) {
    if (k === 0) return [[]];
    if (k > arr.length) return [];
    const out = [];
    function back(start, cur) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = start; i <= arr.length - (k - cur.length); i++) {
        cur.push(arr[i]);
        back(i + 1, cur);
        cur.pop();
      }
    }
    back(0, []);
    return out;
  }

  function generateLegalPlays(hand, tablePlay, rules, revolution, lockedSuits) {
    const r = normalizeRules(rules);
    const rev = Boolean(revolution);
    const byFace = new Map();
    const jokers = [];
    for (let i = 0; i < hand.length; i++) {
      const id = hand[i];
      if (isJoker(id)) jokers.push(id);
      else {
        const f = id % 13;
        if (!byFace.has(f)) byFace.set(f, []);
        byFace.get(f).push(id);
      }
    }
    jokers.sort((a, b) => a - b);

    const results = [];
    const targetSizes = tablePlay ? [tablePlay.count] : [1, 2, 3, 4];

    for (const sz of targetSizes) {
      // Pure joker plays
      if (sz === 1 && jokers.length >= 1) {
        const p = classifyPlay([jokers[0]]);
        if (canBeat(p, tablePlay, r, rev, lockedSuits)) results.push(p);
        if (jokers.length === 2) {
          const p2 = classifyPlay([jokers[1]]);
          if (canBeat(p2, tablePlay, r, rev, lockedSuits)) results.push(p2);
        }
      } else if (sz === 2 && jokers.length === 2) {
        const p = classifyPlay([jokers[0], jokers[1]]);
        if (canBeat(p, tablePlay, r, rev, lockedSuits)) results.push(p);
      }

      // Normal + wildcard combinations per face
      for (const [, cardsOfFace] of byFace.entries()) {
        cardsOfFace.sort((a, b) => a - b);
        const minNormals = Math.max(1, sz - jokers.length);
        const maxNormals = Math.min(sz, cardsOfFace.length);
        for (let nc = minNormals; nc <= maxNormals; nc++) {
          const jc = sz - nc;
          const normalCombos = combinations(cardsOfFace, nc);
          const jokerCombos = jc === 0 ? [[]] : (jc === 1 ? jokers.slice(0, 1).map(j => [j]) : [jokers.slice(0, 2)]);
          for (const nSet of normalCombos) {
            for (const jSet of jokerCombos) {
              const p = classifyPlay(nSet.concat(jSet));
              if (p && canBeat(p, tablePlay, r, rev, lockedSuits)) {
                results.push(p);
              }
            }
          }
        }
      }
    }

    // Also include Spade-3 Return explicitly if it wasn't caught (it already is via byFace)
    return results;
  }

  // Strictly filtered visible state for AI & Evaluation (NEVER leaks opponent hands!)
  function buildVisibleState(state, seat) {
    const n = state.rules.playerCount;
    const handCounts = new Array(n).fill(0);
    for (let s = 0; s < n; s++) handCounts[s] = state.hands[s].length;
    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      seat,
      hand: state.hands[seat].slice(),
      handCounts,
      playedCards: state.playedCards.slice(),
      playedBySeat: state.playedBySeat.map(p => p.slice()),
      currentTurn: state.currentTurn,
      tablePlay: state.tablePlay ? Object.assign({}, state.tablePlay, { cards: state.tablePlay.cards.slice(), suits: state.tablePlay.suits.slice() }) : null,
      tableOwner: state.tableOwner,
      lockedSuits: state.lockedSuits ? state.lockedSuits.slice() : null,
      passedSeats: state.passedSeats.slice(),
      revolution: Boolean(state.revolution),
      finishOrder: state.finishOrder.slice(),
      fallen: state.fallen.slice(),
      miyakoOchiSeat: state.miyakoOchiSeat,
      prevClasses: state.prevClasses ? state.prevClasses.slice() : null,
      deckSize: state.deckSize
    };
  }

  // Record v1 Codec (DAIFUGO-RECORD v1) — preserves rules, initial scores, classes, deal, exchanges, moves
  function encodeRecord(state) {
    const r = state.rules;
    const payload = {
      format: 'DAIFUGO-RECORD',
      version: 1,
      roundNumber: state.roundNumber,
      rules: {
        playerCount: r.playerCount,
        jokerCount: r.jokerCount,
        revolution: r.revolution,
        eightCut: r.eightCut,
        spade3Return: r.spade3Return,
        shibari: r.shibari,
        cardExchange: r.cardExchange,
        miyakoOchi: r.miyakoOchi
      },
      initialScores: state.initialScores.slice(),
      prevClasses: state.prevClasses ? state.prevClasses.slice() : null,
      startSeat: state.startSeat,
      puzzleId: state.puzzleId || null,
      phase: state.phase,
      initialRevolution: Boolean(state.initialRevolution),
      initialTablePlay: state.initialTablePlay ? state.initialTablePlay.cards.map(cardCode) : null,
      initialTableOwner: Number.isInteger(state.initialTableOwner) ? state.initialTableOwner : -1,
      initialLockedSuits: Array.isArray(state.initialLockedSuits) ? state.initialLockedSuits.slice() : null,
      deal: (state.initialDeal || state.hands).map(h => h.map(cardCode)),
      exchanges: (state.exchangeLog || []).map(e => ({
        s: e.superior,
        i: e.inferior,
        t: e.tribute.map(cardCode),
        r: e.ret.map(cardCode)
      })),
      moves: (state.moveLog || []).map(m =>
        m.type === 'pass'
          ? { p: m.seat }
          : { s: m.seat, c: m.cards.map(cardCode) }
      )
    };
    return 'DAIFUGO-RECORD v1\n' + JSON.stringify(payload, null, 2);
  }

  function decodeRecord(text) {
    const raw = String(text || '').trim();
    const lines = raw.split(/\r?\n/);
    if (!lines[0] || !/^DAIFUGO-RECORD\s+v1$/i.test(lines[0].trim())) {
      return { ok: false, error: 'bad_header' };
    }
    let data;
    try {
      data = JSON.parse(lines.slice(1).join('\n'));
    } catch {
      return { ok: false, error: 'bad_json' };
    }
    if (!data || data.format !== 'DAIFUGO-RECORD' || data.version !== 1) {
      return { ok: false, error: 'bad_format' };
    }
    const rules = normalizeRules(data.rules);
    if (!Array.isArray(data.deal) || data.deal.length !== rules.playerCount) {
      return { ok: false, error: 'bad_deal' };
    }
    const seen = new Set();
    const deal = [];
    for (const row of data.deal) {
      if (!Array.isArray(row)) return { ok: false, error: 'bad_deal' };
      const hand = [];
      for (const code of row) {
        const id = typeof code === 'number' ? code : parseCard(code);
        if (!Number.isInteger(id) || id < 0 || id > 53 || seen.has(id)) {
          return { ok: false, error: 'duplicate_or_invalid_card' };
        }
        seen.add(id);
        hand.push(id);
      }
      deal.push(hand);
    }

    const pzFallback = data.puzzleId ? PUZZLES.find(p => p.id === data.puzzleId) : null;
    const initRev = data.initialRevolution !== undefined
      ? Boolean(data.initialRevolution)
      : Boolean(pzFallback && pzFallback.revolution);
    const hasSavedExchanges = Array.isArray(data.exchanges) && data.exchanges.length > 0;
    const isExchangeRecord = data.phase === 'exchange' || hasSavedExchanges;

    const baseOpts = {
      rules,
      roundNumber: data.roundNumber || 1,
      scores: Array.isArray(data.initialScores) ? data.initialScores : new Array(rules.playerCount).fill(0),
      prevClasses: Array.isArray(data.prevClasses) ? data.prevClasses : null,
      startSeat: Number.isInteger(data.startSeat) ? data.startSeat : 0,
      hands: deal,
      revolution: initRev,
      puzzleId: data.puzzleId || null,
      skipExchange: !isExchangeRecord
    };
    let st = createRound(baseOpts);

    const rawInitTable = Array.isArray(data.initialTablePlay) && data.initialTablePlay.length > 0
      ? data.initialTablePlay
      : (pzFallback && Array.isArray(pzFallback.tablePlay) ? pzFallback.tablePlay : null);
    const initOwner = Number.isInteger(data.initialTableOwner) && data.initialTableOwner >= 0
      ? data.initialTableOwner
      : (pzFallback && Number.isInteger(pzFallback.tableOwner) ? pzFallback.tableOwner : -1);
    const initLock = Array.isArray(data.initialLockedSuits)
      ? data.initialLockedSuits.slice()
      : (pzFallback && Array.isArray(pzFallback.lockedSuits) ? pzFallback.lockedSuits.slice() : null);

    if (rawInitTable) {
      const tableIds = rawInitTable.map(code => typeof code === 'number' ? code : parseCard(code));
      const classified = classifyPlay(tableIds);
      if (!classified) return { ok: false, error: 'bad_initial_table_play' };
      st.tablePlay = classified;
      st.tableOwner = initOwner;
      st.initialTablePlay = Object.assign({}, classified, { cards: classified.cards.slice(), suits: classified.suits.slice() });
      st.initialTableOwner = initOwner;
      st.playedCards.push(...classified.cards);
      if (initOwner >= 0 && initOwner < st.playedBySeat.length) {
        st.playedBySeat[initOwner].push(...classified.cards);
      }
    }
    if (initLock) {
      st.lockedSuits = initLock.slice();
      st.initialLockedSuits = initLock.slice();
    }

    if (st.phase === 'exchange' && Array.isArray(data.exchanges)) {
      for (const ex of data.exchanges) {
        const ret = (ex.r || []).map(c => typeof c === 'number' ? c : parseCard(c));
        const res = submitExchangeReturn(st, ex.s, ret);
        if (!res.ok) return { ok: false, error: 'bad_exchange_' + res.error };
        st = res.state;
      }
      if (st.phase === 'exchange' && data.phase !== 'exchange') {
        return { ok: false, error: 'incomplete_exchange' };
      }
    }

    const states = [cloneState(st)];
    const moves = Array.isArray(data.moves) ? data.moves : [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let res;
      if (m.p !== undefined) {
        res = applyPass(st, m.p);
      } else {
        const cards = (m.c || []).map(c => typeof c === 'number' ? c : parseCard(c));
        res = applyPlay(st, m.s, cards);
      }
      if (!res.ok) return { ok: false, error: 'illegal_move_' + i + '_' + res.error };
      st = res.state;
      states.push(cloneState(st));
    }

    return { ok: true, state: st, states, data };
  }

  // 10 Classic Daifugo Endgame Puzzles (validated for zero duplicate cards)
  function c(str) {
    const id = parseCard(str);
    if (id < 0) throw new Error('Invalid puzzle card: ' + str);
    return id;
  }

  function buildPuzzleHands(rawHands) {
    const seen = new Set();
    return rawHands.map(list => list.map(code => {
      const id = c(code);
      if (seen.has(id)) throw new Error('Duplicate card in puzzle: ' + code);
      seen.add(id);
      return id;
    }));
  }

  const PUZZLES = [
    {
      id: 'p01-rev-flip',
      titleKey: 'pz01Title',
      goalKey: 'pz01Goal',
      hintKey: 'pz01Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['C3', 'D3', 'H3', 'S3', 'C4'], ['C2'], ['D2', 'H2'], ['S2', 'HK']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C3', 'D3', 'H3', 'S3']
    },
    {
      id: 'p02-joker-rev',
      titleKey: 'pz02Title',
      goalKey: 'pz02Goal',
      hintKey: 'pz02Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['C4', 'D4', 'H4', 'JR', 'D3'], ['CA', 'DA'], ['S2', 'H2'], ['CK', 'DK']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C4', 'D4', 'H4', 'JR']
    },
    {
      id: 'p03-spade3-return',
      titleKey: 'pz03Title',
      goalKey: 'pz03Goal',
      hintKey: 'pz03Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['S3', 'H8', 'C5'], ['C2', 'D2'], ['HA', 'SA'], ['SK']],
      tablePlay: ['JR'],
      tableOwner: 3,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['S3']
    },
    {
      id: 'p04-eight-chain',
      titleKey: 'pz04Title',
      goalKey: 'pz04Goal',
      hintKey: 'pz04Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['C8', 'D8', 'H2', 'S2'], ['SA', 'CA'], ['CK', 'DK'], ['CQ', 'DQ']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C8', 'D8']
    },
    {
      id: 'p05-dual-joker',
      titleKey: 'pz05Title',
      goalKey: 'pz05Goal',
      hintKey: 'pz05Hint',
      rules: { playerCount: 4, jokerCount: 2, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['JB', 'JR', 'S5'], ['HA', 'DA'], ['SK', 'HK'], ['C9']],
      tablePlay: ['C2', 'D2'],
      tableOwner: 1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['JB', 'JR']
    },
    {
      id: 'p06-shibari-lock',
      titleKey: 'pz06Title',
      goalKey: 'pz06Goal',
      hintKey: 'pz06Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['HQ', 'C2', 'D7'], ['S2', 'CA'], ['D10'], ['C9']],
      tablePlay: ['H9'],
      tableOwner: 3,
      lockedSuits: [2],
      startSeat: 0,
      bestCards: ['HQ']
    },
    {
      id: 'p07-counter-rev',
      titleKey: 'pz07Title',
      goalKey: 'pz07Goal',
      hintKey: 'pz07Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: true,
      hands: [['C6', 'D6', 'H6', 'S6', 'S2'], ['C3'], ['D3'], ['H4', 'S4']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C6', 'D6', 'H6', 'S6']
    },
    {
      id: 'p08-eight-split',
      titleKey: 'pz08Title',
      goalKey: 'pz08Goal',
      hintKey: 'pz08Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      hands: [['C8', 'S8', 'H2'], ['S2', 'D2'], ['CA'], ['DK']],
      tablePlay: ['S6'],
      tableOwner: 2,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C8']
    },
    {
      id: 'p09-miyako-ochi',
      titleKey: 'pz09Title',
      goalKey: 'pz09Goal',
      hintKey: 'pz09Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      prevClasses: [1, 0, 2, 3],
      hands: [['S8', 'SA'], ['C2', 'D2'], ['HK', 'SK'], ['H9']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['S8']
    },
    {
      id: 'p10-exchange-gift',
      titleKey: 'pz10Title',
      goalKey: 'pz10Goal',
      hintKey: 'pz10Hint',
      rules: { playerCount: 4, jokerCount: 1, revolution: true, eightCut: true, spade3Return: true, shibari: true, cardExchange: true, miyakoOchi: true },
      revolution: false,
      phase: 'exchange',
      prevClasses: [0, 1, 2, 3],
      hands: [['C4', 'D7', 'S8', 'H2', 'S2'], ['CK', 'DK'], ['HQ'], ['CA', 'JR']],
      tablePlay: null,
      tableOwner: -1,
      lockedSuits: null,
      startSeat: 0,
      bestCards: ['C4', 'D7']
    }
  ];

  function createPuzzleState(puzzleId, overrideRules) {
    const pz = PUZZLES.find(p => p.id === puzzleId) || PUZZLES[0];
    const rules = normalizeRules(overrideRules ? Object.assign({}, pz.rules, overrideRules) : pz.rules);
    const hands = buildPuzzleHands(pz.hands);
    const st = createRound({
      rules,
      hands,
      prevClasses: pz.prevClasses ? pz.prevClasses.slice() : null,
      startSeat: pz.startSeat,
      revolution: Boolean(pz.revolution),
      puzzleId: pz.id,
      skipExchange: pz.phase !== 'exchange'
    });
    if (pz.tablePlay) {
      st.tablePlay = classifyPlay(pz.tablePlay.map(c));
      st.tableOwner = pz.tableOwner;
      st.initialTablePlay = Object.assign({}, st.tablePlay, { cards: st.tablePlay.cards.slice(), suits: st.tablePlay.suits.slice() });
      st.initialTableOwner = pz.tableOwner;
    }
    if (pz.lockedSuits) {
      st.lockedSuits = pz.lockedSuits.slice();
      st.initialLockedSuits = pz.lockedSuits.slice();
    }
    // Ensure playedCards contains cards shown on table so tracker is accurate
    if (st.tablePlay) {
      st.playedCards.push(...st.tablePlay.cards);
      if (st.tableOwner >= 0 && st.tableOwner < st.playedBySeat.length) {
        st.playedBySeat[st.tableOwner].push(...st.tablePlay.cards);
      }
    }
    return st;
  }

  function validateAllPuzzles() {
    for (const pz of PUZZLES) {
      const seen = new Set();
      for (const h of pz.hands) {
        for (const code of h) {
          const id = c(code);
          if (seen.has(id)) throw new Error('Puzzle ' + pz.id + ' duplicate card ' + code);
          seen.add(id);
        }
      }
      if (pz.tablePlay) {
        for (const code of pz.tablePlay) {
          const id = c(code);
          if (seen.has(id)) throw new Error('Puzzle ' + pz.id + ' table duplicate card ' + code);
          seen.add(id);
        }
      }
      if (pz.phase === 'exchange') {
        const st = createPuzzleState(pz.id);
        if (st.phase !== 'exchange') throw new Error('Puzzle ' + pz.id + ' failed exchange setup');
      } else {
        const st = createPuzzleState(pz.id);
        const bestIds = pz.bestCards.map(c);
        const res = applyPlay(st, 0, bestIds);
        if (!res.ok) throw new Error('Puzzle ' + pz.id + ' bestCards invalid: ' + res.error);
      }
    }
    return true;
  }

  const api = {
    CARD_SMALL_JOKER,
    CARD_BIG_JOKER,
    SPADE_3,
    DIAMOND_3,
    CLUB_3,
    FACE_EIGHT,
    FACE_LABELS,
    SUIT_SYMBOLS,
    RANK_FACES_NORMAL,
    NORMAL_RANK_BY_FACE,
    RULE_PRESETS,
    isJoker,
    suitOf,
    faceOf,
    rankOfFace,
    rankOfCard,
    normalizeZero,
    cardCode,
    cardLabel,
    parseCard,
    normalizeRules,
    detectPreset,
    buildDeck,
    makeRng,
    shuffleDeck,
    sortHand,
    classifyPlay,
    suitsMatchLock,
    sameSuitSets,
    shouldLockSuits,
    playEffectiveRank,
    isSpade3Counter,
    canBeat,
    classNameForRank,
    deltaForRank,
    getExchangePairs,
    pickTopCards,
    findFirstPlayer,
    activeSeatsOf,
    nextActiveSeat,
    cloneState,
    createRound,
    submitExchangeReturn,
    applyPlay,
    applyPass,
    applyAction,
    generateLegalPlays,
    buildVisibleState,
    sanitizeStateForPlayer,
    encodeRecord,
    decodeRecord,
    PUZZLES,
    createPuzzleState,
    validateAllPuzzles
  };

  root.DaifugoCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
