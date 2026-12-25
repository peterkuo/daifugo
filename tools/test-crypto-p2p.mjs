// Gate 5: Mental Poker SRA 52/53/54 encryption, tamper detection, private exchange & spectator filtering
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const MP = createRequire(import.meta.url)('../mental-poker.js');
const P2P = createRequire(import.meta.url)('../p2p-net.js');
const Core = createRequire(import.meta.url)('../daifugo-core.js');

// 1. Test full 4-player & 3-player SRA dealHands + proof verification for deckSize 52, 53, 54
for (const [nPlayers, deckSize] of [[4, 52], [4, 53], [4, 54], [3, 53]]) {
  const pids = Array.from({ length: nPlayers }, (_, i) => 'P' + i);
  const handSize = Math.floor(deckSize / nPlayers);
  const session = MP.runFullProtocol(pids, { deckSize, handSize });
  const hands = session.dealHands();
  const seen = new Set();
  for (const pid of pids) {
    assert.equal(hands[pid].length, handSize);
    for (const c of hands[pid]) {
      assert.ok(c >= 0 && c < deckSize);
      seen.add(c);
    }
  }
  // Remainder cards flipped fairly for extra cards (e.g., 53 % 4 = 1)
  let rem;
  while ((rem = session.flipNextPublicCard()) !== null) {
    assert.ok(rem.card >= 0 && rem.card < deckSize);
    seen.add(rem.card);
  }
  assert.equal(seen.size, deckSize, `Incomplete SRA deck ${deckSize}`);

  const proof = session.buildProofBundle();
  const verified = MP.verifyProofBundle(proof);
  assert.equal(verified.ok, true, `Proof failed for ${nPlayers}p/${deckSize}: ${verified.errors.join(', ')}`);

  // Tamper test 1: swap two cards in shuffle transcript
  const badShuffle = JSON.parse(JSON.stringify(proof));
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1] === '2' ? '3' : '2';
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false, 'Shuffle tamper escaped');

  // Tamper test 2: alter one relock slot
  const badRelock = JSON.parse(JSON.stringify(proof));
  badRelock.relockTranscript[1][0] = badRelock.relockTranscript[1][0] === '4' ? '5' : '4';
  assert.equal(MP.verifyProofBundle(badRelock).ok, false, 'Relock tamper escaped');

  // Tamper test 3: corrupt a participant key
  const badKey = JSON.parse(JSON.stringify(proof));
  badKey.participants[0].cardKeys[0].d = '12345';
  assert.equal(MP.verifyProofBundle(badKey).ok, false, 'Key tamper escaped');

  // Handover test: voluntarily leaving player exports remaining keys cleanly
  const handover = MP.exportRemainingKeys(session.participants[1], [0, 1, 2]);
  assert.equal(Object.keys(handover.keys).length, 3);
  const replacement = MP.createParticipantState('AI-1', deckSize);
  MP.importSeatKeys(replacement, handover);
  assert.equal(replacement.cardKeys[0].d, session.participants[1].cardKeys[0].d);
}

// 2. Spectator filtering tests (zero hidden hand or exchange leakage!)
assert.equal(P2P.filterForSpectator({ type: 'private_hand', cards: [1, 2] }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
assert.equal(P2P.filterForSpectator({ type: 'exchange_private', from: 0, cards: [53, 1] }), null);

const syncMsg = {
  type: 'state_sync',
  state: {
    hands: [[1, 2], [3, 4], [5, 6], [7, 8]],
    pendingExchange: { tributes: { 3: [53, 1] }, returns: { 0: [2, 3] } },
    revolution: true
  }
};
const filtered = P2P.filterForSpectator(syncMsg);
assert.deepEqual(filtered.state.hands, [[], [], [], []]);
assert.deepEqual(filtered.state.pendingExchange.tributes, {});
assert.deepEqual(filtered.state.pendingExchange.returns, {});
assert.equal(filtered.state.revolution, true);

// 3. Peer prefix isolation check & room code validity
assert.equal(P2P.PEER_PREFIX, 'taione-dfg-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.ok(P2P.RECONNECT_WINDOW_MS >= 60000 && P2P.RECONNECT_WINDOW_MS <= 120000);
assert.equal(P2P.normalizeRoomCode('ab-9!'), 'AB9');

console.log('PASS crypto-p2p: SRA 52/53/54 (3p/4p) + tamper/handover + private exchange + spectator leak guards');
