/*
 * TradeBook spreadsheet backup compatibility layer.
 *
 * The visible spreadsheet is now rendered and edited by TradeBook's own
 * table model in app.js. This small layer deliberately does not load the
 * OpenCalc editor, SDK, ribbon, or WASM bundle. It only keeps the previous
 * OpenCalc workbook database readable to old backups and account deletion so
 * switching the editor does not silently erase workbooks created earlier.
 */
(() => {
  "use strict";

  const DB_PREFIX = "TradeBookOpenCalcDB__";
  const STORE_NAME = "workbooks";
  const CONTEXTS = ["broker", ...["intraday", "swing", "longterm"].flatMap(mode => ["daily", "weekly", "monthly", "yearly"].map(period => `reports-${mode}-${period}`))];
  const FILE_NAMES = Object.fromEntries(CONTEXTS.map(context => [context, context === "broker" ? "TradeBook-Broker.xlsx" : `TradeBook-${context}.xlsx`]));
  let activeUid = "";
  const connections = new Map();

  function databaseName(uid) {
    const encoded = Array.from(String(uid || "")).map(char => char.codePointAt(0).toString(16)).join("-");
    return DB_PREFIX + encoded;
  }

  function openDatabase(uid) {
    const name = databaseName(uid);
    const cached = connections.get(name);
    if (cached && cached.db && cached.db.objectStoreNames.contains(STORE_NAME)) return Promise.resolve(cached.db);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { try { db.close(); } catch (_) {} connections.delete(name); };
        connections.set(name, { db });
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the previous spreadsheet backup store."));
      request.onblocked = () => reject(new Error("A previous spreadsheet backup store is blocked by another TradeBook tab."));
    });
  }

  function requireUid(uid) {
    const value = String(uid || activeUid || window.__tradeBookActiveUid || "").trim();
    if (!value) throw new Error("Sign in to your TradeBook account before accessing spreadsheet backups.");
    return value;
  }

  async function readAll(uid) {
    const db = await openDatabase(uid);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
      request.onerror = () => reject(request.error || new Error("Could not read the previous spreadsheet backups."));
    });
  }

  function toBytes(value) {
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    if (Array.isArray(value)) return new Uint8Array(value);
    throw new Error("The spreadsheet backup bytes are invalid.");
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
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function normalizePayload(payload) {
    if (payload == null) return {};
    if (payload.format !== "opencalc-workbooks-v1" || !payload.workbooks || typeof payload.workbooks !== "object" || Array.isArray(payload.workbooks)) {
      throw new Error("The backup contains invalid legacy spreadsheet workbook data.");
    }
    const normalized = {};
    Object.entries(payload.workbooks).forEach(([context, record]) => {
      if (!CONTEXTS.includes(context)) throw new Error("The backup contains an unsupported legacy spreadsheet section.");
      if (!record || typeof record.data !== "string") throw new Error("A legacy spreadsheet workbook in the backup is invalid.");
      normalized[context] = { bytes: base64ToBytes(record.data), updatedAt: record.updatedAt || new Date().toISOString() };
    });
    return normalized;
  }

  async function exportBackup() {
    const uid = activeUid || window.__tradeBookActiveUid || "";
    if (!uid) return { format: "opencalc-workbooks-v1", workbooks: {}, exportedAt: new Date().toISOString() };
    const records = await readAll(uid);
    const workbooks = {};
    records.forEach(record => {
      const context = record && (record.context || record.id);
      if (!record || !record.bytes || !CONTEXTS.includes(context)) return;
      workbooks[context] = {
        fileName: FILE_NAMES[context],
        data: bytesToBase64(record.bytes),
        updatedAt: record.updatedAt || new Date().toISOString()
      };
    });
    return { format: "opencalc-workbooks-v1", workbooks, exportedAt: new Date().toISOString() };
  }

  function mergeBackup(localPayload, incomingPayload) {
    const local = normalizePayload(localPayload);
    const incoming = normalizePayload(incomingPayload);
    const merged = { ...local, ...incoming };
    const workbooks = {};
    Object.entries(merged).forEach(([context, record]) => {
      workbooks[context] = { fileName: FILE_NAMES[context], data: bytesToBase64(record.bytes), updatedAt: record.updatedAt || new Date().toISOString() };
    });
    return { format: "opencalc-workbooks-v1", workbooks, exportedAt: new Date().toISOString() };
  }

  async function restoreBackup(payload) {
    if (payload == null) return true;
    const uid = requireUid();
    const normalized = normalizePayload(payload);
    const db = await openDatabase(uid);
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      Object.entries(normalized).forEach(([context, record]) => {
        store.put({ id: context, context, bytes: record.bytes.buffer.slice(record.bytes.byteOffset, record.bytes.byteOffset + record.bytes.byteLength), fileName: FILE_NAMES[context], updatedAt: record.updatedAt });
      });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not restore the previous spreadsheet backup data."));
      tx.onabort = () => reject(tx.error || new Error("Legacy spreadsheet backup restore was cancelled."));
    });
    return true;
  }

  async function deleteAccountData(uid) {
    const target = String(uid || "").trim();
    if (!target) return false;
    const name = databaseName(target);
    const cached = connections.get(name);
    if (cached && cached.db) { try { cached.db.close(); } catch (_) {} }
    connections.delete(name);
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error || new Error("Could not delete the previous spreadsheet backup database."));
      request.onblocked = () => reject(new Error("Legacy spreadsheet database deletion is blocked by another open TradeBook tab."));
    });
    if (activeUid === target) activeUid = "";
    return true;
  }

  window.TradeBookOpenCalc = {
    setUser(uid) { activeUid = String(uid || "").trim(); window.__tradeBookActiveUid = activeUid; return Promise.resolve(); },
    syncTheme() {},
    exportBackup,
    restoreBackup,
    mergeBackup,
    deleteAccountData,
    getActiveContext() { return null; }
  };
})();
