import fs from "node:fs";
import path from "node:path";
import { pad, parseEther, toHex } from "viem";
import { ROOT } from "./compile.mjs";
import { NETWORK, json, log, saveJson, secondKey, send, sleep, walletOf } from "./net.mjs";
import { connect, keeperFor } from "./setup.mjs";

const FILE = path.join(ROOT, "results", `proof_${NETWORK}.json`);
const SEP = "\u241f";
const YES = pad(toHex(1n), { size: 32 });
const NO = pad("0x", { size: 32 });
const BOND = parseEther("0.1");
const STAKE = parseEther("0.05");

const ctx = await connect();
const { pub, arbitrator, market, reality, court, wallet } = ctx;
const second = walletOf(secondKey());
const proof = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : { network: NETWORK, checks: {}, tx: {} };
const save = () => saveJson(FILE, proof);

const once = async (name, run) => {
  if (proof.tx[name]) return;
  const { hash } = await run();
  proof.tx[name] = hash;
  save();
  log("tx", name, hash);
};
const check = (name, ok, detail = "") => {
  proof.checks[name] = { ok: Boolean(ok), detail: String(detail) };
  save();
  log(ok ? "PASS" : "FAIL", name, detail);
};
// An attack passes only when the contract refuses it for the expected reason.
const refused = async (name, expected, request) => {
  if (proof.checks[name]?.ok) return;
  try {
    await pub.simulateContract({ account: second.account, ...request });
    check(name, false, "was accepted");
  } catch (e) {
    const text = json({ m: e.message, c: e.cause?.data?.errorName, r: e.cause?.reason });
    check(name, text.includes(expected), expected);
  }
};
const read = (contract, functionName, args = []) => pub.readContract({ ...contract, functionName, args });
const fee = await read(arbitrator, "getDisputeFee", [NO]);

const need = parseEther("0.6");
if ((await pub.getBalance({ address: second.account.address })) < need && !proof.tx.fundSecond) {
  await once("fundSecond", async () => {
    const hash = await wallet.sendTransaction({ to: second.account.address, value: parseEther("1") });
    await pub.waitForTransactionReceipt({ hash });
    return { hash };
  });
}

const CASES = {
  corrected: `Was Python 3.12.0 released on 2 October 2023? Sources: https://www.python.org/downloads/release/python-3120/ https://endoflife.date/api/python/3.12.json${SEP}technology${SEP}en`,
  unresolved: `Did the fictional Lastword team win the 2026 office chess cup? Sources: https://example.com/ https://www.iana.org/help/example-domains${SEP}misc${SEP}en`,
};

// Staking closes a few minutes after creation. If an earlier run stopped before both stakes, start that market again.
if (proof.corrected && !proof.tx["corrected.stake0"] && (await pub.getBlock()).timestamp >= BigInt(proof.corrected.closesAt)) {
  delete proof.corrected;
  delete proof.tx["corrected.stake1"];
}

for (const [name, text] of Object.entries(CASES)) {
  if (proof[name]) continue;
  const now = (await pub.getBlock()).timestamp;
  const { hash, receipt } = await send(pub, wallet, { ...market, functionName: "create", args: [text, now + 240n, 86_400, 1n] });
  const [event] = await pub.getContractEvents({
    ...market, eventName: "MarketCreated", fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber, strict: true,
  });
  proof.tx[`${name}.create`] = hash;
  proof[name] = { marketId: event.args.id.toString(), questionId: event.args.questionId, closesAt: Number(event.args.closesAt) };
  save();
}

const stakeOn = (name, side, who) =>
  once(`${name}.stake${side}`, () => send(pub, who, { ...market, functionName: "stake", args: [BigInt(proof[name].marketId), side], value: STAKE }));
await stakeOn("corrected", 1, wallet);
await stakeOn("corrected", 0, second);

for (const name of Object.keys(CASES)) {
  const q = proof[name].questionId;
  while ((await pub.getBlock()).timestamp <= BigInt(proof[name].closesAt)) await sleep(10_000);
  // The second wallet answers wrongly on purpose, and the first one takes it to the court.
  await once(`${name}.answer`, () => send(pub, second, { ...reality, functionName: "submitAnswer", args: [q, NO, 0n], value: BOND }));
  await once(`${name}.request`, () => send(pub, wallet, { ...arbitrator, functionName: "requestArbitration", args: [q, 0n], value: fee }));
}

