# What has been run

| Part | State |
|---|---|
| Court logic, 27 tests on an offline SDK stand-in | Passing |
| Solidity compilation | Not run yet; the Tests workflow does it |
| Arbitrator, market and keeper on anvil with real Reality.eth bytecode, 11 tests | Written, not run yet |
| Deployment to GenLayer testnet | Not run yet |
| Live proof | Not run yet |

The offline stand-in is not a GenVM. It cannot show that the court loads on a node, that it can read the arbitrator from inside GenVM, or that a real model answers in the expected form. The live proof exists to show those three things.
