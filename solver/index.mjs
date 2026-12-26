import { zeroHash } from "viem";

const REQUESTED = 1;
const RULED = 2;

/**
 * LastwordKeeper carries every arbitration request to its end.
 * All progress is read from chain, so a restart resumes and any number of keepers can run at once.
 * The dispute fee goes to the account that made the court decide.
 */
export class LastwordKeeper {
  constructor({ pub, arbitrator, reality, court, send, now, fromBlock, state = {}, resendAfter = 5400, log = () => {} }) {
    Object.assign(this, { pub, arbitrator, reality, court, send, fromBlock, state, resendAfter, log });
    this.now = now ?? (() => Math.floor(Date.now() / 1000));
  }

  async logs(contract, eventName, args) {
    const latest = await this.pub.getBlockNumber();
    const out = [];
    let from = BigInt(this.fromBlock);
    let span = 9_999n;
    while (from <= latest) {
      const to = from + span > latest ? latest : from + span;
      try {
        out.push(...(await this.pub.getContractEvents({ ...contract, eventName, args, fromBlock: from, toBlock: to, strict: true })));
        from = to + 1n;
      } catch (e) {
        if (span < 100n) throw e;
        span /= 4n;
      }
    }
    return out;
  }

  view(functionName, args) {
    return this.pub.readContract({ ...this.arbitrator, functionName, args });
  }

  async openCases() {
    const requests = await this.logs(this.arbitrator, "ArbitrationRequested");
    const ids = [...new Set(requests.map((r) => r.args.questionId))];
    const cases = await Promise.all(ids.map(async (id) => ({ id, ...(await this.view("getCase", [id])) })));
    return cases.filter((c) => c.state === REQUESTED || c.state === RULED);
  }

  /** One step for every open case. A failure in one case never stops the others. */
  async tick() {
    const report = [];
    for (const c of await this.openCases()) {
      try {
        report.push({ id: c.id, step: await this.advance(c) });
      } catch (e) {
        report.push({ id: c.id, step: "error", error: e.shortMessage ?? e.message });
      }
      this.log(report.at(-1).step, c.id, report.at(-1).error ?? "");
    }
    return report;
  }

  async advance(c) {
    if (c.state === RULED) return c.resolved ? this.execute(c) : this.act("release", [c.id], "released");

    const window = await this.view("rulingWindow");
    const block = await this.pub.getBlock();
    if (block.timestamp > BigInt(c.requestedAt) + window) return this.act("cancelTimedOut", [c.id], "timed-out");

    if (!(await this.view("caseText", [BigInt(c.id)]))) return this.provide(c);

    const key = `${c.id}:${c.round}`;
    if (await this.court.ruling(c.id, c.round)) {
      this.state[key] ??= this.now();
      if (this.now() - this.state[key] < this.resendAfter) return "awaiting-finality";
      await this.court.resend(c.id);
      this.state[key] = this.now();
      return "resent";
    }
    await this.court.decide(c.id);
    this.state[key] = this.now();
    return "decided";
  }

  async act(functionName, args, step) {
    await this.send({ ...this.arbitrator, functionName, args });
    return step;
  }

  async provide(c) {
    const [q] = await this.logs(this.reality, "LogNewQuestion", { question_id: c.id });
    if (!q) throw new Error("Question not found in Reality.eth logs");
    const { template_id, opening_ts, question } = q.args;
    return this.act("provideQuestion", [c.id, template_id, opening_ts, question], "text-provided");
  }

  async execute(c) {
    const answers = await this.logs(this.reality, "LogNewAnswer", { question_id: c.id });
    if (!answers.length) throw new Error("No answer in Reality.eth logs");
    const last = answers.at(-1).args;
    const before = answers.at(-2)?.args.history_hash ?? zeroHash;
    return this.act("execute", [c.id, before, last.answer, last.user], "executed");
  }
}
