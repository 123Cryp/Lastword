# What has been run

| Part | State |
|---|---|
| Court logic, 27 tests on an offline SDK stand-in | Passing |
| Arbitrator, market and keeper on anvil with the published Reality.eth v3.0 bytecode, 11 tests | Passing in CI |
| Preflight against the live testnet nodes: the court loads, GenVM reads an EVM contract, the ruling message matches the arbitrator's ABI, Reality.eth's creation code runs | Run by the 0 Preflight workflow |
| Reading web pages and asking a model on the testnet | Not run yet; the public read-only nodes refuse both in simulation |
| Deployment to GenLayer testnet | Not run yet |
| Live proof | Not run yet |
