TRADEBOOK — GITHUB PAGES UPLOAD PACKAGE

EXTRACTED LAYOUT
- Extract this ZIP. It creates one folder named TradeBook_GitHub_Ready.
- That folder contains exactly three upload batches:
  01_UPLOAD_FIRST_100 (100 files)
  02_UPLOAD_NEXT_100 (100 files)
  03_UPLOAD_LAST_76 (76 files)
- The ZIP has 276 actual files: 237 files from the supplied TradeBook package
  plus 39 Ghostscript runtime, metadata, and license/notice files.
- There are no extra nested asset folders inside the three upload batches.
  Ghostscript assets and license files have been placed at repository root
  with distinct filenames; the PWA manifest.json remains the TradeBook manifest.

HOW TO UPLOAD
1. Open the first batch folder and upload its 100 files to the ROOT of the
   existing Trade-Book GitHub repository. Do not upload the batch folder itself.
2. Repeat with the second batch folder.
3. Repeat with the third batch folder.
4. Commit each batch. After all three batches are uploaded, the repository root
   will contain the complete app file set.
5. Do not upload the ZIP itself or the outer TradeBook_GitHub_Ready folder.
6. Do not delete or clear your browser's existing TradeBook data. This update
   does not change the IndexedDB database name, version, stores, or trade
   attachment schema.
7. After deployment, close old TradeBook tabs and open the site again so the
   updated service worker can install.

PDF PREVIEW AND COMPRESSION
- Attachment Manager PDF Preview uses the local PDF.js 6.5.438 build and a
  matching worker.
- PDF compression uses the local Ghostscript 10.08.0 WebAssembly runtime.
- Original PDFs are retained when the compressed output is not smaller.
- Ghostscript runtime assets are browser- and service-worker-cached from the
  repository root. No PDF is sent to an external compression service.
- PDF.js and Ghostscript license/notice files are included in the package.

LICENSE NOTICE
- Ghostscript is distributed under AGPL-3.0-or-later.
- Ghostscript license and third-party notices are included as root-level files.
- Keeping these notices does not by itself discharge every AGPL obligation.
  When distributing or making this combined app available over a network,
  make the applicable corresponding source available under the AGPL terms or
  obtain a suitable commercial license. This is not legal advice.
