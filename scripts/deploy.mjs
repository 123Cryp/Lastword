import fs from "node:fs";
import path from "node:path";
import { formatEther, parseEther } from "viem";
import { ROOT, compile, reality } from "./compile.mjs";
import { Court } from "./court.mjs";
import { EXPLORER, assertChain, create, loadDeployment, log, mainKey, publicClient, saveDeployment, send, walletOf } from "./net.mjs";

const pub = publicClient();
await assertChain(pub);
const wallet = walletOf(mainKey());
const balance = await pub.getBalance({ address: wallet.account.address });
log("deployer", wallet.account.address, formatEther(balance), "GEN");
if (balance < parseEther("5")) throw new Error(`Fund ${wallet.account.address} at https://testnet-faucet.genlayer.foundation first`);

const built = compile();
const oracle = reality();
const d = loadDeployment();
// Every finished step is saved, so running again continues where the last run stopped.
const step = async (name, run) => {
  if (d[name]) return log(name, "already deployed", d[name].address);
  d[name] = await run();
  saveDeployment(d);
  log(name, d[name].address);
};

await step("reality", () => create(pub, wallet, oracle));
await step("arbitrator", () =>
  create(pub, wallet, built.arbitrator, [
    d.reality.address,
    parseEther(process.env.DISPUTE_FEE_GEN || "0.05"),
    BigInt(process.env.RULING_WINDOW_SECONDS || 86_400),
    JSON.stringify({ tos: "https://github.com/123Cryp/Lastword/blob/main/README.md" }),
  ]),
);
await step("market", () => create(pub, wallet, built.market, [d.reality.address, d.arbitrator.address]));

if (!d.court) {
  const court = new Court({ key: mainKey(), pub });
  if (!d.courtTx) {
    const code = fs.readFileSync(path.join(ROOT, "contracts", "lastword_court.py"), "utf8");
    d.courtTx = await court.deploy(code, [d.arbitrator.address]);
    saveDeployment(d);
  }
  // The arbitrator accepts a court only once, so its address is fixed only after finalization.
  try {
    d.court = { address: await court.addressFromDeploy(d.courtTx), tx: d.courtTx };
  } catch (e) {
    if (String(e.message).startsWith("Failed:")) {
      delete d.courtTx;
      saveDeployment(d);
    }
    throw e;
  }
  delete d.courtTx;
  saveDeployment(d);
}
log("court", d.court.address);

const config = await new Court({ address: d.court.address, pub }).waitReadable();
if (config.bridge.toLowerCase() !== d.arbitrator.address.toLowerCase()) throw new Error("The court points at another arbitrator");

const arbitrator = { address: d.arbitrator.address, abi: built.arbitrator.abi };
const current = await pub.readContract({ ...arbitrator, functionName: "court" });
if (/^0x0{40}$/.test(current)) {
  const { hash } = await send(pub, wallet, { ...arbitrator, functionName: "setCourt", args: [d.court.address] });
  d.setCourtTx = hash;
} else if (current.toLowerCase() !== d.court.address.toLowerCase()) {
  throw new Error(`The arbitrator is bound to another court: ${current}`);
}
d.complete = true;
saveDeployment(d);
log("done", `${EXPLORER}/address/${d.arbitrator.address}`);
