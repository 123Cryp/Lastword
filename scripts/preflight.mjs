import fs from "node:fs";
import { execSync } from "node:child_process";
const H = `# v0.4.0\n# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }\n\n`;
const I = `import genlayer as gl\nfrom genlayer.types import *\nfrom genlayer.storage import DynArray, TreeMap\n`;
const C = `\nclass C(gl.contract.Contract):\n    a: str\n    def __init__(self, a: str):\n        self.a = a\n    @gl.public.view\n    def g(self) -> str:\n        return self.a\n`;
const full = fs.readFileSync("contracts/lastword_court.py", "utf8");
const evm = (v, w) => `\n@gl.evm.contract_interface\nclass B:\n    class View:\n${v}\n    class Write:\n${w}\n`;
const V = "        def s(self, q: u256) -> u256: ...", W = "        def r(self, q: u256, b: bool, k: Address) -> None: ...";
const dump = `\nimport inspect, genlayer.evm as E\nraise Exception(inspect.getsource(E)[:60000])\n`;
const cases = {
  minimal: H + I + C,
  json_re: H + "import json\nimport re\n\n" + I + C,
  evm: H + I + evm(V, W) + C,
  evm_slash: H + I + evm(V.replace("u256)", "u256, /)"), W.replace("Address)", "Address, /)")) + C,
  int_params: H + I + C + "    @gl.public.view\n    def h(self, n: int) -> str:\n        return ''\n",
  storage: H + I + C.replace("    a: str\n", "    a: str\n    m: TreeMap[str, str]\n    o: DynArray[str]\n"),
  no_evm: full.replace(/@gl\.evm\.contract_interface[\s\S]*?\n\n\ndef normalize_id/, "Bridge = None\n\n\ndef normalize_id"),
  full,
};
const { testnetBradbury } = await import("genlayer-js/chains");
const src = execSync("grep -rhoE '.{300}gen_getContractSchema.{300}' node_modules/genlayer-js/dist | head -3").toString();
console.log("SDK", src);
for (const url of ["https://rpc.bradbury.genlayer.com"]) for (const [name, code] of Object.entries(cases)) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "gen_getContractSchema", params: [{ code: Buffer.from(code).toString("base64") }] }) });
  console.log("CASE", name, r.status, (await r.text()).slice(0, 1800));
}
