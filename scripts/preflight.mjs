import fs from "node:fs";
const url = "https://rpc.bradbury.genlayer.com";
const rpc = async (method, params) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).text();
const { abi, createAccount } = await import("genlayer-js");
const full = fs.readFileSync("contracts/lastword_court.py", "utf8");
console.log("CASE schema", (await rpc("gen_getContractSchema", [{ code: Buffer.from(full).toString("base64") }])).slice(0, 300));
const base = full.slice(0, full.indexOf("class LastwordCourt"));
const S = "\u241f";
const sims = {
  evm_view: `
@gl.evm.contract_interface
class Mail:
    class View:
        def localDomain(self, /) -> u256: ...
    class Write:
        pass
class C(gl.contract.Contract):
    a: str
    def __init__(self):
        v = Mail(Address("0x6Ee210B4c78D03cE422da56ccfA7f89e7bCfDc38")).view().localDomain()
        raise gl.vm.UserError("OUT domain=" + str(v) + " sender=" + gl.message.sender_address.as_hex)
`,
  emit_rule: `
class C(gl.contract.Contract):
    a: str
    def __init__(self):
        Bridge(Address("0x6Ee210B4c78D03cE422da56ccfA7f89e7bCfDc38")).emit().rule(2**255, 1, True, 1, gl.message.sender_address)
        self.a = "ok"
`,
};
const judge = (text) => `
class C(gl.contract.Contract):
    a: str
    def __init__(self):
        q, p = parse_question(0, ${JSON.stringify(text)})
        f = examine(q, 1798297432)
        raise gl.vm.UserError("OUT " + json.dumps([aggregate(f), f]))
`;
sims.judge_yes = judge(`Was Python 3.12.0 released on 2 October 2023? Sources: https://www.python.org/downloads/release/python-3120/ https://endoflife.date/api/python/3.12.json${S}technology${S}en`);
sims.judge_no = judge(`Was Python 3.12.0 released on 5 November 2023? Sources: https://www.python.org/downloads/release/python-3120/ https://endoflife.date/api/python/3.12.json${S}technology${S}en`);
sims.judge_silent = judge(`Did the fictional Lastword team win the 2026 office chess cup? Sources: https://example.com/ https://www.iana.org/help/example-domains${S}misc${S}en`);
const cd = abi.calldata.encode(abi.calldata.makeCalldataObject(undefined, [], undefined));
for (const [name, tail] of Object.entries(sims)) {
  const data = abi.transactions.serialize([base + tail, cd, false]);
  const t = Date.now();
  const text = await rpc("gen_call", [{ type: "deploy", from: createAccount().address, to: "0x0000000000000000000000000000000000000000", data, value: "0x0", transaction_hash_variant: "latest-nonfinal" }]);
  const i = text.indexOf("OUT ");
  console.log("CASE", name, (Date.now() - t) + "ms", text.length, i >= 0 ? text.slice(i, i + 1200) : text.slice(0, 250) + " ... " + text.slice(-2200));
}
