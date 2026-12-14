/*
 * TradeBook OpenCalc bridge
 * Integrates the self-hosted @opencalc/sheet custom element with
 * account-isolated IndexedDB persistence and TradeBook backup/restore.
 * OpenCalc's engine and UI are served from ./opencalc-sdk/ on this origin.
 */
(() => {
  "use strict";

  const SCRIPT_URL = document.currentScript?.src || new URL("./opencalc-tradebook.js", document.baseURI).href;
  const MODULE_URL = new URL("./opencalc-sdk/embed.js", SCRIPT_URL).href;
  const BLANK_URL = new URL("./opencalc-blank.xlsx", document.baseURI).href;
  const DB_PREFIX = "TradeBookOpenCalcDB__";
  const STORE_NAME = "workbooks";
  const RECORD_ID = "primary";
  const FILE_NAME = "TradeBook-OpenCalc.xlsx";

  let activeUid = "";
  let activeSheetUid = "";
  let dbConnection = null;
  let importPromise = null;
  let openPromise = null;
  let saveTimer = null;
  let sheetElement = null;
  let listenerAttached = false;
  let suppressAutosave = false;
  let latestSavePromise = Promise.resolve();

  const $ = id => document.getElementById(id);

  function setStatus(message) {
    const el = $("opencalcStatus");
    if (el) el.textContent = message;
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
    const value = String(uid || window.__tradeBookActiveUid || "").trim();
    if (!value) throw new Error("Sign in to your TradeBook account before opening this spreadsheet.");
    return value;
  }

  function databaseName(uid) {
    return DB_PREFIX + Array.from(uid).map(char => char.codePointAt(0).toString(16)).join("-");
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
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        dbConnection = { name, db: request.result };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error || new Error("Could not open OpenCalc local storage."));
      request.onblocked = () => reject(new Error("OpenCalc local storage is busy in another tab. Close the other TradeBook tab and retry."));
    });
  }

  async function readRecord(uid) {
    const db = await openDatabase(uid);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(RECORD_ID);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error("Could not read the saved spreadsheet."));
    });
  }

  async function writeRecord(uid, bytes) {
    const db = await openDatabase(uid);
    const data = toArrayBuffer(bytes);
    const record = { id: RECORD_ID, bytes: data, fileName: FILE_NAME, updatedAt: new Date().toISOString() };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error("Could not save the spreadsheet locally."));
      tx.onabort = () => reject(tx.error || new Error("Spreadsheet save was cancelled."));
    });
  }

  function deleteRecord(uid) {
    return openDatabase(uid).then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(RECORD_ID);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not clear the saved spreadsheet."));
      tx.onabort = () => reject(tx.error || new Error("Spreadsheet clear was cancelled."));
    }));
  }

  function toArrayBuffer(value) {
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (ArrayBuffer.isView(value)) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
    throw new Error("OpenCalc returned an unsupported workbook format.");
  }

  function bytesToBase64(bytes) {
    const view = new Uint8Array(toArrayBuffer(bytes));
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
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  async function ensureSdk() {
    if (!customElements.get("opencalc-sheet")) {
      if (!importPromise) {
        importPromise = import(MODULE_URL).catch(error => {
          importPromise = null;
          throw new Error("OpenCalc SDK files could not be loaded. Confirm that the GitHub Actions deployment completed and that ./opencalc-sdk/ exists. " + (error?.message || ""));
        });
      }
      await importPromise;
      await customElements.whenDefined("opencalc-sheet");
    }
    sheetElement = $("tradeBookOpenCalcSheet");
    if (!sheetElement) throw new Error("OpenCalc sheet element is missing from index.html.");
    await sheetElement.ready;
    await sheetElement.configure({ access: "edit", calculation: "auto" });
    sheetElement.theme({ light: { accentColor: "#20a46f" }, dark: { accentColor: "#20a46f" } });
    sheetElement.setColorScheme(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    attachSheetListeners();
    return sheetElement;
  }

  function attachSheetListeners() {
    if (listenerAttached || !sheetElement) return;
    listenerAttached = true;
    Promise.resolve(sheetElement.on("cellsChanged", event => {
      if (suppressAutosave || !event || event.source === "api") return;
      clearTimeout(saveTimer);
      const changedUid = activeSheetUid;
      setStatus("Unsaved changes…");
      saveTimer = setTimeout(() => {
        saveNow(changedUid).catch(error => {
          console.error("OpenCalc autosave failed:", error);
          setStatus("Autosave failed. Use Save to retry.");
        });
      }, 900);
    })).catch(error => console.error("OpenCalc change listener could not be attached:", error));
  }

  async function fetchBlankWorkbook() {
    const response = await fetch(BLANK_URL, { cache: "no-store" });
    if (!response.ok) throw new Error("The blank OpenCalc workbook could not be downloaded (HTTP " + response.status + ").");
    return response.arrayBuffer();
  }

  async function open(uid) {
    activeUid = uidOrThrow(uid);
    const requestedUid = activeUid;
    if (openPromise) {
      try { await openPromise; } catch (_) {}
      if (activeSheetUid === requestedUid) return sheetElement;
    }
    if (activeSheetUid === requestedUid && sheetElement) return sheetElement;
    openPromise = (async () => {
      clearError();
      setStatus("Loading OpenCalc engine…");
      const saveButton = $("opencalcSaveBtn");
      const downloadButton = $("opencalcDownloadBtn");
      if (saveButton) saveButton.disabled = true;
      if (downloadButton) downloadButton.disabled = true;
      const sheet = await ensureSdk();
      const previousUid = activeSheetUid;
      if (previousUid && previousUid !== requestedUid) {
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = null;
          await saveNow(previousUid);
        } else {
          await latestSavePromise.catch(() => {});
        }
        sheet.style.visibility = "hidden";
        activeSheetUid = "";
      }
      if (requestedUid !== uidOrThrow()) throw new Error("Your TradeBook account changed while opening the spreadsheet. Please retry.");
      const saved = await readRecord(requestedUid);
      const bytes = saved?.bytes ? toArrayBuffer(saved.bytes) : await fetchBlankWorkbook();
      suppressAutosave = true;
      try {
        await sheet.open(bytes, saved?.fileName || FILE_NAME);
        activeSheetUid = requestedUid;
        await writeRecord(requestedUid, await sheet.save());
      } finally {
        suppressAutosave = false;
      }
      sheet.style.visibility = "";
      if (saveButton) saveButton.disabled = false;
      if (downloadButton) downloadButton.disabled = false;
      setStatus(saved ? "Spreadsheet loaded. Changes save automatically on this device." : "New spreadsheet ready. Changes save automatically on this device.");
      return sheet;
    })();
    try { return await openPromise; }
    catch (error) {
      showError(error?.message || error);
      setStatus("Spreadsheet unavailable.");
      throw error;
    }
    finally { openPromise = null; }
  }

  function saveNow(uid) {
    const targetUid = uidOrThrow(uid || activeSheetUid);
    if (!sheetElement || activeSheetUid !== targetUid) return Promise.reject(new Error("OpenCalc is not ready for this TradeBook account yet."));
    clearTimeout(saveTimer);
    saveTimer = null;
    latestSavePromise = latestSavePromise.catch(() => {}).then(async () => {
      const bytes = await sheetElement.save();
      const record = await writeRecord(targetUid, bytes);
      if (activeSheetUid === targetUid) setStatus("Saved on this device · " + new Date(record.updatedAt).toLocaleTimeString());
      return record;
    });
    return latestSavePromise;
  }

  async function download() {
    const uid = uidOrThrow();
    await saveNow(uid);
    const record = await readRecord(uid);
    if (!record?.bytes) throw new Error("There is no saved spreadsheet to download.");
    const blob = new Blob([record.bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = FILE_NAME;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function exportBackup() {
    const uid = uidOrThrow();
    if (sheetElement && activeSheetUid === uid) await saveNow(uid);
    const record = await readRecord(uid);
    if (!record?.bytes) return null;
    return {
      format: "xlsx-base64",
      fileName: FILE_NAME,
      data: bytesToBase64(record.bytes),
      updatedAt: record.updatedAt || new Date().toISOString()
    };
  }

  async function restoreBackup(payload) {
    const uid = uidOrThrow();
    clearTimeout(saveTimer);
    saveTimer = null;
    await latestSavePromise.catch(() => {});
    if (payload == null) {
      await deleteRecord(uid);
      if (sheetElement && activeSheetUid === uid && window.__tradeBookActiveUid === uid) {
        suppressAutosave = true;
        try {
          await sheetElement.open(await fetchBlankWorkbook(), FILE_NAME);
          await writeRecord(uid, await sheetElement.save());
        } finally { suppressAutosave = false; }
      }
      return true;
    }
    if (!payload || payload.format !== "xlsx-base64" || typeof payload.data !== "string") {
      throw new Error("The backup contains invalid OpenCalc spreadsheet data.");
    }
    const bytes = base64ToBytes(payload.data);
    await writeRecord(uid, bytes);
    if (sheetElement && activeSheetUid === uid && window.__tradeBookActiveUid === uid) {
      suppressAutosave = true;
      try {
        await sheetElement.open(bytes, payload.fileName || FILE_NAME);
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
    if (activeSheetUid === targetUid) activeSheetUid = "";
    return true;
  }

  function setUser(uid) {
    activeUid = String(uid || "").trim();
  }

  function bindButtons() {
    $("opencalcSaveBtn")?.addEventListener("click", async () => {
      const button = $("opencalcSaveBtn");
      if (button) { button.disabled = true; button.textContent = "Saving…"; }
      try { await saveNow(); setStatus("Spreadsheet saved on this device."); }
      catch (error) { showError(error?.message || error); }
      finally { if (button) { button.disabled = false; button.textContent = "Save"; } }
    });
    $("opencalcDownloadBtn")?.addEventListener("click", async () => {
      const button = $("opencalcDownloadBtn");
      if (button) { button.disabled = true; button.textContent = "Preparing…"; }
      try { await download(); }
      catch (error) { showError(error?.message || error); }
      finally { if (button) { button.disabled = false; button.textContent = "Download .xlsx"; } }
    });
  }

  bindButtons();
  window.TradeBookOpenCalc = { setUser, open, saveNow, download, exportBackup, restoreBackup, deleteAccountData };
})();
