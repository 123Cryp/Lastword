// Runs the Solidity side and the keeper on a local anvil chain against the real Reality.eth v3.0 bytecode.
// The court is a plain test account here; its own logic is covered by tests/test_court.py.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, beforeEach, test } from "node:test";
import { createPublicClient, createTestClient, createWalletClient, http, pad, parseEther, toHex, zeroHash } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { compile, reality as realityArtifact } from "../../scripts/compile.mjs";
import { create, send } from "../../scripts/net.mjs";
import { LastwordKeeper } from "../../solver/index.mjs";

const PORT = 8599;
const transport = http(`http://127.0.0.1:${PORT}`);
const pub = createPublicClient({ chain: foundry, transport, pollingInterval: 50, cacheTime: 0 });
const chain = createTestClient({ chain: foundry, mode: "anvil", transport });
const wallet = (i) =>
  createWalletClient({
    account: mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex: i }),
    chain: foundry,
    transport,
  });
const [deployer, asker, liar, honest, keeperWallet, courtWallet, stranger] = [0, 1, 2, 3, 4, 5, 6].map(wallet);
const YES = pad(toHex(1n), { size: 32 });
const NO = zeroHash;
const FEE = parseEther("0.05");
const BOND = parseEther("1");
const TEXT = "Did it happen? Sources: https://a.com/x https://b.org/y\u241fmisc\u241fen";
let anvil, built, oracle, snapshot, reality, arbitrator, market, fromBlock;

const read = (c, functionName, args = []) => pub.readContract({ ...c, functionName, args });
const run = (who, c, functionName, args = [], value = 0n) => send(pub, who, { ...c, functionName, args, value });
const refuses = (promise, name) => assert.rejects(promise, (e) => {
  const text = `${e.message} ${e.cause?.data?.errorName ?? ""}`;
  assert.ok(text.includes(name), `expected ${name}, got ${text}`);
  return true;
});
const pass = async (seconds) => {
  await chain.increaseTime({ seconds });
  await chain.mine({ blocks: 1 });
};
const caseOf = (id) => read(arbitrator, "getCase", [id]);
const rule = (id, resolved, answer, round = 1n) =>
  run(courtWallet, arbitrator, "rule", [BigInt(id), round, resolved, answer, keeperWallet.account.address]);

async function ask(nonce = 0n) {
  const args = [0n, TEXT, arbitrator.address, 3600, 0, nonce, 1n];
  const { result } = await pub.simulateContract({ ...reality, functionName: "askQuestionWithMinBond", args, account: asker.account });
  await run(asker, reality, "askQuestionWithMinBond", args);
  return result;
}
async function dispute(answer = NO) {
  const id = await ask();
  await run(liar, reality, "submitAnswer", [id, answer, 0n], BOND);
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE);
  return id;
}

