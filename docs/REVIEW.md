# Internal review, 26 December 2026

Reviewed commit: `083908b7`. This was a self-review with an AI assistant, not an independent audit.

Method: assume each safety claim in the README is false and try to break it. A finding counts only with a failing test or a line in the Reality.eth v3.0 source that proves it. Every fix has a regression test. The Solidity tests had not been compiled or run when this was written; see STATUS.md for their current state.

## Findings

| # | Severity | Finding | Fix | Proof |
|---|---|---|---|---|
| 1 | High | The market passed the creator's `timeout` to Reality.eth unchecked. With a timeout of 1 second, a creator could answer falsely when staking closed, finalize a second later and take the pool. | Timeout must be 1 hour to 7 days | Source reading, EVM test |
| 2 | High | The market passed `minBond` unchecked. A bond nobody can pay means no answer, no settlement and stakes locked for good. | `minBond` is at most 1 GEN | Source reading, EVM test |
| 3 | High | A question could be frozen again right after every timeout, with the fee refunded each time. Question text above 4096 bytes made a timeout certain. A requester who also called `decide` got the fee back too. | At most three requests at one bond; more need a higher bond | Source reading, EVM test |
| 4 | High | One site could count as two sources. The host check accepted U+017F and U+212A, which browsers turn into `s` and `k`, so two spellings opened the same page. | Hosts are ASCII only | Court test |
| 5 | Medium | Two free subdomains, such as two on `vercel.app`, counted as two sources. | Free hosting platforms count as one source each | Court test |
| 6 | Medium | A leader could store invented quotes in the public record when the ruling was unresolved, or beside two good sources. Extra fields of any size were accepted too. | Validators check every claimed quote and the exact shape of the record | Court test |
| 7 | Medium | The question text entered the prompt unfiltered and could imitate a page block. An outcome with a line break could add a false line to the numbered list. | Markers and line breaks are removed; repeated outcomes are refused | Court test |
| 8 | Low | `<<>>><PAGE` survived the page filter as an opening marker. | Every run of angle brackets is removed | Court test |
| 9 | Low | `https://127.0.0.0x1/` passed as a public host. | The last label must be a real domain ending | Court test |

## Second pass

The first fix for finding 3 allowed one request per bond. That created a new problem: someone defending a wrong answer could make the only request themselves while a source was down, get an unresolved ruling, and force everyone else to double the bond to be heard. The limit is now three. This shortens the attack but does not remove it: an outage that outlasts three rounds still leaves only the higher bond.

## Checked and rejected

| Idea | Why it fails |
|---|---|
| A stranger or the deployer issues a ruling | `rule` accepts only the court, and the court is set once |
| An old ruling lands on a new round | The round number must match |
| `execute` pays the wrong answerer | Reality.eth checks the history inputs against its own hash |
| Taking another account's fee credit | `withdraw` pays only `msg.sender` and clears the credit first |
| Claiming a market payout twice | The stake is deleted before the transfer |
| A page speaks for another page | Each prompt holds one page, and the quote must be on it |

## Left open

- Only the first 14,000 characters of a page are read. A contradiction further down is missed.
- The question can still contain persuasive prose. Filtering removes markers, not meaning.
- Two ordinary domains can share one owner.
- A ruling that finalizes after the ruling window is ignored, and its keeper is not paid.
- Real web reads and real model calls on the testnet have not been tested.
