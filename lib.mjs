// Pure helpers for Creator Payout Tracker v2 — unit-tested, zero deps.
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

const PROGRAMS = {
  '11111111111111111111111111111111': 'System',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 'SPL Token',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb': 'Token-2022',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr': 'Memo',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 'Associated Token',
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca',
  'ComputeBudget111111111111111111111111111111': 'Compute Budget',
};
export const programLabel = (id) => PROGRAMS[id] || null;
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '—');
const r6 = (n) => Math.round(n * 1e6) / 1e6;

/** Parse one getTransaction result into payout-relevant facts for `address`. */
export function parseTx(tx, address, signature, sigInfo = {}) {
  const base = {
    signature, slot: sigInfo.slot ?? tx?.slot ?? null,
    blockTime: sigInfo.blockTime ?? tx?.blockTime ?? null,
    status: sigInfo.err || tx?.meta?.err ? 'failed' : 'confirmed',
    solscan: `https://solscan.io/tx/${signature}`,
  };
  if (!tx?.meta) return { ...base, kind: 'unknown', sentence: 'Transaction data unavailable from RPC — open it on Solscan.', deltaSol: null, deltaUsdc: null, deltaUsdt: null, counterparty: null, programs: [], feeSol: null };
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey || k);
  const i = keys.indexOf(address);
  const feeSol = (tx.meta.fee || 0) / 1e9;
  const deltaSol = i >= 0 ? r6((tx.meta.postBalances[i] - tx.meta.preBalances[i]) / 1e9) : null;
  const tokDelta = (mint) => {
    const sum = (arr) => (arr || []).filter((b) => b.owner === address && b.mint === mint)
      .reduce((n, b) => n + (b.uiTokenAmount.uiAmount || 0), 0);
    const d = r6(sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances));
    return d === 0 ? null : d;
  };
  const deltaUsdc = tokDelta(USDC_MINT);
  const deltaUsdt = tokDelta(USDT_MINT);
  // Counterparty = account with the largest opposite-sign SOL move (fee payer excluded if possible).
  let counterparty = null, best = 0;
  if (deltaSol) keys.forEach((k, j) => {
    if (j === i) return;
    const d = (tx.meta.postBalances[j] - tx.meta.preBalances[j]) / 1e9;
    if (Math.sign(d) !== Math.sign(deltaSol) && Math.abs(d) > best) { best = Math.abs(d); counterparty = k; }
  });
  const programs = [...new Set((tx.transaction.message.instructions || [])
    .map((ix) => programLabel(ix.programId)).filter(Boolean))];
  const stableIn = Math.max(deltaUsdc || 0, 0) + Math.max(deltaUsdt || 0, 0);
  const stableOut = Math.min(deltaUsdc || 0, 0) + Math.min(deltaUsdt || 0, 0);
  let kind, sentence;
  const amt = (n, s) => `${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${s}`;
  if (base.status === 'failed') { kind = 'failed'; sentence = `Failed transaction — no payout moved${feeSol ? `, ${feeSol.toFixed(6)+' SOL'} fee burned` : ''}.`; }
  else if (stableIn > 0 && (deltaSol || 0) <= 0.001) { kind = 'payout-in'; sentence = `Received ${deltaUsdc > 0 ? amt(deltaUsdc, 'USDC') : amt(deltaUsdt, 'USDT')} — a stablecoin payout landed in this wallet.`; }
  else if ((deltaSol || 0) > 0.001 && stableOut === 0) { kind = 'payout-in'; sentence = `Received ${amt(deltaSol, 'SOL')}${counterparty ? ` from ${short(counterparty)}` : ''}.`; }
  else if (stableOut < 0 && (deltaSol || 0) > 0.001) { kind = 'swap'; sentence = `Swapped ${amt(stableOut, 'stablecoins')} into ${amt(deltaSol, 'SOL')}${programs.length ? ` via ${programs.join(' + ')}` : ''}.`; }
  else if ((deltaSol || 0) < -0.001 || stableOut < 0) { kind = 'payment-out'; sentence = `Sent ${stableOut < 0 ? amt(stableOut, 'stablecoins') : amt(deltaSol, 'SOL')}${counterparty ? ` to ${short(counterparty)}` : ''}.`; }
  else { kind = 'activity'; sentence = `Wallet activity${programs.length ? ` via ${programs.join(' + ')}` : ''} — no net payout in or out.`; }
  return { ...base, kind, sentence, deltaSol, deltaUsdc, deltaUsdt, counterparty, programs, feeSol: r6(feeSol) };
}

