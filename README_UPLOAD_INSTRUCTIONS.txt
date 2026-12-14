TRADEBOOK — GITHUB UPLOAD BATCHES

The original archive actually contains 286 files, not 256.
To keep every original file and avoid changing the app, they are split as:
  Batch 1: 100 files
  Batch 2: 100 files
  Batch 3: 56 files
  Batch 4: 30 files

HOW TO UPLOAD
1. Make a backup of your current GitHub repository first, or create a new branch.
2. Open the repository root on GitHub and choose Add file -> Upload files.
3. Open 01_BATCH_1_100_FILES on your phone/computer. Select the files INSIDE it, not the outer batch folder, and upload them to the repository root. Commit.
4. Repeat with 02_BATCH_2_100_FILES, 03_BATCH_3_56_FILES, and 04_BATCH_4_30_FILES. Upload each batch's contents to the SAME repository root and commit separately.
5. IMPORTANT: The workflow file belongs at .github/workflows/deploy-tradebook-pages.yml. Its folder path is preserved inside Batch 1. If GitHub does not preserve that nested path when selecting files, create the .github/workflows folders in the repository and upload deploy-tradebook-pages.yml there.
6. Do not upload the numbered batch folders themselves. Doing so would put app files under extra directories and can break the website's relative paths.

No original file contents were edited. This ZIP only groups the original files into upload batches.

GitHub browser uploads allow up to 100 files per upload and 25 MiB per file. The largest file in this package is gs-core.wasm (16.10 MiB), below that browser file-size limit.