before(async () => {
  anvil = spawn("anvil", ["--port", String(PORT), "--silent"], { stdio: "inherit" });
  for (let i = 0; ; i++) {
    try {
      await pub.getBlockNumber();
      break;
    } catch (e) {
      if (i > 100) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  built = compile();
  oracle = realityArtifact();
  const r = await create(pub, deployer, oracle);
  reality = { address: r.address, abi: oracle.abi };
  fromBlock = r.block;
  const a = await create(pub, deployer, built.arbitrator, [r.address, FEE, 86_400n, "{}"]);
  arbitrator = { address: a.address, abi: built.arbitrator.abi };
  const m = await create(pub, deployer, built.market, [r.address, a.address]);
  market = { address: m.address, abi: built.market.abi };
  await refuses(run(honest, arbitrator, "requestArbitration", [YES, 0n], FEE), "CourtNotSet");
  await run(deployer, arbitrator, "setCourt", [courtWallet.account.address]);
});
after(() => anvil?.kill());
beforeEach(async () => {
  if (snapshot) await chain.revert({ id: snapshot });
  snapshot = await chain.snapshot();
});

test("setup is locked", async () => {
  await refuses(run(stranger, arbitrator, "setCourt", [stranger.account.address]), "NotDeployer");
  await refuses(run(deployer, arbitrator, "setCourt", [stranger.account.address]), "CourtAlreadySet");
  assert.equal((await read(arbitrator, "realitio")).toLowerCase(), reality.address.toLowerCase());
});

test("a request freezes the question and cannot be repeated or underpaid", async () => {
  const id = await ask();
  await run(liar, reality, "submitAnswer", [id, NO, 0n], BOND);
  await refuses(run(honest, arbitrator, "requestArbitration", [id, 0n], FEE - 1n), "FeeTooLow");
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE + 7n);
  assert.equal(await read(arbitrator, "credits", [honest.account.address]), 7n);
  assert.equal(await read(reality, "isPendingArbitration", [id]), true);
  await refuses(run(honest, arbitrator, "requestArbitration", [id, 0n], FEE), "WrongState");
});

test("only the exact question text is accepted", async () => {
  const id = await dispute();
  await refuses(run(stranger, arbitrator, "provideQuestion", [id, 0n, 0, TEXT + " "]), "TextMismatch");
  await refuses(run(stranger, arbitrator, "provideQuestion", [id, 2n, 0, TEXT]), "TextMismatch");
  await refuses(run(stranger, arbitrator, "provideQuestion", [id, 0n, 1, TEXT]), "TextMismatch");
  await run(stranger, arbitrator, "provideQuestion", [id, 0n, 0, TEXT]);
  assert.equal(await read(arbitrator, "caseText", [BigInt(id)]), TEXT);
});

test("only the court rules, and stale or repeated rulings change nothing", async () => {
  const id = await dispute();
  for (const who of [stranger, deployer]) {
    await refuses(run(who, arbitrator, "rule", [BigInt(id), 1n, true, 1n, who.account.address]), "NotCourt");
  }
  await rule(id, true, 1n, 2n);
  assert.equal((await caseOf(id)).state, 1);
  await rule(id, true, 1n);
  await rule(id, true, 0n);
  assert.equal((await caseOf(id)).answer, YES);
});

test("a wrong answer is corrected and its bond goes to the requester", async () => {
  const id = await dispute(NO);
  await refuses(run(stranger, arbitrator, "execute", [id, zeroHash, NO, liar.account.address]), "WrongState");
  await rule(id, true, 1n);
  await assert.rejects(run(stranger, arbitrator, "execute", [id, zeroHash, YES, stranger.account.address]));
  await run(stranger, arbitrator, "execute", [id, zeroHash, NO, liar.account.address]);
  assert.equal(await read(reality, "resultFor", [id]), YES);
  const history = (await pub.getContractEvents({ ...reality, eventName: "LogNewAnswer", args: { question_id: id }, fromBlock: 0n, strict: true })).map((l) => l.args).reverse();
  assert.equal(history[0].user, honest.account.address);
  await run(stranger, reality, "claimWinnings", [
    id, [...history.slice(1).map((h) => h.history_hash), zeroHash], history.map((h) => h.user), history.map((h) => h.bond), history.map((h) => h.answer),
  ]);
  assert.ok((await read(reality, "balanceOf", [honest.account.address])) > BOND / 2n);
});

test("a right answer keeps its bond even when it is challenged", async () => {
  const id = await dispute(YES);
  await rule(id, true, 1n);
  await run(stranger, arbitrator, "execute", [id, zeroHash, YES, liar.account.address]);
  const logs = await pub.getContractEvents({ ...reality, eventName: "LogNewAnswer", args: { question_id: id }, fromBlock: 0n, strict: true });
  assert.equal(logs.at(-1).args.user, liar.account.address);
});

test("an unresolved ruling reopens the question and a later round works", async () => {
  const id = await dispute();
  await rule(id, false, 0n);
  await refuses(run(stranger, arbitrator, "execute", [id, zeroHash, NO, liar.account.address]), "WrongState");
  await run(stranger, arbitrator, "release", [id]);
  assert.equal(await read(reality, "isPendingArbitration", [id]), false);
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE);
  assert.equal((await caseOf(id)).round, 2);
  await rule(id, true, 1n, 1n);
  assert.equal((await caseOf(id)).state, 1);
});

test("a silent court costs the requester nothing", async () => {
  const id = await dispute();
  await refuses(run(stranger, arbitrator, "cancelTimedOut", [id]), "TooEarly");
  await pass(86_402);
  await run(stranger, arbitrator, "cancelTimedOut", [id]);
  assert.equal(await read(arbitrator, "credits", [honest.account.address]), FEE);
  await rule(id, true, 1n);
  assert.equal((await caseOf(id)).state, 3);
});

test("an honest requester can try again after a failed round, at the same bond", async () => {
  const id = await ask();
  await run(liar, reality, "submitAnswer", [id, NO, 0n], BOND);
  await run(liar, arbitrator, "requestArbitration", [id, 0n], FEE);
  await rule(id, false, 0n);
  await run(stranger, arbitrator, "release", [id]);
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE);
  await rule(id, true, 1n, 2n);
  await run(stranger, arbitrator, "execute", [id, zeroHash, NO, liar.account.address]);
  assert.equal(await read(reality, "resultFor", [id]), YES);
});