export function summarize(txs, nowSec = Math.floor(Date.now() / 1000)) {
  const ok = txs.filter((t) => t.status === 'confirmed');
  const sum = (f) => r6(ok.reduce((n, t) => n + (f(t) || 0), 0));
  const receivedSol = sum((t) => Math.max(t.deltaSol || 0, 0));
  const sentSol = sum((t) => Math.min(t.deltaSol || 0, 0));
  const receivedStable = sum((t) => Math.max(t.deltaUsdc || 0, 0) + Math.max(t.deltaUsdt || 0, 0));
  const payouts = ok.filter((t) => t.kind === 'payout-in');
  const payers = {};
  for (const t of payouts) if (t.counterparty) payers[t.counterparty] = (payers[t.counterparty] || 0) + 1;
  const topPayer = Object.entries(payers).sort((a, b) => b[1] - a[1])[0] || null;
  const days = {};
  for (const t of payouts) if (t.blockTime) {
    const d = new Date(t.blockTime * 1000).toISOString().slice(0, 10);
    days[d] = r6((days[d] || 0) + Math.max(t.deltaSol || 0, 0) + Math.max(t.deltaUsdc || 0, 0) + Math.max(t.deltaUsdt || 0, 0));
  }
  const lastPayoutAt = payouts.reduce((m, t) => Math.max(m, t.blockTime || 0), 0) || null;
  // Explainable "payout proof score": evidence strength, NOT a safety rating.
  const parts = {
    payoutCount: Math.min(30, payouts.length * 6),
    payerDiversity: Math.min(20, Object.keys(payers).length * 5),
    recency: lastPayoutAt ? (nowSec - lastPayoutAt < 7 * 86400 ? 20 : nowSec - lastPayoutAt < 30 * 86400 ? 12 : 5) : 0,
    stablecoinShare: receivedStable > 0 ? 15 : receivedSol > 0 ? 8 : 0,
    successRate: txs.length ? Math.round(15 * ok.length / txs.length) : 0,
  };
  const score = Object.values(parts).reduce((a, b) => a + b, 0);
  const verdict = score >= 70 ? 'Strong payout proof' : score >= 40 ? 'Real payout history' : score > 0 ? 'Thin payout history' : 'No payouts yet';
  return {
    receivedSol, sentSol, netSol: r6(receivedSol + sentSol), receivedStable,
    payoutCount: payouts.length, uniquePayers: Object.keys(payers).length,
    topPayer: topPayer ? { address: topPayer[0], payouts: topPayer[1] } : null,
    lastPayoutAt, activeDays: Object.keys(days).length,
    dailyReceived: Object.entries(days).sort().map(([date, amount]) => ({ date, amount })),
    score, scoreParts: parts, verdict,
  };
}

export function verifyVerdict(tx) {
  if (!tx || tx.kind === 'unknown') return 'TX_NOT_FOUND_OR_UNAVAILABLE';
  if (tx.status === 'failed') return 'TX_FAILED_NO_PAYOUT';
  if (tx.kind === 'payout-in') return 'PROVEN_PAYOUT';
  return 'TX_OK_NO_PAYOUT_TO_WALLET';
}

/** Solana Pay transfer-request URI (wallet signs; we never custody). */
export function solanaPayUri(address, amount, asset = 'USDC') {
  const p = new URLSearchParams({ label: 'Vinonimous creator tip', message: 'Tip for creator via Vinonimous Payout Tracker' });
  if (amount) p.set('amount', String(amount));
  if (asset === 'USDC') p.set('spl-token', USDC_MINT);
  if (asset === 'USDT') p.set('spl-token', USDT_MINT);
  return `solana:${address}?${p.toString()}`;
}

