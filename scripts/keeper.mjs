import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./compile.mjs";
import { NETWORK, log, saveJson, sleep } from "./net.mjs";
import { connect, keeperFor } from "./setup.mjs";

const file = path.join(ROOT, "build", `keeper-${NETWORK}.json`);
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const keeper = keeperFor(await connect(), state);
const until = Date.now() + Number(process.env.KEEPER_MINUTES || 0) * 60_000;

for (;;) {
  const report = await keeper.tick();
  saveJson(file, state);
  if (!report.length) log("nothing to do");
  if (Date.now() >= until) break;
  // Steps that moved are followed at once; waiting for finality is checked once a minute.
  const idle = report.every((r) => r.step === "awaiting-finality" || r.step === "error");
  await sleep(idle ? 60_000 : 3_000);
}
