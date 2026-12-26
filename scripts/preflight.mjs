import { execSync } from "node:child_process";
const H = `# v0.4.0\n# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }\n\n`;
const url = "https://rpc.bradbury.genlayer.com";
const rpc = async (method, params) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).text();
const probe = `import genlayer as gl
from genlayer.types import *
import re, inspect
@gl.evm.contract_interface
class Mail:
    class View:
        def localDomain(self, /) -> u256: ...
    class Write:
        def r(self, q: u256, n: u256, b: bool, a: u256, k: Address, /) -> None: ...
facts = []
def fact(n, f):
    try:
        v = str(f())
    except BaseException as e:
        v = "ERR " + type(e).__name__ + " " + str(e)
    facts.append(n + " = " + v)
fact("Return", lambda: gl.vm.Return)
fact("Return_fields", lambda: getattr(gl.vm.Return, "__annotations__", dir(gl.vm.Return)))
fact("run_nondet", lambda: inspect.signature(gl.vm.run_nondet))
fact("UserError", lambda: gl.vm.UserError("x").data)
fact("render", lambda: inspect.signature(gl.nondet.web.render))
fact("exec_prompt", lambda: inspect.signature(gl.nondet.exec_prompt))
fact("message", lambda: gl.message)
fact("addr", lambda: Address("0x6Ee210B4c78D03cE422da56ccfA7f89e7bCfDc38").as_hex)
fact("sig", lambda: gl.evm.signature_of("r", (u256, u256, bool, u256, Address)))
fact("evm_view", lambda: Mail(Address("0x6Ee210B4c78D03cE422da56ccfA7f89e7bCfDc38")).view().localDomain())
class C(gl.contract.Contract):
    a: str
    def __init__(self):
        self.a = "|".join(facts)
        MODE
    @gl.public.view
    def g(self) -> str:
        return self.a
def x(self) -> str: ...
`;
const schemaProbe = probe.replace("        MODE\n", "").replace(/def x\(self\)[^\n]*\n/, "").replace("class C(", "class C(").replace("    @gl.public.view\n    def g(self) -> str:\n        return self.a\n", `    for _i, _f in enumerate(facts):
        def _m(self) -> str: ...
        _m.__name__ = "f" + str(_i) + "_" + _f
        locals()[_m.__name__] = gl.public.view(_m)
`);
const out = await rpc("gen_getContractSchema", [{ code: Buffer.from(H + schemaProbe).toString("base64") }]);
try { for (const k of Object.keys(JSON.parse(out).result.methods)) console.log("CASE", k); } catch { console.log("CASE", out.slice(0, 3000)); }
// deploy simulation through the SDK's own encoder
const { abi, createClient, createAccount } = await import("genlayer-js");
const { testnetBradbury } = await import("genlayer-js/chains");
console.log("CASE abi", Object.keys(abi ?? {}), Object.keys(abi?.calldata ?? {}), Object.keys(abi?.transactions ?? {}));
const code = H + probe.replace("MODE", `raise gl.vm.UserError(self.a[-900:])`).replace(/def x\(self\)[^\n]*\n/, "");
const data = abi.transactions.serialize([code, abi.calldata.encode(abi.calldata.makeCalldataObject(undefined, [], undefined)), false]);
for (const type of ["deploy"]) for (const to of [undefined, "0x0000000000000000000000000000000000000000"]) {
  console.log("CASE gen_call", (await rpc("gen_call", [{ type, from: createAccount().address, to, data, value: "0x0", transaction_hash_variant: "latest-nonfinal" }])).slice(0, 2500));
}
console.log("CASE grep", execSync("grep -rhoE '.{0,200}\"gen_call\".{0,300}' node_modules/genlayer-js/dist/index.js | head -4 || true").toString().slice(0, 1500));
