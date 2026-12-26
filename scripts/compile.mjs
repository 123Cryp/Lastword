import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = ["IRealityETH.sol", "LastwordArbitrator.sol", "LastwordMarket.sol"];

export function compile() {
  const solc = require("solc");
  const sources = Object.fromEntries(
    FILES.map((f) => [f, { content: fs.readFileSync(path.join(ROOT, "contracts", f), "utf8") }]),
  );
  const input = {
    language: "Solidity",
    sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const pick = (file, name) => ({
    abi: out.contracts[file][name].abi,
    bytecode: "0x" + out.contracts[file][name].evm.bytecode.object,
  });
  return {
    arbitrator: pick("LastwordArbitrator.sol", "LastwordArbitrator"),
    market: pick("LastwordMarket.sol", "LastwordMarket"),
  };
}

/** The published Reality.eth v3.0 build, taken from its npm package and never edited. */
export function reality() {
  const base = path.join(ROOT, "node_modules", "@reality.eth", "contracts");
  const abi = JSON.parse(fs.readFileSync(path.join(base, "abi", "solc-0.8.6", "RealityETH-3.0.abi.json"), "utf8"));
  const raw = fs.readFileSync(path.join(base, "bytecode", "RealityETH-3.0.bin"), "utf8").trim();
  const bytecode = raw.startsWith("0x") ? raw : "0x" + raw;
  if (!/^0x([0-9a-f]{2})+$/i.test(bytecode)) throw new Error("Unexpected Reality.eth bytecode format");
  return { abi, bytecode };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const built = { ...compile(), reality: reality() };
  fs.mkdirSync(path.join(ROOT, "build"), { recursive: true });
  for (const [name, artifact] of Object.entries(built)) {
    fs.writeFileSync(path.join(ROOT, "build", `${name}.json`), JSON.stringify(artifact, null, 2));
    console.log(name, (artifact.bytecode.length - 2) / 2, "bytes of creation code");
  }
}
