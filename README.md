# Ferryfold

Ferryfold is an offline tool to **reconcile cross-chain bridge transfer exports** by lane and message ID. Bridge operations and support teams can compare sent and received CSV ledgers, identify rows worth checking, and share a filtered report without uploading the source files.

![Actual Ferryfold sample: 15 observed transfer IDs resolve into 7 received, 3 awaiting receipt and 5 needing review; selecting Needs review filters the ledger below.](docs/demo.png)

**Quick start:** [Open the Ferryfold HTML file in GitHub](dist/Ferryfold.html), click **Download raw file**, then open the downloaded `Ferryfold.html` in a current desktop browser. No install, server, connection, account, or wallet is required. The built-in sample is synthetic.

**Try it:** Click **Needs review**, then **X-104**. The evidence dialog points to the two CSV lines and compares **120.50 USDC sent → 118.25 USDC received**, a difference of **−2.25 USDC**. Filtered CSV or JSON exports only the current view (all matching pages, not just the visible page). The receipt is evidence in this dataset, not a claim about bridge success or missing funds.

## Review a report someone shared

You only need `Ferryfold.html` and their **Filtered JSON** file. Open the HTML locally, then choose **Open saved report…** above the transfer ledger. No CSVs, wallet, or internet connection are needed. In the built-in sample, export **Needs review** and reopen it: the receiver sees five included IDs, not all fifteen. Select **X-104** to see the original CSV lines and the exact −2.25 USDC difference.

The **Included evidence only** banner means every count refers to rows in this file. Status, elapsed time and amount differences are recalculated from the included rows at the saved UTC cutoff and review window. Source line numbers and duplicate evidence are retained; original snapshot totals and free-text reasons are not trusted. Inconsistent or unsupported reports leave the current view untouched. This checks internal consistency, not provenance, completeness, or on-chain activity.

You can search, inspect or export a smaller selection. JSON from the original ledgers keeps its `ferryfold/reconciliation-v1` format. JSON re-exported from an evidence view uses `ferryfold/evidence-v1` and omits whole-snapshot totals. Both formats can be reopened (64 MiB maximum; 20,000 rows per side). Only share the source rows and identifiers your recipient is allowed to see. Your CSV inputs stay in memory when you open a report.

## Use it with your snapshots

1. Prepare two independent CSV exports, one for sends and one for receipts. Normalize the lane and asset labels and amounts to the same unit before import. Choose a route label that preserves direction, e.g. `eth-arb` vs `arb-eth`.
2. Select **Load your exports**. Open a CSV on each side or paste its text. A header-only sheet is valid.
3. Set an explicit **UTC cutoff** and a review window, then **Reconcile exports**. Rows later than the cutoff are counted but excluded before matching.
4. Pick a bank on **The crossing**, then optionally narrow by status or search. Inspect any message ID to see exact amounts, timestamps, and source lines. Download the filtered report.

Both CSVs use the same five columns, in any order. CSV quoting, UTF-8 BOM and Windows or Unix line endings are accepted.

```csv
lane,id,asset,amount,at
eth-arb,X-104,USDC,120.50,2026-12-19T11:04:00Z
```

Supply a **message ID**, not a different transaction hash from each chain. IDs are opaque text, not cryptographic evidence. Matching is exact and case-sensitive after trimming outer whitespace. Each side supports up to 20,000 rows or 4 MB. Use ISO timestamps ending in `Z` (up to millisecond precision) and plain unsigned decimals. Trailing decimal zeroes are ignored; there is no floating-point amount math.

| Status | What it means in your snapshots |
| --- | --- |
| Matched | Both rows agree on asset and amount, with receipt inside the window. |
| Received late | Both rows agree, but elapsed time exceeded the window. |
| In window | A supplied send has no matching receipt at the cutoff yet. |
| Window passed | A supplied send still has no receipt after the window. This is not proof of failure. |
| Fields differ | Asset or amount differs, or the receipt timestamp predates the send. |
| Receipt only | The supplied receipt has no send with the same lane and ID. |
| Duplicate ID | One side has multiple rows for this lane and ID. None is picked automatically. |

The window is inclusive at its boundary. Duplicate rows remain available in the JSON evidence. This tool does not verify chain state, infer fees, resolve asset aliases, or account for split fills or retries. Clock skew, incomplete input and different export windows can all make rows look exceptional. JSON retains exact decimal values as text; spreadsheet programs may round numeric CSV fields. CSV exports prefix formula-looking imported identifiers with an apostrophe, while JSON retains their literal values.

## Build & test

```sh
npm run build
npm test
```

Build and core tests use Node.js (no package installation). The browser suite opens the delivered artifact directly with networking disabled:

```sh
python test/browser.py
```

The browser suite requires Python Playwright and Chromium. Set `FERRY_CHROMIUM` for a custom Chromium executable, `FERRY_HTML` for a downloaded HTML artifact, and optionally `FERRY_AXE` to run WCAG checks with a locally installed axe-core script.

**Share:** Comparing send and receipt exports? Ferryfold turns two local CSVs into a bridge reconciliation report without a wallet or upload.