test("a question cannot be frozen forever at one bond", async () => {
  const id = await dispute();
  for (let round = 1; round <= 3; round++) {
    assert.equal((await caseOf(id)).round, round);
    await pass(86_402);
    await run(stranger, arbitrator, "cancelTimedOut", [id]);
    if (round < 3) await run(liar, arbitrator, "requestArbitration", [id, 0n], FEE);
  }
  await refuses(run(liar, arbitrator, "requestArbitration", [id, 0n], FEE), "NoNewBond");
  await run(honest, reality, "submitAnswer", [id, YES, 0n], BOND * 2n);
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE);
  assert.equal((await caseOf(id)).round, 4);
  assert.equal(await read(arbitrator, "requestsAtBond", [id]), 1n);
});

test("a market creator cannot choose terms that trap or rob stakers", async () => {
  const now = (await pub.getBlock()).timestamp;
  const make = (change) => {
    const m = { text: TEXT, closesAt: now + 1000n, timeout: 3600, minBond: 1n, ...change };
    return run(liar, market, "create", [m.text, m.closesAt, m.timeout, m.minBond]);
  };
  await refuses(make({ timeout: 1 }), "BAD_TIMEOUT");
  await refuses(make({ timeout: 8 * 86_400 }), "BAD_TIMEOUT");
  await refuses(make({ minBond: 2n ** 255n }), "BAD_BOND");
  await refuses(make({ closesAt: now + 400n * 86_400n }), "BAD_CLOSE");
  await refuses(make({ text: "x".repeat(4097) }), "TEXT_TOO_LONG");
  await make({});
  assert.equal(await read(market, "count"), 1n);
});

test("a ruling that arrived cannot be timed out", async () => {
  const id = await dispute();
  await rule(id, true, 1n);
  await pass(90_000);
  await refuses(run(stranger, arbitrator, "cancelTimedOut", [id]), "WrongState");
});

test("held money always equals the contract balance", async () => {
  const id = await dispute();
  await rule(id, true, 1n);
  await run(stranger, arbitrator, "execute", [id, zeroHash, NO, liar.account.address]);
  const balance = () => pub.getBalance({ address: arbitrator.address });
  assert.equal(await balance(), await read(arbitrator, "totalHeld"));
  await run(keeperWallet, arbitrator, "withdraw");
  assert.equal(await balance(), 0n);
  assert.equal(await read(arbitrator, "totalHeld"), 0n);
  await refuses(run(keeperWallet, arbitrator, "withdraw"), "NothingToWithdraw");
});

test("the keeper carries a market from dispute to payout by itself", async () => {
  const now = (await pub.getBlock()).timestamp;
  await run(asker, market, "create", [TEXT, now + 100n, 3600, 1n]);
  const { questionId: id } = await read(market, "getMarket", [0n]);
  await run(honest, market, "stake", [0n, 1], parseEther("2"));
  await run(liar, market, "stake", [0n, 0], parseEther("3"));
  await pass(101);
  await refuses(run(liar, market, "stake", [0n, 0], 1n), "CLOSED");
  await run(liar, reality, "submitAnswer", [id, NO, 0n], BOND);
  await run(honest, reality, "submitAnswer", [id, YES, 0n], BOND * 2n);
  await run(liar, reality, "submitAnswer", [id, NO, 0n], BOND * 4n);
  await run(honest, arbitrator, "requestArbitration", [id, 0n], FEE);

  let clock = 1000;
  let ruling = null;
  const calls = [];
  const keeper = new LastwordKeeper({
    pub, arbitrator, reality, fromBlock, now: () => clock,
    send: (request) => send(pub, keeperWallet, request),
    court: {
      ruling: async () => ruling,
      decide: async () => { calls.push("decide"); ruling = {}; },
      resend: async () => { calls.push("resend"); await rule(id, true, 1n); },
    },
  });
  const step = async () => (await keeper.tick())[0]?.step;
  assert.equal(await step(), "text-provided");
  assert.equal(await step(), "decided");
  assert.equal(await step(), "awaiting-finality");
  clock += 5400;
  assert.equal(await step(), "resent");
  assert.equal(await step(), "executed");
  assert.equal(await step(), undefined);
  assert.deepEqual(calls, ["decide", "resend"]);

  await run(stranger, market, "settle", [0n]);
  await refuses(run(liar, market, "claim", [0n]), "NOTHING");
  await run(honest, market, "claim", [0n]);
  assert.equal(await pub.getBalance({ address: market.address }), 0n);
  await refuses(run(honest, market, "claim", [0n]), "NOTHING");
});