const q = proof.corrected.questionId;
if (!proof.attacksDone) {
  await refused("attack: forged question text", "TextMismatch", { ...arbitrator, functionName: "provideQuestion", args: [q, 0n, proof.corrected.closesAt, CASES.corrected.replace("2023", "2024")] });
  await refused("attack: stranger rules", "NotCourt", { ...arbitrator, functionName: "rule", args: [BigInt(q), 1n, true, 0n, second.account.address] });
  await refused("attack: deployer rules", "NotCourt", { ...arbitrator, functionName: "rule", args: [BigInt(q), 1n, true, 0n, wallet.account.address], account: wallet.account });
  await refused("attack: deployer swaps the court", "CourtAlreadySet", { ...arbitrator, functionName: "setCourt", args: [wallet.account.address], account: wallet.account });
  await refused("attack: second request while pending", "WrongState", { ...arbitrator, functionName: "requestArbitration", args: [q, 0n], value: fee });
  await refused("attack: fee underpaid", "FeeTooLow", { ...arbitrator, functionName: "requestArbitration", args: [q, 0n], value: fee - 1n });
  await refused("attack: execute before a ruling", "WrongState", { ...arbitrator, functionName: "execute", args: [q, NO, NO, second.account.address] });
  await refused("attack: early timeout", "TooEarly", { ...arbitrator, functionName: "cancelTimedOut", args: [q] });
  await refused("attack: settle the market early", "NOT_FINAL", { ...market, functionName: "settle", args: [BigInt(proof.corrected.marketId)] });
  proof.attacksDone = true;
  save();
}

proof.keeperState ??= {};
const keeper = keeperFor(ctx, proof.keeperState);
const deadline = Date.now() + Number(process.env.PROVE_MINUTES || 300) * 60_000;
const CLOSED = 3;
const states = () => Promise.all(Object.keys(CASES).map(async (n) => (await read(arbitrator, "getCase", [proof[n].questionId])).state));
while ((await states()).some((s) => s !== CLOSED)) {
  if (Date.now() > deadline) throw new Error("Not finished yet; run the workflow again to continue");
  const report = await keeper.tick();
  save();
  const idle = report.every((r) => r.step === "awaiting-finality" || r.step === "error");
  await sleep(idle ? 60_000 : 3_000);
}

for (const name of Object.keys(CASES)) {
  proof[name].case = await read(arbitrator, "getCase", [proof[name].questionId]);
  proof[name].ruling = await court.ruling(proof[name].questionId, proof[name].case.round);
}
const good = proof.corrected;
check("ruling: wrong answer corrected to YES", good.case.resolved && BigInt(good.case.answer) === 1n, good.ruling?.reason);
check("reality.eth: final answer is YES", (await read(reality, "isFinalized", [q])) && (await read(reality, "resultFor", [q])) === YES);
await once("corrected.claimBond", async () => {
  // Reality.eth logs the arbitrator's entry too, so the history is complete here. It wants last to first.
  const history = (await keeper.logs(reality, "LogNewAnswer", { question_id: q })).map((l) => l.args).reverse();
  return send(pub, wallet, {
    ...reality,
    functionName: "claimWinnings",
    args: [
      q,
      [...history.slice(1).map((h) => h.history_hash), NO],
      history.map((h) => h.user),
      history.map((h) => h.bond),
      history.map((h) => h.answer),
    ],
  });
});
check("reality.eth: requester earned the wrong bond", (await read(reality, "balanceOf", [wallet.account.address])) > 0n);
const marketId = BigInt(good.marketId);
await once("corrected.settle", () => send(pub, second, { ...market, functionName: "settle", args: [marketId] }));
await once("corrected.claim", () => send(pub, wallet, { ...market, functionName: "claim", args: [marketId] }));
const settled = await read(market, "getMarket", [marketId]);
check("market: settled YES from Reality.eth alone", settled.settled && !settled.refund && settled.winner === 1);
await refused("attack: losing side claims", "NOTHING", { ...market, functionName: "claim", args: [marketId] });

const open = proof.unresolved;
check("ruling: silent sources stay unresolved", !open.case.resolved && open.ruling?.reason === "NOT_ENOUGH_EVIDENCE", open.ruling?.reason);
check("reality.eth: unresolved question reopened", !(await read(reality, "isPendingArbitration", [open.questionId])) && !(await read(reality, "isFinalized", [open.questionId])));
check("keeper: earned both fees", (await read(arbitrator, "credits", [wallet.account.address])) >= fee * 2n || proof.tx.withdraw);
await once("withdraw", () => send(pub, wallet, { ...arbitrator, functionName: "withdraw" }));

const all = Object.values(proof.checks);
proof.summary = `${all.filter((c) => c.ok).length}/${all.length}`;
proof.finishedAt = new Date().toISOString();
save();
log("result", proof.summary);
if (all.some((c) => !c.ok)) process.exit(1);
