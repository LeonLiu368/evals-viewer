# benefits-4bc633eb4f

Screen one household for SNAP, EITC, Medicaid and WIC from its paperwork: an application and 6 documents as PDFs in `/app/case/`. The agent writes `/app/answer.json` ([instruction.md](instruction.md)).

- **Built from:** `ood-1-0120` in `data/documents/ood/cases.jsonl` by `python -m harbortask build`. Don't edit by hand.
- **Household:** 10 people in West Virginia; shift `rare_shape`, twists large_household, pregnant_member; injected issues: missing_childcare_receipt, name_variant.
- **Missing information a perfect answer lists:** 1.

## Environment

- **Agent image:** `python:3.12-slim` with `poppler-utils` (for `pdftotext`), `jq`, `tmux` (for terminal agents) and `policyengine-us==2.50.1`.
- **Calculator:** `benefits-calc` turns the household's facts into PolicyEngine's answers. It runs the code that wrote the answer key, so correct facts give the right answer.
- **No network.** The image holds only the PDFs and the calculator; the answer key and grading code are in the verifier's separate image.

## Verifier

A separate container (`tests/Dockerfile`, harbor-rewardkit 0.2.3, offline) scores `/app/answer.json`, which Harbor copies over as an artifact. The scoring lives in `/opt/ttune/verify.py`, a copy of ttune's `harbortask/verify.py` and `evals/score.py`.

| Dimension | What it measures | Weight |
|---|---|---|
| `eligibility` | Each program's yes/no (per member for Medicaid and WIC). A wrong "not eligible" costs double; "unknown" is right only where a missing document leaves the answer open | 0.6 |
| `amount` | SNAP and EITC amounts when truly eligible: full credit within 5% or $10, none at 25% off. With no amount to score, it equals eligibility | 0.25 |
| `missing_info` | Share of truly missing documents listed, minus 0.25 per wrong item | 0.15 |
| `reward` | Weighted mean | |

A missing or unreadable answer scores 0 on every dimension.

## Layout

```
benefits-4bc633eb4f/
├── task.toml            # config; [metadata] records the source case and policyengine-us version
├── instruction.md       # what the agent reads
├── environment/         # agent image: Dockerfile, calc/ (benefits-calc), case/ (the PDFs)
├── tests/               # verifier image: Dockerfile, test.sh, criteria/<dimension>/, support/, truth.json
└── solution/solve.sh    # the reference answer, for the Oracle
```

## Running

```bash
harbor run -p tasks/benefits-4bc633eb4f -a oracle -e docker        # should score reward 1.0
harbor run -p tasks/benefits-4bc633eb4f -a terminus-2 -m <model>   # a real agent
```
