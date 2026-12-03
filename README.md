# Verdict

Verdict (Supreme Verdict) turns any list into a fast, quiet run of *this or that?* choices and ranks it from an
immutable vote log. It handles companies, names, aesthetic references, Design Arena proposals, headlines and more,
judged under as many lenses as you like.

## Active Folio

Verdict is specified before it is built. The Folio is the source of truth, and code that disagrees with it is a bug.

| File | What it holds |
| :--- | :--- |
| [`intent/`](intent/) | Atomic Intent Units: one promise per file, each with numbered acceptance criteria |
| [`PRODUCT.md`](PRODUCT.md) | What Verdict promises, compiled from `intent/` (never edited by hand) |
| [`DESIGN.md`](DESIGN.md) + [`design/tokens.json`](design/tokens.json) | How it looks, moves and feels |
| [`.chimera/factory.yaml`](.chimera/factory.yaml) | Which standing Misty Step delivery loops this repo inherits |

```sh
node scripts/folio.mjs build            # recompile PRODUCT.md after editing intent/
node scripts/folio.mjs check            # exit 1 on drift, malformed units, dangling references or a broken token contract
node --test scripts/folio.test.mjs      # the compiler's own tests (Node >= 22, no install)
```