export function toCsv(txs) {
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const rows = [['signature', 'time_utc', 'kind', 'status', 'delta_sol', 'delta_usdc', 'delta_usdt', 'counterparty', 'sentence', 'solscan']];
  for (const t of txs) rows.push([t.signature, t.blockTime ? new Date(t.blockTime * 1000).toISOString() : '', t.kind, t.status, t.deltaSol ?? '', t.deltaUsdc ?? '', t.deltaUsdt ?? '', t.counterparty || '', t.sentence, t.solscan]);
  return rows.map((r) => r.map(esc).join(',')).join('\n') + '\n';
}

// ---- v2.1 (Race Update #2): proof bundle, monthly, campaign invoice ----
import { createHash } from 'node:crypto';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Encode(buf) {
  let n = 0n; for (const b of buf) n = n * 256n + BigInt(b);
  let out = ''; while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  for (const b of buf) { if (b === 0) out = '1' + out; else break; }
  return out || '1';
}
/** Payouts grouped by UTC month — rate-card seasonality a sponsor can read. */
export function monthlyReceived(txs) {
  const m = {};
  for (const t of txs) {
    if (t.kind !== 'payout-in' || !t.blockTime) continue;
    const k = new Date(t.blockTime * 1000).toISOString().slice(0, 7);
    m[k] = m[k] || { month: k, sol: 0, stable: 0, count: 0 };
    m[k].sol = r6(m[k].sol + Math.max(t.deltaSol || 0, 0));
    m[k].stable = r6(m[k].stable + Math.max(t.deltaUsdc || 0, 0) + Math.max(t.deltaUsdt || 0, 0));
    m[k].count++;
  }
  return Object.values(m).sort((a, b) => a.month.localeCompare(b.month));
}
/** Hashable proof bundle (parity with Stellar build): attach to a rate card. */
export function proofBundle(report, issuedAt = new Date().toISOString()) {
  const core = {
    kind: 'vinonimous-payout-proof', version: 2.1, network: 'solana-mainnet',
    creator: report.address, issuedAt, score: report.score, verdict: report.verdict,
    payoutCount: report.payoutCount, uniquePayers: report.uniquePayers,
    receivedSol: report.receivedSol, receivedStable: report.receivedStable,
    topPayer: report.topPayer, monthly: report.monthly || [],
    window: { txCount: report.txCount, note: 'recent-window proof; older history beyond the window is not claimed' },
    payoutSignatures: (report.txs || []).filter((t) => t.kind === 'payout-in').map((t) => t.signature),
  };
  const digest = createHash('sha256').update(JSON.stringify(core)).digest('hex');
  return { ...core, digest, verify: 'Recompute sha256(JSON without digest/verify); check each signature on Solscan.' };
}
export function bundleDigest(bundle) {
  const { digest, verify, ...core } = bundle;
  return createHash('sha256').update(JSON.stringify(core)).digest('hex');
}
/**
 * Campaign invoice: Solana Pay URI with a deterministic reference key derived
 * from campaign+creator, so the eventual payout tx can be found by reference
 * (getSignaturesForAddress on the reference) instead of screenshot archaeology.
 */
export function campaignInvoice(address, { amount, asset = 'USDC', campaign = 'campaign' } = {}) {
  const reference = base58Encode(createHash('sha256').update(`vinonimous:${campaign}:${address}`).digest());
  const p = new URLSearchParams({ label: `Vinonimous · ${campaign}`.slice(0, 60), message: `Campaign payout: ${campaign}`.slice(0, 80), reference });
  if (amount) p.set('amount', String(amount));
  if (asset === 'USDC') p.set('spl-token', USDC_MINT);
  if (asset === 'USDT') p.set('spl-token', USDT_MINT);
  return { uri: `solana:${address}?${p.toString()}`, reference, campaign, asset, amount: amount ?? null,
    verifyHow: 'After payment, query getSignaturesForAddress(reference) — the payout tx carries this reference key.' };
}
