# SolTrack — Solana Token Due-Diligence Agent

SolTrack is an AI agent for the **Long Tail: AI Agents** track of the CoinGecko API ×
Superteam Solana hackathon (1–15 December 2026).

Paste a Solana token address. SolTrack pulls live market data from the CoinGecko API
(price, market cap, liquidity, pools) and onchain data from Solana RPC (top holders,
total supply), then writes a short due-diligence memo. **Every number in the memo links
to the source page it came from** — nothing is invented.

![SolTrack demo](docs/screenshot-home.png)

## Live demo

- App: https://soltrack.kryex.xyz
- Vercel deployment: *(deployment URL added after first deploy)*

## How it works

1. **Fetch.** The API route calls the CoinGecko onchain endpoints
   (`/onchain/networks/solana/tokens/{address}` and `.../tokens/{address}/pools`)
   and Solana RPC (`getTokenLargestAccounts`, `getTokenSupply`) in parallel.
2. **Store raw data first.** The raw JSON responses are written to the database
   (Turso when configured, otherwise a local SQLite file) before anything else
   happens.
3. **Compose from stored data.** The memo is composed only from the stored rows —
   never from numbers computed inside a prompt.
4. **Cross-check.** Every number in the memo is verified against the stored JSON.
   A mismatch aborts the scan instead of showing a wrong figure.
5. **Report.** The UI shows the memo with a verdict (High risk / Proceed with
   caution / No major red flags), risk flags, top holders and top pools — each
   with citation links to CoinGecko, GeckoTerminal and Solscan.

## Run locally

```bash
npm install
cp .env.example .env
# Fill in COINGECKO_API_KEY (Analyst plan key from the Long Tail hackathon)
npm run dev
# Open http://localhost:3000
```

Build for production:

```bash
npm run build
npm start
```

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `COINGECKO_API_KEY` | Yes | CoinGecko API key (Analyst plan). Free for hackathon builders until 31 Dec 2026 — claim it at https://tally.so/r/4arjxO |
| `SOLANA_RPC_URL` | No | Solana JSON-RPC endpoint. Defaults to `https://api.mainnet-beta.solana.com` |
| `TURSO_DATABASE_URL` | No | Turso database URL for storing raw scans |
| `TURSO_AUTH_TOKEN` | No | Turso auth token (only with `TURSO_DATABASE_URL`) |

When `TURSO_DATABASE_URL` is unset, SolTrack stores raw scans in a local SQLite
file (`.data/soltrack.db`, `/tmp/soltrack.db` on Vercel), so judges can run the
app with zero extra setup. Never commit `.env` or any real key — `.env` is in
`.gitignore` and only `.env.example` is tracked.

## How CoinGecko API is used

CoinGecko API is the core data source of SolTrack:

- `GET /onchain/networks/solana/tokens/{address}` — token price, market cap,
  FDV, total reserve (liquidity), 24h volume and 24h price change.
- `GET /onchain/networks/solana/tokens/{address}/pools` — liquidity pools for
  the token: reserve, volume, transactions, pool creation time.

Every market figure shown in the memo comes from these endpoints, and each one
links back to the CoinGecko / GeckoTerminal page for the token or pool.
Attribution follows the [CoinGecko attribution guide](https://brand.coingecko.com/).

## How Solana is used

Solana onchain data is the second half of the analysis, read directly from
Solana RPC:

- `getTokenLargestAccounts` — the top 20 holder wallets, used to compute the
  top-10 holder concentration and the single largest holder share.
- `getTokenSupply` — total token supply, the denominator for every holder
  percentage.

Holder concentration is the main onchain risk signal in the memo. Solscan links
are provided for the token and every listed wallet.

## Screenshots

- Home / report: `docs/screenshot-home.png`
- Example scan (BONK): `docs/screenshot-bonk.png`

## Tech

Next.js 15 (App Router) + TypeScript, hosted on Vercel. Raw scan storage via
`@libsql/client` (Turso in production, local SQLite file as fallback).
No paid services are used anywhere in this project.

## Hackathon

Built for the Long Tail hackathon (CoinGecko API × Superteam Earn), AI Agents
track. Submission deadline 15 December 2026, 23:59 UTC. Results 22 December 2026.
