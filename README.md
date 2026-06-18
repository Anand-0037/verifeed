# VeriFeed

**Verifiable settlement receipts for x402-paywalled APIs on Casper.**

Every paid API call records a real `SettlementEvent` on Casper Testnet — a permanent on-chain receipt and a reputation increment for the consumer. The price feed is the first service built on the primitive; the moat is the settlement layer.

## Live proof (Casper Testnet)

| | Link |
|---|---|
| **Settlement (lead with this)** | [420e1fdb…c44ed](https://testnet.cspr.live/transaction/420e1fdbbfb78f413f0cd262c98ff85fb47b3003a644397cb4cb13cc325c44ed) |
| **Contract** | [c70ea5bd…bc9e3c4](https://testnet.cspr.live/contract/c70ea5bdabe10c5a502ea195aa90d34534036e3a2cfb761e08a4925c2bc9e3c4) |
| **Contract package (Odra)** | [290bfdbd…860373](https://testnet.cspr.live/contract-package/290bfdbd01fa7e5d5f718fdcd061836c00d5aec88b2b75b7b03bf3ea82860373) |

The settlement tx calls `record_settlement`, emits `SettlementEvent`, and increments consumer reputation. Replay protection rejects duplicate `proof_hash` values (`DuplicateSettlement`).

## Architecture

```
Agent / Dashboard / MCP
        │
        ▼  X-Casper-Payment header
   Cloudflare Worker  ──►  CoinGecko (live price)
        │
        ▼  record_settlement
   Odra contract (Casper Testnet)
        │
        ▼
   cspr.live receipt + reputation
```

| Path | Role |
|------|------|
| [`contract/`](./contract/) | Odra contract — `record_settlement`, replay guard, reputation |
| [`worker/`](./worker/) | x402 header parsing, price fetch, on-chain call |
| [`mcp-server/`](./mcp-server/) | MCP tools — agents buy verified prices + receipts |
| [`dashboard/`](./dashboard/) | Single-file UI — pay, poll status, open receipt |

## Quick start

**Prerequisites:** Node 18+, funded Casper testnet wallet, contract already deployed (see proof links above).

```bash
# Worker (local)
cd worker
cp .env.example .env          # HOT_WALLET_KEY_PEM — never commit
npm install
npm run dev                   # http://localhost:8787

# Smoke test — must return 200 + tx_hash (503 = config/funding issue)
./test-local.sh

# Dashboard (optional)
cd ../dashboard && python3 -m http.server 5173
# Worker URL: http://localhost:8787

# MCP server (optional) — see mcp-server/README.md
cd ../mcp-server && npm install && cp .env.example .env && npm run dev
```

Faucet: https://testnet.cspr.live/tools/faucet

Deploy Worker to Cloudflare: [worker/DEPLOYMENT.md](./worker/DEPLOYMENT.md)

## Call it in one curl

```bash
PROOF="demo_$(date +%s)"
curl -s -H "X-Casper-Payment: payer=02YOUR_PUBKEY; amount=1000000000; proof=$PROOF" \
  http://localhost:8787/price/bitcoin | jq .
```

Response on success: `price_usd`, `tx_hash`, `receipt_url` (real testnet transaction — no mocked receipts).

## MCP integration

Add to your MCP client config (Cursor, Claude Desktop, etc.):

```json
{
  "mcpServers": {
    "verifeed": {
      "command": "npx",
      "args": ["tsx", "src/index.ts"],
      "cwd": "/path/to/verifeed/mcp-server",
      "env": {
        "VERIFEED_WORKER_URL": "http://localhost:8787",
        "VERIFEED_CONSUMER_PUBKEY": "0202ded8...",
        "VERIFEED_PAYMENT_MOTES": "1000000000"
      }
    }
  }
}
```

Then call `get_verified_price({ asset: "bitcoin" })` → live price + `tx_hash` + cspr.live receipt.

Details: [mcp-server/README.md](./mcp-server/README.md)

## Worker API

### `GET /price/:asset`

Requires payment header (unique `proof` per request):

```
X-Casper-Payment: payer=<pubkeyHex>; amount=<motes>; proof=<uniqueId>
```

| Status | Meaning |
|--------|---------|
| `200` | Price returned + settlement submitted (`tx_hash`, `receipt_url`) |
| `402` | Missing or invalid payment header |
| `503` | On-chain settlement failed — no fake receipt returned |

### `GET /tx/:hash`

Poll execution status for a settlement transaction.

## Contract

Deployed on Casper Testnet (Odra). Worker config uses `hash-c70ea5…`; the SDK strips the `hash-` prefix before calling `.byHash()`.

| Entry point | Description |
|-------------|-------------|
| `record_settlement` | Owner-only. Emits `SettlementEvent`. Rejects duplicate `proof_hash`. |
| `get_reputation` | Settlement count for a consumer |
| `get_total_settlements` | Global settlement counter |

Prices stored as integers: `price_usd × 1e9` (e.g. $50.123 → `50123000000`).

## Honest scope notes

- **Real data path:** CoinGecko live price → x402 payment header → real `record_settlement` on testnet. Nothing on the success path is mocked.
- **Simplified x402:** Header parsing is a hackathon shortcut. Production should use [CSPR.cloud Facilitator](https://cspr.cloud) for full payment verification.
- **Price source:** CoinGecko ids (`bitcoin`, `ethereum`, `casper-network`). Styks for CSPRUSD is planned.
- **Secrets:** Hot wallet PEM lives in Worker secrets / local `.env` only — never in client code or git.

## License

MIT
