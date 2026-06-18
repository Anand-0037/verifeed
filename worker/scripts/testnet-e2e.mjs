import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import CasperSdk from "casper-js-sdk";
import dotenv from "dotenv";

const {
  AccountIdentifier,
  Args,
  CLValue,
  ContractCallBuilder,
  HttpHandler,
  Key,
  KeyAlgorithm,
  PrivateKey,
  PublicKey,
  RpcClient,
  SessionBuilder,
} = CasperSdk;

dotenv.config({ path: resolve(process.cwd(), ".env") });

const RPC_URL =
  process.env.CASPER_RPC_URL ?? "https://node.testnet.casper.network/rpc";
const CHAIN_NAME = process.env.CASPER_CHAIN ?? "casper-test";
const KEY_ALGO =
  (process.env.HOT_WALLET_KEY_ALGO ?? "ED25519").toUpperCase() === "SECP256K1"
    ? KeyAlgorithm.SECP256K1
    : KeyAlgorithm.ED25519;
const PEM_PATH =
  process.env.HOT_WALLET_PEM_PATH ??
  resolve(process.cwd(), "../../Account 1_secret_key.pem");
const WASM_PATH =
  process.env.CONTRACT_WASM_PATH ??
  resolve(process.cwd(), "../contract/wasm/VeriFeed.wasm");
const INSTALL_PAYMENT = Number.parseInt(
  process.env.CONTRACT_INSTALL_PAYMENT_MOTES ?? "200000000000",
  10
);
const INIT_PAYMENT = Number.parseInt(
  process.env.CONTRACT_INIT_PAYMENT_MOTES ?? "1000000000",
  10
);
const SETTLE_PAYMENT = Number.parseInt(
  process.env.SETTLEMENT_PAYMENT_MOTES ?? "1000000000",
  10
);
const WAIT_TIMEOUT_MS = Number.parseInt(
  process.env.CASPER_WAIT_TIMEOUT_MS ?? "240000",
  10
);

function txHashToHex(txHash) {
  if (txHash && typeof txHash.toHex === "function") return txHash.toHex();
  return String(txHash);
}

function extractSubmittedHash(submitResult) {
  if (submitResult?.transactionHash) return txHashToHex(submitResult.transactionHash);
  if (submitResult?.deployHash) return txHashToHex(submitResult.deployHash);
  return String(submitResult);
}

async function getNamedKeysMap(rpcClient, publicKey) {
  const accountInfo = await rpcClient.getAccountInfo(
    null,
    new AccountIdentifier(undefined, publicKey)
  );
  const map = new Map();
  for (const namedKey of accountInfo.account.namedKeys) {
    map.set(namedKey.name, namedKey.key.toPrefixedString());
  }
  return map;
}

function findContractHashFromDiff(beforeMap, afterMap, installRawJSON) {
  const added = [];
  for (const [name, value] of afterMap.entries()) {
    if (!beforeMap.has(name)) {
      added.push({ name, value });
    }
  }

  const direct = added.find(
    (k) =>
      k.value.startsWith("hash-") &&
      k.name.toLowerCase().includes("contract") &&
      !k.name.toLowerCase().includes("package")
  );
  if (direct) return direct.value;

  const fallback = added.find((k) => k.value.startsWith("hash-"));
  if (fallback) return fallback.value;

  if (installRawJSON) {
    const matches = String(JSON.stringify(installRawJSON)).match(
      /hash-[0-9a-fA-F]{64}/g
    );
    if (matches && matches.length > 0) {
      return matches[matches.length - 1];
    }
  }

  return null;
}

function assertExecSuccess(label, txInfo) {
  const err = txInfo.executionInfo?.executionResult?.errorMessage;
  if (err) {
    throw new Error(`${label} failed on-chain: ${err}`);
  }
}

function parseCasperKeyFromInput(consumer) {
  const keyApi = Key;
  const fromFormatted =
    typeof keyApi.fromFormattedStr === "function"
      ? keyApi.fromFormattedStr.bind(keyApi)
      : keyApi.newKey.bind(keyApi);

  if (consumer.startsWith("account-hash-")) {
    return fromFormatted(consumer);
  }

  const pubKey = PublicKey.fromHex(consumer);
  return fromFormatted(pubKey.accountHash().toPrefixedString());
}

