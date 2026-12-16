// Vinonimous Creator Payout Tracker v2.1 — zero-dependency Node server.
// Read-only Solana mainnet via JSON-RPC with per-method provider fallback.
// No keys, no signing, no custody. v2: plain-English payout sentences,
// explainable proof score, tx verifier, CSV export, Solana Pay tip link.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BASE58, SIGNATURE, USDC_MINT, USDT_MINT, parseTx, summarize, verifyVerdict, solanaPayUri, toCsv, monthlyReceived, proofBundle, campaignInvoice } from './lib.mjs';

const PORT = process.env.PORT || 8899;
const RPCS = (process.env.SOLANA_RPCS || process.env.SOLANA_RPC ||
  'https://api.mainnet-beta.solana.com,https://solana-rpc.publicnode.com').split(',').map((s) => s.trim()).filter(Boolean);
const here = dirname(fileURLToPath(import.meta.url));
let rpcIdx = 0;

/** Try each provider for this method; a 429/disabled method degrades to the next. */
async function rpc(method, params) {
  let lastErr;
  for (let k = 0; k < RPCS.length; k++) {
    const url = RPCS[(rpcIdx + k) % RPCS.length];
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(9000),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || 'RPC error');
      rpcIdx = (rpcIdx + k) % RPCS.length;
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('all RPC providers failed');
}

async function tokenBalance(address, mint) {
  const r = await rpc('getTokenAccountsByOwner', [address, { mint }, { encoding: 'jsonParsed' }]);
  return r.value.reduce((n, a) => n + (a.account.data.parsed.info.tokenAmount.uiAmount || 0), 0);
}

async function walletReport(address, limit = 15, before = null) {
  const [bal, usdc, usdt, sigs, slot] = await Promise.all([
    rpc('getBalance', [address]), tokenBalance(address, USDC_MINT),
    tokenBalance(address, USDT_MINT).catch(() => 0),
    rpc('getSignaturesForAddress', [address, before ? { limit, before } : { limit }]), rpc('getSlot', []),
  ]);
  // Concurrency-capped: free RPCs 429 under parallel getTransaction bursts.
  const txs = new Array(sigs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, sigs.length) }, async () => {
    while (next < sigs.length) {
      const i = next++, s = sigs[i];
      try {
        const tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
        txs[i] = parseTx(tx, address, s.signature, s);
      } catch { txs[i] = parseTx(null, address, s.signature, s); }
    }
  }));
  return {
    version: '2.1', address, sol: bal.value / 1e9, usdc, usdt, slot,
    txCount: txs.length, ...summarize(txs), monthly: monthlyReceived(txs), txs,
    tipLinkUsdc: solanaPayUri(address, null, 'USDC'),
    explorer: `https://solscan.io/account/${address}`,
    fetchedAt: new Date().toISOString(),
  };
}

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/invoice') {
      const address = (url.searchParams.get('address') || '').trim();
      if (!BASE58.test(address)) return send(res, 400, { error: 'Invalid Solana address' });
      return send(res, 200, campaignInvoice(address, { amount: url.searchParams.get('amount'), asset: url.searchParams.get('asset') || 'USDC', campaign: url.searchParams.get('campaign') || 'campaign' }));
    }
    if (['/api/wallet', '/api/export.csv', '/api/proof', '/card.svg'].includes(url.pathname)) {
      const address = (url.searchParams.get('address') || '').trim();
      if (!BASE58.test(address)) return send(res, 400, { error: 'Invalid Solana address' });
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 15));
      const before = SIGNATURE.test(url.searchParams.get('before') || '') ? url.searchParams.get('before') : null;
      const report = await walletReport(address, limit, before);
      report.nextBefore = report.txs.length ? report.txs[report.txs.length - 1].signature : null;
      if (url.pathname === '/api/proof') return send(res, 200, proofBundle(report));
      if (url.pathname === '/card.svg') {
        const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="360"><rect width="960" height="360" rx="28" fill="#0b1220"/><text x="48" y="82" font-family="sans-serif" font-size="34" font-weight="800" fill="#eef2ff">VINONIMOUS · Payout Proof</text><text x="48" y="150" font-family="sans-serif" font-size="54" font-weight="900" fill="#67e8f9">${report.score}/100 — ${esc(report.verdict)}</text><text x="48" y="215" font-family="sans-serif" font-size="30" fill="#c7d2fe">${report.receivedStable} USDC/USDT + ${report.receivedSol} SOL · ${report.uniquePayers} payer(s)</text><text x="48" y="285" font-family="monospace" font-size="24" fill="#93a4c7">${address.slice(0, 10)}…${address.slice(-10)} · Solana · verify on Solscan</text></svg>`;
        return send(res, 200, svg, 'image/svg+xml');
      }
      if (url.pathname.endsWith('.csv')) {
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="payouts-${address.slice(0, 8)}.csv"` });
        return res.end(toCsv(report.txs));
      }
      return send(res, 200, report);
    }
    if (url.pathname === '/api/verify') {
      const signature = (url.searchParams.get('signature') || '').trim();
      const address = (url.searchParams.get('address') || '').trim();
      if (!SIGNATURE.test(signature) || !BASE58.test(address)) return send(res, 400, { error: 'Need a valid signature + wallet address' });
      const tx = await rpc('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
      const parsed = parseTx(tx, address, signature, {});
      return send(res, 200, { verdict: verifyVerdict(parsed), ...parsed });
    }
    if (url.pathname === '/api/health') {
      const health = await rpc('getHealth', []);
      return send(res, 200, { ok: health === 'ok', version: '2.1', providers: RPCS.length });
    }
    const html = await readFile(join(here, 'index.html'));
    return send(res, 200, html, 'text/html; charset=utf-8');
  } catch (e) {
    return send(res, 502, { error: String(e.message || e) });
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Creator Payout Tracker v2.1 on 127.0.0.1:${PORT}, RPC providers ${RPCS.length}`));
