import fs from "node:fs";
import path from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT } from "./compile.mjs";

export const NETWORK = process.env.LASTWORD_NETWORK || "bradbury";
const NODE_RPC = {
  bradbury: "https://rpc.bradbury.genlayer.com",
  clarke: "https://rpc.clarke.genlayer.com",
};
if (!NODE_RPC[NETWORK]) throw new Error(`Unknown network ${NETWORK}`);

export const CHAIN_RPC = process.env.CHAIN_RPC || "https://rpc.testnet-chain.genlayer.com";
export const EXPLORER = "https://scan.testnet-chain.genlayer.com";
// Both testnets answer with chain id 4221, and so did retired deployments. Block zero tells them apart.
const GENESIS = "0x17d89764d4f4f963158fc4c5e8f2cb670c2837740b35f37081c12860c3df97e4";
export const DEPLOYMENT_FILE = path.join(ROOT, "deployments", `${NETWORK}.json`);

export const evmChain = defineChain({
  id: 4221,
  name: "GenLayer Chain Testnet",
  nativeCurrency: { name: "GEN", symbol: "GEN", decimals: 18 },
  rpcUrls: { default: { http: [CHAIN_RPC] } },
});

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
export const json = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);

export function publicClient() {
  return createPublicClient({ chain: evmChain, transport: http(CHAIN_RPC, { retryCount: 5, timeout: 60_000 }) });
}

export async function assertChain(pub) {
  const [id, block] = await Promise.all([pub.getChainId(), pub.getBlock({ blockNumber: 0n })]);
  if (id !== 4221 || block.hash !== GENESIS) throw new Error(`Wrong chain: id ${id}, block zero ${block.hash}`);
}

export function mainKey() {
  const raw = (process.env.LASTWORD_PRIVATE_KEY || "").trim();
  const key = raw.startsWith("0x") ? raw : "0x" + raw;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error("Set the repository secret LASTWORD_PRIVATE_KEY to the key of a new, test-only wallet");
  }
  return key;
}

/** A second test wallet derived from the first, so the proof run has two real parties and one secret. */
export const secondKey = () => keccak256(mainKey());

export function walletOf(key) {
  const account = privateKeyToAccount(key);
  return createWalletClient({ account, chain: evmChain, transport: http(CHAIN_RPC, { retryCount: 0, timeout: 60_000 }) });
}

export function loadDeployment() {
  return fs.existsSync(DEPLOYMENT_FILE) ? JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8")) : { network: NETWORK };
}

export function saveDeployment(d) {
  saveJson(DEPLOYMENT_FILE, d);
}

export function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, json(value) + "\n");
}

export async function send(pub, wallet, request) {
  const { request: ready } = await pub.simulateContract({ ...request, account: wallet.account });
  const hash = await wallet.writeContract(ready);
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`${request.functionName} reverted: ${hash}`);
  return { hash, receipt };
}

export async function create(pub, wallet, artifact, args = []) {
  const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args });
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`Deployment reverted: ${hash}`);
  return { address: receipt.contractAddress, tx: hash, block: receipt.blockNumber.toString() };
}

export { NODE_RPC };
