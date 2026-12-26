// Needs no key. Rebuilds the claim from public chain data instead of trusting the proof file.
import fs from "node:fs";
import path from "node:path";
import { encodeDeployData } from "viem";
import { ROOT, reality as realityArtifact } from "./compile.mjs";
import { NETWORK } from "./net.mjs";
import { connect } from "./setup.mjs";

const { pub, d, arbitrator, market, reality, court } = await connect({ readOnly: true });
const proof = JSON.parse(fs.readFileSync(path.join(ROOT, "results", `proof_${NETWORK}.json`), "utf8"));
let failed = 0;
const check = (name, ok) => {
  console.log(ok ? "PASS" : "FAIL", name);
  if (!ok) failed++;
};
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const read = (c, functionName, args = []) => pub.readContract({ ...c, functionName, args });

const creation = await pub.getTransaction({ hash: d.reality.tx });
const creationReceipt = await pub.getTransactionReceipt({ hash: d.reality.tx });
check("Reality.eth was created from the published v3.0 bytecode", same(creation.input, encodeDeployData(realityArtifact())) && same(creationReceipt.contractAddress, d.reality.address));
check("arbitrator points at that Reality.eth", same(await read(arbitrator, "realitio"), d.reality.address));
check("arbitrator accepts only the court", same(await read(arbitrator, "court"), d.court.address));
check("court points at the arbitrator", same(JSON.parse(await court.read("get_config")).bridge, d.arbitrator.address));

for (const name of ["corrected", "unresolved"]) {
  const { questionId, marketId } = proof[name];
  const c = await read(arbitrator, "getCase", [questionId]);
  const ruling = await court.ruling(questionId, c.round);
  check(`${name}: court record equals the ruling on the arbitrator`, ruling && ruling.resolved === c.resolved && BigInt(ruling.answer) === BigInt(c.answer));
  if (c.resolved) {
    check(`${name}: Reality.eth returns the court's answer`, same(await read(reality, "resultFor", [questionId]), c.answer));
    const m = await read(market, "getMarket", [BigInt(marketId)]);
    check(`${name}: market settled on it`, m.settled && BigInt(m.winner) === BigInt(c.answer));
    const domains = new Set(ruling.findings.filter((f) => f.answer === ruling.answer).map((f) => new URL(f.url).host));
    check(`${name}: at least two sources with quotes`, domains.size >= 2 && ruling.findings.every((f) => f.answer < 0 || f.quote.length >= 12));
  }
}
check("every recorded transaction succeeded", (await Promise.all(Object.values(proof.tx).map((hash) => pub.getTransactionReceipt({ hash })))).every((r) => r.status === "success"));
process.exit(failed ? 1 : 0);
