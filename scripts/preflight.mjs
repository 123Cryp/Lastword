// Needs no key and spends nothing. Checks every network assumption that can be checked before a deployment.
import fs from "node:fs";
import path from "node:path";
import { encodeDeployData, formatEther, formatGwei } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ROOT, compile, reality } from "./compile.mjs";
import { Court } from "./court.mjs";
import { CHAIN_RPC, NETWORK, NODE_RPC, assertChain, publicClient } from "./net.mjs";

const pub = publicClient();
const key = generatePrivateKey();
const account = privateKeyToAccount(key).address;
let failed = 0;
const check = async (name, run) => {
  try {
    console.log("PASS", name, (await run()) ?? "");
  } catch (e) {
    failed++;
    console.log("FAIL", name, "\n    ", String(e.shortMessage ?? e.message).slice(0, 600));
  }
};

console.log(NETWORK, CHAIN_RPC, NODE_RPC[NETWORK]);
await check("chain identity", () => assertChain(pub));
await check("gas price", async () => `${formatGwei(await pub.getGasPrice())} gwei`);
await check("event logs", async () => {
  const latest = await pub.getBlockNumber();
  await pub.getLogs({ fromBlock: latest > 9_999n ? latest - 9_999n : 0n, toBlock: latest, address: account });
  return `latest block ${latest}`;
});
await check("GenLayer node answers", async () => {
  const res = await fetch(NODE_RPC[NETWORK], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
  });
  return `${res.status} ${(await res.text()).slice(0, 200)}`;
});
await check("Reality.eth creation code runs on this chain", async () => {
  const { data } = await pub.call({ account, data: encodeDeployData(reality()) });
  return `${(data.length - 2) / 2} bytes of runtime code`;
});
await check("contracts compile", () => `${Object.keys(compile()).length} contracts`);
const court = new Court({ key, pub });
await check("fee estimate for the court deployment", async () => `${formatEther((await court.fees()).feeValue)} GEN`);
await check("fee estimate for a ruling with its external message", async () => {
  const f = await court.fees("0x000000000000000000000000000000000000dEaD");
  return `${formatEther(f.feeValue)} GEN, allocations ${f.messageAllocations?.length ?? "none returned"}`;
});
await check("court schema loads on the node", async () => {
  const code = fs.readFileSync(path.join(ROOT, "contracts", "lastword_court.py"), "utf8");
  if (typeof court.node.getContractSchemaForCode !== "function") return "not offered by this SDK";
  const schema = await court.node.getContractSchemaForCode(code);
  return Object.keys(schema.methods ?? {}).join(", ");
});
process.exit(failed ? 1 : 0);
