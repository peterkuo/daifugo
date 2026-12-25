# Daifugo President

Live app (pending initial push): `https://peterkuo.github.io/daifugo/`  
Public catalog: `https://peterkuo.github.io/webApps/`

**Daifugo President** (Daifugō / President / Tycoon / 大富豪・大貧民) is a zero-dependency, offline-ready 3–4 player climbing card game built with pure SVG cards, an Lv.1–6 AI engine, tactical evaluation, 10 classic puzzles, and zero-trust Mental Poker (SRA) online rooms.

## Features

- **Classic & Regional Rule Presets**: One-click toggle between **Japan Daifugo Standard** and **President (Simple)**, plus individual switches for **0 / 1 / 2 Jokers**, **Revolution** (4-of-a-kind flips non-joker order), **8-Cut (8-Giri)**, **♠3 Return** (beats single Joker), **Shibari (Suit Lock)**, **Class Card Exchange**, and **Miyako-ochi (Capital Fall)**.
- **3–4 Dynamic Seats & Mix-and-Match AI**: Solo vs AI, Pass & Play (with fullscreen anti-peek curtain), or Online P2P with any mix of human players and Lv.1–6 AI bots.
- **Consent-Based Undo**: Against AI, Undo / Forward works unconditionally. Between human players (Pass & Play or P2P), Undo asks the other player to accept or decline.
- **Zero-Trust Mental Poker (SRA)**: 257-bit safe-prime commutative encryption for 52/53/54-card deals with post-round proof verification, private class exchanges, and read-only spectator filtering (up to 8 spectators).
- **Card Tracker & ◎ Evaluation**: Dynamic 4×13 + Joker matrix reordered automatically during Revolution, remaining counts for key control cards (Joker, High, 8, ♠3), and real-time move / exchange evaluation using only visible table info.
- **Records & 10 Endgame Puzzles**: Save / download / paste `DAIFUGO-RECORD v1` game logs, review end-of-round showdowns, and tackle 10 curated Revolution / 8-Cut / ♠3 / Exchange puzzles.
- **Offline HTML & 18 Languages**: Press `Ctrl+S` / `⌘S` (or use Help → Download) to save a single portable offline HTML file.

## Add to Home Screen

- **iPhone / iPad (Safari)**: Open the live URL → tap **Share** → **Add to Home Screen**.
- **Android (Chrome)**: Open the live URL → tap **Menu** → **Install app** or **Add to Home screen**.

## Privacy & Casual Play

- Purely free casual entertainment using virtual rankings and points only — zero real money, prizes, or gambling links.
- No accounts, no backend database, and zero external CDN dependencies. Only online visits to the official GitHub Pages URL send an anonymous page view count via GoatCounter (`taione.goatcounter.com/count`); offline HTML files and local tests never send network requests.

## Development Commands

```sh
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
node tools/preview.mjs
```

## Author & License

I write under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](./LICENSE).
