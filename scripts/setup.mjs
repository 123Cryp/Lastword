import { compile, reality as realityArtifact } from "./compile.mjs";
import { Court } from "./court.mjs";
import { LastwordKeeper } from "../solver/index.mjs";
import { assertChain, loadDeployment, log, mainKey, publicClient, send, walletOf } from "./net.mjs";

export async function connect({ readOnly = false } = {}) {
  const pub = publicClient();
  await assertChain(pub);
  const d = loadDeployment();
  if (!d.complete) throw new Error("Run the deploy workflow first; the deployment file is not complete");
  const built = compile();
  const arbitrator = { address: d.arbitrator.address, abi: built.arbitrator.abi };
  const market = { address: d.market.address, abi: built.market.abi };
  const reality = { address: d.reality.address, abi: realityArtifact().abi };
  const court = new Court({ key: readOnly ? null : mainKey(), address: d.court.address, pub });
  return { pub, d, built, arbitrator, market, reality, court, wallet: readOnly ? null : walletOf(mainKey()) };
}

export function keeperFor(ctx, state) {
  const { pub, d, arbitrator, reality, court, wallet } = ctx;
  return new LastwordKeeper({
    pub,
    arbitrator,
    reality,
    fromBlock: d.reality.block,
    state,
    log,
    send: (request) => send(pub, wallet, request),
    court: {
      ruling: (id, round) => court.ruling(id, round),
      decide: (id) => court.write("decide", id, arbitrator.address),
      resend: (id) => court.write("resend", id, arbitrator.address),
    },
  });
}
