# SolTrack demo video — final script (≤3 min, live app only)

Final cut: `docs/demo-final.mp4` (~93 seconds, 1280×800, H.264 + AAC,
English voiceover). Recorded on the LIVE app at https://soltrack.kryex.xyz
— no slides, no mockups. The scan loading wait is trimmed in editing; the
report itself is never sped up.

## Shot list (final)

### 0:00–0:07 — Hook (home page)
- On screen: SolTrack home, Solana logo, "What token should I check?",
  Check USDC / Check BONK chips, Private toggle in the composer.
- Voiceover: "Every Solana token looks fine, until it isn't. SolTrack
  checks the numbers before you trust them."

### 0:07–0:22 — Scan BONK (live data)
- On screen: click the Check BONK chip; the report loads; stats row and
  verdict on screen.
- Voiceover: "Paste any Solana token address, or tap a sample. SolTrack
  pulls live market data from the CoinGecko API, and on-chain data from
  Solana RPC, then writes a short memo with a clear verdict."

### 0:22–0:37 — The memo (citations + authorities)
- On screen: slow scroll through the memo lines with citation links,
  pausing around mint/freeze authority.
- Voiceover: "Every number in the memo links back to its source. The mint
  authority is read straight from the mint account bytes. For BONK, it is
  revoked, so nobody can mint new tokens and dilute holders."

### 0:37–0:45 — Risk flags
- On screen: Risk flags section.
- Voiceover: "Risk flags are explicit, never buried. Here, holder
  concentration earns a caution, even for a well-known token."

### 0:45–1:02 — Deep check
- On screen: Deep check cards — developer holding, honeypot, GT Score,
  buy/sell volume over the last 300 trades, whale net flow, anomalous
  volume, holder trend, token standard.
- Voiceover: "The deep check goes further: how much of the supply the
  developer wallet still holds, buy and sell flow across the last three
  hundred trades, whale net flow, wash-trading signals, the holder trend,
  and the G T Score."

### 1:02–1:18 — Verify the fingerprint
- On screen: scroll to "Verify fingerprint", click it, green match message
  appears.
- Voiceover: "And every memo carries an audit fingerprint, a SHA two
  fifty-six hash of the exact raw data behind it. One click recomputes it
  from the stored scan, and proves no number was edited after the fetch."

### 1:18–1:33 — Close
- On screen: New scan, back to the home page.
- Voiceover: "Private scans stay password-protected and out of the public
  history. SolTrack: token due diligence you can verify. Built for the
  Long Tail hackathon with the CoinGecko API and Solana."

## Recording notes

- Recorded at 1280×800 from the live site with headless Chromium (CDP
  screencast frames assembled with ffmpeg); voiceover synthesized in one
  TTS pass and segments padded/trimmed so narration matches the actions.
- No API keys, .env files, terminal output, or dashboards appear.
- Upload Public/Unlisted to YouTube and put the link in the Superteam
  submission + README (upload is a separate, manual step).