async function loadPrivateKeyFromPem(pem) {
  const algorithmsToTry = [KEY_ALGO];
  if (KEY_ALGO === KeyAlgorithm.ED25519) {
    algorithmsToTry.push(KeyAlgorithm.SECP256K1);
  } else {
    algorithmsToTry.push(KeyAlgorithm.ED25519);
  }

  let lastErr = null;
  for (const algo of algorithmsToTry) {
    try {
      const key = await PrivateKey.fromPem(pem, algo);
      return { key, algo };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("Failed to parse private key PEM");
}

async function main() {
  console.log("RPC:", RPC_URL);
  console.log("Chain:", CHAIN_NAME);
  console.log("PEM:", PEM_PATH);
  console.log("WASM:", WASM_PATH);
  const odraPackageKeyName =
    process.env.ODRA_PACKAGE_KEY_NAME ?? `verifeed_package_${Date.now()}`;

  const pemFromEnv = process.env.HOT_WALLET_KEY_PEM?.replace(/\\n/g, "\n");
  const pem = pemFromEnv && pemFromEnv.trim().length > 0
    ? pemFromEnv
    : await readFile(PEM_PATH, "utf8");
  const wasm = await readFile(WASM_PATH);
  const { key: privateKey, algo } = await loadPrivateKeyFromPem(pem);
  const publicKey = privateKey.publicKey;
  const rpcClient = new RpcClient(new HttpHandler(RPC_URL));

  console.log("Signer pubkey:", publicKey.toHex());
  console.log("Signer account-hash:", publicKey.accountHash().toPrefixedString());
  console.log(
    "Detected key algorithm:",
    algo === KeyAlgorithm.SECP256K1 ? "SECP256K1" : "ED25519"
  );

  const beforeNamedKeys = await getNamedKeysMap(rpcClient, publicKey);
  console.log("Named keys before install:", beforeNamedKeys.size);

  const installArgs = Args.fromMap({
    odra_cfg_package_hash_key_name: CLValue.newCLString(odraPackageKeyName),
    odra_cfg_allow_key_override: CLValue.newCLValueBool(true),
    odra_cfg_is_upgradable: CLValue.newCLValueBool(true),
    odra_cfg_is_upgrade: CLValue.newCLValueBool(false),
  });

  const installTx = new SessionBuilder()
    .from(publicKey)
    .wasm(wasm)
    .installOrUpgrade()
    .runtimeArgs(installArgs)
    .chainName(CHAIN_NAME)
    .payment(INSTALL_PAYMENT)
    .buildFor1_5();
  installTx.sign(privateKey);

  const installSubmit = await rpcClient.putDeploy(installTx);
  const installHash = extractSubmittedHash(installSubmit);
  console.log("Install tx hash:", installHash);
  console.log("Install receipt: https://testnet.cspr.live/transaction/" + installHash);

  const installInfo = await rpcClient.waitForDeploy(installTx, WAIT_TIMEOUT_MS);
  assertExecSuccess("Install", installInfo);

  const afterNamedKeys = await getNamedKeysMap(rpcClient, publicKey);
  console.log("Named keys after install:", afterNamedKeys.size);

  const contractHashPrefixed = findContractHashFromDiff(
    beforeNamedKeys,
    afterNamedKeys,
    installInfo.rawJSON
  );
  if (!contractHashPrefixed) {
    throw new Error("Unable to detect deployed contract hash from account state.");
  }
  console.log("Detected contract hash:", contractHashPrefixed);

  const contractHashHex = contractHashPrefixed.replace(/^hash-/, "");

  const initTx = new ContractCallBuilder()
    .from(publicKey)
    .byHash(contractHashHex)
    .entryPoint("init")
    .runtimeArgs(Args.fromMap({}))
    .chainName(CHAIN_NAME)
    .payment(INIT_PAYMENT)
    .buildFor1_5();
  initTx.sign(privateKey);

  const initSubmit = await rpcClient.putDeploy(initTx);
  const initHash = extractSubmittedHash(initSubmit);
  console.log("Init tx hash:", initHash);
  console.log("Init receipt: https://testnet.cspr.live/transaction/" + initHash);

  const initInfo = await rpcClient.waitForDeploy(initTx, WAIT_TIMEOUT_MS);
  assertExecSuccess("Init", initInfo);

  const consumerPubHex = process.env.CONSUMER_PUBKEY ?? publicKey.toHex();
  const consumerAccountHash = PublicKey.fromHex(consumerPubHex)
    .accountHash()
    .toPrefixedString();

  const proofHash = "demo_" + randomBytes(8).toString("hex");
  const settleArgs = Args.fromMap({
    service_id: CLValue.newCLString("verifeed.price"),
    consumer: CLValue.newCLKey(parseCasperKeyFromInput(consumerAccountHash)),
    amount: CLValue.newCLUInt512("1000000000"),
    asset: CLValue.newCLString("bitcoin"),
    price: CLValue.newCLUint64(100_000_000_000),
    proof_hash: CLValue.newCLString(proofHash),
  });

  const settleTx = new ContractCallBuilder()
    .from(publicKey)
    .byHash(contractHashHex)
    .entryPoint("record_settlement")
    .runtimeArgs(settleArgs)
    .chainName(CHAIN_NAME)
    .payment(SETTLE_PAYMENT)
    .buildFor1_5();
  settleTx.sign(privateKey);

  const settleSubmit = await rpcClient.putDeploy(settleTx);
  const settleHash = extractSubmittedHash(settleSubmit);
  console.log("Settlement tx hash:", settleHash);
  console.log(
    "Settlement receipt: https://testnet.cspr.live/transaction/" + settleHash
  );

  const settleInfo = await rpcClient.waitForDeploy(settleTx, WAIT_TIMEOUT_MS);
  assertExecSuccess("record_settlement", settleInfo);

  console.log("");
  console.log("SUCCESS");
  console.log("contract_hash=" + contractHashPrefixed);
  console.log("install_tx=" + installHash);
  console.log("init_tx=" + initHash);
  console.log("settlement_tx=" + settleHash);
  console.log("proof_hash=" + proofHash);
}

main().catch((err) => {
  console.error("E2E failed:", err);
  process.exit(1);
});
