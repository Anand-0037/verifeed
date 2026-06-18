#!/bin/bash

set -e

echo "Testing VeriFeed Worker locally..."
echo

WORKER_URL="${1:-http://localhost:8787}"
PROOF_ID="test_$(date +%s)_$(openssl rand -hex 4)"
PUBKEY="0202ded866c259cbd66e7fd529a63a39c0a89666a56c8d9534f198b98ed722e45970"

echo "1. Health check..."
curl -s "$WORKER_URL/" | jq .
echo

echo "2. Testing price API with payment header..."
echo "   Proof ID: $PROOF_ID"
echo

RESPONSE=$(curl -s -w "\nHTTP_CODE:%{http_code}" \
  -H "X-Casper-Payment: payer=$PUBKEY; amount=1000000000; proof=$PROOF_ID" \
  "$WORKER_URL/price/bitcoin")

BODY=$(echo "$RESPONSE" | sed -e 's/HTTP_CODE\:.*//g')
CODE=$(echo "$RESPONSE" | sed -e 's/.*HTTP_CODE://')

echo "Response:"
echo "$BODY" | jq .
echo
echo "Status: $CODE"

if [ "$CODE" = "200" ]; then
  echo "✓ Success"
  TX_HASH=$(echo "$BODY" | jq -r .tx_hash)
  echo "✓ Transaction: $TX_HASH"
  echo "✓ Receipt: https://cspr.live/transaction/$TX_HASH"
  
  echo
  echo "3. Checking transaction status..."
  sleep 2
  curl -s "$WORKER_URL/tx/$TX_HASH" | jq .
  
elif [ "$CODE" = "402" ]; then
  echo "✗ Payment required (check header format)"
  exit 1
elif [ "$CODE" = "503" ]; then
  echo "✗ Settlement failed (check contract config and wallet funding)"
  echo "   This is expected if contract isn't deployed or hot wallet not configured"
  exit 1
else
  echo "✗ Unexpected status code"
  exit 1
fi
