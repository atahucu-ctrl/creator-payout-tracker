import { test } from 'node:test';
import assert from 'node:assert';
import { parseTx, summarize, verifyVerdict, solanaPayUri, toCsv, USDC_MINT } from './lib.mjs';

const CREATOR = 'GRHfmht4ieMfZhNkcss4V3AChEqW6jKPFvPCNnwZCviz';
const PAYER = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const tx = (pre, post, preTok = [], postTok = [], err = null) => ({
  slot: 1, blockTime: 1765800000,
  transaction: { message: { accountKeys: [{ pubkey: PAYER }, { pubkey: CREATOR }], instructions: [{ programId: '11111111111111111111111111111111' }] } },
  meta: { err, fee: 5000, preBalances: pre, postBalances: post, preTokenBalances: preTok, postTokenBalances: postTok },
});
const tok = (ui) => [{ owner: CREATOR, mint: USDC_MINT, uiTokenAmount: { uiAmount: ui } }];

test('SOL payout-in with counterparty + sentence', () => {
  const t = parseTx(tx([2e9, 1e9], [1.5e9, 1.5e9]), CREATOR, 'sig');
  assert.equal(t.kind, 'payout-in'); assert.equal(t.deltaSol, 0.5);
  assert.equal(t.counterparty, PAYER); assert.match(t.sentence, /Received 0\.5 SOL/);
  assert.equal(verifyVerdict(t), 'PROVEN_PAYOUT');
});
test('USDC payout-in beats SOL fee noise', () => {
  const t = parseTx(tx([2e9, 1e9], [2e9, 999995000], tok(10), tok(60)), CREATOR, 'sig');
  assert.equal(t.kind, 'payout-in'); assert.equal(t.deltaUsdc, 50);
  assert.match(t.sentence, /50 USDC/);
});
test('failed tx is never a payout', () => {
  const t = parseTx(tx([2e9, 1e9], [2e9, 1e9], [], [], { InstructionError: [] }), CREATOR, 'sig');
  assert.equal(t.kind, 'failed'); assert.equal(verifyVerdict(t), 'TX_FAILED_NO_PAYOUT');
});
test('summarize score + top payer + daily', () => {
  const a = parseTx(tx([2e9, 1e9], [1.5e9, 1.5e9]), CREATOR, 's1');
  const s = summarize([a, a], 1765800000 + 3600);
  assert.equal(s.payoutCount, 2); assert.equal(s.receivedSol, 1);
  assert.equal(s.topPayer.address, PAYER); assert.ok(s.score > 40);
  assert.equal(s.dailyReceived.length, 1);
});
test('solana pay uri + csv', () => {
  const u = solanaPayUri(CREATOR, 5, 'USDC');
  assert.ok(u.startsWith(`solana:${CREATOR}?`)); assert.ok(u.includes(encodeURIComponent(USDC_MINT)));
  assert.match(toCsv([parseTx(tx([2e9, 1e9], [1.5e9, 1.5e9]), CREATOR, 's1')]), /PROVEN|payout-in/);
});
test('missing tx degrades honestly', () => {
  const t = parseTx(null, CREATOR, 'sig');
  assert.equal(t.kind, 'unknown'); assert.equal(verifyVerdict(t), 'TX_NOT_FOUND_OR_UNAVAILABLE');
});

import { monthlyReceived, proofBundle, bundleDigest, campaignInvoice } from './lib.mjs';
test('v2.1 monthly + bundle digest + invoice reference', () => {
  const a = parseTx(tx([2e9, 1e9], [1.5e9, 1.5e9]), CREATOR, 's1');
  const m = monthlyReceived([a, a]);
  assert.equal(m.length, 1); assert.equal(m[0].count, 2); assert.equal(m[0].sol, 1);
  const b = proofBundle({ address: CREATOR, score: 80, verdict: 'Strong payout proof', payoutCount: 2, uniquePayers: 1, receivedSol: 1, receivedStable: 0, topPayer: null, monthly: m, txCount: 2, txs: [a] }, '2026-12-16T00:00:00.000Z');
  assert.equal(bundleDigest(b), b.digest);
  assert.notEqual(bundleDigest({ ...b, score: 100 }), b.digest);
  const inv = campaignInvoice(CREATOR, { amount: 50, asset: 'USDC', campaign: 'dec-clips' });
  assert.ok(inv.uri.startsWith(`solana:${CREATOR}?`));
  assert.equal(inv.reference, campaignInvoice(CREATOR, { campaign: 'dec-clips' }).reference);
  assert.notEqual(inv.reference, campaignInvoice(CREATOR, { campaign: 'jan-clips' }).reference);
});
