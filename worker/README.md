# VeriFeed Worker

Cloudflare Worker that handles x402 payments and records settlements on Casper chain via Odra contract.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Local-only setup (skip Cloudflare secrets):
```bash
cp .env.example .env
```

3. Update `wrangler.toml` with your deployed contract hash:
```toml
VERIFEED_CONTRACT_HASH = "hash-abc123..."
```

4. Deploy (optional, only if you want Cloudflare hosting):
```bash
npm run deploy
```

### Run End-to-End Without Cloudflare

Use local `.env` and run direct testnet flow:

```bash
npm run e2e:testnet
```

This deploys contract wasm, then tries init + `record_settlement` directly on Casper testnet.

## API

### GET /price/:asset
Returns current price for an asset with on-chain settlement.

**Payment Header (Simplified for Demo):**
```
X-Casper-Payment: payer=02abc123...; amount=1000000000; proof=unique_id
```

**Important:** This is a simplified payment flow for the hackathon demo. Production x402 should use [CSPR.cloud Facilitator](https://cspr.cloud) for real payment verification.

**Response:**
```json
{
  "price": 50123000000,
  "price_usd": 50.123,
  "asset": "bitcoin",
  "timestamp": 1745020800000,
  "tx_hash": "abc123...",
  "receipt_url": "https://cspr.live/transaction/abc123...",
  "note": "Transaction submitted. Check receipt_url for execution status."
}
```

### GET /tx/:hash
Check transaction execution status.

**Response:**
```json
{
  "tx_hash": "abc123...",
  "status": "success",
  "receipt_url": "https://cspr.live/transaction/abc123..."
}
```

## Price Scaling

Prices are stored as integers: `price_usd * 1e9`. Example: $50.123 → 50123000000.

## Environment Variables

Set via `wrangler.toml` [vars] and secrets:

- `CASPER_RPC_URL` - Casper RPC endpoint
- `CASPER_CHAIN` - Chain name (casper-test or casper)
- `VERIFEED_CONTRACT_HASH` - Deployed contract hash
- `SETTLEMENT_PAYMENT_MOTES` - Gas limit (5 CSPR = 5000000000 motes)
- `HOT_WALLET_KEY_PEM` - Hot wallet private key PEM content (preferred for local `.env`)
- `HOT_WALLET_PEM_PATH` - PEM file path fallback (used if `HOT_WALLET_KEY_PEM` is empty)
- `HOT_WALLET_KEY_ALGO` - ED25519 or SECP256K1
- `PRICE_FEED_API_KEY` - Optional: CoinGecko API key

## Testing Locally

```bash
npm run dev
```

Then test with:
```bash
curl -H "X-Casper-Payment: payer=02abc...; amount=1000000000; proof=test123" \
  http://localhost:8787/price/bitcoin
```
