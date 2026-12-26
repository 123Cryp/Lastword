// Needs no key and spends nothing. Checks every network assumption that can be checked before a deployment.
import fs from "node:fs";
import path from "node:path";
import { abi } from "genlayer-js";
import { encodeDeployData, encodeFunctionData, formatEther, formatGwei, zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ROOT, compile, reality } from "./compile.mjs";
import { Court } from "./court.mjs";
import { CHAIN_RPC, NETWORK, NODE_RPC, assertChain, json, publicClient } from "./net.mjs";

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
const code = fs.readFileSync(path.join(ROOT, "contracts", "lastword_court.py"), "utf8");
const node = async (method, params) => {
  const res = await fetch(NODE_RPC[NETWORK], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res.json();
};
await check("court loads in the live GenVM", async () => {
  const { result, error } = await node("gen_getContractSchema", [{ code: Buffer.from(code).toString("base64") }]);
  if (!result) throw new Error(error?.message);
  return Object.keys(result.methods).join(", ");
});

// Simulated deployments run the court's own interface code in the live GenVM. Nothing is sent.
const MAILBOX = "0x6Ee210B4c78D03cE422da56ccfA7f89e7bCfDc38";
const simulate = (body) => {
  const source = `${code.slice(0, code.indexOf("class LastwordCourt"))}${body}`;
  const args = abi.calldata.encode(abi.calldata.makeCalldataObject(undefined, [], undefined));
  const data = abi.transactions.serialize([source, args, false]);
  return node("gen_call", [{ type: "deploy", from: account, to: zeroAddress, data, value: "0x0", transaction_hash_variant: "latest-nonfinal" }]);
};
await check("GenVM can read an EVM contract", async () => {
  const { error } = await simulate(`
@gl.evm.contract_interface
class Probe:
    class View:
        def localDomain(self, /) -> u256: ...

    class Write:
        pass


class C(gl.contract.Contract):
    a: str

    def __init__(self):
        raise gl.vm.UserError("domain=" + str(Probe(Address("${MAILBOX}")).view().localDomain()))
`);
  if (!Buffer.from(error?.data ?? "", "hex").toString("latin1").includes("domain=4221")) throw new Error(error?.message ?? "no answer");
});
await check("the ruling message is encoded as the arbitrator expects", async () => {
  const { result, error } = await simulate(`
class C(gl.contract.Contract):
    a: str

    def __init__(self):
        Bridge(Address("${MAILBOX}")).emit().rule(2**255, 3, True, 1, gl.message.sender_address)
`);
  if (!result) throw new Error(error?.message);
  const expected = encodeFunctionData({ abi: compile().arbitrator.abi, functionName: "rule", args: [2n ** 255n, 3n, true, 1n, account] });
  if (result.messages?.[0]?.data?.toLowerCase() !== expected.toLowerCase()) throw new Error(json(result.messages));
});
process.exit(failed ? 1 : 0);
