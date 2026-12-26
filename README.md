# Lastword

**A GenLayer court for Reality.eth.**

Reality.eth settles questions by letting people post bonds on answers. When bonding does not end an argument, an arbitrator has the last word. Lastword is that arbitrator: GenLayer validators read the sources the question names and agree on the answer.

Reality.eth itself is deployed from its published v3.0 bytecode, unmodified. A contract that already reads Reality.eth can use Lastword by naming its address as arbitrator.

## How a dispute runs

1. Someone pays the dispute fee with `requestArbitration`. Reality.eth freezes the question.
2. Anyone supplies the question text. Reality.eth keeps only its hash, so a different text cannot match.
3. Anyone calls `decide` on the court. Validators each fetch the named sources and read them one at a time.
4. After finalization the court's ruling arrives on the arbitrator as an external message.
5. Anyone calls `execute`. Reality.eth records the answer and decides who earned the bonds.

The keeper in `solver/` does steps 2 to 5 without help. The dispute fee pays whoever called `decide`, so anyone can run one.

## Who decides what

| Question | Decided by |
|---|---|
| Is this the real question text? | Code, by hash |
| What does this one page say? | LLM validators, one page per prompt |
| Is the quote really on the page? | Code, on each validator's own copy |
| Do enough independent sources agree? | Code |
| Who gets the bonds? | Reality.eth |

## Rules for questions

- Yes/no (template 0) or single choice (template 2).
- The text must name 2 to 4 `https://` sources from at least two separate domains. GitHub and its mirrors count as one, and so does each free hosting platform such as `vercel.app`.
- Two domains must support the same answer with exact quotes, and no source may contradict it.
- Otherwise the ruling is unresolved, the question reopens and bonding continues. The fee is not returned, since the work was done.
- If no ruling arrives within the ruling window, anyone can cancel and the requester gets the fee back.
- A question can go to the court three times at the same bond. After that someone has to raise the bond first.

## Contracts

| File | Runs on | Role |
|---|---|---|
| `contracts/lastword_court.py` | GenVM v0.4 | Reads the case, judges, sends the ruling |
| `contracts/LastwordArbitrator.sol` | GenLayer Chain EVM | Reality.eth arbitrator, holds the fees |
| `contracts/LastwordMarket.sol` | GenLayer Chain EVM | Example consumer that knows only Reality.eth |

## Status

Not deployed yet. See [docs/STATUS.md](docs/STATUS.md) for what has and has not been run.

## Run it

```
npm install --ignore-scripts
npm run test:court
npm run test:evm      # needs anvil from Foundry
npm run verify        # after a deployment; needs no key
```

**0 Preflight** checks the live network without a key or any spending. Deployment and the live proof run from the Actions tab: **1 Deploy**, then **2 Prove**. Both save progress and continue if started again.

## Limits

- A named page can change after the question is asked. The hash fixes the address, not the content.
- Domain separation is a rule of thumb. Two domains can have one owner, so read a question's sources before bonding.
- Only the first 14,000 characters of each page are read.
- `setCourt` works once. Until it is called the arbitrator accepts no disputes.
- If all three requests at one bond fail, for example during a long outage of a source, going on needs a higher bond.
- Testnet software, not audited.
- Testnet software, not audited. An internal review is in [docs/REVIEW.md](docs/REVIEW.md).

MIT licensed. Reality.eth is a separate project and is not affiliated with Lastword.
