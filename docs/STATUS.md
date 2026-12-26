# What has been run

| Part | State |
|---|---|
| Court logic, 36 tests on an offline SDK stand-in | Passing |
| Arbitrator, market and keeper on anvil with the published Reality.eth v3.0 bytecode, 14 tests | 11 passed in CI before the review; the reviewed Solidity has not been compiled or run yet |
| Preflight against the live testnet nodes: the court loads, GenVM reads an EVM contract, the ruling message matches the arbitrator's ABI, Reality.eth's creation code runs | Passed for the version before the review; not repeated yet |
| Reading web pages and asking a model on the testnet | Not run yet; the public read-only nodes refuse both in simulation |
| Deployment to GenLayer testnet | Not run yet |
| Live proof | Not run yet |
