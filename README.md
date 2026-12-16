# Vinonimous Creator Payout Tracker v2.1

Read-only Solana payout proof for creators — the Solana component of the
Vinonimous clip pipeline, built in public during Superteam Vietnam's
Build Station Winter Challenge (Race Updates).

Paste a creator wallet → **plain-English payout history**: who paid, how
much, when; an explainable 0-100 proof score; live SOL + USDC/USDT;
payouts-per-day chart; tx verifier; CSV export; Solana Pay tip link.
No keys, no signing, no custody.

![v2 busy wallet](screenshot-v2.png)

## Live demo

https://atahucu-ctrl.github.io/creator-payout-tracker/ (static snapshot demo on GitHub Pages; run locally for live data)
(VPS + Cloudflare quick tunnel, watchdog */10 — URL can change on restart;
check `/root/creator-payout-tracker/tunnel.log`.)

## Run

Zero dependencies, Node >= 18:

```bash
node server.js          # 127.0.0.1:8899
node --test test.mjs    # 7 unit tests
```

Optional: `SOLANA_RPCS=<url1,url2>` — providers are tried per method, so a
429 or disabled method on one RPC degrades to the next instead of dying.

## API

- `GET /api/health` -> `{ ok, version, providers }`
- `GET /api/wallet?address=<base58>&limit=15` -> balances, slot, score,
  verdict, totals, top payer, daily chart data, per-tx plain-English
  sentences with counterparty + program labels + Solscan links
- `GET /api/verify?address=&signature=` -> `PROVEN_PAYOUT` verdict
- `GET /api/export.csv?address=` -> CSV payout history
- `GET /api/proof?address=` -> hashable proof bundle (SHA-256 digest) for rate cards
- `GET /card.svg?address=` -> embeddable proof card
- `GET /api/invoice?address=&amount=&asset=USDC&campaign=` -> Solana Pay campaign
  invoice with deterministic reference key (find the payout tx by reference later)

## Changelog (Race Updates journey)

- v0: SOL balance + 5 txs, client-side RPC. Lesson: one free RPC 429s.
- v1: server-side RPC, USDC, per-tx deltas, share link.
- v1.1: USDC deltas, received totals, safety placeholder.
- **v2 (15 Dec): plain-English sentences, proof score, top payer, daily
  chart, USDT, tx verifier, CSV, Solana Pay tip link, per-method RPC
  fallback + concurrency cap (free RPCs die under parallel
  getTransaction bursts), maxSupportedTransactionVersion fix.**
- **v2.1 (16 Dec, Race Update #2): hashable proof bundle, monthly totals,
  campaign invoice with reference key, embed card. 7 unit tests.**
- Next: Solscan API labels (after 21 Dec session), wider history ranges
  (signature pagination), creator profile registry.
