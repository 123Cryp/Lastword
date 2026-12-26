import {
  MessageType,
  createAccount,
  createClient,
  deriveExternalMessageCallKey,
  encodeExternalMessageFeeParams,
  isSuccessful,
} from "genlayer-js";
import { testnetBradbury, testnetClarke } from "genlayer-js/chains";
import { toFunctionSelector } from "viem";
import { CHAIN_RPC, NETWORK, NODE_RPC, log, sleep } from "./net.mjs";

const chain = NETWORK === "clarke" ? testnetClarke : testnetBradbury;
const RULE = toFunctionSelector("rule(uint256,uint256,bool,uint256,address)");
const RULE_GAS = BigInt(process.env.RULE_GAS || 500_000);

const units = () => {
  const out = {};
  if (process.env.LEADER_TIME_UNITS) out.leaderTimeunitsAllocation = BigInt(process.env.LEADER_TIME_UNITS);
  if (process.env.VALIDATOR_TIME_UNITS) out.validatorTimeunitsAllocation = BigInt(process.env.VALIDATOR_TIME_UNITS);
  return out;
};

/** Writes go to the chain RPC, contract reads to the read-only GenLayer node. */
export class Court {
  constructor({ key, address, pub }) {
    this.address = address;
    this.pub = pub;
    this.node = createClient({ chain, endpoint: NODE_RPC[NETWORK] });
    if (key) this.tx = createClient({ chain, endpoint: CHAIN_RPC, account: createAccount(key) });
  }

  async read(functionName, args = []) {
    return this.node.readContract({ address: this.address, functionName, args });
  }

  async ruling(questionId, round) {
    const raw = await this.read("get_ruling", [questionId, Number(round)]);
    return raw ? JSON.parse(raw) : null;
  }

  async fees(bridge) {
    if (!bridge) return this.tx.estimateTransactionFees(units());
    const gasPrice = await this.pub.getGasPrice();
    const maxGasPrice = gasPrice * 3n + 1n;
    return this.tx.estimateTransactionFees({
      ...units(),
      messageAllocations: [
        {
          messageType: MessageType.External,
          recipient: bridge,
          callKey: deriveExternalMessageCallKey(RULE),
          budget: RULE_GAS * maxGasPrice,
          feeParams: encodeExternalMessageFeeParams({ gasLimit: RULE_GAS, maxGasPrice }),
        },
      ],
    });
  }

  static feeFields(estimate) {
    const fees = { distribution: estimate.distribution, feeValue: estimate.feeValue };
    if (estimate.messageAllocations) fees.messageAllocations = estimate.messageAllocations;
    return fees;
  }

  async deploy(code, args) {
    const estimate = await this.fees();
    return this.tx.deployContract({ code, args, fees: Court.feeFields(estimate) });
  }

  async addressFromDeploy(hash) {
    const receipt = await this.finalized(hash);
    const address = receipt.txDataDecoded?.contractAddress ?? receipt.recipient;
    if (!/^0x[0-9a-fA-F]{40}$/.test(address ?? "") || /^0x0{40}$/.test(address)) {
      throw new Error(`No contract address in deployment ${hash}`);
    }
    return address;
  }

  async write(functionName, questionId, bridge) {
    const estimate = await this.fees(bridge);
    const hash = await this.tx.writeContract({
      address: this.address,
      functionName,
      args: [questionId],
      value: 0n,
      fees: Court.feeFields(estimate),
    });
    log(`court.${functionName} sent`, hash);
    const receipt = await this.tx.waitForDecision({ hash, interval: 10_000, retries: 180 });
    const outcome = `${receipt.statusName} / ${receipt.txExecutionResultName}`;
    log(`court.${functionName}`, outcome);
    if (receipt.txExecutionResultName !== "FINISHED_WITH_RETURN") {
      throw new Error(`court.${functionName} did not succeed: ${outcome} ${hash}`);
    }
    return hash;
  }

  async finalized(hash) {
    log("waiting for finalization, about half an hour", hash);
    const receipt = await this.tx.waitForFinalization({ hash, interval: 20_000, retries: 540 });
    if (!isSuccessful(receipt)) {
      throw new Error(`Failed: ${receipt.statusName} / ${receipt.txExecutionResultName} ${hash}`);
    }
    return receipt;
  }

  async waitReadable(tries = 30) {
    for (let i = 1; ; i++) {
      try {
        return JSON.parse(await this.read("get_config"));
      } catch (e) {
        if (i >= tries) throw e;
        await sleep(10_000);
      }
    }
  }
}
