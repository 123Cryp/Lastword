import fs from "node:fs";
const url = process.env.LASTWORD_NETWORK === "clarke" ? "https://rpc.clarke.genlayer.com" : "https://rpc.bradbury.genlayer.com";
const rpc = async (method, params) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).text();
const { abi, createAccount } = await import("genlayer-js");
const full = fs.readFileSync("contracts/lastword_court.py", "utf8");
console.log("CASE schema", (await rpc("gen_getContractSchema", [{ code: Buffer.from(full).toString("base64") }])).slice(0, 300));
const base = full.slice(0, full.indexOf("class LastwordCourt"));
const S = "\u241f";
const nd = (body) => `
class C(gl.contract.Contract):
    a: str
    def __init__(self):
        def lead():
            ${body}
        def val(r):
            return True
        raise gl.vm.UserError("OUT " + str(gl.vm.run_nondet(lead, val))[:400])
`;
const sims = {
  plain: nd('return "hi"'),
  web_render: nd('return gl.nondet.web.render("https://example.com/", mode="text")'),
  web_get: nd('return str(gl.nondet.web.get("https://example.com/").body)'),
  llm: nd('return json.dumps(gl.nondet.exec_prompt("Return JSON {\\"answer\\": \\"YES\\"}", response_format="json"))'),
};
const cd = abi.calldata.encode(abi.calldata.makeCalldataObject(undefined, [], undefined));
for (const [name, tail] of Object.entries(sims)) {
  const data = abi.transactions.serialize([base + tail, cd, false]);
  const t = Date.now();
  const text = await rpc("gen_call", [{ type: "deploy", from: createAccount().address, to: "0x0000000000000000000000000000000000000000", data, value: "0x0", transaction_hash_variant: "latest-nonfinal" }]);
  const hex = (text.match(/4f555420([0-9a-f]*)/) ?? [])[0]; if (hex) { console.log("CASE", name, Buffer.from(hex, "hex").toString("latin1").slice(0, 300)); continue; }
  const i = text.indexOf("OUT ");
  console.log("CASE", name, (Date.now() - t) + "ms", text.length, i >= 0 ? text.slice(i, i + 1200) : text.slice(0, 250) + " ... " + text.slice(-900));
}
