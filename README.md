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
   and Solana RPC (`getTokenLargestAccounts`, `getTokenSupply`,
   `getAccountInfo` for the mint account) in parallel.
2. **Store raw data first.** The raw JSON responses are written to the database
   (Turso when configured, otherwise a local SQLite file) before anything else
   happens.
3. **Fingerprint.** A SHA-256 hash of the canonical raw data (the *audit
   fingerprint*) is stored with the scan.
4. **Compose from stored data.** The memo is composed only from the stored rows —
   never from numbers computed inside a prompt. It includes a mint/freeze
   authority audit (read from the mint account bytes) and a Gini coefficient
   across the top 20 holders when holder data is available.
5. **Cross-check.** Every number in the memo is verified against the stored JSON.
   A mismatch aborts the scan instead of showing a wrong figure.
6. **Report.** The UI shows the memo with a verdict (High risk / Proceed with
   caution / No major red flags), risk flags, top holders and top pools — each
   with citation links to CoinGecko, GeckoTerminal and Solscan. The audit
   fingerprint is shown with a **Verify** button that recomputes it from the
   stored scan (`GET /api/diligence?scanId=N`).

## Deep check

Every scan also runs a deep check, composed from the same stored raw data
and covered by the same cross-check and fingerprint:

- **Developer wallet** — deployer address and the share of supply it still
  holds (CoinGecko token info), with a Solscan link.
- **Honeypot flag** — CoinGecko's `is_honeypot`, normalised honestly: it
  reports `"unknown"` for most Solana tokens, and only an explicit
  true/"yes" is treated as flagged.
- **Trade flow** — the largest pool's last 300 trades (CoinGecko pool
  trades): buy/sell counts and USD volume, unique wallets, whale net flow
  (a whale trade is ≥ 1% of pool reserve, clamped to $100–$2,500), largest
  single buy/sell, and the share of volume GeckoTerminal flags anomalous
  (wash/bot-like).
- **Holder trend** — holder count across the last 30 daily snapshots
  (CoinGecko holders chart).
- **GT Score** — GeckoTerminal's 0–100 trust score with its breakdown.
- **Token-2022 extensions** — parsed from the mint account bytes read over
  Solana RPC (transfer fee, permanent delegate, transfer hook,
  non-transferable, metadata, …). A permanent delegate or a high transfer
  fee raises a risk flag.
- **Public presence** — website and social accounts listed on CoinGecko.

## Interface and request efficiency

The UI is a ChatGPT-style conversation: a collapsible left sidebar (hamburger
toggle) lists previous scans with their verdict, the main pane shows the pasted
token address as a user message and the memo as the reply, and the composer
sits at the bottom. Clicking a history entry re-opens that scan from stored
data (`GET /api/diligence?scanId=N&view=full`) with **zero** CoinGecko/Solana
calls; the history list itself (`GET /api/diligence?history=1`) returns only
summary fields extracted in SQL, never the raw JSON.

Repeat scans are cheap and honest about it:

