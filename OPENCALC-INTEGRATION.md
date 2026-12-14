# TradeBook + OpenCalc integration

## What changed

TradeBook now has one reusable OpenCalc editor surface with seven separate workbook contexts:

- Intraday, Swing and Long-Term trading
- Intraday, Swing and Long-Term Reports & Analytics
- Broker

The same `<opencalc-sheet>` element is reused when the user switches contexts. OpenCalc's embed build currently documents one live editor element per page; this avoids creating multiple editors and keeps the memory footprint controlled.

## Data isolation and preservation

- OpenCalc workbooks are stored in a separate IndexedDB database per signed-in TradeBook account. The existing `TradeLedgerDB`, `TradeLedgerBrokerTransactions`, report storage, settings and trade records are not replaced.
- Changes are auto-saved locally after an edit, with a manual Save and `.xlsx` download control.
- Existing Broker headings and cell values are copied into the new Broker workbook on its first opening. The old Broker sheet and its original localStorage record remain available below OpenCalc as a fallback.
- Existing Daily/Weekly/Monthly/Yearly report rows, plus that mode's saved custom-report summaries, trade rows and chart-series points, are copied into the corresponding OpenCalc Reports workbook on its first opening. Existing Report tables and settings remain in TradeBook.
- The old Broker/Reports formatting, column widths and merged-cell layout are not migrated into OpenCalc. The old TradeBook versions remain intact, so this is not a destructive conversion.
- OpenCalc workbooks are included in the existing local/Google Drive backup and restore payload. Restoring a pre-OpenCalc backup leaves any current OpenCalc workbooks untouched. When merging backups, an imported workbook replaces the workbook of the same context; other contexts are preserved.
- When a TradeBook account is deleted, its local OpenCalc IndexedDB database is also scheduled for deletion.

## OpenCalc controls

The SDK's command API hides the controls the earlier requirements excluded:

- Insert rows above/below and insert columns left/right
- Toolbar font-colour and cell-fill-colour controls

Other available OpenCalc commands are left to the SDK. This integration does not use CSS to reach into the editor's internal shadow DOM.

## Deployment requirement

The uploaded OpenCalc source archive does not include the compiled browser `dist` bundle and WebAssembly assets. The added GitHub Actions workflow installs the pinned `@opencalc/sheet@0.0.1` package, copies its browser assets into `opencalc-sdk/`, and deploys the whole site to GitHub Pages.

Before using the workflow, open the TradeBook GitHub repository and set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. Push this project to the repository's `main` or `master` branch, or start the workflow manually. The workflow verifies that `embed.js` and the asset manifest exist before publishing. The deployed app loads the OpenCalc JS/WASM/fonts from the same TradeBook origin; it does not embed the separate OpenCalc website or use a runtime CDN.

## Important limitations / verification

- OpenCalc's published SDK is version `0.0.1` and is explicitly Alpha; its API may change between releases.
- The current container has no Rust/Cargo toolchain and could not download the npm package, so the SDK browser bundle could not be built or run locally here. The GitHub Actions build is the intended build step. A successful GitHub Actions run and on-device browser test are still required before treating the integration as production-verified.
- Workbooks are local to the browser/device and account database. This is not live multi-device collaboration or automatic cross-device sync; use TradeBook's backup/restore to move them between environments.
- The first OpenCalc import copies existing TradeBook Broker and Reports values into CSV-based workbook content. It does not transfer legacy cell styling, widths or merged-cell definitions.
- If the GitHub Actions dependency installation or asset build fails, the workflow stops before deployment. The previous GitHub Pages deployment will remain published; the existing TradeBook Broker and Reports features remain in the source files.

## Files changed or added

See `CHANGED-FILES.md` for the exact file list and purpose.
