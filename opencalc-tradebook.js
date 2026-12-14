/*
 * TradeBook inline OpenCalc bridge.
 * One editor is mounted in the existing Broker Sheet or Reports & Analytics
 * page. No extra page/navigation item is introduced.
 */
(() => {
  "use strict";

  const SCRIPT_URL = document.currentScript?.src || new URL("./opencalc-tradebook.js", document.baseURI).href;
  const MODULE_URL = new URL("./opencalc-sdk/embed.js", SCRIPT_URL).href;
  const BLANK_URL = new URL("./opencalc-blank.xlsx", SCRIPT_URL).href;
  const DB_PREFIX = "TradeBookOpenCalcDB__";
  const STORE_NAME = "workbooks";
  const PERIODS = ["daily", "weekly", "monthly", "yearly"];
  const CONTEXTS = ["broker", ...["intraday", "swing", "longterm"].flatMap(mode => PERIODS.map(period => `reports-${mode}-${period}`))];
  const FILE_NAMES = Object.fromEntries(CONTEXTS.map(context => [
    context,
    context === "broker" ? "TradeBook-Broker.xlsx" : `TradeBook-${context}.xlsx`
  ]));
  // These controls were explicitly excluded from the TradeBook sheet toolbar.
  // Only hide a command when the pinned SDK actually exposes that command ID.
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
  let sheetElement = null;
  let listenerAttached = false;
  let suppressAutosave = false;
  let saveTimer = null;
  let latestSavePromise = Promise.resolve();
  let accountTransition = Promise.resolve();

  const $ = id => document.getElementById(id);
  const isReportContext = context => String(context || "").startsWith("reports-");
  const mountFor = context => $(isReportContext(context) ? "reportOpenCalcMount" : "brokerOpenCalcMount");

  function status(message, context = activeContext) {
    const id = isReportContext(context) ? "reportOpenCalcStatus" : "brokerOpenCalcStatus";
    const node = $(id);
    if (node) node.textContent = String(message || "");
  }
  function showError(message, context = activeContext) {
    const id = isReportContext(context) ? "reportOpenCalcError" : "brokerOpenCalcError";
    const node = $(id);
    if (!node) return;
    node.textContent = String(message || "OpenCalc could not be loaded.");
    node.classList.remove("hidden");
  }
  function clearError(context = activeContext) {
    const id = isReportContext(context) ? "reportOpenCalcError" : "brokerOpenCalcError";
    const node = $(id);
    if (!node) return;
    node.textContent = "";
    node.classList.add("hidden");
  }
  function uidOrThrow(uid) {
    const value = String(uid || activeUid || window.__tradeBookActiveUid || "").trim();
    if (!value) throw new Error("Sign in to your TradeBook account before opening this spreadsheet.");
    return value;
  }
  function contextOrThrow(context) {
    const value = String(context || "").trim();
    if (!CONTEXTS.includes(value)) throw new Error("This TradeBook spreadsheet section is not available.");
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
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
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
      request.onerror = () => reject(request.error || new Error("Could not open local spreadsheet storage."));
      request.onblocked = () => reject(new Error("Spreadsheet storage is busy in another TradeBook tab. Close the other tab and retry."));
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
      request.onerror = () => reject(request.error || new Error("Could not read saved spreadsheets."));
    });
  }
  function toBytes(value) {
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    if (Array.isArray(value)) return new Uint8Array(value);
    throw new Error("The OpenCalc workbook data is not a valid byte array.");
  }
  function toArrayBuffer(value) {
    const bytes = toBytes(value);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  async function writeRecord(uid, context, bytes) {
    const database = await openDatabase(uid);
    const record = {
      id: context,
      context,
      bytes: toArrayBuffer(bytes),
      fileName: FILE_NAMES[context],
      updatedAt: new Date().toISOString()
    };
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error("Could not save the spreadsheet."));
      tx.onabort = () => reject(tx.error || new Error("Spreadsheet save was cancelled."));
    });
  }
  function clearAccountRecords(uid) {
    return openDatabase(uid).then(database => new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not clear saved spreadsheets."));
      tx.onabort = () => reject(tx.error || new Error("Spreadsheet clearing was cancelled."));
    }));
  }
  function bytesToBase64(value) {
    const bytes = toBytes(value);
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
    }
    return btoa(binary);
  }
  function base64ToBytes(value) {
    const binary = atob(String(value || ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  async function fetchBlankWorkbook() {
    const response = await fetch(BLANK_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`The blank OpenCalc workbook could not be loaded (HTTP ${response.status}).`);
    return new Uint8Array(await response.arrayBuffer());
  }

  async function ensureSdk(context) {
    if (!customElements.get("opencalc-sheet")) {
      if (!importPromise) {
        importPromise = import(MODULE_URL).catch(error => {
          importPromise = null;
          throw new Error("OpenCalc engine assets are missing. Confirm that the GitHub Actions deployment completed and that ./opencalc-sdk/ exists. " + (error?.message || ""));
        });
      }
      await importPromise;
      await customElements.whenDefined("opencalc-sheet");
    }
    const mount = mountFor(context);
    if (!mount) throw new Error("The existing TradeBook sheet area was not found in index.html.");
    if (!sheetElement) {
      sheetElement = document.createElement("opencalc-sheet");
      sheetElement.id = "tradeBookOpenCalcSheet";
      sheetElement.setAttribute("assets-url", "./opencalc-sdk/");
      sheetElement.style.cssText = "display:block;width:100%;height:100%;min-height:460px;";
    }
    if (sheetElement.parentElement !== mount) mount.appendChild(sheetElement);
    await sheetElement.ready;
    await sheetElement.configure({ access: "edit" });
    sheetElement.chrome({ header: false, localePicker: false });
    sheetElement.theme({
      light: { accentColor: "#16865f", selectionColor: "rgba(22,134,95,.18)" },
      dark: { accentColor: "#21b47f", selectionColor: "rgba(33,180,127,.22)" }
    });
    sheetElement.setColorScheme(document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    const commands = await sheetElement.listCommands();
    const hidden = HIDDEN_COMMANDS.filter(command => Array.isArray(commands) && commands.includes(command));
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
      status("Unsaved changes…", changedContext);
      saveTimer = setTimeout(() => {
        if (activeSheetUid !== changedUid || activeContext !== changedContext) return;
        persistActive(changedUid, changedContext).catch(error => {
          console.error("TradeBook OpenCalc autosave failed:", error);
          status("Autosave failed. Use Save to retry.", changedContext);
        });
      }, 900);
    })).catch(error => console.error("OpenCalc change listener could not be attached:", error));
  }
  async function persistActive(uid, context) {
    if (!sheetElement || !uid || !context || activeSheetUid !== uid || activeContext !== context) return null;
    clearTimeout(saveTimer);
    saveTimer = null;
    latestSavePromise = latestSavePromise.catch(() => {}).then(async () => {
      const bytes = await sheetElement.save();
      const record = await writeRecord(uid, context, bytes);
      if (activeSheetUid === uid && activeContext === context) {
        status("Saved on this device · " + new Date(record.updatedAt).toLocaleTimeString(), context);
      }
      return record;
    });
    return latestSavePromise;
  }

  async function open(uid, context) {
    const requestedUid = uidOrThrow(uid);
    const requestedContext = contextOrThrow(context);
    await accountTransition;
    if (openPromise) {
      try { await openPromise; } catch (_) {}
      if (activeSheetUid === requestedUid && activeContext === requestedContext && sheetElement) {
        const existingMount = mountFor(requestedContext);
        if (existingMount && sheetElement.parentElement !== existingMount) existingMount.appendChild(sheetElement);
        return sheetElement;
      }
    }
    if (activeSheetUid === requestedUid && activeContext === requestedContext && sheetElement) {
      const mount = mountFor(requestedContext);
      if (mount && sheetElement.parentElement !== mount) mount.appendChild(sheetElement);
      return sheetElement;
    }
    const task = (async () => {
      clearError(requestedContext);
      status("Loading OpenCalc engine…", requestedContext);
      const sheet = await ensureSdk(requestedContext);
      if (activeSheetUid && activeContext) {
        await persistActive(activeSheetUid, activeContext);
        activeSheetUid = "";
        activeContext = "";
      } else {
        await latestSavePromise.catch(() => {});
      }
      sheet.style.visibility = "hidden";
      if (requestedUid !== uidOrThrow()) throw new Error("Your TradeBook account changed while opening this sheet. Please retry.");
      const saved = await readRecord(requestedUid, requestedContext);
      suppressAutosave = true;
      try {
        if (saved?.bytes) {
          await sheet.open(toArrayBuffer(saved.bytes), saved.fileName || FILE_NAMES[requestedContext]);
        } else {
          await sheet.open(await fetchBlankWorkbook(), FILE_NAMES[requestedContext]);
        }
        activeSheetUid = requestedUid;
        activeContext = requestedContext;
        const savedBytes = await sheet.save();
        await writeRecord(requestedUid, requestedContext, savedBytes);
      } catch (error) {
        activeSheetUid = "";
        activeContext = "";
        throw error;
      } finally {
        suppressAutosave = false;
        sheet.style.visibility = "";
      }
      status(saved ? "Saved workbook loaded. Changes save automatically on this device." : "New spreadsheet ready. Changes save automatically on this device.", requestedContext);
      return sheet;
    })();
    openPromise = task;
    try { return await task; }
    catch (error) {
      showError(error?.message || error, requestedContext);
      status("Spreadsheet could not be opened.", requestedContext);
      throw error;
    } finally {
      if (openPromise === task) openPromise = null;
    }
  }
  function saveNow(uid, context) {
    const targetUid = uidOrThrow(uid || activeSheetUid);
    const targetContext = contextOrThrow(context || activeContext);
    if (!sheetElement || activeSheetUid !== targetUid || activeContext !== targetContext) {
      return Promise.reject(new Error("OpenCalc is not open for this TradeBook sheet yet."));
    }
    return persistActive(targetUid, targetContext);
  }
  async function download() {
    const uid = uidOrThrow(activeSheetUid);
    const context = contextOrThrow(activeContext);
    await saveNow(uid, context);
    const record = await readRecord(uid, context);
    if (!record?.bytes) throw new Error("There is no saved workbook to download yet.");
    const blob = new Blob([toArrayBuffer(record.bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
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
    if (!uid) return { format: "opencalc-workbooks-v1", workbooks: {}, exportedAt: new Date().toISOString() };
    if (sheetElement && activeSheetUid === uid && activeContext) await saveNow(uid, activeContext);
    const records = await readAllRecords(uid);
    const workbooks = {};
    records.forEach(record => {
      const context = record?.context || record?.id;
      if (!record?.bytes || !CONTEXTS.includes(context)) return;
      workbooks[context] = { fileName: FILE_NAMES[context], data: bytesToBase64(record.bytes), updatedAt: record.updatedAt || new Date().toISOString() };
    });
    return { format: "opencalc-workbooks-v1", workbooks, exportedAt: new Date().toISOString() };
  }
  function normalizeBackupPayload(payload) {
    if (payload == null) return {};
    if (payload.format !== "opencalc-workbooks-v1" || !payload.workbooks || typeof payload.workbooks !== "object" || Array.isArray(payload.workbooks)) {
      throw new Error("The backup contains invalid OpenCalc spreadsheet data.");
    }
    const normalized = {};
    Object.entries(payload.workbooks).forEach(([context, record]) => {
      if (!CONTEXTS.includes(context)) throw new Error("The backup contains an unsupported TradeBook spreadsheet section.");
      if (!record || typeof record.data !== "string") throw new Error("An OpenCalc workbook in the backup is invalid.");
      normalized[context] = { bytes: base64ToBytes(record.data), updatedAt: record.updatedAt || new Date().toISOString() };
    });
    return normalized;
  }
  function mergeBackup(localPayload, incomingPayload) {
    const local = normalizeBackupPayload(localPayload);
    const incoming = normalizeBackupPayload(incomingPayload);
    const merged = { ...local, ...incoming };
    const workbooks = {};
    Object.entries(merged).forEach(([context, record]) => {
      workbooks[context] = { fileName: FILE_NAMES[context], data: bytesToBase64(record.bytes), updatedAt: record.updatedAt || new Date().toISOString() };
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
    await clearAccountRecords(uid);
    for (const [context, record] of Object.entries(normalized)) await writeRecord(uid, context, record.bytes);
    if (sheetElement && activeSheetUid === uid && activeContext) {
      const activeRecord = normalized[activeContext];
      suppressAutosave = true;
      try {
        if (activeRecord) await sheetElement.open(toArrayBuffer(activeRecord.bytes), FILE_NAMES[activeContext]);
        else await sheetElement.open(await fetchBlankWorkbook(), FILE_NAMES[activeContext]);
        await writeRecord(uid, activeContext, await sheetElement.save());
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
      request.onerror = () => reject(request.error || new Error("Could not delete local spreadsheet data."));
      request.onblocked = () => reject(new Error("Spreadsheet deletion is blocked by another open TradeBook tab."));
    });
    if (activeUid === targetUid) activeUid = "";
    return true;
  }
  function setUser(uid) {
    const nextUid = String(uid || "").trim();
    const previousUid = activeSheetUid;
    const previousContext = activeContext;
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
        activeUid = nextUid;
        window.__tradeBookActiveUid = nextUid;
      });
    } else {
      activeUid = nextUid;
      window.__tradeBookActiveUid = nextUid;
    }
    return accountTransition;
  }
  function syncTheme(mode) {
    if (!sheetElement) return;
    const selected = mode === "light" || mode === "dark"
      ? mode
      : (document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark");
    sheetElement.setColorScheme(selected);
  }

  function bindActionButtons() {
    document.querySelectorAll("[data-opencalc-action]").forEach(button => {
      if (button.dataset.tbOpenCalcBound === "1") return;
      button.dataset.tbOpenCalcBound = "1";
      button.addEventListener("click", async event => {
        event.preventDefault();
        const action = button.dataset.opencalcAction;
        const previousText = button.textContent;
        button.disabled = true;
        try {
          if (action === "save") {
            button.textContent = "Saving…";
            const record = await saveNow();
            status("Saved on this device · " + new Date(record.updatedAt).toLocaleTimeString());
          } else if (action === "download") {
            button.textContent = "Preparing…";
            await download();
          }
        } catch (error) {
          showError(error?.message || error);
        } finally {
          // A sheet can be changed while the host action is awaiting a save.
          // Never re-enable an old toolbar while a different workbook is loading.
          const section = button.closest("section");
          const isBrokerToolbar = Boolean(section?.querySelector("#brokerOpenCalcMount"));
          const contextMatches = isBrokerToolbar
            ? activeContext === "broker"
            : isReportContext(activeContext);
          button.disabled = !activeSheetUid || !contextMatches || Boolean(openPromise);
          button.textContent = previousText;
        }
      });
    });
  }
  bindActionButtons();
  window.TradeBookOpenCalc = {
    setUser, open, saveNow, download, exportBackup, restoreBackup, mergeBackup,
    deleteAccountData, syncTheme, contexts: CONTEXTS.slice(), getActiveContext: () => activeContext
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && activeSheetUid && activeContext) {
      persistActive(activeSheetUid, activeContext).catch(error => console.warn("OpenCalc background save failed:", error));
    }
  });
})();