- The same token scanned again within 2 minutes returns the stored scan,
  labelled with its original timestamp ("Cached result — data is as of that
  scan, not live"), with a **Rescan live** button to force a fresh fetch.
- Concurrent scans of the same token share one upstream run (in-flight
  dedupe), and the client runs one request at a time, cancelling the
  previous one when a new scan is sent. There is no polling.
- All independent upstream calls run in parallel (5 CoinGecko + 3 Solana
  RPC, then the largest pool's trades), and database initialisation is
  memoised per warm serverless instance.

**Private scans.** The history sidebar is public — every visitor sees the
same list. For a check that should stay private, turn on the **Private**
toggle in the composer: a popup explains the terms and asks for a password
(API: `POST /api/diligence` with
`{"address": "...", "private": true, "password": "..."}`). A private scan
is still stored — payloads encrypted at rest when `DATA_ENCRYPTION_KEY` is
set, and only scrypt derivations of the password are kept — but it never
appears in the public history list and never serves as the recent-scan
cache for other visitors. Private scans always run live. To see them
again, enter the password under **Private history** in the sidebar: it
lists every private scan made with that password, no scan ID needed (API:
`POST /api/diligence/private-history` with `{"password": "..."}`). Opening
or verifying a scan from that list still passes the password check
(`GET /api/diligence?scanId=N[&view=full]` with an `x-scan-password`
header; wrong or missing password returns `401`). There is no password
recovery — a forgotten password means those scans cannot be opened again.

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
| `DATA_ENCRYPTION_KEY` | No (recommended in production) | 32-byte key (base64 or 64-char hex) for AES-256-GCM encryption of stored scan payloads. Generate with `openssl rand -base64 32` or `openssl rand -hex 32` |

When `TURSO_DATABASE_URL` is unset, SolTrack stores raw scans in a local SQLite
file (`.data/soltrack.db`, `/tmp/soltrack.db` on Vercel), so judges can run the
app with zero extra setup. Never commit `.env` or any real key — `.env` is in
`.gitignore` and only `.env.example` is tracked.

### Creating the database tables

The app creates the `scans` table automatically on the first scan
(`initDb()` in `lib/store.ts`), but you can also create it explicitly:

```bash
TURSO_DATABASE_URL=<redacted> TURSO_AUTH_TOKEN=<redacted> node scripts/create-tables.mjs
```

With no Turso variables set, the script creates the table in the local
`.data/soltrack.db` instead. It prints the table schema as proof. The table
stores one row per scan: token address, creation time, the raw CoinGecko
token/pool responses, the raw Solana data, the composed memo, the audit
fingerprint, and plaintext symbol/name/verdict summary columns for the
history sidebar.

### Encrypted storage at rest

When `DATA_ENCRYPTION_KEY` is set, the four payload columns
(`coingecko_token_json`, `coingecko_pools_json`, `solana_json`, `memo_json`)
are stored encrypted with AES-256-GCM (Node's built-in `crypto`, fresh
random IV per write, self-describing `enc:v1:` prefix) and decrypted
transparently on read. The audit fingerprint is always computed over the
plaintext, so verification works exactly the same.

The `symbol`, `name` and `verdict` summary columns stay plaintext by
design: they are public token facts, and the history sidebar reads them
without touching the encrypted payloads.

When `DATA_ENCRYPTION_KEY` is unset, payloads are stored as plaintext so
the app runs with zero extra setup; production deployments should set a
key. Generate one with `openssl rand -base64 32` and keep the same key for
the life of the database — scans saved with a key can only be read back
with that key. Rows saved before a key was introduced (plaintext) stay
readable after the key is set.

## How CoinGecko API is used

CoinGecko API is the core data source of SolTrack:

- `GET /onchain/networks/solana/tokens/{address}` — token price, market cap,
  FDV, total reserve (liquidity), 24h volume and 24h price change.
- `GET /onchain/networks/solana/tokens/{address}/pools` — liquidity pools for
  the token: reserve, volume, transactions, pool creation time.
- `GET /onchain/networks/solana/tokens/{address}/top_holders` and
  `.../tokens/{address}/info` — top holders, holder count/distribution,
  developer wallet and holding share, honeypot flag, GT Score, socials.
- `GET /onchain/networks/solana/pools/{pool}/trades` — the largest pool's
  last 300 trades for the deep-check trade-flow analysis.
- `GET /onchain/networks/solana/tokens/{address}/holders_chart` — 30-day
  holder-count trend.

Every market figure shown in the memo comes from these endpoints, and each one
links back to the CoinGecko / GeckoTerminal page for the token or pool.
Attribution follows the [CoinGecko attribution guide](https://brand.coingecko.com/).

## How Solana is used

Solana onchain data is the second half of the analysis, read directly from
Solana RPC:

- `getTokenLargestAccounts` — the top 20 holder wallets, used to compute the
  top-10 holder concentration, the top-20 share and the Gini coefficient
  across the top 20 holders. (Public RPC endpoints rate-limit this method from
  shared IPs; when it fails SolTrack says so honestly instead of inventing
  holder numbers.)
- `getTokenSupply` — total token supply, the denominator for every holder
  percentage.
- `getAccountInfo` on the mint account — the mint authority and freeze
  authority are parsed straight from the SPL Token mint account bytes
  (option flag + 32-byte pubkey each). A revoked mint authority means no one
  can mint new tokens; a set freeze authority means that authority can freeze
  any token account. No third-party flag is trusted for this. For Token-2022
  mints the extension TLV entries after the base mint are parsed the same
  way (transfer fee, permanent delegate, transfer hook, …).

Holder concentration is the main onchain risk signal in the memo. Solscan links
are provided for the token and every listed wallet.

## Verify a memo (audit fingerprint)

Every scan stores a SHA-256 fingerprint of the exact raw CoinGecko + Solana
data the memo was built from. Recompute it from the stored scan:

```bash
curl "https://soltrack.kryex.xyz/api/diligence?scanId=3"
# {"scanId":3,"tokenAddress":"...","fingerprint":"...","match":true}
```

`match: true` proves the memo's numbers come from exactly the stored data —
nothing was edited or invented after the fetch.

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
