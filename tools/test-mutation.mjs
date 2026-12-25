// Gate 4: Isolated Mutation Testing (12 P0/P1 mutants, require 100% KILLED)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const MUTANTS = [
  { id: 'M01-rev-flip-disabled', file: 'daifugo-core.js', find: 'return revolution ? (12 - base) : base;', rep: 'return base;' },
  { id: 'M02-joker-reversed', file: 'daifugo-core.js', find: 'if (isJoker(id)) return 13;', rep: 'if (isJoker(id)) return revolution ? 0 : 13;' },
  { id: 'M03-spade3-broken', file: 'daifugo-core.js', find: 'return Boolean(rules && rules.spade3Return && tablePlay && tablePlay.isSingleJoker && play && play.isSpade3);', rep: 'return false;' },
  { id: 'M04-eight-cut-broken', file: 'daifugo-core.js', find: 'const triggers8Cut = next.rules.eightCut && play.hasEight;', rep: 'const triggers8Cut = false;' },
  { id: 'M05-rev-trigger-broken', file: 'daifugo-core.js', find: 'const triggersRev = next.rules.revolution && play.count >= 4;', rep: 'const triggersRev = false;' },
  { id: 'M06-shibari-ignore', file: 'daifugo-core.js', find: 'if (rules.shibari && lockedSuits && !suitsMatchLock(play, lockedSuits)) return false;', rep: '' },
  { id: 'M07-shibari-never-lock', file: 'daifugo-core.js', find: 'if (sameSuitSets(prevPlay.suits, nextPlay.suits)) {', rep: 'if (false) {' },
  { id: 'M08-equal-rank-allowed', file: 'daifugo-core.js', find: 'return playEffectiveRank(play, revolution) > playEffectiveRank(tablePlay, revolution);', rep: 'return playEffectiveRank(play, revolution) >= playEffectiveRank(tablePlay, revolution);' },
  { id: 'M09-miyako-ochi-disabled', file: 'daifugo-core.js', find: 'next.fallen[oldKing] = true;', rep: 'next.fallen[oldKing] = false;' },
  { id: 'M10-zero-sum-broken', file: 'daifugo-core.js', find: 'return normalizeZero([3, 1, -1, -3][rankIdx] || 0);', rep: 'return normalizeZero([4, 1, -1, -3][rankIdx] || 0);' },
  { id: 'M11-s3-wrong-id', file: 'daifugo-core.js', find: 'const SPADE_3 = 3 * 13 + 2;    // 41', rep: 'const SPADE_3 = 2 * 13 + 2;    // 28' },
  { id: 'M12-exchange-wrong-top', file: 'daifugo-core.js', find: 'if (ra !== rb) return rb - ra;', rep: 'if (ra !== rb) return ra - rb;' }
];

let killed = 0;
const tmp = mkdtempSync(join(tmpdir(), 'dfg-mut-'));
try {
  for (const m of MUTANTS) {
    const dir = join(tmp, m.id);
    cpSync(root, dir, { recursive: true, filter: p => !p.includes('.git') && !p.includes('history') });
    const target = join(dir, m.file);
    const src = readFileSync(target, 'utf8');
    assert.ok(src.includes(m.find), `Mutant anchor missing: ${m.id}`);
    writeFileSync(target, src.replace(m.find, m.rep));

    let failed = false;
    try {
      execFileSync(process.execPath, ['tools/test-differential.mjs'], { cwd: dir, stdio: 'pipe', timeout: 8000 });
      execFileSync(process.execPath, ['tools/test-properties.mjs'], { cwd: dir, stdio: 'pipe', timeout: 8000 });
    } catch {
      failed = true;
    }
    if (!failed) {
      console.error(`SURVIVED: ${m.id}`);
    } else {
      killed++;
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

assert.equal(killed, MUTANTS.length, `Only ${killed}/${MUTANTS.length} mutants killed`);
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
