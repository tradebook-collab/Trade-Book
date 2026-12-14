/*
 * TradeBook OpenCalc integration bridge
 * OpenCalc assets are self-hosted under ./opencalc-sdk/ by GitHub Actions.
 * Workbook data is stored in a separate account-scoped IndexedDB database;
 * the original TradeBook databases and localStorage keys are not modified.
 */
(() => {
  "use strict";

  const SCRIPT_URL = document.currentScript?.src || new URL("./opencalc-tradebook.js", document.baseURI).href;
  const MODULE_URL = new URL("./opencalc-sdk/embed.js", SCRIPT_URL).href;
  const BLANK_URL = new URL("./opencalc-blank.xlsx", SCRIPT_URL).href;
  const DB_PREFIX = "TradeBookOpenCalcDB__";
  const STORE_NAME = "workbooks";
  const FILE_NAMES = {
    intraday: "TradeBook-Intraday.xlsx",
    swing: "TradeBook-Swing.xlsx",
    longterm: "TradeBook-Long-Term.xlsx",
    "reports-intraday": "TradeBook-Intraday-Reports.xlsx",
    "reports-swing": "TradeBook-Swing-Reports.xlsx",
    "reports-longterm": "TradeBook-Long-Term-Reports.xlsx",
    broker: "TradeBook-Broker.xlsx"
  };
  const ALLOWED_CONTEXTS = Object.keys(FILE_NAMES);
  const HIDDEN_COMMANDS = [
    "insert.rows-above", "insert.rows-below",
    "insert.columns-left", "insert.columns-right",
    "toolbar.fontcolor", "toolbar.fillcolor"
  ];

  let activeUid = "";
  let activeSheetUid = "";
  let activeContext = "";
  let dbConnection = null;
  let importPromise = null;
  let openPromise = null;
  let saveTimer = null;
  let sheetElement = null;
  let listenerAttached = false;
  let suppressAutosave = false;
  let latestSavePromise = Promise.resolve();
  let accountTransition = Promise.resolve();

  const $ = id => document.getElementById(id);

  function status(message) {
    const el = $("opencalcStatus");
    if (el) el.textContent = String(message || "");
  }

  function showError(message) {
    const el = $("opencalcError");
    if (!el) return;
    el.textContent = String(message || "OpenCalc could not be loaded.");
    el.classList.remove("hidden");
  }

  function clearError() {
    const el = $("opencalcError");
    if (!el) return;
    el.textContent = "";
    el.classList.add("hidden");
  }

  function uidOrThrow(uid) {
    const value = String(uid || activeUid || window.__tradeBookActiveUid || "").trim();
    if (!value) throw new Error("Sign in to your TradeBook account before opening this spreadsheet.");
    return value;
  }

  function contextOrThrow(context) {
    const value = String(context || "").trim();
    if (!ALLOWED_CONTEXTS.includes(value)) throw new Error("This OpenCalc workbook section is not available.");
    return value;
  }

  function databaseName(uid) {
    const encoded = Array.from(uid).map(char => char.codePointAt(0).toString(16)).join("-");
    return DB_PREFIX + encoded;
  }

  function openDatabase(uid) {
    const name = databaseName(uid);
    if (dbConnection && dbConnection.name === name) return Promise.resolve(dbConnection.db);
    if (dbConnection) {
      try { dbConnection.db.close(); } catch (_) {}
      dbConnection = null;
    }
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          try { database.close(); } catch (_) {}
          if (dbConnection?.name === name) dbConnection = null;
        };
        dbConnection = { name, db: database };
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error("Could not open OpenCalc local storage."));
      request.onblocked = () => reject(new Error("OpenCalc local storage is busy in another tab. Close the other TradeBook tab and retry."));
    });
  }

  async function readRecord(uid, context) {
    const database = await openDatabase(uid);
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(context);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not read the saved spreadsheet."));
    });
  }

  async function readAllRecords(uid) {
    const database = await openDatabase(uid);
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
      request.onerror = () => reject(request.error || new Error("Could not read saved OpenCalc workbooks."));
    });
  }

  async function writeRecord(uid, context, bytes, fileName) {
    const database = await openDatabase(uid);
    const data = toArrayBuffer(bytes);
    const record = {
      id: context,
      context,
      bytes: data,
      fileName: fileName || FILE_NAMES[context],
      updatedAt: new Date().toISOString()
    };
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error("Could not save the spreadsheet locally."));
      tx.onabort = () => reject(tx.error || new Error("Spreadsheet save was cancelled."));
    });
  }

  function deleteAllRecords(uid) {
    return openDatabase(uid).then(database => new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not clear saved OpenCalc spreadsheets."));
      tx.onabort = () => reject(tx.error || new Error("OpenCalc spreadsheet clear was cancelled."));
    }));
  }

  function toArrayBuffer(value) {
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    if (Array.isArray(value)) return new Uint8Array(value).buffer;
    throw new Error("OpenCalc returned an unsupported workbook format.");
  }

  function bytesToBase64(value) {
    const view = new Uint8Array(toArrayBuffer(value));
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < view.length; offset += chunkSize) {
      binary += String.fromCharCode(...view.subarray(offset, Math.min(offset + chunkSize, view.length)));
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function csvCell(value) {
    const text = value == null ? "" : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function tableDataToCsv(data) {
    const headings = Array.isArray(data?.headings) && data.headings.length
      ? data.headings.map(value => String(value ?? ""))
      : ["Column 1", "Column 2"];
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const lines = [headings.map(csvCell).join(",")];
    rows.forEach(row => {
      const values = Array.from({ length: headings.length }, (_, index) => Array.isArray(row) ? row[index] : "");
      lines.push(values.map(csvCell).join(","));
    });
    return new TextEncoder().encode("\uFEFF" + lines.join("\r\n"));
  }

  function brokerDataToCsv(data) {
    const source = {
      headings: Array.isArray(data?.headings) && data.headings.length
        ? data.headings
        : ["Date", "Amount Received", "Amount Paid"],
      rows: Array.isArray(data?.rows) ? data.rows : []
    };
    return tableDataToCsv(source);
  }

  function hasTableValues(data) {
    return Boolean(Array.isArray(data?.rows) && data.rows.length);
  }

  function hasBrokerValues(data) {
    return Boolean(
      (Array.isArray(data?.rows) && data.rows.length) ||
      (Array.isArray(data?.headings) && data.headings.some((value, index) =>
        String(value || "").trim() && !["Date", "Amount Received", "Amount Paid"].includes(String(value).trim())
      ))
    );
  }

  async function ensureSdk() {
    if (!customElements.get("opencalc-sheet")) {
      if (!importPromise) {
        importPromise = import(MODULE_URL).catch(error => {
          importPromise = null;
          throw new Error("OpenCalc engine files were not found. Confirm that the GitHub Actions Pages deployment finished and that ./opencalc-sdk/ is present. " + (error?.message || ""));
        });
      }
      await importPromise;
      await customElements.whenDefined("opencalc-sheet");
    }
    sheetElement = $("tradeBookOpenCalcSheet");
    if (!sheetElement) throw new Error("The OpenCalc sheet element is missing from index.html.");
    await sheetElement.ready;
    await sheetElement.configure({ access: "edit", calculation: "automatic" });
    // The runtime and README support per-scheme palettes; the bundled .d.ts
    // is narrower than the implementation for this alpha SDK release.
    sheetElement.theme({
      light: { accentColor: "#179b70", selectionColor: "rgba(23,155,112,.20)" },
      dark: { accentColor: "#21b47f", selectionColor: "rgba(33,180,127,.23)" }
    });
    sheetElement.setColorScheme(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    const commands = await sheetElement.listCommands();
    const hidden = HIDDEN_COMMANDS.filter(command => commands.includes(command));
    if (hidden.length) await sheetElement.commands({ hidden });
    attachSheetListeners();
    return sheetElement;
  }

  function attachSheetListeners() {
    if (listenerAttached || !sheetElement) return;
    listenerAttached = true;
    Promise.resolve(sheetElement.on("cellsChanged", event => {
      if (suppressAutosave || !event || event.source === "api" || !activeSheetUid || !activeContext) return;
      clearTimeout(saveTimer);
      const changedUid = activeSheetUid;
      const changedContext = activeContext;
      status("Unsaved changes…");
      saveTimer = setTimeout(() => {
        if (activeSheetUid !== changedUid || activeContext !== changedContext) return;
        saveNow(changedUid, changedContext).catch(error => {
          console.error("OpenCalc autosave failed:", error);
          status("Autosave failed. Use Save to retry.");
        });
      }, 850);
    })).catch(error => console.error("OpenCalc change listener could not be attached:", error));
  }

  async function fetchBlankWorkbook() {
    const response = await fetch(BLANK_URL, { cache: "no-store" });
    if (!response.ok) throw new Error("The blank OpenCalc workbook could not be loaded (HTTP " + response.status + ").");
    return new Uint8Array(await response.arrayBuffer());
  }

  async function persistActive(uid, context) {
    if (!sheetElement || !uid || !context || activeSheetUid !== uid || activeContext !== context) return null;
    clearTimeout(saveTimer);
    saveTimer = null;
    latestSavePromise = latestSavePromise.catch(() => {}).then(async () => {
      const bytes = await sheetElement.save();
      const record = await writeRecord(uid, context, bytes, FILE_NAMES[context]);
      if (activeSheetUid === uid && activeContext === context) {
        status("Saved on this device · " + new Date(record.updatedAt).toLocaleTimeString());
      }
      return record;
    });
    return latestSavePromise;
  }

  async function open(uid, context, initialData) {
    const requestedUid = uidOrThrow(uid);
    const requestedContext = contextOrThrow(context);
    await accountTransition;
    if (openPromise) {
      try { await openPromise; } catch (_) {}
      if (activeSheetUid === requestedUid && activeContext === requestedContext) return sheetElement;
    }
    if (activeSheetUid === requestedUid && activeContext === requestedContext && sheetElement) return sheetElement;

    const task = (async () => {
      clearError();
      status("Loading OpenCalc engine…");
      const saveButton = $("opencalcSaveBtn");
      const downloadButton = $("opencalcDownloadBtn");
      if (saveButton) saveButton.disabled = true;
      if (downloadButton) downloadButton.disabled = true;

      const sheet = await ensureSdk();
      if (activeSheetUid && activeContext) {
        await persistActive(activeSheetUid, activeContext);
        activeSheetUid = "";
        activeContext = "";
      } else {
        await latestSavePromise.catch(() => {});
      }
      // Never display the previously opened workbook if the next open fails.
      sheet.style.visibility = "hidden";

      if (requestedUid !== uidOrThrow()) {
        throw new Error("Your TradeBook account changed while opening the spreadsheet. Please retry.");
      }

      let saved = await readRecord(requestedUid, requestedContext);
      // Backwards compatibility for the earlier single-workbook OpenCalc
      // prototype: preserve its existing workbook as this account's Intraday file.
      if (!saved && requestedContext === "intraday") {
        const legacy = await readRecord(requestedUid, "primary");
        if (legacy?.bytes) {
          saved = await writeRecord(requestedUid, requestedContext, legacy.bytes, FILE_NAMES.intraday);
        }
      }

      suppressAutosave = true;
      let didImportBroker = false;
      try {
        if (saved?.bytes) {
          await sheet.open(toArrayBuffer(saved.bytes), saved.fileName || FILE_NAMES[requestedContext]);
        } else if (requestedContext === "broker" && hasBrokerValues(initialData)) {
          // Copy headings and values from the old Broker Sheet into OpenCalc.
          // The original TradeLedgerBrokerTransactions record is never edited.
          await sheet.open(brokerDataToCsv(initialData), "TradeBook-Existing-Broker-Data.csv");
          didImportBroker = true;
        } else if (requestedContext.startsWith("reports-") && hasTableValues(initialData)) {
          // Import the current mode's existing manual and saved custom report
          // values into a new OpenCalc workbook without mutating TradeBook data.
          await sheet.open(tableDataToCsv(initialData), "TradeBook-Existing-Reports.csv");
          didImportBroker = true;
        } else {
          await sheet.open(await fetchBlankWorkbook(), FILE_NAMES[requestedContext]);
        }
        activeSheetUid = requestedUid;
        activeContext = requestedContext;
        const savedBytes = await sheet.save();
        await writeRecord(requestedUid, requestedContext, savedBytes, FILE_NAMES[requestedContext]);
      } catch (error) {
        activeSheetUid = "";
        activeContext = "";
        if (didImportBroker) {
          throw new Error("The existing Broker data remains safe in the original Broker Sheet, but OpenCalc could not import its CSV copy. " + (error?.message || ""));
        }
        throw error;
      } finally {
        suppressAutosave = false;
      }

      sheet.style.visibility = "";
      if (saveButton) saveButton.disabled = false;
      if (downloadButton) downloadButton.disabled = false;
      status(saved ? "Workbook loaded. Changes save automatically on this device." :
        (didImportBroker ? "Existing headings and report / Broker values copied into a new OpenCalc workbook. Original TradeBook data is preserved." : "New workbook ready. Changes save automatically on this device."));
      return sheet;
    })();
    openPromise = task;
    try { return await task; }
    catch (error) {
      showError(error?.message || error);
      status("Spreadsheet unavailable.");
      throw error;
    } finally {
      if (openPromise === task) openPromise = null;
    }
  }

  function saveNow(uid, context) {
    const targetUid = uidOrThrow(uid || activeSheetUid);
    const targetContext = contextOrThrow(context || activeContext);
    if (!sheetElement || activeSheetUid !== targetUid || activeContext !== targetContext) {
      return Promise.reject(new Error("OpenCalc is not open for this TradeBook workbook yet."));
    }
    return persistActive(targetUid, targetContext);
  }

  async function download() {
    const uid = uidOrThrow(activeSheetUid);
    const context = contextOrThrow(activeContext);
    await saveNow(uid, context);
    const record = await readRecord(uid, context);
    if (!record?.bytes) throw new Error("There is no saved workbook to download yet.");
    const blob = new Blob([record.bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = FILE_NAMES[context];
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function exportBackup() {
    await accountTransition;
    const uid = activeUid || window.__tradeBookActiveUid;
    if (!uid) return null;
    if (sheetElement && activeSheetUid === uid && activeContext) await saveNow(uid, activeContext);
    const records = await readAllRecords(uid);
    const workbooks = {};
    records.forEach(record => {
      if (!record?.bytes || !ALLOWED_CONTEXTS.includes(record.context || record.id)) return;
      const context = record.context || record.id;
      workbooks[context] = {
        fileName: record.fileName || FILE_NAMES[context],
        data: bytesToBase64(record.bytes),
        updatedAt: record.updatedAt || new Date().toISOString()
      };
    });
    return { format: "opencalc-workbooks-v1", workbooks, exportedAt: new Date().toISOString() };
  }

  function normalizeBackupPayload(payload) {
    if (payload == null) return {};
    if (payload.format === "xlsx-base64" && typeof payload.data === "string") {
      return {
        intraday: {
          fileName: FILE_NAMES.intraday,
          data: payload.data,
          updatedAt: payload.updatedAt || new Date().toISOString()
        }
      };
    }
    if (payload.format !== "opencalc-workbooks-v1" || !payload.workbooks || typeof payload.workbooks !== "object" || Array.isArray(payload.workbooks)) {
      throw new Error("The backup contains invalid OpenCalc spreadsheet data.");
    }
    const result = {};
    Object.entries(payload.workbooks).forEach(([context, record]) => {
      if (!ALLOWED_CONTEXTS.includes(context)) throw new Error("The backup contains an unsupported OpenCalc workbook section.");
      if (!record || typeof record.data !== "string") throw new Error("An OpenCalc workbook in the backup is invalid.");
      result[context] = {
        fileName: FILE_NAMES[context],
        bytes: base64ToBytes(record.data),
        updatedAt: record.updatedAt || new Date().toISOString()
      };
    });
    return result;
  }

  function mergeBackup(localPayload, incomingPayload) {
    const local = normalizeBackupPayload(localPayload);
    const incoming = normalizeBackupPayload(incomingPayload);
    const merged = { ...local, ...incoming };
    const workbooks = {};
    Object.entries(merged).forEach(([context, record]) => {
      workbooks[context] = {
        fileName: FILE_NAMES[context],
        data: record.data || bytesToBase64(record.bytes),
        updatedAt: record.updatedAt || new Date().toISOString()
      };
    });
    return { format: "opencalc-workbooks-v1", workbooks, exportedAt: new Date().toISOString() };
  }

  async function restoreBackup(payload) {
    if (payload == null) return true;
    const uid = uidOrThrow();
    clearTimeout(saveTimer);
    saveTimer = null;
    await latestSavePromise.catch(() => {});
    const normalized = normalizeBackupPayload(payload);
    await deleteAllRecords(uid);
    for (const [context, record] of Object.entries(normalized)) {
      await writeRecord(uid, context, record.bytes || base64ToBytes(record.data), FILE_NAMES[context]);
    }
    if (sheetElement && activeSheetUid === uid && activeContext) {
      const restored = normalized[activeContext];
      suppressAutosave = true;
      try {
        if (restored) await sheetElement.open(restored.bytes || base64ToBytes(restored.data), FILE_NAMES[activeContext]);
        else await sheetElement.open(await fetchBlankWorkbook(), FILE_NAMES[activeContext]);
      } finally { suppressAutosave = false; }
    }
    return true;
  }

  async function deleteAccountData(uid) {
    const targetUid = String(uid || "").trim();
    if (!targetUid) return false;
    if (activeSheetUid === targetUid) {
      clearTimeout(saveTimer);
      saveTimer = null;
      activeSheetUid = "";
      activeContext = "";
      if (sheetElement) sheetElement.style.visibility = "hidden";
      await latestSavePromise.catch(() => {});
    }
    const name = databaseName(targetUid);
    if (dbConnection && dbConnection.name === name) {
      try { dbConnection.db.close(); } catch (_) {}
      dbConnection = null;
    }
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error || new Error("Could not delete the local OpenCalc database."));
      request.onblocked = () => reject(new Error("OpenCalc database deletion is blocked by another open TradeBook tab."));
    });
    if (activeUid === targetUid) activeUid = "";
    return true;
  }

  function setUser(uid) {
    const nextUid = String(uid || "").trim();
    const previousUid = activeSheetUid;
    const previousContext = activeContext;
    activeUid = nextUid;
    window.__tradeBookActiveUid = nextUid;
    if (previousUid && previousUid !== nextUid && previousContext) {
      accountTransition = accountTransition.catch(() => {}).then(async () => {
        clearTimeout(saveTimer);
        saveTimer = null;
        await persistActive(previousUid, previousContext);
        if (activeSheetUid === previousUid && activeContext === previousContext) {
          activeSheetUid = "";
          activeContext = "";
          if (sheetElement) sheetElement.style.visibility = "hidden";
        }
      });
    }
    return accountTransition;
  }

  // Manual controls are in the TradeBook host toolbar; use the SDK API only.
  function bindButtons() {
    const save = $("opencalcSaveBtn");
    if (save && save.dataset.tbOpenCalcBound !== "1") {
      save.dataset.tbOpenCalcBound = "1";
      save.addEventListener("click", async () => {
        save.disabled = true;
        const oldText = save.textContent;
        save.textContent = "Saving…";
        try { await saveNow(); status("Spreadsheet saved on this device."); }
        catch (error) { showError(error?.message || error); }
        finally { save.disabled = false; save.textContent = oldText || "Save"; }
      });
    }
    const downloadButton = $("opencalcDownloadBtn");
    if (downloadButton && downloadButton.dataset.tbOpenCalcBound !== "1") {
      downloadButton.dataset.tbOpenCalcBound = "1";
      downloadButton.addEventListener("click", async () => {
        downloadButton.disabled = true;
        const oldText = downloadButton.textContent;
        downloadButton.textContent = "Preparing…";
        try { await download(); }
        catch (error) { showError(error?.message || error); }
        finally { downloadButton.disabled = false; downloadButton.textContent = oldText || "Download .xlsx"; }
      });
    }
  }

  bindButtons();
  window.TradeBookOpenCalc = {
    setUser,
    open,
    saveNow,
    download,
    exportBackup,
    restoreBackup,
    mergeBackup,
    deleteAccountData,
    contexts: ALLOWED_CONTEXTS.slice()
  };
})();
