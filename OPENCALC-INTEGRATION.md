# OpenCalc workspace integration for TradeBook

This update adds OpenCalc as a separate spreadsheet workspace. The existing Broker sheet and TradeBook journal database remain separate.

## Deploy

1. Copy the files in this update ZIP into the root of the existing `Trade-Book` GitHub repository, preserving the folders. Allow replacement of `index.html`, `app.js`, `style.css`, and the already-existing `service-worker.js`. The existing Firebase notification click/background-message logic is retained; the PWA cache version is advanced and the OpenCalc bridge, SDK asset types, and blank `.xlsx` workbook are added to its cache handling.
2. In GitHub, open **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. Push the files to the repository's `main` or `master` branch. The included workflow installs the pinned `@opencalc/sheet@0.0.1` package in the GitHub Actions build environment, copies its browser assets into `opencalc-sdk/`, and deploys the site.
4. Wait for the **Deploy TradeBook Pages** workflow to finish successfully, then open/reload the GitHub Pages site. The first SDK load requires an internet connection; after its same-origin files have been cached by the service worker, the editor assets can be available offline.

The published TradeBook page does not load OpenCalc from an external CDN or OpenCalc website. GitHub Actions downloads the pinned package during deployment; the deployed editor JavaScript, CSS, WASM, fonts and supporting assets are served from the TradeBook GitHub Pages project itself.

## Data and behavior

- OpenCalc workbook bytes are stored in a separate IndexedDB database per signed-in TradeBook account.
- Changes autosave locally. **Save** forces a save; **Download .xlsx** exports the workbook.
- TradeBook's local/Drive backup includes the OpenCalc workbook. Restoring older backups that do not contain this field leaves the current OpenCalc workbook untouched.
- Deleting the TradeBook account also attempts to delete its local OpenCalc workbook database.
- The existing Broker sheet, trades, reports, custom fields, and TradeBook IndexedDB schema are not replaced by the OpenCalc workspace.

## Important limitations

- OpenCalc `0.0.1` is an Alpha/pre-1.0 release. Its API may change; this integration deliberately pins that exact version.
- The source ZIP supplied for integration did not contain a compiled SDK distribution. The included GitHub Actions workflow obtains the published SDK package and builds the static asset folder at deployment time. The actual rendered editor must still be verified after the Actions deployment on desktop and mobile browsers.
- This is a single-user spreadsheet editor; it does not add live collaborative editing between devices.

OpenCalc is distributed under Apache License 2.0. See `OPENCALC-LICENSE.txt` and the package's shipped notices/assets for license information.
