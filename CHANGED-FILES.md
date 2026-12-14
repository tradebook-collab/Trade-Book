# Changed files in this integration

## Modified

1. `index.html` — added OpenCalc launch controls to Intraday, Swing, Long-Term, Reports & Analytics and Broker; added one shared OpenCalc workspace; loads the integration bridge.
2. `app.js` — routes workbook contexts, account identity synchronization, legacy Broker/Reports value migration, backup/restore and merge integration, account-deletion cleanup, and a direct Forgot Password close-button handler with Escape and pointer support.
3. `style.css` — added responsive OpenCalc workspace and toolbar styles.
4. `service-worker.js` — bumped the app cache/build version and added the OpenCalc bridge/blank workbook to the app shell; existing Firebase messaging/notification handlers are retained.

## Added

5. `opencalc-tradebook.js` — account-scoped workbook persistence, context switching, CSV import of existing Broker/Reports values, `.xlsx` save/download, backup/restore and account cleanup.
6. `opencalc-blank.xlsx` — starter workbook used when a context has no previous workbook.
7. `.github/workflows/deploy-tradebook-pages.yml` — builds and self-hosts the pinned OpenCalc browser assets and deploys TradeBook to GitHub Pages.
8. `OPENCALC-INTEGRATION.md` — deployment, migration and verification notes.
9. `OPENCALC-LICENSE.txt` — Apache 2.0 license for the OpenCalc source/package.
10. `QA-VERIFICATION.txt` — checks completed and browser/build checks that remain unverified.

No other TradeBook page, Firebase Worker, OTP Worker, Drive Worker, notification worker, manifest or authentication flow was intentionally rewritten.
