"use strict";

/* ==========================================
   TRADELEDGER - COMPLETE REPLACEMENT
   V55 - Account creation email verification + signup UI
   Existing IndexedDB data preserved
========================================== */

const $ = id => document.getElementById(id);

// Canonical trading-type icons. Reuse these SVGs in every dynamic selector so
// Edit Dashboard, Custom Report Builder and the Home page stay visually aligned.
const TRADEBOOK_MODE_ICON_SVGS = Object.freeze({
  intraday: '<svg class="trade-mode-inline-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="3.5" width="19" height="15" rx="2"/><path d="M12 18.5v3M8.5 21.5h7M7 6.8v8M12 5.5v9.5M17 7.5v7.5"/><rect x="5.9" y="9.5" width="2.2" height="3.5" rx=".3" fill="currentColor" stroke="none"/><rect x="10.9" y="7.7" width="2.2" height="4.5" rx=".3" fill="currentColor" stroke="none"/><rect x="15.9" y="10" width="2.2" height="3.5" rx=".3" fill="currentColor" stroke="none"/></svg>',
  swing: '<svg class="trade-mode-inline-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 17 9 11.5l3.5 3.5 8-9"/><path d="M15.5 6h5v5"/></svg>',
  longterm: '<svg class="trade-mode-inline-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16"/><rect x="5.5" y="12" width="3" height="7" rx=".7"/><rect x="10.5" y="6" width="3" height="13" rx=".7"/><rect x="15.5" y="9" width="3" height="10" rx=".7"/></svg>'
});
function tradeBookModeIconSvg(mode) {
  return TRADEBOOK_MODE_ICON_SVGS[mode] || TRADEBOOK_MODE_ICON_SVGS.intraday;
}

const TRADEBOOK_THEME_STORAGE_KEY = "TradeBookThemePreference";
function getTradeBookThemePreference() {
  try { return localStorage.getItem(TRADEBOOK_THEME_STORAGE_KEY) === "light" ? "light" : "dark"; }
  catch (_) { return "dark"; }
}
function applyTradeBookTheme(theme, persist = true) {
  const selectedTheme = theme === "light" ? "light" : "dark";
  const root = document.documentElement;
  root.dataset.theme = selectedTheme;
  root.style.colorScheme = selectedTheme;
  if (document.body) document.body.dataset.theme = selectedTheme;
  if (persist) {
    try { localStorage.setItem(TRADEBOOK_THEME_STORAGE_KEY, selectedTheme); }
    catch (error) { console.warn("TradeBook could not save the theme preference.", error); }
  }
  const switchButton = $("darkThemeToggle");
  if (switchButton) switchButton.setAttribute("aria-checked", selectedTheme === "dark" ? "true" : "false");
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute("content", selectedTheme === "dark" ? "#0b1220" : "#f4f7fb");
  window.TradeBookOpenCalc?.syncTheme?.(selectedTheme);
  // Spreadsheet defaults follow the theme; user-formatted cells remain untouched.
  if (typeof SPREADSHEET_DEFAULT_STYLE !== "undefined") {
    SPREADSHEET_DEFAULT_STYLE.color = selectedTheme === "dark" ? "#edf3fc" : "#172337";
    SPREADSHEET_DEFAULT_STYLE.background = selectedTheme === "dark" ? "#111c2e" : "#ffffff";
    // Re-map only saved default spreadsheet colours. Explicit cell/column
    // formatting is kept as the user chose it, regardless of app theme.
    try {
      if (typeof reportSettings !== "undefined" && reportSettings) {
        Object.values(reportSettings).forEach(config => syncThemeSpreadsheetDefaultColors(config?.defaultStyle));
      }
      if (typeof brokerData !== "undefined" && brokerData) {
        syncThemeSpreadsheetDefaultColors(brokerData.defaultStyle);
      }
      if (document.querySelector("#reportTableContainer .report-table")) {
        renderReportTable();
        if (typeof syncReportToolbarToSelection === "function") syncReportToolbarToSelection();
      }
      if (document.querySelector("#brokerTableContainer .broker-sheet")) {
        renderBrokerSheet();
        if (typeof syncBrokerToolbarToSelection === "function") syncBrokerToolbarToSelection();
      }
    } catch (error) {
      console.warn("TradeBook could not refresh spreadsheet theme defaults.", error);
    }
  }
  return selectedTheme;
}
function initializeTradeBookTheme() {
  applyTradeBookTheme(getTradeBookThemePreference(), false);
}

/* ==========================================
   TRADE BOOK GLOBAL LOADING CONTROLLER
   Show the initial splash before the app UI and keep it visible until account
   initialization and first-page rendering complete. Later actions retain the
   250ms grace period so very short operations do not flash the overlay.
========================================== */
window.TradeBookLoading = (() => {
  const overlay = document.getElementById("tradebookLoadingScreen");
  if (!overlay) return { begin(){}, finishInitial(){}, isVisible(){ return false; } };

  const SHOW_AFTER_MS = 250;
  const MIN_VISIBLE_MS = 280;
  const RECENT_ACTION_WINDOW_MS = 3000;
  let initialPending = true;
  let activeAsyncOperations = 0;
  let recentActionUntil = 0;
  // The initial splash is already visible in index.html before app.js loads.
  // Track that visible state here so finishInitial() can remove it correctly.
  let shownAt = Date.now();
  let showTimer = null;
  let hideTimer = null;
  let displayed = true;
  // The Backup workspace has its own inline status/progress UI. Keep all of
  // its async work outside the generic full-screen loading controller.
  let backupWorkspaceAsyncDepth = 0;

  function isAppHealthWorkspaceVisible() {
    const workspace = document.getElementById("appHealthMonitorWorkspace");
    return Boolean(workspace && !workspace.classList.contains("hidden"));
  }

  function isAppHealthWorkspaceEvent(event) {
    const target = event?.target instanceof Element ? event.target : null;
    return Boolean(target && target.closest("#appHealthMonitorWorkspace, [data-health-monitor-open]"));
  }

  function isBackupWorkspaceVisible() {
    const workspace = document.getElementById("backupWorkspace");
    return Boolean(workspace && !workspace.classList.contains("hidden"));
  }

  function isBackupWorkspaceEvent(event) {
    const target = event?.target instanceof Element ? event.target : null;
    return Boolean(target && target.closest(
      '#backupWorkspace, [data-home-mode="backup"], [data-mode="backup"]'
    ));
  }

  function show() {
    if (displayed) return;
    displayed = true;
    shownAt = Date.now();
    overlay.classList.remove("is-hidden");
    overlay.classList.add("is-visible");
    overlay.setAttribute("aria-hidden", "false");
  }

  function hide() {
    if (!displayed) return;
    displayed = false;
    overlay.classList.remove("is-visible");
    overlay.classList.add("is-hidden");
    overlay.setAttribute("aria-hidden", "true");
  }

  function cancelShowTimer() {
    if (showTimer) clearTimeout(showTimer);
    showTimer = null;
  }

  function scheduleShow() {
    if (displayed || showTimer) return;
    showTimer = setTimeout(() => {
      showTimer = null;
      if (!isBackupWorkspaceVisible() && !isAppHealthWorkspaceVisible() && (initialPending || activeAsyncOperations > 0)) show();
    }, SHOW_AFTER_MS);
  }

  function scheduleHide() {
    if (initialPending || activeAsyncOperations > 0) return;
    cancelShowTimer();
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    if (!displayed) return;
    const remaining = Math.max(0, MIN_VISIBLE_MS - (Date.now() - shownAt));
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (initialPending || activeAsyncOperations > 0) return;
      hide();
    }, remaining);
  }

  // Called at the beginning of a user-initiated action or page transition.
  // After initial startup, it starts a 250ms grace period before showing the overlay.
  function begin() {
    // Startup navigation is covered by the initial splash. The Backup page
    // has its own progress/status messages, so it never uses the full-screen
    // action loader while entering or working inside that page.
    if (initialPending || backupWorkspaceAsyncDepth > 0 || isBackupWorkspaceVisible() || isAppHealthWorkspaceVisible()) return;
    recentActionUntil = Math.max(recentActionUntil, Date.now() + RECENT_ACTION_WINDOW_MS);
    scheduleShow();
  }

  function finishInitial() {
    if (!initialPending) return;
    initialPending = false;
    scheduleHide();
  }

  function suppressForBackupPage() {
    if (initialPending || !isBackupWorkspaceVisible()) return;
    cancelShowTimer();
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    recentActionUntil = 0;
    // Any generic operations that began just before entering this page must
    // not keep a full-screen overlay above the Backup page's own progress UI.
    activeAsyncOperations = 0;
    hide();
  }

  function beginAsyncOperation() {
    const shouldTrack = backupWorkspaceAsyncDepth === 0 && !isBackupWorkspaceVisible() && !isAppHealthWorkspaceVisible() &&
      (initialPending || Date.now() <= recentActionUntil);
    if (!shouldTrack) return null;
    activeAsyncOperations += 1;
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = null;
    scheduleShow();
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      activeAsyncOperations = Math.max(0, activeAsyncOperations - 1);
      scheduleHide();
    };
  }

  const trackedEventTypes = new Set(["click", "submit", "change"]);
  const nativeAddEventListener = EventTarget.prototype.addEventListener;
  const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
  const eventListenerWrappers = new WeakMap();

  function getEventListenerWrapper(target, type, listener, options, create) {
    if (!listener || !trackedEventTypes.has(type)) return listener;
    const capture = typeof options === "boolean" ? options : Boolean(options && options.capture);
    let targetMap = eventListenerWrappers.get(target);
    if (!targetMap && create) {
      targetMap = new WeakMap();
      eventListenerWrappers.set(target, targetMap);
    }
    if (!targetMap) return listener;
    let listenerMap = targetMap.get(listener);
    if (!listenerMap && create) {
      listenerMap = new Map();
      targetMap.set(listener, listenerMap);
    }
    if (!listenerMap) return listener;
    const key = `${type}:${capture ? 1 : 0}`;
    if (listenerMap.has(key)) return listenerMap.get(key);
    if (!create) return listener;

    const observeResult = result => {
      if (!result || typeof result.then !== "function") return;
      const finish = beginAsyncOperation();
      if (finish) Promise.resolve(result).then(finish, finish);
    };
    const invokeListener = (callback, receiver, event) => {
      const suppressBackupLoading = isBackupWorkspaceEvent(event);
      if (suppressBackupLoading) backupWorkspaceAsyncDepth += 1;
      const releaseBackupSuppression = () => {
        if (suppressBackupLoading) {
          backupWorkspaceAsyncDepth = Math.max(0, backupWorkspaceAsyncDepth - 1);
        }
      };

      let result;
      try {
        result = callback.call(receiver, event);
      } catch (error) {
        releaseBackupSuppression();
        throw error;
      }

      // Keep suppression active until the complete async click/change handler
      // settles, including fetches and IndexedDB work performed after awaits.
      if (suppressBackupLoading) {
        if (result && typeof result.then === "function") {
          Promise.resolve(result).then(releaseBackupSuppression, releaseBackupSuppression);
        } else {
          releaseBackupSuppression();
        }
      }
      observeResult(result);
      return result;
    };
    let wrapper;
    if (typeof listener === "function") {
      wrapper = function(event) {
        return invokeListener(listener, this, event);
      };
    } else if (listener && typeof listener.handleEvent === "function") {
      wrapper = {
        handleEvent(event) {
          return invokeListener(listener.handleEvent, listener, event);
        }
      };
    } else {
      return listener;
    }
    listenerMap.set(key, wrapper);
    return wrapper;
  }

  EventTarget.prototype.addEventListener = function(type, listener, options) {
    const wrapped = getEventListenerWrapper(this, type, listener, options, true);
    return nativeAddEventListener.call(this, type, wrapped, options);
  };
  EventTarget.prototype.removeEventListener = function(type, listener, options) {
    const wrapped = getEventListenerWrapper(this, type, listener, options, false);
    return nativeRemoveEventListener.call(this, type, wrapped, options);
  };

  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest("#tradebookLoadingScreen")) return;

    // The entire Backup workspace (including Connect, Backup, Refresh and
    // Restore) uses local status/progress UI rather than the full-screen loader.
    // Also skip the Home/Navigation button that opens the Backup workspace.
    if (isBackupWorkspaceEvent(event) || isBackupWorkspaceVisible()) return;

    if (target.closest('input[type="file"],input[type="color"]')) return;
    const editable = target.closest(
      'input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="color"]), textarea, select, [contenteditable="true"]'
    );
    if (editable) return;
    const label = target.closest("label");
    if (label && label.querySelector("input,select,textarea")) return;
    begin();
  }, true);

  document.addEventListener("change", event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.matches('select,input[type="checkbox"],input[type="radio"],input[type="file"],input[type="color"],input[type="date"],input[type="month"],input[type="datetime-local"],input[type="range"]')) begin();
  }, true);
  document.addEventListener("submit", begin, true);
  window.addEventListener("popstate", begin);
  window.addEventListener("hashchange", begin);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") begin();
  }, true);

  if (typeof window.fetch === "function" && !window.__tradeBookLoadingFetchWrapped) {
    const originalFetch = window.fetch.bind(window);
    window.fetch = function(...args) {
      const finish = beginAsyncOperation();
      let request;
      try { request = originalFetch(...args); }
      catch (error) { if (finish) finish(); throw error; }
      if (!finish) return request;
      return request.then(
        response => { finish(); return response; },
        error => { finish(); throw error; }
      );
    };
    window.__tradeBookLoadingFetchWrapped = true;
  }

  if (window.XMLHttpRequest && !XMLHttpRequest.prototype.__tradeBookLoadingWrapped) {
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(...args) {
      const finish = beginAsyncOperation();
      if (finish) this.addEventListener("loadend", finish, { once: true });
      try { return originalSend.apply(this, args); }
      catch (error) { if (finish) finish(); throw error; }
    };
    XMLHttpRequest.prototype.__tradeBookLoadingWrapped = true;
  }

  if (window.IDBDatabase && !IDBDatabase.prototype.__tradeBookLoadingWrapped) {
    const originalTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(...args) {
      const transaction = originalTransaction.apply(this, args);
      const finish = beginAsyncOperation();
      if (finish) {
        transaction.addEventListener("complete", finish, { once: true });
        transaction.addEventListener("abort", finish, { once: true });
        transaction.addEventListener("error", finish, { once: true });
      }
      return transaction;
    };
    IDBDatabase.prototype.__tradeBookLoadingWrapped = true;
  }

  // Initial navigation uses the same 250ms threshold as later actions.
  scheduleShow();

  return {
    begin,
    finishInitial,
    suppressForBackupPage,
    isVisible() { return displayed; }
  };
})();

// Global state for PWA installation and the three-step account deletion flow.
// The file runs in strict mode, so these must be explicitly declared.
let deferredInstallPrompt = window.__tradeBookBeforeInstallPrompt || null;
let deleteAccountOtpEmail = "";
let deleteAccountOtpExpiresAt = 0;
let deleteAccountOtpTimer = null;

const TRADEBOOK_PENDING_SIGNUP_KEY = "TradeBookPendingSignupVerificationEmail";
const TRADEBOOK_VERIFY_RESEND_UNTIL_KEY = "TradeBookSignupVerifyResendUntil";
let signupVerificationEmail = "";
let signupVerificationTimer = null;
let signupVerificationResendUntil = 0;

function getPendingSignupEmail(){
  try { return (localStorage.getItem(TRADEBOOK_PENDING_SIGNUP_KEY) || "").trim().toLowerCase(); }
  catch(e){ return ""; }
}
function setPendingSignupEmail(email){
  try { localStorage.setItem(TRADEBOOK_PENDING_SIGNUP_KEY, String(email || "").trim().toLowerCase()); }
  catch(e){ console.warn("Could not persist pending email verification state.",e); }
}
function clearPendingSignupEmail(){
  try {
    localStorage.removeItem(TRADEBOOK_PENDING_SIGNUP_KEY);
    localStorage.removeItem(TRADEBOOK_VERIFY_RESEND_UNTIL_KEY);
  } catch(e){ console.warn("Could not clear pending email verification state.",e); }
  signupVerificationEmail = "";
  signupVerificationResendUntil = 0;
  if(signupVerificationTimer){ clearInterval(signupVerificationTimer); signupVerificationTimer = null; }
}
function setSignupVerificationStatus(message, isError=false){
  const status=$("authOtpStatus"), error=$("authOtpError");
  if(status) status.textContent=isError ? "" : (message || "");
  if(error) error.textContent=isError ? (message || "") : "";
}
function showSignupVerificationView(email, message=""){
  signupVerificationEmail=(email || auth?.currentUser?.email || getPendingSignupEmail() || "").trim().toLowerCase();
  if(signupVerificationEmail) setPendingSignupEmail(signupVerificationEmail);
  const address=$("authOtpEmailAddress");
  if(address) address.textContent=signupVerificationEmail || "your email address";
  showAuthView("authOtpView");
  setSignupVerificationStatus(message);
  startSignupVerificationCooldown();
}
function startSignupVerificationCooldown(until){
  if(signupVerificationTimer){ clearInterval(signupVerificationTimer); signupVerificationTimer=null; }
  if(typeof until === "number" && Number.isFinite(until)) signupVerificationResendUntil=until;
  else {
    try {
      const stored=Number(localStorage.getItem(TRADEBOOK_VERIFY_RESEND_UNTIL_KEY) || 0);
      signupVerificationResendUntil=stored > Date.now() ? stored : 0;
    } catch(e){ signupVerificationResendUntil=0; }
  }
  const button=$("authOtpResendBtn"), timer=$("authOtpResendTimer");
  const tick=()=>{
    const remaining=Math.max(0,signupVerificationResendUntil-Date.now());
    if(button){
      button.disabled=remaining>0;
      button.textContent=remaining>0 ? "Resend Verification Email" : "Resend Verification Email";
    }
    if(timer){
      timer.textContent=remaining>0
        ? `Resend available in ${String(Math.floor(remaining/60000)).padStart(2,"0")}:${String(Math.floor((remaining%60000)/1000)).padStart(2,"0")}`
        : "";
    }
    if(remaining<=0 && signupVerificationTimer){
      clearInterval(signupVerificationTimer);
      signupVerificationTimer=null;
      try { localStorage.removeItem(TRADEBOOK_VERIFY_RESEND_UNTIL_KEY); } catch(e){}
    }
  };
  tick();
  if(signupVerificationResendUntil>Date.now()) signupVerificationTimer=setInterval(tick,1000);
}
function setSignupVerificationCooldown(seconds=60){
  signupVerificationResendUntil=Date.now()+seconds*1000;
  try { localStorage.setItem(TRADEBOOK_VERIFY_RESEND_UNTIL_KEY,String(signupVerificationResendUntil)); } catch(e){}
  startSignupVerificationCooldown(signupVerificationResendUntil);
}
async function sendSignupVerificationEmail(){
  const user=auth?.currentUser;
  if(!user) throw new Error("Your sign-up session has expired. Please create your account again.");
  await user.reload();
  const fresh=auth.currentUser || user;
  if(fresh.emailVerified){
    clearPendingSignupEmail();
    setSignupVerificationStatus("Your email is already verified. Tap “I Verified My Email” to continue.");
    return true;
  }
  await sendFirebaseVerificationEmail(fresh);
  setSignupVerificationCooldown(60);
  setSignupVerificationStatus(`A verification link has been sent to ${fresh.email || signupVerificationEmail}. Open your email and follow the link.`);
  return true;
}

// Capture the browser event as soon as this script loads. The previous code
// waited until login and IndexedDB initialization, which could miss it.
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  window.__tradeBookBeforeInstallPrompt = event;
  updateInstallButton();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  window.__tradeBookBeforeInstallPrompt = null;
  updateInstallButton();
  showToast("TradeBook installed successfully.");
});

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Spreadsheet insert icons are inline SVG. Keep them local to the renderer so
// a stale/missing global icon variable can never stop the database from loading.
function sheetInlineIcon(type) {
  if (type === "row") {
    return `<svg class="sheet-inline-icon" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="#f2edf2" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><rect x="12" y="10" width="40" height="34" rx="2"/><path d="M12 27h40M32 45v9M25 54h14"/><path d="M32 39v12M26 45l6 6 6-6"/></g></svg>`;
  }
  return `<svg class="sheet-inline-icon" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="#f2edf2" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><rect x="10" y="12" width="34" height="40" rx="2"/><path d="M27 12v40M45 32h9M54 25v14"/><path d="M39 32h12M45 26l6 6-6 6"/></g></svg>`;
}

// TradeLedger stable build: existing IndexedDB data preserved.
const TRADELEDGER_BUILD = "20261210-custom-report-builder-v1";

const DB_NAME = "TradeLedgerDB";
const LEGACY_DATA_OWNER_KEY = "TradeBookLegacyDataOwnerUID";
let activeDatabaseName = DB_NAME;
let activeStorageUid = null;
let legacyDataOwnerUid = null;

function encodeUidForDatabase(uid) {
  return Array.from(String(uid || ""))
    .map(char => char.codePointAt(0).toString(16))
    .join("-");
}

function setAccountDataContext(uid) {
  if (!uid) throw new Error("A signed-in account is required to open trading data.");
  let owner = "";
  try {
    owner = localStorage.getItem(LEGACY_DATA_OWNER_KEY) || "";
    if (!owner) {
      // Preserve the existing TradeLedgerDB for the first account that signs
      // in after the isolation update. All other accounts receive separate DBs.
      localStorage.setItem(LEGACY_DATA_OWNER_KEY, uid);
      owner = uid;
    }
  } catch (error) {
    console.warn("Could not read the legacy data owner. A separate account database will be used.", error);
    owner = "__unavailable__";
  }
  legacyDataOwnerUid = owner;
  activeStorageUid = uid;
  activeDatabaseName = owner === uid
    ? DB_NAME
    : `${DB_NAME}__${encodeUidForDatabase(uid)}`;
  window.__tradeBookActiveUid = uid;
  window.TradeBookOpenCalc?.setUser(uid).catch(error => {
    console.warn("OpenCalc account context initialization failed:", error);
  });
}

function accountStorageKey(key) {
  return activeStorageUid ? `TradeBookAccount:${activeStorageUid}:${key}` : key;
}

function getAccountStorageValue(key) {
  const scopedKey = accountStorageKey(key);
  let value = localStorage.getItem(scopedKey);
  if (value === null && activeStorageUid && activeStorageUid === legacyDataOwnerUid) {
    value = localStorage.getItem(key);
    if (value !== null) localStorage.setItem(scopedKey, value);
  }
  return value;
}
const SETTINGS_KEY = "TradeLedgerColumnSettings";
const MODE_SETTINGS_KEY = "TradeLedgerModeFieldSettings";
const DRIVE_CONNECTION_KEY = "TradeLedgerDriveConnection";
const REPORTS_KEY = "TradeLedgerReports";
const REPORT_SETTINGS_KEY = "TradeLedgerReportSettings";
const BROKER_DATA_KEY = "TradeLedgerBrokerTransactions";
const NOTE_TEMPLATES_KEY = "TradeBookTradeNotesTemplates";
const CORPORATE_ACTIONS_STORE = "corporateActions";
const TRADE_ACTIVITIES_STORE = "tradeActivities";
const TRADE_HISTORY_STORE = "tradeHistory";

// Google Drive OAuth is handled by the authenticated Cloudflare Worker.
// Keep the OAuth client secret and refresh-token encryption key off the client.
const DRIVE_WORKER_URL = "https://tradebook-drive.tradebook2009.workers.dev";
const DRIVE_BACKUP_MAX_BYTES = 40 * 1024 * 1024;
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
let gmailTokenClient = null;
let gmailAccessToken = null;
let forgotOtpExpiresAt = 0;
let forgotOtpTimerHandle = null;

let db = null;
let trades = [];
let fields = [];
let corporateActions = [];
let tradeActivities = [];
let tradeHistory = [];
let noteTemplates = [];
let selectedNoteTemplateId = "";
let selectedNoteTemplateAnswers = {};
let selectedNoteTemplateSnapshot = null;
let noteTemplateEditorDraft = null;
let noteTemplateModalPage = "chooser";
let noteTemplatePreviewId = "";
let noteTemplateCatalogTab = "builtin";
let noteTemplateAnswerError = "";
let tradeHistoryUiState = {tab:"all",page:"list",selectedId:null,search:""};
let tradingActivityUiState = {mode:null,screen:"list",view:"all",listFilter:"all",tradeId:null,formType:"buy",editId:null};
let tradeActivityDetailTradeId = null;
let corporateActionPageState = {mode:null,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type"};
let currentMode = "intraday";
let currentSection = "dashboardSection";
let advancedFilterState = {
  originMode: null,
  originSectionId: "tradeJournalSection",
  criteria: null
};
let editingTradeId = null;
let currentAttachments = [];
let dataQualityEditMode = false;
let dataQualityReturnCategory = null;
let dataQualityCurrentCategory = null;
let dataQualityIssues = {errors:[],warnings:[],duplicates:[],missing:[]};
let dataQualityLastCheckedAt = null;
let dataQualityScanState = "idle";
let dataQualityScanRunToken = 0;

let currentReportPeriod = "daily";
let selectedReportCell = null;
let selectedReportColumn = null;
let selectedReportRange = null;
let reportData = {};
let reportSettings = {};
let brokerData = {headings:["Date","Amount Paid","Amount Received"],rows:[],widths:[120,150,170],rowHeights:{},cells:{},columnStyles:{},defaultStyle:{}};
let selectedBrokerCell = null;
let selectedBrokerColumn = null;
let selectedBrokerRange = null;
// A completed drag across column headers also produces a browser click on
// the pointer-capture header. Suppress only that synthetic follow-up click so
// it cannot collapse the multi-column selection immediately.
const sheetColumnDragClickState = {
  report: { header: null, timer: null },
  broker: { header: null, timer: null }
};

let graphMode = "intraday";
let graphType = "bar";
let graphPeriod = "month";
let graphRange = "";

const CALENDAR_MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
let calendarViewMode = "month";
let calendarSelectedMonth = new Date().getMonth() + 1;
let calendarSelectedYear = new Date().getFullYear();
let calendarSelectedDay = "";
let calendarSelectedYearMonth = new Date().getMonth() + 1;
let calendarInitialized = false;

let driveBackupFileId = null;
let driveBackupFiles = [];
let driveRequestInProgress = false;

let periodCompareView = "monthly";
let periodCompareTab = "summary";
let periodCompareSelection = {
  monthly: {periodA:"",periodB:""},
  yearly: {periodA:"",periodB:""}
};

let eventsInitialized = false;
let databaseReady = false;
let databaseReadyPromise = null;
let tradeLedgerBooted = false;


const STANDARD_FIELDS = [
  {key:"date",label:"Date",section:"basic",type:"date"},
  {key:"exitDate",label:"Exit Date",section:"basic",type:"date"},
  {key:"voucherNumber",label:"Voucher Number",section:"basic",type:"text"},
  {key:"stockName",label:"Stock Name",section:"basic",type:"text"},
  {key:"capital",label:"Capital",section:"basic",type:"number"},
  {key:"leverage",label:"Leverage",section:"basic",type:"number"},
  {key:"strategy",label:"Strategy",section:"basic",type:"text"},
  {key:"riskReward",label:"Risk / Reward",section:"basic",type:"text"},
  {key:"tradeResult",label:"Trade Result",section:"basic",type:"text"},
  {key:"buyQty",label:"Buy Quantity",section:"buy",type:"number"},
  {key:"buyPrice",label:"Buy Price",section:"buy",type:"number"},
  {key:"buyStockValue",label:"Buy Stock Value",section:"buy",type:"number"},
  {key:"buyCharge",label:"Buy Charges",section:"buy",type:"number"},
  {key:"extraBuyCharge",label:"Extra Buy Charges",section:"buy",type:"number"},
  {key:"totalBuyCharges",label:"Total Buy Charges",section:"buy",type:"number"},
  {key:"totalBuyValue",label:"Total Buy Value",section:"buy",type:"number"},
  {key:"sellQty",label:"Sell Quantity",section:"sell",type:"number"},
  {key:"sellPrice",label:"Sell Price",section:"sell",type:"number"},
  {key:"sellStockValue",label:"Sell Stock Value",section:"sell",type:"number"},
  {key:"sellCharge",label:"Sell Charges",section:"sell",type:"number"},
  {key:"extraSellCharge",label:"Extra Sell Charges",section:"sell",type:"number"},
  {key:"totalSellCharges",label:"Total Sell Charges",section:"sell",type:"number"},
  {key:"totalSellValue",label:"Total Sell Value",section:"sell",type:"number"},
  {key:"priceMovement",label:"Price Movement",section:"pl",type:"number"},
  {key:"grossPL",label:"Gross Profit / Loss",section:"pl",type:"number"},
  {key:"totalCharges",label:"Total Charges",section:"pl",type:"number"},
  {key:"netPL",label:"Net Profit / Loss",section:"pl",type:"number"},
  {key:"notes",label:"Notes",section:"attachments",type:"textarea"}
];

const BUILTIN_NOTE_TEMPLATES = [
  {id:"builtin:breakout",name:"Breakout Trade",description:"Support / Resistance breakout based trade",modes:["intraday","swing","longterm"],questions:[
    {id:"breakout-level",label:"Did price break the key resistance / support?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"breakout-volume",label:"Was volume higher at the breakout?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"breakout-trend",label:"Was the overall trend in your favour?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"breakout-rr",label:"Was the Risk-to-Reward ratio acceptable?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"breakout-confirm",label:"Was the breakout confirmed (candle close / retest)?",type:"choice",options:["Yes","No","Not sure"]}
  ]},
  {id:"builtin:reversal",name:"Reversal Trade",description:"Trend reversal based trade",modes:["intraday","swing","longterm"],questions:[
    {id:"reversal-signal",label:"Was there a clear reversal signal?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"reversal-zone",label:"Was the reversal at a key support / resistance zone?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"reversal-volume",label:"Did volume support the reversal?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"reversal-stop",label:"Was the stop loss placed logically?",type:"choice",options:["Yes","No","Not sure"]}
  ]},
  {id:"builtin:trend",name:"Trend Following",description:"In-trend continuation trade",modes:["intraday","swing","longterm"],questions:[
    {id:"trend-identified",label:"Was the overall trend clearly identified?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"trend-entry",label:"Did you enter on a pullback / continuation?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"trend-timeframe",label:"Did the higher timeframe confirm the trend?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"trend-risk",label:"Was the Risk-to-Reward ratio planned?",type:"choice",options:["Yes","No","Not sure"]}
  ]},
  {id:"builtin:news",name:"News-based Trade",description:"Trade based on news or market events",modes:["intraday","swing","longterm"],questions:[
    {id:"news-event",label:"What was the news / event?",type:"text",options:[]},
    {id:"news-impact",label:"Was the news impact positive, negative or neutral?",type:"single",options:["Positive","Negative","Neutral"]},
    {id:"news-reaction",label:"Did the price react as expected?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"news-risk",label:"Was risk managed properly?",type:"choice",options:["Yes","No","Not sure"]}
  ]},
  {id:"builtin:failed",name:"Failed Trade Review",description:"Analyse the reason for loss",modes:["intraday","swing","longterm"],questions:[
    {id:"failed-reason",label:"What was the main reason for the loss?",type:"single",options:["Poor entry","No stop loss","Market reversal","News impact","Overtrading","Other"]},
    {id:"failed-entry",label:"Was the entry valid as per your setup?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"failed-plan",label:"Did you follow your trading plan?",type:"choice",options:["Yes","No","Not sure"]},
    {id:"failed-improve",label:"What can be improved in the next trade?",type:"paragraph",options:[]}
  ]}
];

const NOTE_TEMPLATE_QUESTION_TYPES = [
  {value:"choice",label:"Multiple Choice (Yes / No / Not sure)"},
  {value:"single",label:"Single Choice (Dropdown)"},
  {value:"multi",label:"Multiple Select (Checkboxes)"},
  {value:"text",label:"Text (Short Answer)"},
  {value:"paragraph",label:"Paragraph (Long Answer)"},
  {value:"number",label:"Number"},
  {value:"date",label:"Date"}
];

const REPORT_HEADINGS = {
  daily:["Voucher Number","Date","Gross Profit","Charges","Net Profit"],
  weekly:["Voucher Number","Weeks","Gross Profit","Charges","Net Profit"],
  monthly:["Voucher Number","Month","Gross Profit","Charges","Net Profit"],
  yearly:["Voucher Number","Year","Gross Profit","Charges","Net Profit"]
};

const SPREADSHEET_DEFAULT_STYLE = {
  color:getTradeBookThemePreference() === "light" ? "#172337" : "#edf3fc",
  background:getTradeBookThemePreference() === "light" ? "#ffffff" : "#111c2e",
  fontSize:14,
  fontFamily:"Arial",
  align:"center",
  vertical:"middle",
  wrap:false
};

function cloneSpreadsheetStyle(style) {
  return {...SPREADSHEET_DEFAULT_STYLE,...(style || {})};
}

function syncThemeSpreadsheetDefaultColors(style) {
  if (!style || typeof style !== "object") return;
  const savedText = String(style.color || "").toLowerCase();
  const savedBackground = String(style.background || "").toLowerCase();
  if (["#edf3fc", "#172337"].includes(savedText)) style.color = SPREADSHEET_DEFAULT_STYLE.color;
  if (["#111c2e", "#ffffff"].includes(savedBackground)) style.background = SPREADSHEET_DEFAULT_STYLE.background;
}

const SECTION_INFO = {
  basic:{container:"basicFieldsContainer",custom:"customBasicFields"},
  buy:{container:"buyFieldsContainer",custom:"customBuyFields"},
  sell:{container:"sellFieldsContainer",custom:"customSellFields"},
  pl:{container:"plFieldsContainer",custom:"customPLFields"},
  attachments:{container:"attachmentFieldsContainer",custom:"customAttachmentFields"}
};

/* ==========================================
   UTILITIES
========================================== */

function safeText(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[char]);
}

function numberValue(value) {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function money(value) {
  return "₹" + numberValue(value).toFixed(2);
}

function makeId() {
  return "TL-" + Date.now().toString(36) +
    "-" + Math.random().toString(36).slice(2,8);
}

function showToast(message) {
  const toast = $("toast");
  if (!toast) {
    console.log(message);
    return;
  }

  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"),2800);
}

function readJSON(key,fallback) {
  try {
    const value = getAccountStorageValue(key);
    return value ? JSON.parse(value) : fallback;
  } catch(error) {
    console.error("JSON read error:",key,error);
    return fallback;
  }
}

function writeJSON(key,value) {
  localStorage.setItem(accountStorageKey(key),JSON.stringify(value));
}

function getFormValue(id) {
  return $(id)?.value ?? "";
}

function localDateInputValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function requireDatabase() {
  if (!db || !databaseReady) throw new Error("Database is not ready.");
}

async function waitForDatabase() {
  if (databaseReady && db) return;
  if (databaseReadyPromise) await databaseReadyPromise;
  requireDatabase();
}

/* ==========================================
   INDEXED DB
   Existing stores are never deleted.
========================================== */

function requestResult(request) {
  return new Promise((resolve,reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(
      request.error || new Error("IndexedDB request failed.")
    );
  });
}

function transactionComplete(transaction) {
  return new Promise((resolve,reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(
      transaction.error || new Error("Database transaction failed.")
    );
    transaction.onabort = () => reject(
      transaction.error || new Error("Database transaction aborted.")
    );
  });
}

function createMissingStores(database) {
  if (!database.objectStoreNames.contains("trades")) {
    database.createObjectStore("trades",{keyPath:"id"});
  }
  if (!database.objectStoreNames.contains("fields")) {
    database.createObjectStore("fields",{keyPath:"id"});
  }
  if (!database.objectStoreNames.contains("reports")) {
    database.createObjectStore("reports",{keyPath:"id"});
  }
  if (!database.objectStoreNames.contains(CORPORATE_ACTIONS_STORE)) {
    database.createObjectStore(CORPORATE_ACTIONS_STORE,{keyPath:"id"});
  }
  if (!database.objectStoreNames.contains(TRADE_ACTIVITIES_STORE)) {
    database.createObjectStore(TRADE_ACTIVITIES_STORE,{keyPath:"id"});
  }
  if (!database.objectStoreNames.contains(TRADE_HISTORY_STORE)) {
    database.createObjectStore(TRADE_HISTORY_STORE,{keyPath:"id"});
  }
}

async function openDatabase() {
  databaseReady = false;
  const first = await requestResult(indexedDB.open(activeDatabaseName));
  const required = ["trades","fields","reports",CORPORATE_ACTIONS_STORE,TRADE_ACTIVITIES_STORE,TRADE_HISTORY_STORE];
  const missing = required.some(name => !first.objectStoreNames.contains(name));

  if (!missing) {
    db = first;
  } else {
    const oldVersion = first.version;
    first.close();

    db = await new Promise((resolve,reject) => {
      const request = indexedDB.open(activeDatabaseName,oldVersion + 1);
      request.onupgradeneeded = event => createMissingStores(event.target.result);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(
        request.error || new Error("Database upgrade failed.")
      );
      request.onblocked = () => reject(
        new Error("Database upgrade is blocked. Close other TradeLedger tabs.")
      );
    });
  }

  for (const name of required) {
    if (!db.objectStoreNames.contains(name)) {
      db.close();
      db = null;
      throw new Error("Required database store missing: " + name);
    }
  }

  db.onversionchange = () => {
    databaseReady = false;
    db.close();
    showToast("Database updated. Reload TradeLedger.");
  };

  return db;
}

async function getAllFromStore(storeName) {
  if (!db || !db.objectStoreNames.contains(storeName)) {
    throw new Error("Database store unavailable: " + storeName);
  }
  const transaction = db.transaction(storeName,"readonly");
  return requestResult(transaction.objectStore(storeName).getAll());
}

async function putIntoStore(storeName,value) {
  await waitForDatabase();
  if (!db.objectStoreNames.contains(storeName)) {
    throw new Error("Database store unavailable: " + storeName);
  }
  const transaction = db.transaction(storeName,"readwrite");
  const done = transactionComplete(transaction);
  transaction.objectStore(storeName).put(value);
  await done;
}

async function deleteFromStore(storeName,id) {
  await waitForDatabase();
  if (!db.objectStoreNames.contains(storeName)) {
    throw new Error("Database store unavailable: " + storeName);
  }
  const transaction = db.transaction(storeName,"readwrite");
  const done = transactionComplete(transaction);
  transaction.objectStore(storeName).delete(id);
  await done;
}

async function loadDatabaseData() {
  trades = await getAllFromStore("trades");
  fields = await getAllFromStore("fields");
  noteTemplates = sanitizeNoteTemplates(readJSON(NOTE_TEMPLATES_KEY,[]));
  corporateActions = await getAllFromStore(CORPORATE_ACTIONS_STORE);
  tradeActivities = await getAllFromStore(TRADE_ACTIVITIES_STORE);
  tradeHistory = await getAllFromStore(TRADE_HISTORY_STORE);
  ensureModeFieldSettings();
  reportData = readJSON(REPORTS_KEY,{});
  reportSettings = readJSON(REPORT_SETTINGS_KEY,{});

  ["daily","weekly","monthly","yearly"].forEach(period => {
    if (!Array.isArray(reportData[period])) reportData[period] = [];
  });
  customReportEnsureData();
  loadBrokerData();
}

/* ==========================================
   REPORT STORAGE
========================================== */

function saveReportsLocally() {
  try {
    writeJSON(REPORTS_KEY,reportData);
    writeJSON(REPORT_SETTINGS_KEY,reportSettings);
  } catch(error) {
    console.warn("Reports are saved in IndexedDB, but the localStorage mirror could not be updated.",error);
    showToast("Reports saved. Browser storage is full; the IndexedDB copy is safe.");
  }
}

async function saveReportToDatabase() {
  await putIntoStore("reports",{
    id:"main-reports",
    data:reportData,
    settings:reportSettings,
    updatedAt:new Date().toISOString()
  });
  saveReportsLocally();
}

async function loadReportsFromDatabase() {
  const records = await getAllFromStore("reports");
  const saved = records.find(item => item.id === "main-reports");

  if (saved) {
    reportData = saved.data || reportData;
    reportSettings = saved.settings || reportSettings;
  }

  ["daily","weekly","monthly","yearly"].forEach(period => {
    if (!Array.isArray(reportData[period])) reportData[period] = [];
  });
  customReportEnsureData();
  loadBrokerData();
  Object.keys(reportHistory).forEach(period => { reportHistory[period].undo=[]; reportHistory[period].redo=[]; });
  brokerHistory.undo=[];
  brokerHistory.redo=[];

  saveReportsLocally();
}

/* ==========================================
   TRADING MODE / NAVIGATION
========================================== */

function ensureModeFieldManagerSections() {
  const base = $("fieldManagerSection");
  const intraday = $("intradayWorkspace");
  if (!base || !intraday) return;

  const definitions = [
    ["swingWorkspace", "swingFieldManagerSection", "swingFieldManagerList", "swingAddFieldBtn"],
    ["longtermWorkspace", "longtermFieldManagerSection", "longtermFieldManagerList", "longtermAddFieldBtn"]
  ];

  definitions.forEach(([workspaceId, sectionId, listId, buttonId]) => {
    const workspace = $(workspaceId);
    if (!workspace || $(sectionId)) return;
    const clone = base.cloneNode(true);
    clone.id = sectionId;
    const list = clone.querySelector("#fieldManagerList");
    if (list) {
      list.id = listId;
      list.classList.add("mode-field-manager-list");
    }
    const addButton = clone.querySelector("#addFieldBtn");
    if (addButton) {
      addButton.id = buttonId;
      addButton.classList.add("mode-add-field-btn");
    }
    workspace.appendChild(clone);
    const navButton = workspace.querySelector('[data-section="fieldManagerSection"]');
    if (navButton) navButton.dataset.section = sectionId;
  });

  const baseList = base.querySelector("#fieldManagerList");
  if (baseList) baseList.classList.add("mode-field-manager-list");
  const baseButton = base.querySelector("#addFieldBtn");
  if (baseButton) baseButton.classList.add("mode-add-field-btn");
}

function getModeFieldManagerSectionId(mode = currentMode) {
  if (mode === "swing") return "swingFieldManagerSection";
  if (mode === "longterm") return "longtermFieldManagerSection";
  return "fieldManagerSection";
}

function mountSharedTradeSections(workspaceId) {
  const workspace = $(workspaceId);
  const form = $("tradeFormSection");
  const journal = $("tradeJournalSection");
  const periodCompare = $("periodCompareSection");
  const advancedFilter = $("advancedFilterSection");
  const filteredTrades = $("filteredTradesSection");
  const period = $("periodOverviewSection");
  const reports = $("reportsSection");
  const fieldManager = $(getModeFieldManagerSectionId());
  const graph = $("graphChartSection");
  if (!workspace || !form || !journal || !periodCompare || !advancedFilter || !filteredTrades || !period || !reports || !fieldManager || !graph) return;

  // Keep the shared data logic, but always mount the visible sections only
  // inside the active workspace. This prevents Swing/Long Term from showing
  // Add Trade/Journal/Period/Reports/Field Manager underneath Dashboard.
  // Graph / Chart is a top-level page between Long Term Trading and Broker.
  // Do not move or hide it with the mode-specific shared sections.
  [form,journal,periodCompare,advancedFilter,filteredTrades,period,reports,fieldManager].forEach(section => {
    section.classList.remove("active");
    section.classList.add("hidden");
    section.parentElement?.appendChild(section);
  });

  workspace.appendChild(form);
  workspace.appendChild(journal);
  workspace.appendChild(periodCompare);
  workspace.appendChild(advancedFilter);
  workspace.appendChild(filteredTrades);
  workspace.appendChild(period);
  workspace.appendChild(reports);
  workspace.appendChild(fieldManager);

  [form,journal,periodCompare,advancedFilter,filteredTrades,period,reports,fieldManager].forEach(section => {
    section.classList.remove("active");
    section.classList.add("hidden");
  });
  graph.classList.remove("active");
  graph.classList.add("hidden");

  renderStandardFormFields();
  renderCustomFormFields();
  renderJournal();
  renderPeriodOverview();
  renderFieldList();
}

function setModeNav(sectionId) {
  document.querySelectorAll(".nav-btn").forEach(button => {
    button.classList.toggle("active", button.dataset.section === sectionId || button.dataset.modeDashboard === sectionId);
  });
}

function setWorkspaceTitle(mode) {
  const title = $("workspaceModeTitle");
  const subtitle = $("workspaceModeSubtitle");
  if (!title || !subtitle) return;
  const labels = {
    intraday:["Intraday Trading","Intraday trade journal"],
    swing:["Swing Trading","Swing trade journal"],
    longterm:["Long Term Trading","Long-term investment journal"]
  };
  const value = labels[mode] || labels.intraday;
  title.textContent = value[0];
  subtitle.textContent = value[1];
}

window.showTradeBookHome = showTradeBookHome;
function showTradeBookHome(){
  window.TradeBookLoading?.begin();
  dataQualityScanRunToken++;
  dataQualityScanState = "idle";
  dataQualityEditMode = false;
  dataQualityReturnCategory = null;
  dataQualityCurrentCategory = null;
  const home = $("tradeBookHome");
  if(!home) return;
  document.querySelectorAll(".workspace").forEach(w => w.classList.add("hidden"));
  $("graphChartSection")?.classList.add("hidden");
  $("graphChartSection")?.classList.remove("active");
  $("tradingCalendarSection")?.classList.add("hidden");
  $("notificationsPage")?.classList.add("hidden");
  home.classList.remove("hidden");
  document.body.classList.add("tradebook-home-active");
  syncTopbarNavigation(true);
  document.body.classList.remove("graph-top-level-active", "calendar-top-level-active");
  document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
  currentSection = "tradeBookHome";
  syncAccountUI(tradeBookAuthUser);
}
function hideTradeBookHome(){
  if (dataQualityScanState === "running") {
    dataQualityScanRunToken++;
    dataQualityScanState = "idle";
  }
  $("tradeBookHome")?.classList.add("hidden");
  document.body.classList.remove("tradebook-home-active");
  syncTopbarNavigation(false);
}

function syncTopbarNavigation(isHome){
  const homeBtn = $("newTradeBtn");
  const onCustomDashboard = Boolean($("customDashboardWorkspace") && !$("customDashboardWorkspace").classList.contains("hidden"));
  if(homeBtn){
    // The Custom Dashboard pages already have their own contextual Back arrow.
    // Keep the global Home action out of this workspace to avoid a duplicate
    // top-right control; restore it when the user leaves the workspace.
    homeBtn.textContent = "Home";
    homeBtn.setAttribute("aria-label", "Home");
    homeBtn.title = "Go to Home";
    homeBtn.classList.remove("cdb-topbar-back");
    homeBtn.classList.toggle("hidden", Boolean(isHome) || onCustomDashboard);
  }
  // The hamburger and notification bell belong only on the Home page.
  $("openDrawerBtn")?.classList.toggle("hidden", !isHome);
  $("notificationBtn")?.classList.toggle("hidden", !isHome);
}
function setTradingMode(mode) {
  if (mode !== "backup") window.TradeBookLoading?.begin();
  hideTradeBookHome();
  if (!['intraday','swing','longterm','graph','calendar','broker','backup','install','notifications','history','attachments','dataquality','customreports'].includes(mode)) return;

  if (mode === "customreports") {
    openCustomReportWorkspace();
    return;
  }

  if (mode === "dataquality") {
    document.querySelectorAll(".workspace").forEach(workspace => workspace.classList.add("hidden"));
    $("graphChartSection")?.classList.add("hidden");
    $("tradingCalendarSection")?.classList.add("hidden");
    $("notificationsPage")?.classList.add("hidden");
    $("dataQualityWorkspace")?.classList.remove("hidden");
    document.body.classList.remove("tradebook-home-active","graph-top-level-active","calendar-top-level-active");
    currentSection = "dataQualityWorkspace";
    dataQualityScanState = "idle";
    dataQualityCurrentCategory = null;
    syncTopbarNavigation(false);
    renderDataQualityPage();
    return;
  }

  if (mode === "attachments") {
    document.querySelectorAll(".workspace").forEach(workspace => workspace.classList.add("hidden"));
    $("graphChartSection")?.classList.add("hidden");
    $("tradingCalendarSection")?.classList.add("hidden");
    $("notificationsPage")?.classList.add("hidden");
    $("attachmentManagerWorkspace")?.classList.remove("hidden");
    document.body.classList.remove("tradebook-home-active","graph-top-level-active","calendar-top-level-active");
    currentSection = "attachmentManagerWorkspace";
    syncTopbarNavigation(false);
    renderAttachmentManager();
    return;
  }

  if (mode === "history") {
    document.querySelectorAll(".workspace").forEach(workspace => workspace.classList.add("hidden"));
    $("graphChartSection")?.classList.add("hidden");
    $("tradingCalendarSection")?.classList.add("hidden");
    $("notificationsPage")?.classList.add("hidden");
    const historyWorkspace = $("tradeHistoryWorkspace");
    historyWorkspace?.classList.remove("hidden");
    $("tradeHistoryListPage")?.classList.remove("hidden");
    $("tradeHistoryListPage")?.classList.add("active");
    $("tradeHistoryDetailPage")?.classList.add("hidden");
    $("tradeHistoryDetailPage")?.classList.remove("active");
    tradeHistoryUiState.page = "list";
    tradeHistoryUiState.selectedId = null;
    document.body.classList.remove("tradebook-home-active", "graph-top-level-active", "calendar-top-level-active");
    currentSection = "tradeHistoryWorkspace";
    syncTopbarNavigation(false);
    renderTradeHistoryList();
    purgeExpiredDeletedTradeHistory().then(() => renderTradeHistoryList()).catch(error => console.warn("Trade history expiry cleanup failed:",error));
    return;
  }

  if (mode === "notifications") {
    document.querySelectorAll(".workspace").forEach(w => w.classList.add("hidden"));
    $("graphChartSection")?.classList.add("hidden");
    $("tradingCalendarSection")?.classList.add("hidden");
    // Notification inbox is a main page. Its detail view retains its own
    // contextual Back arrow; the inbox itself returns Home via the topbar.
    $("notificationsBackBtn")?.classList.add("hidden");
    $("notificationsPage")?.classList.remove("hidden");
    document.body.classList.remove("tradebook-home-active", "graph-top-level-active", "calendar-top-level-active");
    currentSection = "notificationsPage";
    initializeTradeBookNotificationPage();
    return;
  }

  // Trading Calendar is an independent top-level page using the existing trade records.
  if (mode === "calendar") {
    calendarViewMode = "month";
    document.querySelectorAll(".workspace").forEach(workspace => {
      workspace.classList.add("hidden");
      workspace.querySelectorAll(".page-section").forEach(section => {
        section.classList.remove("active");
        section.classList.add("hidden");
      });
    });
    $("graphChartSection")?.classList.add("hidden");
    $("graphChartSection")?.classList.remove("active");
    $("notificationsPage")?.classList.add("hidden");
    const calendarSection = $("tradingCalendarSection");
    calendarSection?.classList.remove("hidden");
    document.body.classList.remove("tradebook-home-active", "graph-top-level-active");
    document.body.classList.add("calendar-top-level-active");
    currentSection = "tradingCalendarSection";
    syncTopbarNavigation(false);
    renderTradingCalendar();
    return;
  }

  // Graph / Chart is a top-level navigation item, not a fourth trading mode.
  // Keep the currently selected trading workspace so the chart reads from the
  // correct mode, while the chart itself can switch Intraday/Swing/Long Term.
  if (mode === "graph") {
    if (!["intraday","swing","longterm"].includes(currentMode)) currentMode = graphMode || "intraday";

    // Graph / Chart is a completely independent top-level page.
    // Hide every trading workspace and every page-section inside those
    // workspaces before showing the graph. This prevents a previously
    // selected Field Manager / Journal / Reports section from remaining
    // visible underneath the Graph page on mobile.
    document.querySelectorAll(".workspace").forEach(workspace => {
      workspace.classList.add("hidden");
      workspace.querySelectorAll(".page-section").forEach(section => {
        section.classList.remove("active");
        section.classList.add("hidden");
      });
    });

    document.querySelectorAll(".mode-btn").forEach(button => {
      button.classList.toggle("active", button.dataset.mode === "graph");
    });

    // Remove any accidental Graph/Chart button from a workspace navigation.
    document.querySelectorAll(".workspace .nav-btn").forEach(button => {
      if ((button.textContent || "").trim().toLowerCase() === "graph / chart") {
        button.remove();
      }
    });

    const graphSection = $("graphChartSection");
    if (graphSection) {
      // Graph is top-level. Remove any workspace/page visibility state first,
      // then explicitly activate only the graph section.
      document.querySelectorAll(".app-container > .workspace").forEach(ws => {
        ws.classList.add("hidden");
        ws.querySelectorAll(".page-section").forEach(section => {
          section.classList.remove("active");
          section.classList.add("hidden");
        });
      });
      graphSection.classList.remove("hidden");
      graphSection.classList.add("active");
    }

    $("tradingCalendarSection")?.classList.add("hidden");
    document.body.classList.remove("calendar-top-level-active");
    document.body.classList.add("graph-top-level-active");
    currentSection = "graphChartSection";
    graphMode = ["intraday","swing","longterm"].includes(graphMode) ? graphMode : "intraday";
    syncGraphControls();
    renderGraph();
    return;
  }

  currentMode = mode;
  if (["intraday","swing","longterm"].includes(mode) && selectedNoteTemplateId && !selectedNoteTemplateSnapshot) {
    const selectedTemplate = getSelectedTradeNoteTemplate();
    if (selectedTemplate && Array.isArray(selectedTemplate.modes) && selectedTemplate.modes.length && !selectedTemplate.modes.includes(mode)) {
      selectedNoteTemplateId = "";
      selectedNoteTemplateAnswers = {};
      selectedNoteTemplateSnapshot = null;
      renderTradeNoteTemplateFormSummary();
    }
  }
  // Returning from any top-level page (especially Graph / Chart) must always
  // land on the selected trading workspace dashboard. Never reuse the old
  // top-level section id, because that can route Intraday back to Graph.
  if (["intraday","swing","longterm"].includes(mode)) {
    currentSection = mode === "intraday" ? "dashboardSection" :
      (mode === "swing" ? "swingDashboardSection" : "longtermDashboardSection");
  }
  // Leaving the top-level Graph / Chart page hides it before the selected
  // trading workspace is shown again.
  $("graphChartSection")?.classList.add("hidden");
  $("graphChartSection")?.classList.remove("active");
  $("tradingCalendarSection")?.classList.add("hidden");
  document.body.classList.remove("graph-top-level-active", "calendar-top-level-active");
  ensureModeFieldSettings();
  document.querySelectorAll(".mode-btn").forEach(button => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("active", active);
    if (active) {
      // Keep the selected top-level navigation item reachable on mobile.
      // This also fixes the small navigation bug where Graph/Broker could
      // leave the horizontal nav scrolled away from Intraday.
      try { button.scrollIntoView({behavior:"smooth", block:"nearest", inline:"center"}); } catch(ignore) {}
    }
  });

  ["intradayWorkspace","swingWorkspace","longtermWorkspace","brokerWorkspace","backupWorkspace","installWorkspace","tradeHistoryWorkspace","attachmentManagerWorkspace"].forEach(id => $(id)?.classList.add("hidden"));

  if (mode === "broker") {
    $("brokerWorkspace")?.classList.remove("hidden");
    currentSection = "brokerWorkspace";
    renderBrokerSheet();
    return;
  }

  if (mode === "install") {
    $("installWorkspace")?.classList.remove("hidden");
    currentSection = "installWorkspace";
    return;
  }

  if (mode === "backup") {
    $("backupWorkspace")?.classList.remove("hidden");
    currentSection = "backupWorkspace";
    window.TradeBookLoading?.suppressForBackupPage();
    updateDriveStatus();
    return;
  }

  // Add Trade and Journal are shared sections. Move the same DOM nodes into
  // the active trading workspace so IndexedDB data, Field Manager, custom
  // fields, attachments and calculations remain one unified implementation.
  const workspaceId = mode === "intraday" ? "intradayWorkspace" : mode === "swing" ? "swingWorkspace" : "longtermWorkspace";
  mountSharedTradeSections(workspaceId);
  $(workspaceId)?.classList.remove("hidden");
  setWorkspaceTitle(mode);

  if (mode === "swing" || mode === "longterm") {
    const dashboardId = mode === "swing" ? "swingDashboardSection" : "longtermDashboardSection";
    currentSection = dashboardId;
    const workspace = $(workspaceId);
    workspace?.querySelectorAll(".page-section").forEach(section => {
      const active = section.id === dashboardId;
      section.classList.toggle("active", active);
      section.classList.toggle("hidden", !active);
    });
    setModeNav(dashboardId);
    renderModeDashboard(mode);
  } else {
    if (["swingDashboardSection","longtermDashboardSection"].includes(currentSection)) currentSection = "dashboardSection";
    showSection(currentSection);
  }

  if (mode !== "backup") {
    renderDashboard();
    renderJournal();
    renderFieldList();
  }
}

/* ==========================================
   CUSTOM REPORT BUILDER
   Uses existing account-scoped trades and the existing reports store.
   Does not modify trades, manual Win/Loss values or P&L calculations.
========================================== */
const CUSTOM_REPORT_METRICS = [
  {key:"totalTrades",label:"Total Trades"},
  {key:"winningTrades",label:"Winning Trades"},
  {key:"losingTrades",label:"Losing Trades"},
  {key:"winRate",label:"Win Rate (%)"},
  {key:"grossProfit",label:"Gross Profit (₹)"},
  {key:"grossLoss",label:"Gross Loss (₹)"},
  {key:"netProfit",label:"Net Profit (₹)"},
  {key:"totalCharges",label:"Total Charges (₹)"},
  {key:"profitFactor",label:"Profit Factor"},
  {key:"averageProfitPerTrade",label:"Average Profit / Trade (₹)"},
  {key:"averageLossPerTrade",label:"Average Loss / Trade (₹)"}
];

let customReportState = {
  page:"types",
  mode:"intraday",
  reportName:"",
  description:"",
  period:"thisMonth",
  startDate:"",
  endDate:"",
  selectedMetrics:["totalTrades","winningTrades","losingTrades","winRate","grossProfit","grossLoss","netProfit"],
  layout:"both",
  activeView:"summary",
  generatedReport:null,
  savedReport:null,
  savedDownloadStarted:false
};

function customReportTypeLabel(mode){
  return mode === "swing" ? "Swing Trading" : mode === "longterm" ? "Long-Term Trading" : "Intraday Trading";
}
function customReportEnsureData(){
  if(!reportData || typeof reportData !== "object" || Array.isArray(reportData)) reportData = {};
  ["daily","weekly","monthly","yearly"].forEach(period=>{if(!Array.isArray(reportData[period])) reportData[period]=[];});
  if(!reportData.customReports || typeof reportData.customReports !== "object" || Array.isArray(reportData.customReports)) reportData.customReports = {};
  ["intraday","swing","longterm"].forEach(mode=>{if(!Array.isArray(reportData.customReports[mode])) reportData.customReports[mode]=[];});
}
function customReportLocalDate(date=new Date()){
  const d=new Date(date.getTime()-date.getTimezoneOffset()*60000);
  return d.toISOString().slice(0,10);
}
function customReportMonthStart(date=new Date()){
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-01`;
}
function customReportMonthEnd(date=new Date()){
  return customReportLocalDate(new Date(date.getFullYear(),date.getMonth()+1,0));
}
function customReportYearStart(date=new Date()){
  return `${date.getFullYear()}-01-01`;
}
function customReportYearEnd(date=new Date()){
  return `${date.getFullYear()}-12-31`;
}
function customReportDateLabel(value){
  const match=String(value||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match) return value || "—";
  const date=new Date(Number(match[1]),Number(match[2])-1,Number(match[3]));
  return date.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
}
function customReportRange(){
  const now=new Date();
  if(customReportState.period === "thisYear") return {start:customReportYearStart(now),end:customReportYearEnd(now),label:`This Year (${now.getFullYear()})`};
  if(customReportState.period === "custom") return {start:customReportState.startDate,end:customReportState.endDate,label:`${customReportDateLabel(customReportState.startDate)} – ${customReportDateLabel(customReportState.endDate)}`};
  return {start:customReportMonthStart(now),end:customReportMonthEnd(now),label:`This Month (${now.toLocaleDateString("en-IN",{month:"long",year:"numeric"})})`};
}
function customReportTradeDate(trade,mode){
  if(mode === "swing" || mode === "longterm") return String(trade.exitDate || trade.customValues?.exitDate || trade.customValues?.exit_date || trade.date || "").slice(0,10);
  return String(trade.date || "").slice(0,10);
}
function customReportGetTrades(mode,range){
  const from=String(range.start||"");
  const to=String(range.end||"");
  return trades.filter(trade=>{
    if(String(trade.mode || "intraday").toLowerCase() !== mode) return false;
    const date=customReportTradeDate(trade,mode);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    return (!from || date>=from) && (!to || date<=to);
  }).slice().sort((a,b)=>customReportTradeDate(a,mode).localeCompare(customReportTradeDate(b,mode)));
}
function customReportSummary(list){
  const wins=list.filter(trade=>getManualTradeResult(trade)==="win");
  const losses=list.filter(trade=>getManualTradeResult(trade)==="loss");
  const grossProfit=list.reduce((sum,trade)=>sum+Math.max(0,numberValue(trade.grossPL)),0);
  const grossLoss=list.reduce((sum,trade)=>sum+Math.abs(Math.min(0,numberValue(trade.grossPL))),0);
  const netProfit=list.reduce((sum,trade)=>sum+numberValue(trade.netPL),0);
  const totalCharges=list.reduce((sum,trade)=>sum+numberValue(trade.totalCharges),0);
  const winNet=wins.reduce((sum,trade)=>sum+Math.max(0,numberValue(trade.netPL)),0);
  const lossNet=losses.reduce((sum,trade)=>sum+Math.abs(Math.min(0,numberValue(trade.netPL))),0);
  return {
    totalTrades:list.length,
    winningTrades:wins.length,
    losingTrades:losses.length,
    winRate:list.length ? wins.length/list.length*100 : 0,
    grossProfit,
    grossLoss,
    netProfit,
    totalCharges,
    profitFactor:grossLoss>0 ? grossProfit/grossLoss : null,
    averageProfitPerTrade:wins.length ? winNet/wins.length : 0,
    averageLossPerTrade:losses.length ? lossNet/losses.length : 0
  };
}
function customReportMetricDisplay(key,summary){
  const value=summary[key];
  if(key==="winRate") return `${numberValue(value).toFixed(2)}%`;
  if(key==="profitFactor") return value===null ? "—" : numberValue(value).toFixed(2);
  if(["grossProfit","grossLoss","netProfit","totalCharges","averageProfitPerTrade","averageLossPerTrade"].includes(key)) return money(value);
  return String(value ?? 0);
}
function customReportBuildChartSeries(list,mode,range){
  const start=range.start ? new Date(`${range.start}T00:00:00`) : null;
  const end=range.end ? new Date(`${range.end}T00:00:00`) : null;
  const days=start && end ? Math.max(1,Math.round((end-start)/86400000)+1) : 365;
  const groupByMonth=days>45;
  const groups=new Map();
  list.forEach(trade=>{
    const date=customReportTradeDate(trade,mode);
    const key=groupByMonth ? date.slice(0,7) : date;
    groups.set(key,(groups.get(key)||0)+numberValue(trade.netPL));
  });
  return [...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([period,netProfit])=>({period,label:groupByMonth?new Date(`${period}-01T00:00:00`).toLocaleDateString("en-IN",{month:"short",year:"2-digit"}):customReportDateLabel(period),netProfit}));
}
function customReportBuild(){
  const range=customReportRange();
  if(!range.start || !range.end || range.start>range.end) throw new Error("Please select a valid start date and end date.");
  const list=customReportGetTrades(customReportState.mode,range);
  const summary=customReportSummary(list);
  return {
    id:`draft-${makeId()}`,
    mode:customReportState.mode,
    typeLabel:customReportTypeLabel(customReportState.mode),
    reportName:customReportState.reportName.trim(),
    description:customReportState.description.trim(),
    period:customReportState.period,
    dateFrom:range.start,
    dateTo:range.end,
    dateRangeLabel:range.label,
    selectedMetrics:[...customReportState.selectedMetrics],
    layout:customReportState.layout,
    summary,
    tradeRows:list.map(trade=>({
      date:customReportTradeDate(trade,customReportState.mode),
      stockName:String(trade.stockName || "—"),
      voucherNumber:String(trade.voucherNumber || ""),
      tradeResult:(()=>{const result=getManualTradeResult(trade);return result==="unmarked"?"Unmarked":result.charAt(0).toUpperCase()+result.slice(1);})(),
      grossPL:numberValue(trade.grossPL),
      totalCharges:numberValue(trade.totalCharges),
      netPL:numberValue(trade.netPL)
    })),
    chartSeries:customReportBuildChartSeries(list,customReportState.mode,range),
    generatedAt:new Date().toISOString()
  };
}
function customReportRenderHeader(title,subtitle=""){
  const isTypes=customReportState.page==="types";
  return `<div class="cr-page-header">
    ${isTypes ? "" : `<button type="button" class="cr-icon-btn" data-cr-action="back" aria-label="Back" title="Back">‹</button>`}
    <div class="cr-page-heading"><h2>${escapeHtml(title)}</h2>${subtitle?`<p>${escapeHtml(subtitle)}</p>`:""}</div>
  </div>`;
}
function customReportRenderTypes(){
  const types=[
    {mode:"intraday",label:"Intraday Trading",tone:"intraday"},
    {mode:"swing",label:"Swing Trading",tone:"swing"},
    {mode:"longterm",label:"Long-Term Trading",tone:"longterm"}
  ];
  return `${customReportRenderHeader("Custom Report Builder","Select Trading Type")}
    <div class="cr-type-list">${types.map(item=>`<button type="button" class="cr-type-card" data-cr-type="${item.mode}"><span class="cr-type-icon ${item.tone}">${tradeBookModeIconSvg(item.mode)}</span><strong>${item.label}</strong><span class="cr-chevron">›</span></button>`).join("")}</div>`;
}
function customReportRenderTypeHome(){
  const label=customReportTypeLabel(customReportState.mode);
  return `${customReportRenderHeader(label,"Custom Reports")}
    <div class="cr-type-actions">
      <button type="button" class="cr-action-card primary" data-cr-action="create"><span class="cr-action-icon">▤</span><span><strong>Create a Report</strong><small>Build a new report for ${escapeHtml(label)}.</small></span><b>›</b></button>
      <button type="button" class="cr-action-card" data-cr-action="generated"><span class="cr-action-icon">▰</span><span><strong>Generated Reports</strong><small>Open reports saved for ${escapeHtml(label)}.</small></span><b>›</b></button>
    </div>`;
}
function customReportRenderSetup(){
  const modeLabel=customReportTypeLabel(customReportState.mode);
  const range=customReportRange();
  const isCustom=customReportState.period==="custom";
  const periods=[{key:"thisMonth",label:"This Month"},{key:"thisYear",label:"This Year"},{key:"custom",label:"Custom"}];
  return `${customReportRenderHeader(`Create Report – ${modeLabel}`,"Report Setup")}
    <div class="cr-card cr-form-card">
      <label class="cr-field"><span>Report Name <b>*</b></span><input id="crReportName" type="text" maxlength="80" value="${escapeHtml(customReportState.reportName)}" placeholder="Enter report name" required></label>
      <label class="cr-field"><span>Description (Optional)</span><textarea id="crReportDescription" rows="3" maxlength="240" placeholder="Describe this report">${escapeHtml(customReportState.description)}</textarea></label>
      <div class="cr-field"><span>Date Range</span><div class="cr-period-options">${periods.map(item=>`<button type="button" class="cr-period-btn ${customReportState.period===item.key?"active":""}" data-cr-period="${item.key}" aria-pressed="${customReportState.period===item.key}">${item.label}</button>`).join("")}</div></div>
      ${isCustom?`<div class="cr-date-grid"><label class="cr-field"><span>Start Date</span><input id="crStartDate" type="date" value="${escapeHtml(customReportState.startDate)}"></label><label class="cr-field"><span>End Date</span><input id="crEndDate" type="date" value="${escapeHtml(customReportState.endDate)}"></label></div>`:`<div class="cr-date-summary"><span>Selected Period</span><strong>${escapeHtml(customReportDateLabel(range.start))} – ${escapeHtml(customReportDateLabel(range.end))}</strong></div>`}
      <div class="cr-form-actions"><button type="button" class="secondary-btn" data-cr-action="back">Cancel</button><button type="button" class="primary-btn" data-cr-action="setup-next">Next</button></div>
    </div>`;
}
function customReportRenderMetrics(){
  return `${customReportRenderHeader("Select Report Metrics","Choose the data to include")}
    <div class="cr-card"><div class="cr-card-top"><strong>Report Metrics</strong><button type="button" class="cr-text-btn" data-cr-action="toggle-all-metrics">${customReportState.selectedMetrics.length===CUSTOM_REPORT_METRICS.length?"Clear All":"Select All"}</button></div>
      <div class="cr-metric-list">${CUSTOM_REPORT_METRICS.map(metric=>`<label class="cr-metric-option"><input type="checkbox" data-cr-metric="${metric.key}" ${customReportState.selectedMetrics.includes(metric.key)?"checked":""}><span>${escapeHtml(metric.label)}</span></label>`).join("")}</div>
      <div id="crMetricsError" class="cr-inline-error hidden" role="alert"></div>
      <div class="cr-form-actions"><button type="button" class="secondary-btn" data-cr-action="back">Back</button><button type="button" class="primary-btn" data-cr-action="metrics-next">Next</button></div>
    </div>`;
}
function customReportRenderLayout(){
  const options=[{key:"table",label:"Table",icon:"▦",desc:"Detailed trade rows"},{key:"chart",label:"Chart",icon:"▥",desc:"Visual performance"},{key:"both",label:"Both",icon:"▤",desc:"Summary, table and chart"}];
  return `${customReportRenderHeader("Choose Report Layout","Select how you want to view the report")}
    <div class="cr-layout-grid">${options.map(item=>`<button type="button" class="cr-layout-option ${customReportState.layout===item.key?"selected":""}" data-cr-layout="${item.key}" aria-pressed="${customReportState.layout===item.key}"><span class="cr-layout-icon">${item.icon}</span><strong>${item.label}</strong><small>${item.desc}</small><span class="cr-layout-radio">${customReportState.layout===item.key?"✓":"○"}</span></button>`).join("")}</div>
    <div class="cr-form-actions"><button type="button" class="secondary-btn" data-cr-action="back">Back</button><button type="button" class="primary-btn" data-cr-action="generate">Generate Report</button></div>`;
}
function customReportRenderSummary(report){
  const items=report.selectedMetrics.map(key=>CUSTOM_REPORT_METRICS.find(metric=>metric.key===key)).filter(Boolean);
  return `<div class="cr-summary-grid">${items.map(metric=>{
    const value=report.summary[metric.key];
    const display=customReportMetricDisplay(metric.key,report.summary);
    const tone=metric.key==="netProfit"?(numberValue(value)>=0?"positive":"negative"):metric.key==="grossLoss"?"negative":metric.key==="winningTrades"||metric.key==="winRate"?"positive":"";
    return `<article class="cr-summary-card"><span>${escapeHtml(metric.label)}</span><strong class="${tone}">${escapeHtml(display)}</strong></article>`;
  }).join("")}</div><div class="cr-result-meta"><span>${escapeHtml(report.typeLabel)}</span><span>${escapeHtml(report.dateRangeLabel)}</span><span>${report.tradeRows.length} trade(s)</span></div>`;
}
function customReportRenderTable(report){
  if(!report.tradeRows.length) return `<div class="cr-empty-state">No trades were found for this date range.</div>`;
  const rows=report.tradeRows.map(row=>`<tr><td>${escapeHtml(customReportDateLabel(row.date))}</td><td>${escapeHtml(row.stockName)}</td><td><span class="cr-result-chip ${String(row.tradeResult).toLowerCase()==="win"?"positive":String(row.tradeResult).toLowerCase()==="loss"?"negative":""}">${escapeHtml(row.tradeResult||"Unmarked")}</span></td><td class="${row.grossPL>=0?"positive":"negative"}">${escapeHtml(money(row.grossPL))}</td><td>${escapeHtml(money(row.totalCharges))}</td><td class="${row.netPL>=0?"positive":"negative"}">${escapeHtml(money(row.netPL))}</td></tr>`).join("");
  return `<div class="cr-table-wrap"><table class="cr-trade-table"><thead><tr><th>Date</th><th>Symbol</th><th>Manual Result</th><th>Gross P&amp;L</th><th>Charges</th><th>Net P&amp;L</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function customReportRenderChart(report){
  const points=Array.isArray(report.chartSeries)?report.chartSeries:[];
  if(!points.length) return `<div class="cr-empty-state">No trades are available to draw a chart for this period.</div>`;
  const max=Math.max(1,...points.map(point=>Math.abs(numberValue(point.netProfit))));
  return `<div class="cr-chart-card"><div class="cr-chart-title"><strong>Net Profit / Loss</strong><span>${escapeHtml(report.dateRangeLabel)}</span></div><div class="cr-chart-zero-line"></div><div class="cr-chart-bars">${points.map(point=>{
    const value=numberValue(point.netProfit);
    const height=Math.max(4,Math.round(Math.abs(value)/max*100));
    return `<div class="cr-chart-column"><div class="cr-chart-value ${value>=0?"positive":"negative"}">${escapeHtml(money(value))}</div><div class="cr-chart-bar-track"><span class="cr-chart-bar ${value>=0?"positive":"negative"}" style="height:${height}%"></span></div><small>${escapeHtml(point.label)}</small></div>`;
  }).join("")}</div></div>`;
}
function customReportRenderResult(){
  const report=customReportState.generatedReport;
  if(!report) return `${customReportRenderHeader("Report","No report generated.")}`;
  let tabs="";
  if(report.layout==="both"){
    tabs=`<div class="cr-result-tabs" role="tablist"><button type="button" data-cr-view="summary" class="${customReportState.activeView==="summary"?"active":""}">Summary</button><button type="button" data-cr-view="table" class="${customReportState.activeView==="table"?"active":""}">Table</button><button type="button" data-cr-view="chart" class="${customReportState.activeView==="chart"?"active":""}">Chart</button></div>`;
  }
  const content=customReportState.activeView==="table"?customReportRenderTable(report):customReportState.activeView==="chart"?customReportRenderChart(report):customReportRenderSummary(report);
  return `${customReportRenderHeader(`${report.typeLabel} Report`,report.reportName)}
    ${tabs}<div class="cr-result-content">${content}</div>
    <div class="cr-save-actions"><button type="button" class="primary-btn" data-cr-action="save-report">Save Report</button></div>`;
}
function customReportRenderGenerated(){
  customReportEnsureData();
  const list=reportData.customReports[customReportState.mode] || [];
  return `${customReportRenderHeader("Generated Reports",customReportTypeLabel(customReportState.mode))}
    <div class="cr-generated-list">${list.length?list.map(item=>`<article class="cr-generated-card"><button type="button" class="cr-generated-open" data-cr-open-report="${escapeHtml(item.id)}"><span class="cr-generated-icon">▤</span><span class="cr-generated-copy"><strong>${escapeHtml(item.reportName||"Custom Report")}</strong><small>${escapeHtml(customReportDateLabel(item.dateFrom))} – ${escapeHtml(customReportDateLabel(item.dateTo))} · ${escapeHtml(item.layout||"both").toUpperCase()}</small></span><b>›</b></button><button type="button" class="cr-generated-delete" data-cr-delete-report="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.reportName||"report")}" title="Delete report">×</button></article>`).join(""):`<div class="cr-empty-state"><strong>No generated reports yet.</strong><span>Create and save a report to see it here.</span></div>`}</div>
    <div class="cr-form-actions"><button type="button" class="primary-btn" data-cr-action="create">＋ Create a Report</button></div>`;
}
function customReportRenderSaved(){
  const report=customReportState.savedReport;
  return `${customReportRenderHeader("Report Saved",report?.reportName||"Custom Report")}
    <div class="cr-saved-card"><div class="cr-saved-check">✓</div><h3>Report Saved Successfully</h3><p>Saved in TradeBook for ${escapeHtml(customReportTypeLabel(report?.mode||customReportState.mode))}.</p><p class="cr-device-save-note">A PDF download has been started for your device. Check your browser's Downloads.</p><div class="cr-saved-meta">${escapeHtml(report?.reportName||"")}<br>${escapeHtml(report?.dateRangeLabel||"")}</div></div>
    <div class="cr-form-actions cr-saved-actions"><button type="button" class="secondary-btn" data-cr-action="type-home">Back</button><button type="button" class="primary-btn" data-cr-action="generated">Generated Reports</button></div>`;
}
function renderCustomReportPage(){
  const root=$("customReportContent");
  if(!root) return;
  const renderers={types:customReportRenderTypes,typeHome:customReportRenderTypeHome,setup:customReportRenderSetup,metrics:customReportRenderMetrics,layout:customReportRenderLayout,result:customReportRenderResult,generated:customReportRenderGenerated,saved:customReportRenderSaved};
  const renderer=renderers[customReportState.page] || customReportRenderTypes;
  root.innerHTML=renderer();
}
function openCustomReportWorkspace(){
  customReportState={page:"types",mode:"intraday",reportName:"",description:"",period:"thisMonth",startDate:"",endDate:"",selectedMetrics:["totalTrades","winningTrades","losingTrades","winRate","grossProfit","grossLoss","netProfit"],layout:"both",activeView:"summary",generatedReport:null,savedReport:null,savedDownloadStarted:false};
  document.querySelectorAll(".workspace").forEach(workspace=>workspace.classList.add("hidden"));
  $("graphChartSection")?.classList.add("hidden");
  $("tradingCalendarSection")?.classList.add("hidden");
  $("notificationsPage")?.classList.add("hidden");
  $("customReportWorkspace")?.classList.remove("hidden");
  document.body.classList.remove("tradebook-home-active","graph-top-level-active","calendar-top-level-active");
  currentSection="customReportWorkspace";
  // Keep the shared top-right Home button visible, matching Google Drive Backup.
  syncTopbarNavigation(false);
  renderCustomReportPage();
}
function customReportBack(){
  const previous={typeHome:"types",setup:"typeHome",metrics:"setup",layout:"metrics",result:"layout",generated:"typeHome",saved:"typeHome"};
  customReportState.page=previous[customReportState.page]||"types";
  renderCustomReportPage();
}
function customReportReadSetup(){
  const name=$("crReportName")?.value.trim() || "";
  const description=$("crReportDescription")?.value.trim() || "";
  if(!name){showToast("Please enter a Report Name.");$("crReportName")?.focus();return false;}
  customReportState.reportName=name;
  customReportState.description=description;
  if(customReportState.period==="custom"){
    customReportState.startDate=$("crStartDate")?.value || "";
    customReportState.endDate=$("crEndDate")?.value || "";
    if(!customReportState.startDate || !customReportState.endDate){showToast("Please select both Start Date and End Date.");return false;}
    if(customReportState.startDate>customReportState.endDate){showToast("Start Date must be on or before End Date.");return false;}
  }
  return true;
}
function customReportShowGenerated(){
  customReportEnsureData();
  customReportState.page="generated";
  renderCustomReportPage();
}
function customReportOpenSaved(id){
  customReportEnsureData();
  const report=(reportData.customReports[customReportState.mode]||[]).find(item=>String(item.id)===String(id));
  if(!report) {showToast("Saved report not found.");customReportShowGenerated();return;}
  customReportState.generatedReport=deepClone(report);
  customReportState.activeView=report.layout==="table"?"table":report.layout==="chart"?"chart":"summary";
  customReportState.page="result";
  renderCustomReportPage();
}
async function customReportDeleteSaved(id){
  customReportEnsureData();
  const list=reportData.customReports[customReportState.mode]||[];
  const report=list.find(item=>String(item.id)===String(id));
  if(!report) return;
  if(!window.confirm(`Delete the saved report "${report.reportName||"Custom Report"}"?`)) return;
  reportData.customReports[customReportState.mode]=list.filter(item=>String(item.id)!==String(id));
  try{await saveReportToDatabase();showToast("Report deleted.");renderCustomReportPage();}
  catch(error){reportData.customReports[customReportState.mode]=list;showToast("Could not delete report: "+error.message);}
}
function customReportPdfData(report){
  const selected=report.selectedMetrics.map(key=>CUSTOM_REPORT_METRICS.find(item=>item.key===key)).filter(Boolean);
  if(report.layout==="chart"){
    const points=report.chartSeries||[];
    return {headings:["Period","Net Profit / Loss (INR)"],rows:points.map(point=>[point.label,numberValue(point.netProfit).toFixed(2)])};
  }
  if(report.layout==="both"){
    const rows=selected.map(metric=>["Metric",metric.label,"",customReportMetricDisplay(metric.key,report.summary)]);
    (report.tradeRows||[]).forEach(trade=>rows.push(["Trade",customReportDateLabel(trade.date),`${trade.stockName} / ${trade.tradeResult||"Unmarked"}`,`Gross ${numberValue(trade.grossPL).toFixed(2)}; Charges ${numberValue(trade.totalCharges).toFixed(2)}; Net ${numberValue(trade.netPL).toFixed(2)}`]));
    return {headings:["Section","Date / Metric","Symbol / Result","Value"],rows};
  }
  return {headings:["Date","Symbol","Manual Result","Gross P&L (INR)","Charges (INR)","Net P&L (INR)"],rows:(report.tradeRows||[]).map(trade=>[customReportDateLabel(trade.date),trade.stockName,trade.tradeResult||"Unmarked",numberValue(trade.grossPL).toFixed(2),numberValue(trade.totalCharges).toFixed(2),numberValue(trade.netPL).toFixed(2)])};
}
async function customReportSaveCurrent(){
  const draft=customReportState.generatedReport;
  if(!draft){showToast("Generate a report before saving.");return;}
  try{
    await waitForDatabase();
    customReportEnsureData();
    const saved={...deepClone(draft),id:`custom-report-${makeId()}`,savedAt:new Date().toISOString()};
    reportData.customReports[saved.mode].unshift(saved);
    await saveReportToDatabase();
    customReportState.savedReport=saved;
    const pdf=customReportPdfData(saved);
    const fileName=`TradeBook-${saved.mode}-Report-${saved.dateFrom}-to-${saved.dateTo}.pdf`.replace(/[^a-z0-9._-]/gi,"-");
    downloadPDF(fileName,`TradeBook - ${saved.typeLabel} - ${saved.reportName}`,pdf.headings,pdf.rows);
    customReportState.savedDownloadStarted=true;
    customReportState.page="saved";
    renderCustomReportPage();
    showToast("Report saved in TradeBook and PDF download started.");
  }catch(error){
    console.error("Custom report save failed",error);
    showToast("Could not save the report: "+(error?.message||"Unknown error"));
  }
}
function setupCustomReportBuilderEvents(){
  if(window.__tradeBookCustomReportEventsBound) return;
  window.__tradeBookCustomReportEventsBound=true;
  const root=$("customReportContent");
  if(!root) return;
  root.addEventListener("click",event=>{
    const typeButton=event.target.closest("[data-cr-type]");
    if(typeButton){
      customReportState.mode=typeButton.dataset.crType;
      customReportState.page="typeHome";
      renderCustomReportPage();
      return;
    }
    const periodButton=event.target.closest("[data-cr-period]");
    if(periodButton){
      if(customReportState.page==="setup"){
        customReportState.period=periodButton.dataset.crPeriod;
        renderCustomReportPage();
      }
      return;
    }
    const layoutButton=event.target.closest("[data-cr-layout]");
    if(layoutButton){
      customReportState.layout=layoutButton.dataset.crLayout;
      renderCustomReportPage();
      return;
    }
    const viewButton=event.target.closest("[data-cr-view]");
    if(viewButton){
      customReportState.activeView=viewButton.dataset.crView;
      renderCustomReportPage();
      return;
    }
    const openReport=event.target.closest("[data-cr-open-report]");
    if(openReport){customReportOpenSaved(openReport.dataset.crOpenReport);return;}
    const deleteReport=event.target.closest("[data-cr-delete-report]");
    if(deleteReport){customReportDeleteSaved(deleteReport.dataset.crDeleteReport);return;}
    const actionButton=event.target.closest("[data-cr-action]");
    if(!actionButton) return;
    const action=actionButton.dataset.crAction;
    if(action==="home"){
      showTradeBookHome();
    }else if(action==="back"){
      customReportBack();
    }else if(action==="create"){
      customReportState.page="setup";
      customReportState.reportName=`My ${customReportTypeLabel(customReportState.mode)} Report`;
      customReportState.description="";
      customReportState.period="thisMonth";
      customReportState.startDate="";
      customReportState.endDate="";
      customReportState.selectedMetrics=["totalTrades","winningTrades","losingTrades","winRate","grossProfit","grossLoss","netProfit"];
      customReportState.layout="both";
      renderCustomReportPage();
    }else if(action==="generated"){
      customReportShowGenerated();
    }else if(action==="setup-next"){
      if(!customReportReadSetup()) return;
      customReportState.page="metrics";
      renderCustomReportPage();
    }else if(action==="toggle-all-metrics"){
      customReportState.selectedMetrics=customReportState.selectedMetrics.length===CUSTOM_REPORT_METRICS.length?[]:CUSTOM_REPORT_METRICS.map(item=>item.key);
      renderCustomReportPage();
    }else if(action==="metrics-next"){
      if(!customReportState.selectedMetrics.length){
        const error=$("crMetricsError");if(error){error.textContent="Select at least one report metric to continue.";error.classList.remove("hidden");}
        else showToast("Select at least one report metric.");
        return;
      }
      customReportState.page="layout";
      renderCustomReportPage();
    }else if(action==="generate"){
      try{
        const report=customReportBuild();
        customReportState.generatedReport=report;
        customReportState.activeView=report.layout==="table"?"table":report.layout==="chart"?"chart":"summary";
        customReportState.page="result";
        renderCustomReportPage();
      }catch(error){showToast(error.message||"Could not generate report.");}
    }else if(action==="save-report"){
      customReportSaveCurrent();
    }else if(action==="type-home"){
      customReportState.page="typeHome";renderCustomReportPage();
    }
  });
  root.addEventListener("change",event=>{
    const metric=event.target.closest("[data-cr-metric]");
    if(metric){
      const key=metric.dataset.crMetric;
      if(metric.checked){if(!customReportState.selectedMetrics.includes(key))customReportState.selectedMetrics.push(key);}
      else customReportState.selectedMetrics=customReportState.selectedMetrics.filter(item=>item!==key);
      const error=$("crMetricsError");if(error)error.classList.add("hidden");
      const toggle=root.querySelector('[data-cr-action="toggle-all-metrics"]');if(toggle)toggle.textContent=customReportState.selectedMetrics.length===CUSTOM_REPORT_METRICS.length?"Clear All":"Select All";
    }
    if(event.target.id==="crStartDate") customReportState.startDate=event.target.value;
    if(event.target.id==="crEndDate") customReportState.endDate=event.target.value;
  });
}

/* ==========================================
   DATA QUALITY & ERROR DETECTION
   Reads the existing account-scoped trades array only. It never changes
   stored trades during scanning. Corrections use the existing Edit Trade
   form and existing trade-history save flow. Manual tradeResult is preserved.
========================================== */
const DATA_QUALITY_CATEGORIES = {
  errors: {label:"Errors", singular:"Error", icon:"⚠", tone:"error", description:"Invalid formats and logical problems that need correction."},
  warnings: {label:"Warnings", singular:"Warning", icon:"△", tone:"warning", description:"Records that may need a second look."},
  duplicates: {label:"Duplicates", singular:"Duplicate", icon:"⧉", tone:"duplicate", description:"Possible repeated trade records. No record is deleted automatically."},
  missing: {label:"Missing Data", singular:"Missing field", icon:"ⓘ", tone:"missing", description:"Important trade fields that have not been entered."}
};

function dataQualityIsEmpty(value) {
  return value === undefined || value === null || String(value).trim() === "";
}

function dataQualityNumber(value) {
  if (dataQualityIsEmpty(value)) return {empty:true, valid:false, value:null};
  const number = Number(value);
  return {empty:false, valid:Number.isFinite(number), value:Number.isFinite(number) ? number : null};
}

function dataQualityValidDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year,month,day] = text.split("-").map(Number);
  const date = new Date(year,month-1,day);
  return date.getFullYear() === year && date.getMonth() === month-1 && date.getDate() === day;
}

function dataQualityTradeLabel(trade) {
  const id = String(trade?.id ?? "Unknown");
  const voucher = String(trade?.voucherNumber || "").trim();
  return `Trade ID: ${id}${voucher ? ` · Voucher: ${voucher}` : ""}`;
}

function addDataQualityIssue(bucket, trade, field, title, description, code, extra={}) {
  bucket.push({
    id:String(trade?.id ?? ""),
    tradeLabel:dataQualityTradeLabel(trade),
    stockName:String(trade?.stockName || "Unknown stock"),
    date:String(trade?.date || ""),
    field:String(field || ""),
    title:String(title || "Issue"),
    description:String(description || ""),
    code:String(code || ""),
    ...extra
  });
}

function runDataQualityCheck() {
  const result = {errors:[],warnings:[],duplicates:[],missing:[]};
  const records = Array.isArray(trades) ? trades : [];
  const duplicateGroups = new Map();

  records.forEach(trade => {
    if (!trade || typeof trade !== "object") return;

    // Required fields are listed separately from invalid values so users can
    // review Missing Data without the same issue being counted as an Error.
    if (dataQualityIsEmpty(trade.date)) {
      addDataQualityIssue(result.missing,trade,"date","Trade Date is missing","Add the date for this trade.","missing-date");
    } else if (!dataQualityValidDate(trade.date)) {
      addDataQualityIssue(result.errors,trade,"date","Invalid Trade Date","The saved date is not a valid YYYY-MM-DD date.","invalid-date");
    }

    if (dataQualityIsEmpty(trade.stockName)) {
      addDataQualityIssue(result.missing,trade,"stockName","Stock Name is missing","Enter the stock or instrument name.","missing-stock");
    }

    const buyQty = dataQualityNumber(trade.buyQty);
    const buyPrice = dataQualityNumber(trade.buyPrice);
    const sellQty = dataQualityNumber(trade.sellQty);
    const sellPrice = dataQualityNumber(trade.sellPrice);

    if (buyQty.empty) addDataQualityIssue(result.missing,trade,"buyQty","Buy Quantity is missing","Enter the quantity purchased.","missing-buy-qty");
    else if (!buyQty.valid) addDataQualityIssue(result.errors,trade,"buyQty","Invalid Buy Quantity","Buy Quantity must be a valid number.","invalid-buy-qty");
    else if (buyQty.value < 0) addDataQualityIssue(result.errors,trade,"buyQty","Negative Buy Quantity","Buy Quantity cannot be negative.","negative-buy-qty");
    else if (buyQty.value === 0) addDataQualityIssue(result.errors,trade,"buyQty","Zero Buy Quantity","Buy Quantity must be greater than zero.","zero-buy-qty");

    if (buyPrice.empty) addDataQualityIssue(result.missing,trade,"buyPrice","Buy Price is missing","Enter the purchase price.","missing-buy-price");
    else if (!buyPrice.valid) addDataQualityIssue(result.errors,trade,"buyPrice","Invalid Buy Price","Buy Price must be a valid number.","invalid-buy-price");
    else if (buyPrice.value < 0) addDataQualityIssue(result.errors,trade,"buyPrice","Negative Buy Price","Buy Price cannot be negative.","negative-buy-price");
    else if (buyPrice.value === 0) addDataQualityIssue(result.errors,trade,"buyPrice","Zero Buy Price","Buy Price must be greater than zero.","zero-buy-price");

    if (dataQualityIsEmpty(trade.tradeResult)) {
      addDataQualityIssue(result.missing,trade,"tradeResult","Trade Result is missing","Select the manually recorded Win or Loss result.","missing-result");
    }

    if (!sellQty.empty && !sellQty.valid) addDataQualityIssue(result.errors,trade,"sellQty","Invalid Sell Quantity","Sell Quantity must be a valid number.","invalid-sell-qty");
    else if (!sellQty.empty && sellQty.value < 0) addDataQualityIssue(result.errors,trade,"sellQty","Negative Sell Quantity","Sell Quantity cannot be negative.","negative-sell-qty");

    if (!sellPrice.empty && !sellPrice.valid) addDataQualityIssue(result.errors,trade,"sellPrice","Invalid Sell Price","Sell Price must be a valid number.","invalid-sell-price");
    else if (!sellPrice.empty && sellPrice.value < 0) addDataQualityIssue(result.errors,trade,"sellPrice","Negative Sell Price","Sell Price cannot be negative.","negative-sell-price");

    const soldQty = sellQty.valid ? sellQty.value : 0;
    const purchasedQty = buyQty.valid ? buyQty.value : 0;
    if (soldQty > 0 && (sellPrice.empty || (sellPrice.valid && sellPrice.value === 0))) {
      addDataQualityIssue(result.missing,trade,"sellPrice","Sell Price is missing","A sell quantity is recorded, but its sell price is empty or zero.","missing-sell-price");
    }
    if (buyQty.valid && sellQty.valid && soldQty > purchasedQty) {
      addDataQualityIssue(result.errors,trade,"sellQty","Sell Quantity Exceeds Buy Quantity","Sell Quantity cannot be greater than Buy Quantity.","sell-exceeds-buy");
    }

    if (!dataQualityIsEmpty(trade.exitDate)) {
      if (!dataQualityValidDate(trade.exitDate)) {
        addDataQualityIssue(result.errors,trade,"exitDate","Invalid Exit Date","The saved exit date is not a valid YYYY-MM-DD date.","invalid-exit-date");
      } else if (dataQualityValidDate(trade.date) && trade.exitDate < trade.date) {
        addDataQualityIssue(result.errors,trade,"exitDate","Exit Date Before Trade Date","Exit Date cannot be earlier than Trade Date.","exit-before-entry");
      }
    }

    // A completed non-intraday position without an exit date is a warning,
    // not an error. Intraday records intentionally do not use Exit Date.
    if ((trade.mode === "swing" || trade.mode === "longterm") && purchasedQty > 0 && soldQty >= purchasedQty && soldQty > 0 && dataQualityIsEmpty(trade.exitDate)) {
      addDataQualityIssue(result.warnings,trade,"exitDate","Exit Date Not Recorded","The recorded sell quantity closes the position, but no Exit Date is saved.","missing-exit-date");
    }

    // Duplicate signature is intentionally strict: same mode, date, stock,
    // voucher and buy/sell values. Only later matching records are listed.
    const stock = String(trade.stockName || "").trim().toLowerCase();
    const date = String(trade.date || "").trim();
    if (stock && date && buyQty.valid && buyPrice.valid && sellQty.valid && sellPrice.valid) {
      const signature = [trade.mode || "intraday",date,stock,String(trade.voucherNumber || "").trim().toLowerCase(),buyQty.value,buyPrice.value,sellQty.value,sellPrice.value].join("|");
      const first = duplicateGroups.get(signature);
      if (first) {
        addDataQualityIssue(result.duplicates,trade,"trade","Possible Duplicate Trade",`This record has the same trade details as ${dataQualityTradeLabel(first)}. Review both records; TradeBook will not delete either one automatically.`,"duplicate-trade",{relatedTradeId:String(first.id ?? "")});
      } else {
        duplicateGroups.set(signature,trade);
      }
    }
  });

  dataQualityIssues = result;
  dataQualityLastCheckedAt = new Date();
  return result;
}

function dataQualityFormatLastCheck() {
  if (!dataQualityLastCheckedAt) return "Not checked yet.";
  return "Last checked: " + dataQualityLastCheckedAt.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
}

function dataQualityCategoryCount(key) {
  return Array.isArray(dataQualityIssues[key]) ? dataQualityIssues[key].length : 0;
}

function renderDataQualityPage() {
  const overview = $("dataQualityOverviewView");
  const detail = $("dataQualityCategoryView");
  const scan = $("dataQualityScanView");
  if (!overview || !detail || !scan) return;

  const isScanning = dataQualityScanState === "running" || dataQualityScanState === "complete";
  const isCategory = !isScanning && Boolean(dataQualityCurrentCategory && DATA_QUALITY_CATEGORIES[dataQualityCurrentCategory]);
  overview.classList.toggle("hidden",isScanning || isCategory);
  detail.classList.toggle("hidden",isScanning || !isCategory);
  scan.classList.toggle("hidden",!isScanning);

  if (isScanning) return;
  if (isCategory) {
    renderDataQualityCategory(dataQualityCurrentCategory);
    return;
  }

  $("dataQualityResultsPanel")?.classList.toggle("hidden", !dataQualityLastCheckedAt);
  const scanned = $("dataQualityTradesScanned");
  if (scanned) scanned.textContent = String(Array.isArray(trades) ? trades.length : 0);
  const last = $("dataQualityLastCheck");
  if (last) last.textContent = dataQualityFormatLastCheck();

  const summary = $("dataQualitySummary");
  if (summary) {
    summary.innerHTML = Object.entries(DATA_QUALITY_CATEGORIES).map(([key,config]) => `
      <div class="dq-summary-card dq-${config.tone}">
        <span class="dq-summary-icon" aria-hidden="true">${config.icon}</span>
        <strong>${dataQualityCategoryCount(key)}</strong>
        <span>${safeText(config.label)}</span>
      </div>`).join("");
  }

  const cards = $("dataQualityCategoryCards");
  if (cards) {
    cards.innerHTML = Object.entries(DATA_QUALITY_CATEGORIES).map(([key,config]) => `
      <button type="button" class="dq-category-card dq-${config.tone}" data-quality-category="${key}">
        <span class="dq-category-symbol" aria-hidden="true">${config.icon}</span>
        <span class="dq-category-card-copy"><strong>${safeText(config.label)}</strong><small>${safeText(config.description)}</small></span>
        <span class="dq-category-total">${dataQualityCategoryCount(key)}</span><b aria-hidden="true">›</b>
      </button>`).join("");
  }
}

function updateDataQualityScanUI(progress, activeStep, complete=false) {
  const ring = $("dataQualityProgressRing");
  const percent = $("dataQualityProgressPercent");
  const message = $("dataQualityScanMessage");
  const status = $("dataQualityScanStatus");
  const steps = document.querySelectorAll("[data-dq-scan-step]");
  const total = Array.isArray(trades) ? trades.length : 0;

  if (ring) {
    ring.style.setProperty("--dq-progress", `${progress}%`);
    ring.classList.toggle("is-complete", complete);
  }
  if (percent) percent.textContent = `${progress}%`;
  if (message) message.textContent = complete
    ? `Scanned ${total} trades. Your results are ready.`
    : `Please wait, checking ${total} trades for data issues.`;
  if (status) status.textContent = complete ? "Check Completed" : "Scanning Your Data…";

  steps.forEach((step,index) => {
    step.classList.toggle("is-done", complete || index < activeStep);
    step.classList.toggle("is-active", !complete && index === activeStep);
    const marker = step.querySelector(".dq-scan-step-state");
    if (marker) marker.textContent = (complete || index < activeStep) ? "✓" : (index === activeStep ? "◌" : "○");
  });
  $("dataQualityScanOkBtn")?.classList.toggle("hidden", !complete);
}

async function startDataQualityScan() {
  if (dataQualityScanState === "running") return;
  const runToken = ++dataQualityScanRunToken;
  const stages = [
    "Loading trade data",
    "Checking required fields",
    "Validating data format",
    "Finding duplicate trades",
    "Checking logical errors",
    "Verifying data consistency"
  ];

  dataQualityCurrentCategory = null;
  dataQualityScanState = "running";
  renderDataQualityPage();
  updateDataQualityScanUI(0,0,false);

  for (let index=0; index<stages.length; index++) {
    if (runToken !== dataQualityScanRunToken) return;
    updateDataQualityScanUI(Math.round(((index+1)/stages.length)*92),index,false);
    await new Promise(resolve => setTimeout(resolve,160));
  }

  if (runToken !== dataQualityScanRunToken) return;
  runDataQualityCheck();
  dataQualityScanState = "complete";
  updateDataQualityScanUI(100,stages.length,true);
}

function renderDataQualityCategory(key) {
  const root = $("dataQualityCategoryView");
  const config = DATA_QUALITY_CATEGORIES[key];
  if (!root || !config) return;
  const list = dataQualityIssues[key] || [];
  const count = list.length;
  const rows = list.map((issue,index) => {
    const trade = trades.find(item => String(item?.id ?? "") === String(issue.id));
    const tradeIdLabel = issue.tradeLabel || `Trade ${issue.id || index+1}`;
    return `<article class="dq-issue-row">
      <div class="dq-issue-main">
        <div class="dq-issue-heading"><strong>${safeText(issue.title)}</strong><span>${safeText(tradeIdLabel)}</span></div>
        <p>${safeText(issue.description)}</p>
        <div class="dq-issue-meta"><span>Stock: ${safeText(issue.stockName || "Unknown")}</span>${issue.date ? `<span>Date: ${safeText(issue.date)}</span>` : ""}${issue.field ? `<span>Field: ${safeText(issue.field)}</span>` : ""}</div>
      </div>
      <button type="button" class="dq-edit-btn" data-dq-edit-trade="${safeText(issue.id)}" ${trade ? "" : "disabled"}>Edit</button>
    </article>`;
  }).join("");

  root.innerHTML = `
    <div class="dq-category-heading">
      <button type="button" class="dq-back-btn dq-icon-only-back" data-quality-back aria-label="Back to Results" title="Back to Results" style="width:42px;height:42px;padding:0;display:grid;place-items:center;font-size:25px;line-height:1">‹</button>
      <div><span class="dq-category-kicker">DATA QUALITY RESULTS</span><h2>${safeText(config.label)}</h2><p>${safeText(config.description)}</p></div>
      <strong class="dq-category-count dq-${config.tone}">${count} ${count === 1 ? safeText(config.singular) : safeText(config.label)}</strong>
    </div>
    <div class="dq-issue-list-heading"><strong>${count} issue${count === 1 ? "" : "s"} found</strong><span>Open a trade with Edit, then use Save Changes in the trade form.</span></div>
    <div class="dq-issue-list">${rows || `<div class="dq-empty-state"><span aria-hidden="true">✓</span><strong>No ${safeText(config.label.toLowerCase())} found</strong><p>Run the check again after updating your trading records.</p></div>`}</div>
    <div class="dq-category-actions"><button type="button" class="primary-btn" data-quality-run-check>Recheck Data</button></div>`;
}

function openDataQualityCategory(key) {
  if (!DATA_QUALITY_CATEGORIES[key]) return;
  dataQualityCurrentCategory = key;
  renderDataQualityPage();
}

function setupDataQualityInteractions() {
  if (window.__tradeBookDataQualityBound) return;
  window.__tradeBookDataQualityBound = true;
  document.addEventListener("click",event => {
    const home = event.target.closest("[data-quality-home]");
    if (home) {
      event.preventDefault();
      showTradeBookHome();
      return;
    }
    const run = event.target.closest("[data-quality-run-check]");
    if (run) {
      event.preventDefault();
      startDataQualityScan();
      return;
    }
    const scanOk = event.target.closest("[data-quality-scan-ok]");
    if (scanOk) {
      event.preventDefault();
      if (dataQualityScanState !== "complete") return;
      dataQualityScanState = "idle";
      dataQualityCurrentCategory = null;
      renderDataQualityPage();
      showToast("Data quality results are ready.");
      return;
    }
    const category = event.target.closest("[data-quality-category]");
    if (category) {
      event.preventDefault();
      openDataQualityCategory(category.dataset.qualityCategory);
      return;
    }
    const back = event.target.closest("[data-quality-back]");
    if (back) {
      event.preventDefault();
      dataQualityCurrentCategory = null;
      renderDataQualityPage();
      return;
    }
    const edit = event.target.closest("[data-dq-edit-trade]");
    if (edit) {
      event.preventDefault();
      const trade = trades.find(item => String(item?.id ?? "") === String(edit.dataset.dqEditTrade || ""));
      if (!trade) {
        showToast("This trade is no longer available. Run the check again.");
        dataQualityCurrentCategory = null;
        startDataQualityScan();
        return;
      }
      dataQualityEditMode = true;
      dataQualityReturnCategory = dataQualityCurrentCategory || "overview";
      editTrade(trade.id);
    }
  });
}

/* ==========================================
   TRADING CALENDAR
   Reads existing trade records only. It does not
   change the manual tradeResult or stored P&L.
========================================== */

function calendarTradeDate(trade) {
  const mode = trade?.mode || "intraday";
  const raw = (mode === "swing" || mode === "longterm")
    ? (trade.exitDate || trade.customValues?.exitDate || trade.customValues?.exit_date || trade.date || "")
    : (trade.date || "");
  const value = String(raw || "").trim();
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return "";
  const [year, month, day] = match[1].split("-").map(Number);
  const valid = new Date(year, month - 1, day);
  if (valid.getFullYear() !== year || valid.getMonth() + 1 !== month || valid.getDate() !== day) return "";
  return match[1];
}

function calendarAggregate(list) {
  return list.reduce((result, trade) => {
    result.net += numberValue(trade.netPL);
    result.gross += numberValue(trade.grossPL);
    result.charges += numberValue(trade.totalCharges);
    result.count += 1;
    return result;
  }, {net:0, gross:0, charges:0, count:0});
}

function calendarTradesForPeriod(year, month = null) {
  const yearText = String(year);
  return trades.filter(trade => {
    const date = calendarTradeDate(trade);
    if (!date || date.slice(0, 4) !== yearText) return false;
    return month === null || Number(date.slice(5, 7)) === Number(month);
  });
}

function calendarTradesByDay(year, month) {
  const map = new Map();
  calendarTradesForPeriod(year, month).forEach(trade => {
    const date = calendarTradeDate(trade);
    if (!date) return;
    if (!map.has(date)) map.set(date, []);
    map.get(date).push(trade);
  });
  return map;
}

function calendarMonthLabel(month) {
  return CALENDAR_MONTH_NAMES[Number(month) - 1] || "January";
}

function calendarYearOptions() {
  const years = new Set();
  for (let year = 2000; year <= 2100; year += 1) years.add(year);
  years.add(calendarSelectedYear);
  trades.forEach(trade => {
    const date = calendarTradeDate(trade);
    const year = Number(date.slice(0, 4));
    if (date && Number.isFinite(year)) years.add(year);
  });
  return Array.from(years).sort((a, b) => a - b);
}

function calendarFormatSigned(value, compact = false) {
  const amount = numberValue(value);
  const fractionDigits = compact && Number.isInteger(amount) ? 0 : 2;
  const formatted = Math.abs(amount).toLocaleString("en-IN", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: 2
  });
  if (amount > 0) return `+₹${formatted}`;
  if (amount < 0) return `-₹${formatted}`;
  return `₹${formatted}`;
}

function calendarFormatCharges(value) {
  return `₹${Math.abs(numberValue(value)).toLocaleString("en-IN", {minimumFractionDigits:2, maximumFractionDigits:2})}`;
}

function calendarValueClass(value) {
  const amount = numberValue(value);
  return amount > 0 ? "calendar-profit" : amount < 0 ? "calendar-loss" : "calendar-neutral";
}

function calendarDefaultDayForSelectedMonth() {
  const now = new Date();
  if (now.getFullYear() === calendarSelectedYear && now.getMonth() + 1 === calendarSelectedMonth) {
    return `${calendarSelectedYear}-${String(calendarSelectedMonth).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }
  const keys = Array.from(calendarTradesByDay(calendarSelectedYear, calendarSelectedMonth).keys()).sort();
  return keys[0] || `${calendarSelectedYear}-${String(calendarSelectedMonth).padStart(2, "0")}-01`;
}

function calendarRenderYearSelect(selectId) {
  const select = $(selectId);
  if (!select) return;
  const years = calendarYearOptions();
  select.innerHTML = years.map(year => `<option value="${year}">${year}</option>`).join("");
  select.value = String(calendarSelectedYear);
}

function calendarRenderSummary(summary) {
  const net = $("calendarSummaryNet");
  const gross = $("calendarSummaryGross");
  const charges = $("calendarSummaryCharges");
  if (net) {
    net.textContent = calendarFormatSigned(summary.net);
    net.className = calendarValueClass(summary.net);
  }
  if (gross) {
    gross.textContent = calendarFormatSigned(summary.gross);
    gross.className = calendarValueClass(summary.gross);
  }
  if (charges) charges.textContent = calendarFormatCharges(summary.charges);
}

function calendarRenderDetails(titleId, rowsId, title, summary) {
  const titleEl = $(titleId);
  const rowsEl = $(rowsId);
  if (titleEl) titleEl.textContent = title;
  if (!rowsEl) return;
  rowsEl.innerHTML = `
    <div class="calendar-detail-row"><span>Net Profit and Loss</span><strong class="${calendarValueClass(summary.net)}">${calendarFormatSigned(summary.net)}</strong></div>
    <div class="calendar-detail-row"><span>Gross Profit or Loss</span><strong class="${calendarValueClass(summary.gross)}">${calendarFormatSigned(summary.gross)}</strong></div>
    <div class="calendar-detail-row"><span>Total Charges</span><strong>${calendarFormatCharges(summary.charges)}</strong></div>`;
}

function calendarRenderMonthView() {
  const year = calendarSelectedYear;
  const month = calendarSelectedMonth;
  const monthName = calendarMonthLabel(month);
  const monthTrades = calendarTradesForPeriod(year, month);
  calendarRenderSummary(calendarAggregate(monthTrades));

  const heading = $("calendarMonthHeading");
  if (heading) heading.textContent = `${monthName} ${year}`;

  const grid = $("calendarDaysGrid");
  if (grid) {
    const firstWeekday = new Date(year, month - 1, 1).getDay();
    const daysInMonth = new Date(year, month, 0).getDate();
    const byDay = calendarTradesByDay(year, month);
    const html = [];
    for (let i = 0; i < firstWeekday; i += 1) html.push('<span class="calendar-day-spacer" aria-hidden="true"></span>');
    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const dayTrades = byDay.get(dateKey) || [];
      const totals = calendarAggregate(dayTrades);
      const selected = dateKey === calendarSelectedDay;
      const tone = dayTrades.length ? (totals.net > 0 ? "calendar-day-profit" : totals.net < 0 ? "calendar-day-loss" : "calendar-day-flat") : "calendar-day-empty";
      const amount = dayTrades.length ? `<small>${calendarFormatSigned(totals.net, true)}</small>` : "";
      html.push(`<button type="button" class="calendar-day-cell ${tone}${selected ? " selected" : ""}" data-calendar-date="${dateKey}" aria-pressed="${selected ? "true" : "false"}" aria-label="${day} ${monthName} ${year}${dayTrades.length ? `, ${calendarFormatSigned(totals.net)}` : ", no trades"}"><span>${day}</span>${amount}</button>`);
    }
    grid.innerHTML = html.join("");
  }

  const selected = calendarSelectedDay && calendarSelectedDay.slice(0, 7) === `${year}-${String(month).padStart(2, "0")}`;
  if (selected) {
    const dayTrades = calendarTradesByDay(year, month).get(calendarSelectedDay) || [];
    const summary = calendarAggregate(dayTrades);
    const parts = calendarSelectedDay.split("-").map(Number);
    const title = `${parts[2]} ${monthName} ${year} – Day Details`;
    calendarRenderDetails("calendarDayDetailsTitle", "calendarDayDetailsRows", title, summary);
  } else {
    calendarRenderDetails("calendarDayDetailsTitle", "calendarDayDetailsRows", "Select a date – Day Details", {net:0,gross:0,charges:0,count:0});
  }
}

function calendarRenderYearView() {
  const year = calendarSelectedYear;
  const yearTrades = calendarTradesForPeriod(year);
  calendarRenderSummary(calendarAggregate(yearTrades));
  const heading = $("calendarYearHeading");
  if (heading) heading.textContent = `Yearly Performance – ${year}`;

  const grid = $("calendarYearMonths");
  if (grid) {
    grid.innerHTML = CALENDAR_MONTH_NAMES.map((monthName, index) => {
      const month = index + 1;
      const monthTrades = calendarTradesForPeriod(year, month);
      const summary = calendarAggregate(monthTrades);
      const active = month === calendarSelectedYearMonth;
      const tone = !monthTrades.length ? "calendar-month-no-trades" : summary.net > 0 ? "calendar-month-profit" : summary.net < 0 ? "calendar-month-loss" : "calendar-month-flat";
      return `<button type="button" class="calendar-year-month-card ${tone}${active ? " selected" : ""}" data-calendar-year-month="${month}" aria-pressed="${active ? "true" : "false"}"><span class="calendar-year-month-name">${monthName} ${year}</span><strong class="${calendarValueClass(summary.net)}">${calendarFormatSigned(summary.net, true)}</strong><small>Trades: ${summary.count}</small></button>`;
    }).join("");
  }

  const monthTrades = calendarTradesForPeriod(year, calendarSelectedYearMonth);
  const summary = calendarAggregate(monthTrades);
  const title = `${calendarMonthLabel(calendarSelectedYearMonth)} ${year} – Month Details`;
  calendarRenderDetails("calendarYearMonthDetailsTitle", "calendarYearMonthDetailsRows", title, summary);
}

function renderTradingCalendar() {
  const section = $("tradingCalendarSection");
  if (!section) return;
  if (!calendarInitialized) {
    calendarSelectedDay = calendarDefaultDayForSelectedMonth();
    calendarInitialized = true;
  }

  const monthButton = document.querySelector('[data-calendar-view="month"]');
  const yearButton = document.querySelector('[data-calendar-view="year"]');
  monthButton?.classList.toggle("active", calendarViewMode === "month");
  yearButton?.classList.toggle("active", calendarViewMode === "year");
  monthButton?.setAttribute("aria-pressed", calendarViewMode === "month" ? "true" : "false");
  yearButton?.setAttribute("aria-pressed", calendarViewMode === "year" ? "true" : "false");

  const monthControls = $("calendarMonthControls");
  const yearControls = $("calendarYearControls");
  const monthView = $("calendarMonthView");
  const yearView = $("calendarYearView");
  monthControls?.classList.toggle("hidden", calendarViewMode !== "month");
  yearControls?.classList.toggle("hidden", calendarViewMode !== "year");
  monthView?.classList.toggle("hidden", calendarViewMode !== "month");
  yearView?.classList.toggle("hidden", calendarViewMode !== "year");

  const monthSelect = $("calendarMonthSelect");
  if (monthSelect) {
    monthSelect.innerHTML = CALENDAR_MONTH_NAMES.map((name, index) => `<option value="${index + 1}">${name}</option>`).join("");
    monthSelect.value = String(calendarSelectedMonth);
  }
  calendarRenderYearSelect("calendarMonthYearSelect");
  calendarRenderYearSelect("calendarYearOnlySelect");

  if (calendarViewMode === "month") calendarRenderMonthView();
  else calendarRenderYearView();
}

function setupTradingCalendarInteractions() {
  if (window.__tradeBookCalendarInteractionsBound) return;
  window.__tradeBookCalendarInteractionsBound = true;

  document.addEventListener("click", event => {
    const viewButton = event.target.closest("[data-calendar-view]");
    if (viewButton) {
      const nextView = viewButton.dataset.calendarView === "year" ? "year" : "month";
      if (nextView === "year") {
        calendarSelectedYearMonth = calendarSelectedMonth;
      } else {
        calendarSelectedMonth = calendarSelectedYearMonth;
      }
      calendarViewMode = nextView;
      if (calendarViewMode === "month" && (!calendarSelectedDay || calendarSelectedDay.slice(0, 7) !== `${calendarSelectedYear}-${String(calendarSelectedMonth).padStart(2, "0")}`)) {
        calendarSelectedDay = calendarDefaultDayForSelectedMonth();
      }
      renderTradingCalendar();
      return;
    }

    const dayButton = event.target.closest("[data-calendar-date]");
    if (dayButton) {
      calendarSelectedDay = dayButton.dataset.calendarDate;
      renderTradingCalendar();
      return;
    }

    const monthCard = event.target.closest("[data-calendar-year-month]");
    if (monthCard) {
      calendarSelectedYearMonth = Number(monthCard.dataset.calendarYearMonth);
      renderTradingCalendar();
    }
  });

  document.addEventListener("change", event => {
    if (event.target.id === "calendarMonthSelect") {
      calendarSelectedMonth = Number(event.target.value) || 1;
      calendarSelectedYearMonth = calendarSelectedMonth;
      calendarSelectedDay = calendarDefaultDayForSelectedMonth();
      renderTradingCalendar();
    } else if (event.target.id === "calendarMonthYearSelect" || event.target.id === "calendarYearOnlySelect") {
      calendarSelectedYear = Number(event.target.value) || new Date().getFullYear();
      if (event.target.id === "calendarMonthYearSelect") calendarSelectedDay = calendarDefaultDayForSelectedMonth();
      renderTradingCalendar();
    }
  });
}

function getPerformanceDate(trade) {
  // Intraday keeps the entry/trade date. Swing and Long Term use Exit Date
  // for performance ordering and period-based views, with a safe fallback
  // to the existing trade date for older records.
  if (currentMode === "swing" || currentMode === "longterm") {
    return trade.exitDate ||
      trade.customValues?.exitDate ||
      trade.customValues?.exit_date ||
      trade.date ||
      "";
  }
  return trade.date || "";
}

function getDashboardDate(trade) {
  return getPerformanceDate(trade);
}


function getManualTradeResult(trade) {
  const value = trade?.tradeResult ?? trade?.customValues?.tradeResult ?? "";
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "win") return "win";
  if (normalized === "loss") return "loss";
  if (normalized === "breakeven" || normalized === "break even" || normalized === "break-even") return "breakeven";
  return "unmarked";
}

function countManualTradeResults(list) {
  return {
    wins: list.filter(trade => getManualTradeResult(trade) === "win").length,
    losses: list.filter(trade => getManualTradeResult(trade) === "loss").length
  };
}

function renderModeDashboard(mode) {
  if (typeof customDashboardApplyToSection === "function" && customDashboardApplyToSection(mode)) return;
  const list = trades.filter(trade => (trade.mode || "intraday") === mode);
  const total = list.length;
  const gross = list.reduce((s,t) => s + numberValue(t.grossPL),0);
  const charges = list.reduce((s,t) => s + numberValue(t.totalCharges),0);
  const net = list.reduce((s,t) => s + numberValue(t.netPL),0);
  const {wins, losses} = countManualTradeResults(list);
  const winRate = total ? wins / total * 100 : 0;
  const lossRate = total ? losses / total * 100 : 0;
  const prefix = mode === "swing" ? "swing" : "longterm";
  const values = {
    [`${prefix}DashTotalTrades`]: total,
    [`${prefix}DashWins`]: wins,
    [`${prefix}DashLosses`]: losses,
    [`${prefix}DashWinRate`]: winRate.toFixed(1) + "%",
    [`${prefix}DashLossRate`]: lossRate.toFixed(1) + "%",
    [`${prefix}DashGrossPL`]: money(gross),
    [`${prefix}DashCharges`]: money(charges),
    [`${prefix}DashNetPL`]: money(net)
  };
  Object.entries(values).forEach(([id,value]) => {
    if ($(id)) $(id).textContent = value;
  });
  const netEl = $(`${prefix}DashNetPL`);
  if (netEl) netEl.className = net >= 0 ? "profit" : "loss";
}



/* ==========================================
   CUSTOM DASHBOARD BUILDER
   Separate configuration for Intraday, Swing and Long-Term.
   Saves only account-scoped dashboard presentation settings. It does not
   rewrite trades, manual Win/Loss results, P&L values or IndexedDB records.
========================================== */
const CUSTOM_DASHBOARD_STORAGE_KEY = "TradeBookCustomDashboardSettings";
const CUSTOM_DASHBOARD_WIDGETS = [
  {key:"totalTrades",label:"Total Trades",group:"Performance",kind:"metric",format:"number",icon:"▦",description:"All recorded trades for this trading type."},
  {key:"winningTrades",label:"Winning Trades",group:"Performance",kind:"metric",format:"number",icon:"↗",description:"Trades manually marked Win."},
  {key:"losingTrades",label:"Losing Trades",group:"Performance",kind:"metric",format:"number",icon:"↘",description:"Trades manually marked Loss."},
  {key:"breakevenTrades",label:"Breakeven Trades",group:"Performance",kind:"metric",format:"number",icon:"＝",description:"Trades manually marked Breakeven."},
  {key:"unmarkedTrades",label:"Unmarked Results",group:"Performance",kind:"metric",format:"number",icon:"…",description:"Trades without a manual Win/Loss result."},
  {key:"winRate",label:"Win Rate",group:"Performance",kind:"metric",format:"percent",icon:"◎",description:"Manually marked wins divided by total trades."},
  {key:"lossRate",label:"Loss Rate",group:"Performance",kind:"metric",format:"percent",icon:"◉",description:"Manually marked losses divided by total trades."},
  {key:"grossProfit",label:"Gross Profit",group:"Profit & Loss",kind:"metric",format:"money",icon:"＋",description:"Sum of positive Gross P&L values."},
  {key:"grossLoss",label:"Gross Loss",group:"Profit & Loss",kind:"metric",format:"money",icon:"−",description:"Absolute sum of negative Gross P&L values."},
  {key:"netProfit",label:"Net Profit / Loss",group:"Profit & Loss",kind:"metric",format:"moneySigned",icon:"₹",description:"Sum of recorded Net P&L values."},
  {key:"totalCharges",label:"Total Charges",group:"Profit & Loss",kind:"metric",format:"money",icon:"⌑",description:"Sum of recorded trade charges."},
  {key:"averageProfit",label:"Average Profit / Winning Trade",group:"Profit & Loss",kind:"metric",format:"money",icon:"↗",description:"Average positive Net P&L for manually marked wins."},
  {key:"averageLoss",label:"Average Loss / Losing Trade",group:"Profit & Loss",kind:"metric",format:"money",icon:"↘",description:"Average absolute negative Net P&L for manually marked losses."},
  {key:"profitFactor",label:"Profit Factor",group:"Profit & Loss",kind:"metric",format:"factor",icon:"ƒ",description:"Gross Profit divided by Gross Loss."},
  {key:"bestTrade",label:"Best Trade",group:"Trade Quality",kind:"metric",format:"moneySigned",icon:"★",description:"Highest recorded Net P&L trade."},
  {key:"worstTrade",label:"Worst Trade",group:"Trade Quality",kind:"metric",format:"moneySigned",icon:"☆",description:"Lowest recorded Net P&L trade."},
  {key:"averageRiskReward",label:"Average Risk / Reward",group:"Trade Quality",kind:"metric",format:"factor",icon:"⚖",description:"Average parsed Risk / Reward field where it is recorded."},
  {key:"averageHoldingDays",label:"Average Holding Period",group:"Trade Quality",kind:"metric",format:"days",icon:"◷",description:"Average difference between trade date and exit date where both exist."},
  {key:"averageTradesPerMonth",label:"Average Trades / Month",group:"Trade Quality",kind:"metric",format:"decimal",icon:"▤",description:"Average number of recorded trades per active calendar month."},
  {key:"totalCapital",label:"Total Capital Recorded",group:"Capital & Risk",kind:"metric",format:"money",icon:"▣",description:"Sum of Capital fields recorded on trades."},
  {key:"averageCapital",label:"Average Capital / Trade",group:"Capital & Risk",kind:"metric",format:"money",icon:"◫",description:"Average of non-zero Capital fields recorded on trades."},
  {key:"maxDrawdown",label:"Maximum Drawdown",group:"Capital & Risk",kind:"metric",format:"money",icon:"⌄",description:"Largest peak-to-trough decline in cumulative recorded Net P&L, starting at zero."},
  {key:"longestWinStreak",label:"Longest Winning Streak",group:"Trading Behaviour",kind:"metric",format:"number",icon:"⇈",description:"Longest consecutive sequence of manually marked wins."},
  {key:"longestLossStreak",label:"Longest Losing Streak",group:"Trading Behaviour",kind:"metric",format:"number",icon:"⇊",description:"Longest consecutive sequence of manually marked losses."},
  {key:"equityCurve",label:"Equity Curve",group:"Charts & Analysis",kind:"chart",chart:"equity",icon:"⌁",description:"Cumulative Net P&L in date order."},
  {key:"dailyPnl",label:"Daily P&L",group:"Charts & Analysis",kind:"chart",chart:"daily",icon:"▥",description:"Net P&L grouped by performance date."},
  {key:"monthlyPnl",label:"Monthly P&L",group:"Charts & Analysis",kind:"chart",chart:"monthly",icon:"▥",description:"Net P&L grouped by month."},
  {key:"yearlyPnl",label:"Yearly P&L",group:"Charts & Analysis",kind:"chart",chart:"yearly",icon:"▥",description:"Net P&L grouped by year."},
  {key:"winLossDistribution",label:"Win / Loss Distribution",group:"Charts & Analysis",kind:"chart",chart:"distribution",icon:"◒",description:"Counts from manually marked Win, Loss and Breakeven results."},
  {key:"tradingActivity",label:"Trading Activity",group:"Charts & Analysis",kind:"chart",chart:"activity",icon:"▦",description:"Trade counts grouped by month."},
  {key:"recentTrades",label:"Recent Trades",group:"Trade History",kind:"list",icon:"☷",description:"Latest recorded trades for this trading type."},
  {key:"monthlySummary",label:"Monthly Summary",group:"Trade History",kind:"list",icon:"▤",description:"Net P&L and trade count for recent months."}
];

const CUSTOM_DASHBOARD_ACCENTS = [
  {key:"blue",label:"Blue",value:"#3b82f6"},
  {key:"cyan",label:"Cyan",value:"#119cff"},
  {key:"green",label:"Green",value:"#22c55e"},
  {key:"purple",label:"Purple",value:"#a78bfa"},
  {key:"orange",label:"Orange",value:"#f59e0b"},
  {key:"red",label:"Red",value:"#ef4444"}
];
const CUSTOM_DASHBOARD_DEFAULT_SELECTION = ["totalTrades","winningTrades","losingTrades","winRate","lossRate","grossProfit","totalCharges","netProfit"];
let customDashboardState = { page:"types", mode:"intraday", tab:"widgets", draft:null, draggedKey:"", returnView:null };

function customDashboardTypeLabel(mode){
  return mode === "swing" ? "Swing Trading" : mode === "longterm" ? "Long-Term Trading" : "Intraday Trading";
}
function customDashboardDefaultConfig(mode){
  const name = mode === "swing" ? "My Swing Dashboard" : mode === "longterm" ? "My Long-Term Dashboard" : "My Intraday Dashboard";
  const spans = {};
  CUSTOM_DASHBOARD_WIDGETS.forEach(widget => {
    if(widget.kind === "chart" || widget.kind === "list") spans[widget.key] = 2;
  });
  return {
    dashboardName:name,
    selectedWidgets:[...CUSTOM_DASHBOARD_DEFAULT_SELECTION],
    order:[...CUSTOM_DASHBOARD_DEFAULT_SELECTION],
    columns:2,
    widgetSpans:spans,
    cardStyle:"default",
    accent:"blue",
    chartStyle:"line",
    showIcons:true,
    showBorders:true,
    compactMode:false,
    enabled:false
  };
}
function customDashboardNormalizeConfig(source, mode){
  const base = customDashboardDefaultConfig(mode);
  const input = source && typeof source === "object" ? source : {};
  const validKeys = new Set(CUSTOM_DASHBOARD_WIDGETS.map(widget => widget.key));
  const selected = Array.isArray(input.selectedWidgets) ? input.selectedWidgets.filter(key => validKeys.has(key)) : base.selectedWidgets;
  const uniqueSelected = [...new Set(selected)];
  const rawOrder = Array.isArray(input.order) ? input.order.filter(key => validKeys.has(key) && uniqueSelected.includes(key)) : uniqueSelected;
  const order = [...new Set(rawOrder)];
  uniqueSelected.forEach(key => { if(!order.includes(key)) order.push(key); });
  const rawSpans = input.widgetSpans && typeof input.widgetSpans === "object" ? input.widgetSpans : {};
  const widgetSpans = {};
  order.forEach(key => { widgetSpans[key] = [1,2,3].includes(Number(rawSpans[key])) ? Number(rawSpans[key]) : (base.widgetSpans[key] || 1); });
  const allowedCards = ["default","elevated","glass","border"];
  const allowedAccents = CUSTOM_DASHBOARD_ACCENTS.map(item => item.key);
  const allowedCharts = ["line","bar","area","mixed"];
  return {
    dashboardName:String(input.dashboardName || base.dashboardName).trim().slice(0,60) || base.dashboardName,
    selectedWidgets:uniqueSelected,
    order,
    columns:[1,2,3].includes(Number(input.columns)) ? Number(input.columns) : base.columns,
    widgetSpans,
    cardStyle:allowedCards.includes(input.cardStyle) ? input.cardStyle : base.cardStyle,
    accent:allowedAccents.includes(input.accent) ? input.accent : base.accent,
    chartStyle:allowedCharts.includes(input.chartStyle) ? input.chartStyle : base.chartStyle,
    showIcons:input.showIcons !== false,
    showBorders:input.showBorders !== false,
    compactMode:input.compactMode === true,
    enabled:input.enabled === true
  };
}
function customDashboardReadAllSettings(){
  const saved = readJSON(CUSTOM_DASHBOARD_STORAGE_KEY,{});
  return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
}
function customDashboardLoadConfig(mode){
  const saved = customDashboardReadAllSettings();
  return customDashboardNormalizeConfig(saved[mode],mode);
}
function customDashboardPersist(mode, config){
  const all = customDashboardReadAllSettings();
  all[mode] = customDashboardNormalizeConfig({...config,enabled:true},mode);
  writeJSON(CUSTOM_DASHBOARD_STORAGE_KEY,all);
  return all[mode];
}
function customDashboardResetSaved(mode){
  const all = customDashboardReadAllSettings();
  delete all[mode];
  writeJSON(CUSTOM_DASHBOARD_STORAGE_KEY,all);
}
function customDashboardWidget(key){
  return CUSTOM_DASHBOARD_WIDGETS.find(widget => widget.key === key) || null;
}
function customDashboardModeTradeDate(trade, mode){
  if(mode === "swing" || mode === "longterm"){
    return String(trade.exitDate || trade.customValues?.exitDate || trade.customValues?.exit_date || trade.date || "").slice(0,10);
  }
  return String(trade.date || "").slice(0,10);
}
function customDashboardRiskRewardValue(trade){
  const raw = trade.riskReward ?? trade.customValues?.riskReward ?? trade.customValues?.risk_reward ?? "";
  const text = String(raw).trim();
  if(!text) return null;
  const pair = text.match(/([0-9]*\.?[0-9]+)\s*[:/]\s*([0-9]*\.?[0-9]+)/);
  if(pair){
    const risk = Number(pair[1]), reward = Number(pair[2]);
    return risk > 0 && reward >= 0 ? reward/risk : null;
  }
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}
function customDashboardSummarize(mode){
  const list = trades.filter(trade => String(trade.mode || "intraday").toLowerCase() === mode);
  const chronological = list.slice().sort((a,b) => customDashboardModeTradeDate(a,mode).localeCompare(customDashboardModeTradeDate(b,mode)) || String(a.voucherNumber||"").localeCompare(String(b.voucherNumber||"")));
  const results = list.map(getManualTradeResult);
  const wins = list.filter(trade => getManualTradeResult(trade) === "win");
  const losses = list.filter(trade => getManualTradeResult(trade) === "loss");
  const breakevens = list.filter(trade => getManualTradeResult(trade) === "breakeven");
  const unmarked = list.filter(trade => getManualTradeResult(trade) === "unmarked");
  const grossProfit = list.reduce((sum,trade) => sum + Math.max(0,numberValue(trade.grossPL)),0);
  const grossLoss = list.reduce((sum,trade) => sum + Math.abs(Math.min(0,numberValue(trade.grossPL))),0);
  const netProfit = list.reduce((sum,trade) => sum + numberValue(trade.netPL),0);
  const totalCharges = list.reduce((sum,trade) => sum + numberValue(trade.totalCharges),0);
  const winNet = wins.reduce((sum,trade) => sum + Math.max(0,numberValue(trade.netPL)),0);
  const lossNet = losses.reduce((sum,trade) => sum + Math.abs(Math.min(0,numberValue(trade.netPL))),0);
  const riskRewardValues = list.map(customDashboardRiskRewardValue).filter(value => value !== null);
  const capitalValues = list.map(trade => numberValue(trade.capital)).filter(value => value > 0);
  const holdingValues = list.map(trade => {
    const entry = String(trade.date || "").slice(0,10);
    const exit = String(trade.exitDate || trade.customValues?.exitDate || trade.customValues?.exit_date || "").slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(entry) || !/^\d{4}-\d{2}-\d{2}$/.test(exit)) return null;
    return Math.max(0,Math.round((new Date(exit+"T00:00:00")-new Date(entry+"T00:00:00"))/86400000));
  }).filter(value => value !== null);

  let running = 0, peak = 0, maxDrawdown = 0;
  const equity = chronological.map(trade => {
    running += numberValue(trade.netPL);
    peak = Math.max(peak,running);
    maxDrawdown = Math.max(maxDrawdown,peak-running);
    return {label:customDashboardFormatDate(customDashboardModeTradeDate(trade,mode)),value:running};
  });

  let currentWin = 0, currentLoss = 0, longestWin = 0, longestLoss = 0;
  chronological.forEach(trade => {
    const result = getManualTradeResult(trade);
    if(result === "win"){
      currentWin++; currentLoss=0; longestWin=Math.max(longestWin,currentWin);
    }else if(result === "loss"){
      currentLoss++; currentWin=0; longestLoss=Math.max(longestLoss,currentLoss);
    }else{
      currentWin=0; currentLoss=0;
    }
  });

  const daily = new Map(), monthly = new Map(), yearly = new Map(), activity = new Map();
  chronological.forEach(trade => {
    const date = customDashboardModeTradeDate(trade,mode);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const month = date.slice(0,7), year = date.slice(0,4), net = numberValue(trade.netPL);
    daily.set(date,(daily.get(date)||0)+net);
    monthly.set(month,(monthly.get(month)||0)+net);
    yearly.set(year,(yearly.get(year)||0)+net);
    activity.set(month,(activity.get(month)||0)+1);
  });
  const countMap = new Map();
  chronological.forEach(trade => {
    const date=customDashboardModeTradeDate(trade,mode);
    if(/^\d{4}-\d{2}-\d{2}$/.test(date)) countMap.set(date.slice(0,7),(countMap.get(date.slice(0,7))||0)+1);
  });
  const monthCount = Math.max(1,monthly.size);
  const netValues = list.map(trade=>numberValue(trade.netPL));
  const bestTrade = netValues.length ? Math.max(...netValues) : null;
  const worstTrade = netValues.length ? Math.min(...netValues) : null;
  const monthlyPoints = [...monthly.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([key,value])=>({label:customDashboardMonthLabel(key),value}));
  const yearlyPoints = [...yearly.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([key,value])=>({label:key,value}));
  const dailyPoints = [...daily.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-14).map(([key,value])=>({label:key.slice(5),value}));
  const activityPoints = [...activity.entries()].sort((a,b)=>a[0].localeCompare(b[0])).slice(-12).map(([key,value])=>({label:customDashboardMonthLabel(key),value}));
  const monthlySummary = monthlyPoints.slice(-6).reverse().map(point=>({label:point.label,netProfit:point.value,trades:countMap.get(monthlyPoints.find(item=>item.label===point.label)?.key)||0}));
  const recentTrades = list.slice().sort((a,b)=>customDashboardModeTradeDate(b,mode).localeCompare(customDashboardModeTradeDate(a,mode))).slice(0,6);
  const total = list.length;
  return {
    list, chronological, total,
    winningTrades:wins.length, losingTrades:losses.length, breakevenTrades:breakevens.length, unmarkedTrades:unmarked.length,
    winRate:total?wins.length/total*100:0, lossRate:total?losses.length/total*100:0,
    grossProfit,grossLoss,netProfit,totalCharges,
    averageProfit:wins.length?winNet/wins.length:0,
    averageLoss:losses.length?lossNet/losses.length:0,
    profitFactor:grossLoss>0?grossProfit/grossLoss:(grossProfit>0?Infinity:0),
    bestTrade,worstTrade,
    averageRiskReward:riskRewardValues.length?riskRewardValues.reduce((a,b)=>a+b,0)/riskRewardValues.length:null,
    averageHoldingDays:holdingValues.length?holdingValues.reduce((a,b)=>a+b,0)/holdingValues.length:null,
    averageTradesPerMonth:total/monthCount,
    totalCapital:capitalValues.reduce((a,b)=>a+b,0),
    averageCapital:capitalValues.length?capitalValues.reduce((a,b)=>a+b,0)/capitalValues.length:null,
    maxDrawdown,
    longestWinStreak:longestWin,longestLossStreak:longestLoss,
    equityPoints:equity.slice(-24),dailyPoints,monthlyPoints:monthlyPoints.slice(-12),yearlyPoints:yearlyPoints.slice(-8),activityPoints,
    distribution:[{label:"Wins",value:wins.length,color:"#22c55e"},{label:"Losses",value:losses.length,color:"#ef4444"},{label:"Breakeven",value:breakevens.length,color:"#f59e0b"},{label:"Unmarked",value:unmarked.length,color:"#64748b"}],
    recentTrades,
    monthlySummary:monthlySummary.map((point,index)=>({...point,monthKey:monthlyPoints.slice(-6).reverse()[index]?.label||""}))
  };
}
function customDashboardFormatDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value||""))) return "—";
  const date=new Date(value+"T00:00:00");
  return date.toLocaleDateString("en-IN",{day:"2-digit",month:"short"});
}
function customDashboardMonthLabel(value){
  const match=String(value||"").match(/^(\d{4})-(\d{2})$/);
  if(!match) return value;
  return new Date(Number(match[1]),Number(match[2])-1,1).toLocaleDateString("en-IN",{month:"short",year:"2-digit"});
}
function customDashboardMoney(value, signed=false){
  const amount=Number(value);
  if(!Number.isFinite(amount)) return "—";
  const abs=Math.abs(amount).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
  if(amount<0) return `-₹${abs}`;
  if(signed && amount>0) return `+₹${abs}`;
  return `₹${abs}`;
}
function customDashboardFormatMetric(key,summary){
  const value=summary[key];
  const definition=customDashboardWidget(key);
  if(value===null || value===undefined) return "—";
  if(definition?.format==="money") return customDashboardMoney(value);
  if(definition?.format==="moneySigned") return customDashboardMoney(value,true);
  if(definition?.format==="percent") return `${Number(value).toFixed(1)}%`;
  if(definition?.format==="factor") return Number.isFinite(Number(value))?Number(value).toFixed(2):(Number(value)===Infinity?"∞":"—");
  if(definition?.format==="days") return `${Number(value).toFixed(1)} days`;
  if(definition?.format==="decimal") return Number(value).toFixed(1);
  return Number(value).toLocaleString("en-IN");
}
function customDashboardTone(key,summary){
  if(["netProfit","bestTrade","worstTrade"].includes(key)) return numberValue(summary[key])>=0?"positive":"negative";
  if(key==="grossProfit" || key==="winningTrades" || key==="winRate") return "positive";
  if(key==="grossLoss" || key==="losingTrades" || key==="maxDrawdown") return "negative";
  return "";
}
function customDashboardSvgChart(points,chartStyle,accent,kind="money"){
  if(!Array.isArray(points) || !points.length) return `<div class="cdb-chart-empty">No trading data available yet.</div>`;
  const width=620,height=205,left=34,right=15,top=12,bottom=38;
  const plotW=width-left-right,plotH=height-top-bottom;
  const values=points.map(point=>Number(point.value)||0);
  const minVal=Math.min(0,...values),maxVal=Math.max(0,...values);
  const range=Math.max(1,maxVal-minVal);
  const xAt=index=>left+(points.length===1?plotW/2:index*plotW/(points.length-1));
  const yAt=value=>top+(maxVal-value)/range*plotH;
  const zeroY=yAt(0);
  const bars=points.map((point,index)=>{
    const x=points.length===1?left+plotW*.35:left+index*plotW/points.length+plotW/points.length*.18;
    const barW=Math.max(6,Math.min(26,plotW/points.length*.62));
    const y=yAt(point.value),base=zeroY,h=Math.max(1,Math.abs(base-y));
    return `<rect x="${x.toFixed(1)}" y="${Math.min(y,base).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${Number(point.value)>=0?accent:"#ef4444"}" opacity=".88"/>`;
  }).join("");
  const path=points.map((point,index)=>`${index===0?"M":"L"}${xAt(index).toFixed(1)},${yAt(point.value).toFixed(1)}`).join(" ");
  const area=`${path} L${xAt(points.length-1).toFixed(1)},${zeroY.toFixed(1)} L${xAt(0).toFixed(1)},${zeroY.toFixed(1)} Z`;
  const labels=points.map((point,index)=>{
    if(points.length>8 && index%Math.ceil(points.length/6)!==0 && index!==points.length-1) return "";
    return `<text x="${xAt(index).toFixed(1)}" y="${height-12}" text-anchor="middle">${safeText(String(point.label||"").slice(0,10))}</text>`;
  }).join("");
  let plot="";
  if(chartStyle==="bar") plot=bars;
  else if(chartStyle==="area") plot=`<path d="${area}" fill="${accent}" opacity=".18"/><path d="${path}" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  else if(chartStyle==="mixed") plot=`${bars}<path d="${path}" fill="none" stroke="#dbeafe" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  else plot=`<path d="${path}" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<svg class="cdb-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Dashboard chart"><g class="cdb-chart-grid"><line x1="${left}" y1="${top}" x2="${width-right}" y2="${top}"/><line x1="${left}" y1="${top+plotH/2}" x2="${width-right}" y2="${top+plotH/2}"/><line x1="${left}" y1="${top+plotH}" x2="${width-right}" y2="${top+plotH}"/><line x1="${left}" y1="${zeroY}" x2="${width-right}" y2="${zeroY}"/></g><g>${plot}</g><g class="cdb-chart-labels">${labels}</g></svg>`;
}
function customDashboardRenderDistribution(summary){
  const total=summary.total||1;
  return `<div class="cdb-distribution-list">${summary.distribution.map(item=>`<div class="cdb-distribution-row"><div><span class="cdb-dot" style="background:${item.color}"></span><span>${item.label}</span></div><strong>${item.value}</strong><div class="cdb-distribution-track"><i style="width:${Math.min(100,item.value/total*100)}%;background:${item.color}"></i></div></div>`).join("")}</div>`;
}
function customDashboardRenderRecentTrades(summary,mode){
  if(!summary.recentTrades.length) return `<div class="cdb-chart-empty">No trades recorded for this dashboard.</div>`;
  return `<div class="cdb-table-wrap"><table class="cdb-table"><thead><tr><th>Date</th><th>Stock</th><th>Result</th><th>Net P&amp;L</th></tr></thead><tbody>${summary.recentTrades.map(trade=>{
    const result=getManualTradeResult(trade);
    const status=result==="unmarked"?"Unmarked":result.charAt(0).toUpperCase()+result.slice(1);
    return `<tr><td>${safeText(customDashboardFormatDate(customDashboardModeTradeDate(trade,mode)))}</td><td>${safeText(trade.stockName||trade.voucherNumber||"—")}</td><td><span class="cdb-result-pill ${safeText(result)}">${safeText(status)}</span></td><td class="${numberValue(trade.netPL)>=0?"positive":"negative"}">${safeText(customDashboardMoney(trade.netPL,true))}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}
function customDashboardRenderMonthlySummary(summary){
  const points=summary.monthlyPoints.slice(-6).reverse();
  if(!points.length) return `<div class="cdb-chart-empty">No monthly summary available yet.</div>`;
  return `<div class="cdb-monthly-list">${points.map(point=>`<div><span>${safeText(point.label)}</span><strong class="${point.value>=0?"positive":"negative"}">${safeText(customDashboardMoney(point.value,true))}</strong></div>`).join("")}</div>`;
}
function customDashboardRenderWidget(key,summary,config,mode){
  const widget=customDashboardWidget(key);
  if(!widget) return "";
  const span=Math.min(config.columns,Math.max(1,Number(config.widgetSpans[key])||((widget.kind==="chart"||widget.kind==="list")?2:1)));
  const classes=["cdb-widget",`cdb-widget-${widget.kind}`,`cdb-card-${config.cardStyle}`,config.showBorders?"cdb-borders":"cdb-no-borders",config.compactMode?"cdb-compact":""].filter(Boolean).join(" ");
  const icon=config.showIcons?`<span class="cdb-widget-icon" aria-hidden="true">${widget.icon}</span>`:"";
  if(widget.kind==="metric"){
    const value=customDashboardFormatMetric(key,summary);
    const tone=customDashboardTone(key,summary);
    return `<article class="${classes} cdb-metric-widget" data-widget-key="${key}" style="--cdb-span:${span}"><div class="cdb-widget-heading">${icon}<span>${safeText(widget.label)}</span></div><strong class="cdb-metric-value ${tone}">${safeText(value)}</strong></article>`;
  }
  let body="";
  if(key==="equityCurve") body=customDashboardSvgChart(summary.equityPoints,config.chartStyle,customDashboardAccentValue(config.accent));
  else if(key==="dailyPnl") body=customDashboardSvgChart(summary.dailyPoints,config.chartStyle,customDashboardAccentValue(config.accent));
  else if(key==="monthlyPnl") body=customDashboardSvgChart(summary.monthlyPoints,config.chartStyle,customDashboardAccentValue(config.accent));
  else if(key==="yearlyPnl") body=customDashboardSvgChart(summary.yearlyPoints,config.chartStyle,customDashboardAccentValue(config.accent));
  else if(key==="tradingActivity") body=customDashboardSvgChart(summary.activityPoints,config.chartStyle,customDashboardAccentValue(config.accent),"number");
  else if(key==="winLossDistribution") body=customDashboardRenderDistribution(summary);
  else if(key==="recentTrades") body=customDashboardRenderRecentTrades(summary,mode);
  else if(key==="monthlySummary") body=customDashboardRenderMonthlySummary(summary);
  const title=widget.label;
  return `<article class="${classes} cdb-wide-widget" data-widget-key="${key}" style="--cdb-span:${span}"><div class="cdb-widget-heading">${icon}<span>${safeText(title)}</span></div><div class="cdb-widget-body">${body}</div></article>`;
}
function customDashboardAccentValue(key){
  return CUSTOM_DASHBOARD_ACCENTS.find(item=>item.key===key)?.value || "#3b82f6";
}
function customDashboardRenderWidgetsMarkup(mode,config,applied=false){
  const safeConfig=customDashboardNormalizeConfig(config,mode);
  const summary=customDashboardSummarize(mode);
  const keys=safeConfig.order.filter(key=>safeConfig.selectedWidgets.includes(key));
  const widgets=keys.map(key=>customDashboardRenderWidget(key,summary,safeConfig,mode)).join("");
  const title= safeConfig.dashboardName || `${customDashboardTypeLabel(mode)} Dashboard`;
  return `<div class="cdb-dashboard-view cdb-accent-${safeConfig.accent} cdb-chart-${safeConfig.chartStyle} cdb-style-${safeConfig.cardStyle} ${safeConfig.compactMode?"cdb-dashboard-compact":""}" style="--cdb-accent:${customDashboardAccentValue(safeConfig.accent)};--cdb-columns:${safeConfig.columns}">
    <div class="cdb-applied-heading"><div><span class="cdb-eyebrow">${safeText(customDashboardTypeLabel(mode))}</span><h3>${safeText(title)}</h3><p>All recorded trades · ${summary.total.toLocaleString("en-IN")} trades</p></div>${applied?`<button class="secondary-btn cdb-edit-applied-btn" data-cdb-action="edit-applied" data-cdb-mode="${mode}" type="button">Customize</button>`:""}</div>
    ${keys.length?`<div class="cdb-widget-grid" style="--cdb-columns:${safeConfig.columns}">${widgets}</div>`:`<div class="cdb-empty-selection">No widgets selected. Open Edit Dashboard to add widgets.</div>`}
  </div>`;
}
function customDashboardApplyToSection(mode){
  const sectionId=mode==="swing"?"swingDashboardSection":mode==="longterm"?"longtermDashboardSection":"dashboardSection";
  const section=$(sectionId);
  if(!section) return false;
  const settings=customDashboardReadAllSettings();
  const saved=settings[mode];
  let host=section.querySelector(":scope > .custom-dashboard-applied");
  if(!saved || saved.enabled!==true){
    if(host) host.remove();
    Array.from(section.children).forEach(child=>{
      if(child.dataset.cdbOriginalHidden!==undefined){
        child.hidden=child.dataset.cdbOriginalHidden==="1";
        delete child.dataset.cdbOriginalHidden;
      }
    });
    return false;
  }
  if(!host){
    host=document.createElement("div");
    host.className="custom-dashboard-applied";
    host.id=`customDashboardApplied-${mode}`;
    section.appendChild(host);
  }
  Array.from(section.children).forEach(child=>{
    if(child===host) return;
    if(child.dataset.cdbOriginalHidden===undefined) child.dataset.cdbOriginalHidden=child.hidden?"1":"0";
    child.hidden=true;
  });
  host.hidden=false;
  host.innerHTML=customDashboardRenderWidgetsMarkup(mode,saved,true);
  return true;
}
function customDashboardApplyAllSaved(){
  ["intraday","swing","longterm"].forEach(customDashboardApplyToSection);
}
function customDashboardOpen(){
  const visibleWorkspace=Array.from(document.querySelectorAll(".workspace")).find(workspace=>!workspace.classList.contains("hidden"));
  const returnView={
    wasHome:!$("tradeBookHome")?.classList.contains("hidden"),
    workspaceId:visibleWorkspace?.id||"",
    graphVisible:!$("graphChartSection")?.classList.contains("hidden"),
    calendarVisible:!$("tradingCalendarSection")?.classList.contains("hidden")
  };
  closeSettings();
  closeDrawer();
  document.body.classList.remove("tradebook-home-active","graph-top-level-active","calendar-top-level-active");
  $("tradeBookHome")?.classList.add("hidden");
  document.querySelectorAll(".workspace").forEach(workspace=>workspace.classList.add("hidden"));
  $("graphChartSection")?.classList.add("hidden");
  $("tradingCalendarSection")?.classList.add("hidden");
  $("notificationsPage")?.classList.add("hidden");
  $("customDashboardWorkspace")?.classList.remove("hidden");
  syncTopbarNavigation(false);
  customDashboardState={page:"types",mode:"intraday",tab:"widgets",draft:null,draggedKey:"",returnView};
  customDashboardRender();
  window.scrollTo({top:0,behavior:"auto"});
}
function customDashboardTopbarBack(){
  if(customDashboardState.page==="preview"){
    customDashboardState.page="editor";
    customDashboardRender();
    return;
  }
  if(customDashboardState.page==="editor"){
    customDashboardState.page="types";
    customDashboardState.draft=null;
    customDashboardRender();
    return;
  }
  customDashboardCloseToSettings();
}
function customDashboardCloseToSettings(){
  $("customDashboardWorkspace")?.classList.add("hidden");
  syncTopbarNavigation(false);
  const previous=customDashboardState.returnView;
  if(previous?.wasHome){
    showTradeBookHome();
  }else{
    document.querySelectorAll(".workspace").forEach(workspace=>workspace.classList.add("hidden"));
    if(previous?.workspaceId) $(previous.workspaceId)?.classList.remove("hidden");
    $("graphChartSection")?.classList.toggle("hidden",!previous?.graphVisible);
    $("tradingCalendarSection")?.classList.toggle("hidden",!previous?.calendarVisible);
    document.body.classList.remove("tradebook-home-active");
    document.body.classList.toggle("graph-top-level-active",Boolean(previous?.graphVisible));
    document.body.classList.toggle("calendar-top-level-active",Boolean(previous?.calendarVisible));
    syncTopbarNavigation(false);
  }
  openSettings();
  window.scrollTo({top:0,behavior:"auto"});
}
function customDashboardOpenEditor(mode){
  customDashboardState.mode=mode;
  customDashboardState.page="editor";
  customDashboardState.tab="widgets";
  customDashboardState.draft=customDashboardLoadConfig(mode);
  customDashboardRender();
}
function customDashboardRenderTypes(){
  return `<div class="cdb-page-heading"><button class="icon-btn" data-cdb-action="back-settings" type="button" aria-label="Back to Settings">‹</button><div><h2>Edit Dashboard</h2><p>Choose a trading type to customize its dashboard.</p></div></div>
    <div class="cdb-type-list">
      <button class="cdb-type-card cdb-type-intraday" data-cdb-mode="intraday" type="button"><span class="cdb-type-icon">${tradeBookModeIconSvg("intraday")}</span><span><strong>Intraday Trading</strong><small>Customize Intraday Dashboard</small></span><i>›</i></button>
      <button class="cdb-type-card cdb-type-swing" data-cdb-mode="swing" type="button"><span class="cdb-type-icon">${tradeBookModeIconSvg("swing")}</span><span><strong>Swing Trading</strong><small>Customize Swing Dashboard</small></span><i>›</i></button>
      <button class="cdb-type-card cdb-type-longterm" data-cdb-mode="longterm" type="button"><span class="cdb-type-icon">${tradeBookModeIconSvg("longterm")}</span><span><strong>Long-Term Trading</strong><small>Customize Long-Term Dashboard</small></span><i>›</i></button>
    </div>
    <div class="cdb-info-panel"><strong>About Edit Dashboard</strong><p>Build a separate dashboard for each trading type. Choose the information you want, arrange the layout, adjust the visual style and save it without changing your trade records.</p></div>`;
}
function customDashboardRenderWidgetTab(){
  const selected=new Set(customDashboardState.draft.selectedWidgets);
  const groups=[...new Set(CUSTOM_DASHBOARD_WIDGETS.map(widget=>widget.group))];
  return `<div class="cdb-tab-intro"><div><h3>Select Widgets</h3><p>Choose the trading metrics, charts and summaries shown on this dashboard.</p></div><div class="cdb-bulk-actions"><button class="secondary-btn small-btn" data-cdb-action="select-all" type="button">Select All</button><button class="secondary-btn small-btn" data-cdb-action="clear-all" type="button">Clear All</button></div></div>
    <div class="cdb-widget-groups">${groups.map(group=>`<section class="cdb-widget-group"><h4>${safeText(group)}</h4><div class="cdb-widget-options">${CUSTOM_DASHBOARD_WIDGETS.filter(widget=>widget.group===group).map(widget=>`<label class="cdb-widget-option"><input type="checkbox" data-cdb-widget="${widget.key}" ${selected.has(widget.key)?"checked":""}><span class="cdb-option-icon">${widget.icon}</span><span class="cdb-option-copy"><strong>${safeText(widget.label)}</strong><small>${safeText(widget.description)}</small></span></label>`).join("")}</div></section>`).join("")}</div>
    <p class="cdb-selection-count">${selected.size} of ${CUSTOM_DASHBOARD_WIDGETS.length} widgets selected</p>`;
}
function customDashboardRenderLayoutTab(){
  const config=customDashboardState.draft;
  const keys=config.order.filter(key=>config.selectedWidgets.includes(key));
  const rows=keys.map((key,index)=>{
    const widget=customDashboardWidget(key);
    const span=Math.min(config.columns,Number(config.widgetSpans[key])||((widget.kind==="chart"||widget.kind==="list")?2:1));
    return `<div class="cdb-layout-row" draggable="true" data-cdb-drag-key="${key}"><span class="cdb-drag-handle" aria-label="Drag to reorder">⠿</span><span class="cdb-layout-name"><strong>${safeText(widget.label)}</strong><small>${safeText(widget.group)}</small></span><label class="cdb-span-select"><span>Width</span><select data-cdb-span="${key}"><option value="1" ${span===1?"selected":""}>1 column</option><option value="2" ${span===2?"selected":""}>2 columns</option><option value="3" ${span===3?"selected":""}>Full width</option></select></label><div class="cdb-order-buttons"><button class="small-btn" data-cdb-move="up" data-cdb-key="${key}" type="button" ${index===0?"disabled":""} aria-label="Move ${safeText(widget.label)} up">↑</button><button class="small-btn" data-cdb-move="down" data-cdb-key="${key}" type="button" ${index===keys.length-1?"disabled":""} aria-label="Move ${safeText(widget.label)} down">↓</button></div></div>`;
  }).join("");
  return `<div class="cdb-tab-intro"><div><h3>Arrange Layout</h3><p>Drag and drop widgets to change their order. Use the arrows on mobile if dragging is difficult.</p></div></div>
    <div class="cdb-layout-columns"><strong>Dashboard Columns</strong><div class="cdb-column-options">${[1,2,3].map(num=>`<button class="cdb-column-choice ${config.columns===num?"active":""}" data-cdb-columns="${num}" type="button"><span class="cdb-column-symbol cdb-column-${num}"><i></i><i></i><i></i></span><strong>${num} Column${num>1?"s":""}</strong></button>`).join("")}</div></div>
    <div class="cdb-layout-list"><div class="cdb-layout-list-heading"><strong>Widget Order</strong><span>${keys.length} widgets</span></div>${rows||`<div class="cdb-empty-selection">Select widgets first to arrange the layout.</div>`}</div>`;
}
function customDashboardRenderStyleTab(){
  const config=customDashboardState.draft;
  return `<div class="cdb-tab-intro"><div><h3>Dashboard Style</h3><p>Change the visual appearance without changing your trading data.</p></div></div>
    <section class="cdb-style-section"><h4>Card Style</h4><div class="cdb-style-card-options">${[["default","Default"],["elevated","Elevated"],["glass","Glass"],["border","Border"]].map(([key,label])=>`<button class="cdb-style-choice ${config.cardStyle===key?"active":""}" data-cdb-card-style="${key}" type="button"><span class="cdb-style-sample cdb-sample-${key}"></span><strong>${label}</strong></button>`).join("")}</div></section>
    <section class="cdb-style-section"><h4>Accent Color</h4><div class="cdb-accent-options">${CUSTOM_DASHBOARD_ACCENTS.map(item=>`<button class="cdb-accent-choice ${config.accent===item.key?"active":""}" style="--cdb-choice:${item.value}" data-cdb-accent="${item.key}" type="button" aria-label="${item.label}" title="${item.label}"><span></span></button>`).join("")}</div></section>
    <section class="cdb-style-section"><h4>Chart Style</h4><div class="cdb-chart-style-options">${[["line","Line"],["bar","Bar"],["area","Area"],["mixed","Mixed"]].map(([key,label])=>`<button class="cdb-chart-style-choice ${config.chartStyle===key?"active":""}" data-cdb-chart-style="${key}" type="button"><span class="cdb-chart-style-icon cdb-chart-icon-${key}"></span><strong>${label}</strong></button>`).join("")}</div></section>
    <section class="cdb-style-section cdb-style-toggles"><label><span><strong>Show Widget Icons</strong><small>Display small icons beside widget titles.</small></span><input type="checkbox" data-cdb-setting="showIcons" ${config.showIcons?"checked":""}></label><label><span><strong>Show Widget Borders</strong><small>Show outlines around dashboard cards.</small></span><input type="checkbox" data-cdb-setting="showBorders" ${config.showBorders?"checked":""}></label><label><span><strong>Compact Mode</strong><small>Reduce spacing so more information fits on screen.</small></span><input type="checkbox" data-cdb-setting="compactMode" ${config.compactMode?"checked":""}></label></section>`;
}
function customDashboardRenderEditor(){
  const config=customDashboardState.draft||customDashboardDefaultConfig(customDashboardState.mode);
  const tab=customDashboardState.tab;
  const tabContent=tab==="layout"?customDashboardRenderLayoutTab():tab==="style"?customDashboardRenderStyleTab():customDashboardRenderWidgetTab();
  return `<div class="cdb-page-heading"><button class="icon-btn" data-cdb-action="back-types" type="button" aria-label="Back to trading types">‹</button><div><h2>Customize ${safeText(customDashboardTypeLabel(customDashboardState.mode))} Dashboard</h2><p>Add, remove and arrange widgets for your dashboard.</p></div></div>
    <div class="cdb-editor-card"><label class="cdb-dashboard-name-label">Dashboard Name<input type="text" maxlength="60" value="${safeText(config.dashboardName)}" data-cdb-dashboard-name></label>
      <div class="cdb-tabs" role="tablist" aria-label="Dashboard customization"><button class="cdb-tab ${tab==="widgets"?"active":""}" data-cdb-tab="widgets" type="button" role="tab" aria-selected="${tab==="widgets"}">Widgets</button><button class="cdb-tab ${tab==="layout"?"active":""}" data-cdb-tab="layout" type="button" role="tab" aria-selected="${tab==="layout"}">Layout</button><button class="cdb-tab ${tab==="style"?"active":""}" data-cdb-tab="style" type="button" role="tab" aria-selected="${tab==="style"}">Style</button></div>
      <div class="cdb-tab-panel">${tabContent}</div>
      <div class="cdb-editor-actions"><button class="secondary-btn" data-cdb-action="reset" type="button">Reset</button><button class="secondary-btn" data-cdb-action="preview" type="button">◎ Preview</button><button class="primary-btn" data-cdb-action="save" type="button">Save Changes</button></div>
    </div>`;
}
function customDashboardRenderPreview(){
  const mode=customDashboardState.mode;
  const config=customDashboardNormalizeConfig(customDashboardState.draft,mode);
  return `<div class="cdb-page-heading"><button class="icon-btn" data-cdb-action="back-editor" type="button" aria-label="Back to editor">‹</button><div><h2>Dashboard Preview</h2><p>Preview of your ${safeText(customDashboardTypeLabel(mode))} dashboard before saving.</p></div></div>
    <div class="cdb-preview-actions"><span>Preview · Changes are not saved yet</span><button class="primary-btn" data-cdb-action="save" type="button">Save Changes</button></div>
    ${customDashboardRenderWidgetsMarkup(mode,config,false)}`;
}
function customDashboardRender(){
  const root=$("customDashboardContent");
  if(!root) return;
  if(customDashboardState.page==="types") root.innerHTML=customDashboardRenderTypes();
  else if(customDashboardState.page==="editor") root.innerHTML=customDashboardRenderEditor();
  else root.innerHTML=customDashboardRenderPreview();
  if(root) root.scrollTop=0;
}
function customDashboardSaveDraft(){
  const mode=customDashboardState.mode;
  const draft=customDashboardNormalizeConfig(customDashboardState.draft,mode);
  draft.enabled=true;
  try{
    customDashboardPersist(mode,draft);
    customDashboardState.draft=draft;
    customDashboardApplyToSection(mode);
    showToast(`${customDashboardTypeLabel(mode)} dashboard saved.`);
    return true;
  }catch(error){
    console.error("Custom Dashboard save failed:",error);
    showToast("Could not save dashboard settings. Check available browser storage and try again.");
    return false;
  }
}
function customDashboardResetDraft(){
  const mode=customDashboardState.mode;
  if(!window.confirm("Reset this dashboard to the original TradeBook layout? Your trades and P&L data will not be deleted.")) return;
  try{
    customDashboardResetSaved(mode);
    customDashboardState.draft=customDashboardDefaultConfig(mode);
    customDashboardState.tab="widgets";
    customDashboardApplyToSection(mode);
    if(mode==="intraday") renderDashboard(); else renderModeDashboard(mode);
    customDashboardRender();
    showToast(`${customDashboardTypeLabel(mode)} dashboard restored to its original layout.`);
  }catch(error){
    console.error("Custom Dashboard reset failed:",error);
    showToast("Could not reset dashboard settings.");
  }
}
function customDashboardMoveWidget(key,direction){
  const config=customDashboardState.draft;
  const order=config.order.filter(item=>config.selectedWidgets.includes(item));
  const index=order.indexOf(key), next=index+(direction==="up"?-1:1);
  if(index<0 || next<0 || next>=order.length) return;
  [order[index],order[next]]=[order[next],order[index]];
  config.order=order;
  customDashboardRender();
}
function customDashboardHandleClick(event){
  const target=event.target instanceof Element?event.target:null;
  if(!target) return;
  const modeButton=target.closest("[data-cdb-mode]");
  if(modeButton){customDashboardOpenEditor(modeButton.dataset.cdbMode);return;}
  const tab=target.closest("[data-cdb-tab]");
  if(tab){customDashboardState.tab=tab.dataset.cdbTab;customDashboardRender();return;}
  const column=target.closest("[data-cdb-columns]");
  if(column){customDashboardState.draft.columns=Number(column.dataset.cdbColumns)||2;customDashboardRender();return;}
  const cardStyle=target.closest("[data-cdb-card-style]");
  if(cardStyle){customDashboardState.draft.cardStyle=cardStyle.dataset.cdbCardStyle;customDashboardRender();return;}
  const accent=target.closest("[data-cdb-accent]");
  if(accent){customDashboardState.draft.accent=accent.dataset.cdbAccent;customDashboardRender();return;}
  const chartStyle=target.closest("[data-cdb-chart-style]");
  if(chartStyle){customDashboardState.draft.chartStyle=chartStyle.dataset.cdbChartStyle;customDashboardRender();return;}
  const move=target.closest("[data-cdb-move]");
  if(move){customDashboardMoveWidget(move.dataset.cdbKey,move.dataset.cdbMove);return;}
  const action=target.closest("[data-cdb-action]");
  if(!action) return;
  switch(action.dataset.cdbAction){
    case "back-settings": customDashboardCloseToSettings(); break;
    case "back-types": customDashboardState.page="types";customDashboardState.draft=null;customDashboardRender();break;
    case "back-editor": customDashboardState.page="editor";customDashboardRender();break;
    case "preview": customDashboardState.page="preview";customDashboardRender();break;
    case "save": if(customDashboardSaveDraft()){customDashboardState.page="editor";customDashboardRender();} break;
    case "reset": customDashboardResetDraft();break;
    case "select-all": { const allKeys=CUSTOM_DASHBOARD_WIDGETS.map(widget=>widget.key); customDashboardState.draft.selectedWidgets=[...allKeys]; customDashboardState.draft.order=[...allKeys]; customDashboardRender(); break; }
    case "clear-all": customDashboardState.draft.selectedWidgets=[];customDashboardState.draft.order=[];customDashboardRender();break;
    case "edit-applied": customDashboardOpenEditor(action.dataset.cdbMode||"intraday");break;
  }
}
function customDashboardHandleChange(event){
  const target=event.target;
  if(!(target instanceof HTMLInputElement||target instanceof HTMLSelectElement)) return;
  if(target.matches("[data-cdb-widget]")){
    const key=target.dataset.cdbWidget;
    const selected=new Set(customDashboardState.draft.selectedWidgets);
    if(target.checked){selected.add(key);if(!customDashboardState.draft.order.includes(key))customDashboardState.draft.order.push(key);}
    else{selected.delete(key);customDashboardState.draft.order=customDashboardState.draft.order.filter(item=>item!==key);}
    customDashboardState.draft.selectedWidgets=customDashboardState.draft.order.filter(item=>selected.has(item));
    customDashboardRender();
    return;
  }
  if(target.matches("[data-cdb-span]")){
    customDashboardState.draft.widgetSpans[target.dataset.cdbSpan]=Number(target.value)||1;
    return;
  }
  if(target.matches("[data-cdb-setting]")){
    customDashboardState.draft[target.dataset.cdbSetting]=target.checked;
    customDashboardRender();
    return;
  }
}
function customDashboardHandleInput(event){
  const target=event.target;
  if(target instanceof HTMLInputElement && target.matches("[data-cdb-dashboard-name]")){
    customDashboardState.draft.dashboardName=target.value.slice(0,60);
  }
}
function customDashboardHandleDragStart(event){
  const row=event.target instanceof Element?event.target.closest("[data-cdb-drag-key]"):null;
  if(!row) return;
  customDashboardState.draggedKey=row.dataset.cdbDragKey;
  row.classList.add("is-dragging");
  if(event.dataTransfer){event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",customDashboardState.draggedKey);}
}
function customDashboardHandleDragOver(event){
  const row=event.target instanceof Element?event.target.closest("[data-cdb-drag-key]"):null;
  if(!row || !customDashboardState.draggedKey) return;
  event.preventDefault();
  if(event.dataTransfer) event.dataTransfer.dropEffect="move";
}
function customDashboardHandleDrop(event){
  const row=event.target instanceof Element?event.target.closest("[data-cdb-drag-key]"):null;
  if(!row || !customDashboardState.draggedKey) return;
  event.preventDefault();
  const from=customDashboardState.draft.order.indexOf(customDashboardState.draggedKey);
  const to=customDashboardState.draft.order.indexOf(row.dataset.cdbDragKey);
  if(from>=0 && to>=0 && from!==to){
    const order=customDashboardState.draft.order.slice();
    const [moved]=order.splice(from,1);order.splice(to,0,moved);customDashboardState.draft.order=order;
  }
  customDashboardState.draggedKey="";
  customDashboardRender();
}
function setupCustomDashboardBuilderNavigation(){
  if(window.__tradeBookCustomDashboardNavigationBound) return;
  window.__tradeBookCustomDashboardNavigationBound=true;
  const root=$("customDashboardWorkspace");
  if(!root) return;
  root.addEventListener("click",customDashboardHandleClick);
  root.addEventListener("change",customDashboardHandleChange);
  root.addEventListener("input",customDashboardHandleInput);
  root.addEventListener("dragstart",customDashboardHandleDragStart);
  root.addEventListener("dragover",customDashboardHandleDragOver);
  root.addEventListener("drop",customDashboardHandleDrop);
  root.addEventListener("dragend",()=>{
    customDashboardState.draggedKey="";
    root.querySelectorAll(".cdb-layout-row.is-dragging").forEach(row=>row.classList.remove("is-dragging"));
  });
}


function renderModeWorkspace() {
  renderModeDashboard(currentMode);
}

function showSection(sectionId) {
  window.TradeBookLoading?.begin();
  if (sectionId === "graphChartSection") {
    setTradingMode("graph");
    return;
  }

  const target = $(sectionId);
  if (!target) {
    console.warn("TradeBook section not found:",sectionId);
    return;
  }

  currentSection = sectionId;

  // Workspaces contain mode-specific dashboard sections plus the shared
  // Add Trade / Journal sections. Scope the active-state change to the
  // currently visible workspace so another hidden workspace cannot override
  // the section that was just selected.
  const activeWorkspace = $(
    currentMode === "intraday" ? "intradayWorkspace" :
    currentMode === "swing" ? "swingWorkspace" :
    currentMode === "longterm" ? "longtermWorkspace" :
    "backupWorkspace"
  );

  if (activeWorkspace) {
    activeWorkspace.querySelectorAll(".page-section").forEach(section => {
      const active = section === target;
      section.classList.toggle("active", active);
      section.classList.toggle("hidden", !active);
    });

    activeWorkspace.querySelectorAll(".nav-btn").forEach(button => {
      button.classList.toggle("active",
        button.dataset.section === sectionId ||
        button.dataset.modeDashboard === sectionId
      );
    });
  } else {
    document.querySelectorAll(".page-section").forEach(section => {
      section.classList.toggle("active",section.id === sectionId);
    });
  }

  if (sectionId === "reportsSection") renderReportTable();
  if (sectionId === "fieldManagerSection") {
    renderFieldList();
    // Ensure the active mode's Field Manager content is mounted and visible.
    const activeWorkspace = currentMode === "intraday" ? $("intradayWorkspace") :
      currentMode === "swing" ? $("swingWorkspace") : $("longtermWorkspace");
    const fm = activeWorkspace?.querySelector("#fieldManagerSection");
    if (fm) fm.classList.add("active");
  }
  if (sectionId === "tradeFormSection") {
    renderStandardFormFields();
    renderCustomFormFields();
    calculateTrade();
  }
  if (sectionId === "tradeJournalSection") renderJournal();
  if (sectionId === "advancedFilterSection") renderAdvancedFilterPage();
  if (sectionId === "filteredTradesSection") renderAdvancedFilteredTrades();
  if (sectionId === "swingTradingActivitySection" || sectionId === "longtermTradingActivitySection") renderTradingActivityPage();
  if (sectionId === "swingTradeActivityDetailSection" || sectionId === "longtermTradeActivityDetailSection") renderTradeActivityDetailPage();
  if (sectionId === "swingCorporateActionsSection" || sectionId === "longtermCorporateActionsSection") renderCorporateActionPage();
  if (sectionId === "periodOverviewSection") renderPeriodOverview();
  if (sectionId === "periodCompareSection") renderPeriodCompare();
  if (sectionId === "graphChartSection") {
    graphMode = ["intraday","swing","longterm"].includes(currentMode) ? currentMode : "intraday";
    syncGraphControls();
    renderGraph();
  }
}

/* ==========================================
   TRADE CALCULATIONS
========================================== */

function calculateTrade() {
  const buyQty = numberValue($("buyQty")?.value);
  const buyPrice = numberValue($("buyPrice")?.value);
  const buyCharge = numberValue($("buyCharge")?.value);
  const extraBuyCharge = numberValue($("extraBuyCharge")?.value);
  const sellQty = numberValue($("sellQty")?.value);
  const sellPrice = numberValue($("sellPrice")?.value);
  const sellCharge = numberValue($("sellCharge")?.value);
  const extraSellCharge = numberValue($("extraSellCharge")?.value);

  const buyStockValue = buyQty * buyPrice;
  const sellStockValue = sellQty * sellPrice;
  const totalBuyCharges = buyCharge + extraBuyCharge;
  const totalSellCharges = sellCharge + extraSellCharge;
  const totalBuyValue = buyStockValue + totalBuyCharges;
  const totalSellValue = sellStockValue - totalSellCharges;
  const matchedQty = Math.min(buyQty,sellQty);
  const grossPL = matchedQty * (sellPrice - buyPrice);
  const totalCharges = totalBuyCharges + totalSellCharges;
  const netPL = grossPL - totalCharges;
  const priceMovement = sellPrice - buyPrice;

  const values = {
    buyStockValue,totalBuyCharges,totalBuyValue,
    sellStockValue,totalSellCharges,totalSellValue,
    priceMovement,grossPL,totalCharges,netPL
  };

  Object.entries(values).forEach(([id,value]) => {
    const target = $(
      id === "grossPL" ? "grossPLInput" :
      id === "totalCharges" ? "totalChargesInput" :
      id === "netPL" ? "netPLInput" : id
    );
    if (target) target.value = value.toFixed(2);
  });

  return values;
}

/* ==========================================
   TRADE FORM / CUSTOM FIELD VALUES
========================================== */

function getCustomFieldValues() {
  const existing = editingTradeId
    ? (trades.find(item => item.id === editingTradeId)?.customValues || {})
    : {};
  const values = {...existing};
  fields.filter(field => (field.mode || "intraday") === currentMode).forEach(field => {
    const element = $("custom_" + field.id);
    if (element) values[field.id] = element.value;
  });
  return values;
}

function getStandardFieldSettings(key) {
  return getFieldSettings()[key] || {};
}

function isStandardFieldDeleted(key) {
  return Boolean(getStandardFieldSettings(key).deleted);
}

function isStandardFieldHidden(key) {
  return Boolean(getStandardFieldSettings(key).hidden);
}

function getStandardFieldPosition(key) {
  const saved = getStandardFieldSettings(key);
  const defaultPosition = getModeStandardFields().findIndex(item => item.key === key) + 1;
  return numberValue(saved.position) || defaultPosition;
}

function getStandardFieldsForForm() {
  return getModeStandardFields()
    .filter(field => !isStandardFieldDeleted(field.key))
    .sort((a,b) => getStandardFieldPosition(a.key) - getStandardFieldPosition(b.key));
}

function getAllJournalFields() {
  const settings = getFieldSettings();
  const standard = getModeStandardFields()
    .filter(field => !settings[field.key]?.deleted && !settings[field.key]?.hidden)
    .map(field => ({
      key:field.key,
      label:settings[field.key]?.label || field.label,
      type:field.type,
      standard:true,
      position:getStandardFieldPosition(field.key)
    }));

  const custom = fields
    .filter(field => (field.mode || "intraday") === currentMode && field.inForm !== false && !field.hidden)
    .map(field => ({
      key:"custom:" + field.id,
      customId:String(field.id),
      label:field.label || field.name || "Custom Field",
      type:field.type || "text",
      standard:false,
      position:numberValue(field.position) || 9999
    }));

  return [...standard,...custom].sort((a,b) => a.position - b.position || String(a.key).localeCompare(String(b.key)));
}

function createStandardInput(field) {
  const settings = getStandardFieldSettings(field.key);
  const label = field.key === "date" ? "Entry Date" : (settings.label || field.label);
  const placeholder = settings.placeholder || "";
  const readonly = ["buyStockValue","totalBuyCharges","totalBuyValue","sellStockValue","totalSellCharges","totalSellValue","priceMovement","grossPL","totalCharges","netPL"].includes(field.key);

  const labelElement = document.createElement("label");
  if (field.key === "notes") labelElement.classList.add("full-width");
  labelElement.dataset.standardField = field.key;
  labelElement.appendChild(document.createTextNode(label + (field.type === "number" ? " (₹)" : "")));

  let input;
  if (field.key === "tradeResult") {
    input = document.createElement("select");
    input.innerHTML = '<option value="">Select result</option><option value="Win">Win</option><option value="Loss">Loss</option><option value="Breakeven">Breakeven</option>';
  } else if (field.type === "select") {
    input = document.createElement("select");
    const options = Array.isArray(field.options) ? field.options : [];
    input.innerHTML = '<option value="">Select</option>' + options.map(option => `<option value="${safeText(option)}">${safeText(option)}</option>`).join("");
  } else if (field.type === "textarea") {
    input = document.createElement("textarea");
    input.rows = 3;
  } else {
    input = document.createElement("input");
    input.type = field.type === "number" ? "number" : field.type;
    if (field.type === "number") input.step = "any";
    if (["capital","buyQty","sellQty","buyCharge","extraBuyCharge","sellCharge","extraSellCharge","leverage"].includes(field.key)) input.min = "0";
  }

  input.id = field.key === "date" ? "tradeDate" : field.key === "grossPL" ? "grossPLInput" : field.key === "totalCharges" ? "totalChargesInput" : field.key === "netPL" ? "netPLInput" : field.key;
  const defaultPlaceholders = {
    buyCharge: "eg :- 5",
    extraBuyCharge: "eg :- 2",
    sellCharge: "eg :- 5",
    extraSellCharge: "eg :- 2"
  };
  input.placeholder = placeholder || defaultPlaceholders[field.key] || "";
  input.readOnly = readonly;
  if (!readonly && field.key !== "leverage") input.required = true;
  if (field.key === "tradeDate") input.required = true;
  if (field.key === "exitDate" && currentMode !== "intraday") input.required = true;
  if (field.key === "stockName") input.required = true;
  // Leverage is optional: leave it blank so the user enters the actual value.
  // Charge inputs intentionally start empty. Empty means zero for calculations,
  // but the user can type a charge directly without first deleting a visible 0.
  if (["buyCharge","extraBuyCharge","sellCharge","extraSellCharge"].includes(field.key)) input.value = "";
  labelElement.appendChild(input);

  if (field.key === "notes") {
    // Notes remain optional. Template selection is handled in a focused modal,
    // avoiding an empty question panel and excess blank space in the trade form.
    input.required = false;
    input.rows = 4;
    const block = document.createElement("div");
    block.className = "full-width trade-note-template-block";
    const launch = document.createElement("button");
    launch.type = "button";
    launch.className = "secondary-btn trade-note-template-launch";
    launch.dataset.noteTemplateManage = "1";
    launch.innerHTML = '<span aria-hidden="true">▤</span> Note Templates <span class="trade-note-template-launch-arrow" aria-hidden="true">›</span>';
    const summary = document.createElement("div");
    summary.id = "tradeNoteTemplateSelectedSummary";
    summary.className = "trade-note-template-selected-summary";
    block.append(launch, summary, labelElement);
    renderTradeNoteTemplateFormSummary(summary);
    return block;
  }
  return labelElement;
}

/* ==========================================
   TRADE NOTES TEMPLATES
   Built-in + account-scoped custom templates.
   Templates are saved alongside the existing account settings; answers are
   stored on the matching trade record. No IndexedDB schema/version change.
========================================== */
function sanitizeNoteTemplates(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(item => item && typeof item === "object" && item.id && String(item.name || "").trim())
    .map(item => ({
      id:String(item.id),
      name:String(item.name || "").trim().slice(0,80),
      description:String(item.description || "").slice(0,300),
      modes:Array.isArray(item.modes) ? item.modes.filter(mode => ["intraday","swing","longterm"].includes(mode)) : ["intraday","swing","longterm"],
      questions:Array.isArray(item.questions) ? item.questions.filter(question => question && question.id && String(question.label || "").trim()).map(question => ({
        id:String(question.id),label:String(question.label || "").trim().slice(0,180),
        type:NOTE_TEMPLATE_QUESTION_TYPES.some(type => type.value === question.type) ? question.type : "text",
        options:Array.isArray(question.options) ? question.options.map(option => String(option).trim()).filter(Boolean).slice(0,30) : [],
        required:Boolean(question.required)
      })) : [],
      createdAt:String(item.createdAt || new Date().toISOString()),
      updatedAt:String(item.updatedAt || new Date().toISOString())
    }));
}

function saveCustomNoteTemplates() {
  noteTemplates = sanitizeNoteTemplates(noteTemplates);
  writeJSON(NOTE_TEMPLATES_KEY,noteTemplates);
}

function getAvailableTradeNoteTemplates() {
  const available = template => !Array.isArray(template.modes) || template.modes.length === 0 || template.modes.includes(currentMode);
  return {
    builtins:BUILTIN_NOTE_TEMPLATES.filter(available),
    custom:noteTemplates.filter(available)
  };
}

function buildTradeNoteTemplateOptions() {
  const {builtins,custom} = getAvailableTradeNoteTemplates();
  return '<option value="">Select a Template</option>' +
    (builtins.length ? '<optgroup label="Built-in Templates">' + builtins.map(template => `<option value="${safeText(template.id)}">${safeText(template.name)}</option>`).join("") + '</optgroup>' : "") +
    (custom.length ? '<optgroup label="My Templates">' + custom.map(template => `<option value="${safeText("custom:"+template.id)}">${safeText(template.name)}</option>`).join("") + '</optgroup>' : "");
}

function renderTradeNoteTemplateFormSummary(root=$("tradeNoteTemplateSelectedSummary")) {
  if (!root) return;
  const template = getSelectedTradeNoteTemplate();
  if (!template) {
    root.innerHTML = "";
    root.classList.add("hidden");
    return;
  }
  const answers = selectedNoteTemplateAnswers || {};
  const answered = template.questions.filter(question => {
    const value = answers[question.id];
    return Array.isArray(value) ? value.length > 0 : String(value ?? "").trim() !== "";
  }).length;
  root.classList.remove("hidden");
  root.innerHTML = `<div class="trade-note-template-summary-copy"><strong>${safeText(template.name)}</strong><small>${answered} of ${template.questions.length} answers ready. Press Save Trade to store them with this trade.</small></div><div class="trade-note-template-summary-actions"><button type="button" class="secondary-btn" data-note-template-manage="1">Change</button><button type="button" class="danger-btn" data-note-template-action="remove-selection">Remove</button></div>`;
}

function refreshTradeNoteTemplateSelect() {
  // Legacy call sites call this after template updates. The trade form no
  // longer contains a select element; refresh its current-template summary.
  renderTradeNoteTemplateFormSummary();
}
function getSelectedTradeNoteTemplate() {
  if (!selectedNoteTemplateId) return null;
  const isCustom = selectedNoteTemplateId.startsWith("custom:");
  const id = isCustom ? selectedNoteTemplateId.slice(7) : selectedNoteTemplateId;
  const found = isCustom ? noteTemplates.find(item => item.id === id) : BUILTIN_NOTE_TEMPLATES.find(item => item.id === id);
  if (found) return found;
  const snapshot = selectedNoteTemplateSnapshot;
  if (snapshot && snapshot.id === selectedNoteTemplateId) {
    return {id:snapshot.id,name:snapshot.name || "Saved Template",questions:Array.isArray(snapshot.questions)?snapshot.questions:[]};
  }
  return null;
}

function setSelectedTradeNoteTemplate(value,restoreAnswers={}) {
  selectedNoteTemplateId = String(value || "");
  selectedNoteTemplateAnswers = restoreAnswers && typeof restoreAnswers === "object" ? deepClone(restoreAnswers) : {};
  selectedNoteTemplateSnapshot = null;
  noteTemplateAnswerError = "";
  renderTradeNoteTemplateFormSummary();
}

function renderTradeNoteTemplateQuestions(root=$("noteTemplateQuestionContainer")) {
  if (!root) return;
  const template = getSelectedTradeNoteTemplate();
  if (!template || !Array.isArray(template.questions) || !template.questions.length) {
    root.innerHTML = '<div class="note-template-empty">This template has no questions. Close it and choose another template.</div>';
    return;
  }
  const answers = selectedNoteTemplateAnswers || {};
  root.innerHTML = `<div class="note-template-selected-head"><strong>${safeText(template.name)}</strong><span>${template.questions.length} question(s)</span></div>` + template.questions.map((question,index) => {
    const id = String(question.id), value = answers[id];
    const required = '<span class="note-template-required">Required to save</span>';
    let control = "";
    if (question.type === "choice") {
      const options = question.options?.length ? question.options : ["Yes","No","Not sure"];
      control = `<div class="note-template-choice-row" role="group" aria-label="${safeText(question.label)}">${options.map(option => {
        const active = String(value ?? "") === String(option);
        return `<button type="button" class="note-template-choice-toggle${active ? " is-selected" : ""}" data-note-template-answer-option="1" data-question-id="${safeText(id)}" data-answer-value="${safeText(option)}" aria-pressed="${active}">${active ? '<span aria-hidden="true">✓</span> ' : ""}${safeText(option)}</button>`;
      }).join("")}</div>`;
    } else if (question.type === "single") {
      control = `<select data-note-template-answer="${safeText(id)}"><option value="">Choose an option</option>${(question.options||[]).map(option => `<option value="${safeText(option)}"${String(value||"")===String(option)?" selected":""}>${safeText(option)}</option>`).join("")}</select>`;
    } else if (question.type === "multi") {
      const selected = Array.isArray(value) ? value.map(String) : [];
      control = `<div class="note-template-multi-options">${(question.options||[]).map(option => `<label class="checkbox-label"><input type="checkbox" data-note-template-answer="${safeText(id)}" value="${safeText(option)}"${selected.includes(String(option))?" checked":""}><span>${safeText(option)}</span></label>`).join("")}</div>`;
    } else if (question.type === "paragraph") {
      control = `<textarea rows="3" data-note-template-answer="${safeText(id)}" placeholder="Write your answer...">${safeText(value||"")}</textarea>`;
    } else {
      const type = question.type === "number" ? "number" : question.type === "date" ? "date" : "text";
      control = `<input type="${type}" data-note-template-answer="${safeText(id)}" value="${safeText(value||"")}" placeholder="${type==="text"?"Enter your answer...":""}">`;
    }
    const answered = Array.isArray(value) ? value.length > 0 : String(value ?? "").trim() !== "";
    return `<div class="note-template-question${!answered && noteTemplateAnswerError ? " has-error" : ""}"><label>${index+1}. ${safeText(question.label)}${required}</label>${control}</div>`;
  }).join("");
}

function collectCurrentTradeNoteTemplateAnswers() {
  const template = getSelectedTradeNoteTemplate();
  if (!template) return {};
  const answers = {...(selectedNoteTemplateAnswers || {})};
  template.questions.forEach(question => {
    const id = String(question.id);
    if (question.type === "choice") {
      const active = [...document.querySelectorAll("[data-note-template-answer-option].is-selected")]
        .find(button => button.dataset.questionId === id);
      if (active) answers[id] = active.dataset.answerValue || "";
      else if (!(id in answers)) answers[id] = "";
      return;
    }
    const controls = [...document.querySelectorAll("[data-note-template-answer]")]
      .filter(control => control.getAttribute("data-note-template-answer") === id);
    if (!controls.length) return;
    if (question.type === "multi") answers[id] = controls.filter(control => control.checked).map(control => control.value);
    else answers[id] = controls[0]?.value || "";
  });
  selectedNoteTemplateAnswers = answers;
  return answers;
}

function saveSelectedTradeNoteTemplateAnswers() {
  const template = getSelectedTradeNoteTemplate();
  if (!template) {
    showToast("Please choose a template first.");
    noteTemplateModalPage = "chooser";
    renderTradeNoteTemplateModal();
    return;
  }
  const answers = collectCurrentTradeNoteTemplateAnswers();
  const missing = template.questions.filter(question => {
    const value = answers[question.id];
    return Array.isArray(value) ? value.length === 0 : String(value ?? "").trim() === "";
  });
  if (missing.length) {
    noteTemplateAnswerError = "Please answer every question before saving. Missing: " + missing.map(question => question.label).join("; ");
    renderTradeNoteTemplateModal();
    const firstMissing = template.questions.find(question => missing.includes(question));
    if (firstMissing) {
      const target = [...document.querySelectorAll("[data-note-template-answer-option], [data-note-template-answer]")]
        .find(control => control.dataset.questionId === String(firstMissing.id) || control.getAttribute("data-note-template-answer") === String(firstMissing.id));
      target?.scrollIntoView?.({behavior:"smooth",block:"center"});
    }
    showToast("Please select or enter an answer for every template question.",5200);
    return;
  }
  noteTemplateAnswerError = "";
  selectedNoteTemplateAnswers = answers;
  selectedNoteTemplateSnapshot = null;
  closeTradeNoteTemplateManager(false);
  renderTradeNoteTemplateFormSummary();
  showToast("Template answers are ready. Press Save Trade to save them with this trade.");
}

function clearSelectedTradeNoteTemplate() {
  selectedNoteTemplateId = "";
  selectedNoteTemplateAnswers = {};
  selectedNoteTemplateSnapshot = null;
  noteTemplateAnswerError = "";
  renderTradeNoteTemplateFormSummary();
}

function collectTradeNoteTemplateSnapshot() {
  const template = getSelectedTradeNoteTemplate();
  if (!template) return null;
  const answers = collectCurrentTradeNoteTemplateAnswers();
  return {
    id:selectedNoteTemplateId,
    templateId:template.id,
    name:template.name,
    kind:selectedNoteTemplateId.startsWith("builtin:") ? "builtin" : "custom",
    answers,
    questions:template.questions.map(question => ({...question,options:Array.isArray(question.options)?question.options.slice():[]})),
    savedAt:new Date().toISOString()
  };
}

function formatTradeNoteTemplateSummary(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return "—";
  const questions = Array.isArray(snapshot.questions) ? snapshot.questions : [];
  const answers = snapshot.answers && typeof snapshot.answers === "object" ? snapshot.answers : {};
  const lines = questions.map(question => {
    const value = answers[question.id];
    const text = Array.isArray(value) ? value.join(", ") : String(value ?? "").trim();
    return text ? `${question.label}: ${text}` : "";
  }).filter(Boolean);
  return [snapshot.name || "Template",...lines].join(" | ") || (snapshot.name || "Template selected; no answers recorded.");
}

function ensureTradeNoteTemplateModal() {
  let modal = $("tradeNoteTemplateModal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.id = "tradeNoteTemplateModal";
  modal.className = "modal hidden note-template-modal";
  modal.innerHTML = '<div class="modal-card note-template-modal-card"><div id="tradeNoteTemplateModalContent"></div></div>';
  document.body.appendChild(modal);
  return modal;
}

function openTradeNoteTemplateManager(page="chooser",templateId="") {
  if (page === "questions") collectCurrentTradeNoteTemplateAnswers();
  noteTemplateModalPage = page;
  noteTemplatePreviewId = templateId;
  if (page === "edit") {
    const current = noteTemplates.find(item => item.id === templateId);
    noteTemplateEditorDraft = current ? deepClone(current) : {id:"",name:"",description:"",modes:["intraday","swing","longterm"],questions:[]};
  }
  ensureTradeNoteTemplateModal().classList.remove("hidden");
  renderTradeNoteTemplateModal();
}

function closeTradeNoteTemplateManager(clearSelection=false) {
  if (clearSelection) clearSelectedTradeNoteTemplate();
  $("tradeNoteTemplateModal")?.classList.add("hidden");
  renderTradeNoteTemplateFormSummary();
}

function renderTradeNoteTemplateModal() {
  const modal = ensureTradeNoteTemplateModal();
  const content = $("tradeNoteTemplateModalContent");
  if (!content) return;

  if (noteTemplateModalPage === "questions") {
    const template = getSelectedTradeNoteTemplate();
    if (!template) { noteTemplateModalPage="chooser"; renderTradeNoteTemplateModal(); return; }
    content.innerHTML = `<div class="note-template-modal-heading"><div><h2>${safeText(template.name)}</h2><p>Choose one answer for each question. Tap the selected answer again to clear it.</p></div><button type="button" class="icon-btn" data-note-template-action="close" aria-label="Close">×</button></div>
      <div class="note-template-question-instructions">Answers stay in this Add Trade form until you press <strong>Save Trade</strong>.</div>
      <div id="noteTemplateQuestionContainer" class="note-template-questions"></div>
      <div id="noteTemplateAnswerError" class="note-template-error note-template-answer-error" role="alert">${safeText(noteTemplateAnswerError)}</div>
      <div class="note-template-modal-actions note-template-answer-actions"><button type="button" class="secondary-btn" data-note-template-action="close">Close</button><button type="button" class="primary-btn" data-note-template-action="save-answers">Save</button></div>`;
    renderTradeNoteTemplateQuestions($("noteTemplateQuestionContainer"));
    return;
  }

  if (noteTemplateModalPage === "chooser") {
    const {builtins,custom} = getAvailableTradeNoteTemplates();
    const list = noteTemplateCatalogTab === "custom" ? custom : builtins;
    const selected = getSelectedTradeNoteTemplate();
    content.innerHTML = `<div class="note-template-modal-heading"><div><h2>Note Templates</h2><p>Choose a built-in template or one you created.</p></div><button type="button" class="icon-btn" data-note-template-action="close" aria-label="Close">×</button></div>
      ${selected ? `<div class="note-template-current-selection"><span>Currently selected</span><strong>${safeText(selected.name)}</strong><button type="button" data-note-template-action="edit-answers">Edit Answers</button></div>` : ""}
      <div class="note-template-catalog-tabs"><button type="button" class="${noteTemplateCatalogTab==="builtin"?"active":""}" data-note-template-action="catalog-tab" data-tab="builtin">Built-in Templates (${builtins.length})</button><button type="button" class="${noteTemplateCatalogTab==="custom"?"active":""}" data-note-template-action="catalog-tab" data-tab="custom">My Templates (${custom.length})</button></div>
      <div class="note-template-catalog-list">${list.length ? list.map(template=>`<button type="button" class="note-template-catalog-card" data-note-template-action="select-template" data-template-id="${safeText(template.id)}" data-template-kind="${noteTemplateCatalogTab}"><span class="note-template-catalog-copy"><strong>${safeText(template.name)}</strong><small>${safeText(template.description||`${template.questions.length} question(s)`)}</small><em>${template.questions.length} question(s)</em></span><span aria-hidden="true">›</span></button>`).join("") : `<div class="note-template-empty">${noteTemplateCatalogTab==="custom"?"No custom templates yet. Create your first template below.":"No built-in templates are available for this trading type."}</div>`}</div>
      <div class="note-template-modal-actions"><button type="button" class="secondary-btn" data-note-template-action="close">Close</button><button type="button" class="primary-btn" data-note-template-action="manage">Manage / Create Custom Templates</button></div>`;
    return;
  }

  if (noteTemplateModalPage === "editor") {
    const draft = noteTemplateEditorDraft || {id:"",name:"",description:"",modes:["intraday","swing","longterm"],questions:[]};
    const modeNames = {intraday:"Intraday",swing:"Swing",longterm:"Long-Term"};
    content.innerHTML = `<div class="note-template-modal-heading"><div><h2>${draft.id?"Edit":"Create"} Custom Template</h2><p>Build your own checklist for Add Trade.</p></div><button type="button" class="icon-btn" data-note-template-action="close" aria-label="Close">×</button></div>
      <form id="noteTemplateEditorForm" class="note-template-editor-form">
        <label>Template Name *<input id="noteTemplateEditorName" maxlength="80" required value="${safeText(draft.name||"")}" placeholder="e.g. My Intraday Setup"></label>
        <label>Description (Optional)<textarea id="noteTemplateEditorDescription" rows="2" maxlength="300" placeholder="Describe when you use this template...">${safeText(draft.description||"")}</textarea></label>
        <fieldset class="note-template-mode-scope"><legend>Use for Trading Type</legend>${Object.entries(modeNames).map(([mode,label])=>`<label class="checkbox-label"><input type="checkbox" name="noteTemplateMode" value="${mode}"${(draft.modes||[]).includes(mode)?" checked":""}><span>${label}</span></label>`).join("")}</fieldset>
        <div class="note-template-question-editor-head"><strong>Questions</strong><span>${(draft.questions||[]).length} added</span></div>
        <div id="noteTemplateEditorQuestions">${(draft.questions||[]).map((question,index)=>renderTradeNoteTemplateEditorQuestion(question,index)).join("")}</div>
        <button type="button" class="secondary-btn" data-note-template-action="add-question">＋ Add Question</button>
        <div class="note-template-modal-actions"><button type="button" class="secondary-btn" data-note-template-action="back-list">Cancel</button><button type="submit" class="primary-btn">Save Template</button></div>
        <div id="noteTemplateEditorError" class="note-template-error" role="alert"></div>
      </form>`;
    return;
  }

  if (noteTemplateModalPage === "preview") {
    const template = noteTemplates.find(item => item.id === noteTemplatePreviewId);
    if (!template) { noteTemplateModalPage="list"; renderTradeNoteTemplateModal(); return; }
    content.innerHTML = `<div class="note-template-modal-heading"><div><h2>Template Preview</h2><p>${safeText(template.name)}</p></div><button type="button" class="icon-btn" data-note-template-action="back-list" aria-label="Back">×</button></div>
      <div class="note-template-description">${safeText(template.description||"Custom trade notes template")}</div>
      ${(template.questions||[]).map((question,index)=>`<div class="note-template-preview-question"><strong>${index+1}. ${safeText(question.label)}</strong><small>${safeText((NOTE_TEMPLATE_QUESTION_TYPES.find(type=>type.value===question.type)||{}).label||question.type)}${question.required?" · Required":" · Optional"}</small>${(question.options||[]).length?`<span>${safeText(question.options.join(" · "))}</span>`:""}</div>`).join("")}
      <div class="note-template-modal-actions"><button type="button" class="secondary-btn" data-note-template-action="back-list">Back</button><button type="button" class="primary-btn" data-note-template-action="use-preview" data-template-id="${safeText(template.id)}">Use This Template</button></div>`;
    return;
  }

  // Custom template manager
  const visibleCustom = noteTemplates.filter(template=>!Array.isArray(template.modes)||!template.modes.length||template.modes.includes(currentMode));
  content.innerHTML = `<div class="note-template-modal-heading"><div><h2>Manage Custom Templates</h2><p>Create and manage your own trade note templates.</p></div><button type="button" class="icon-btn" data-note-template-action="close" aria-label="Close">×</button></div>
    <div class="note-template-manager-list">${visibleCustom.length ? visibleCustom.map(template=>`<article class="note-template-manager-card"><div class="note-template-manager-copy"><strong>${safeText(template.name)}</strong><small>${(template.questions||[]).length} question(s) · ${safeText((template.modes||[]).map(mode=>({intraday:"Intraday",swing:"Swing",longterm:"Long-Term"}[mode]||mode)).join(", ")||"All trading types")}</small>${template.description?`<p>${safeText(template.description)}</p>`:""}</div><div class="note-template-manager-actions"><button type="button" data-note-template-action="preview" data-template-id="${safeText(template.id)}">Preview</button><button type="button" data-note-template-action="edit" data-template-id="${safeText(template.id)}">Edit</button><button type="button" data-note-template-action="duplicate" data-template-id="${safeText(template.id)}">Duplicate</button><button type="button" class="danger" data-note-template-action="delete" data-template-id="${safeText(template.id)}">Delete</button></div></article>`).join("") : '<div class="note-template-empty">No custom templates yet. Create one for your own trading checklist.</div>'}</div>
    <div class="note-template-modal-actions"><button type="button" class="secondary-btn" data-note-template-action="back-chooser">Back</button><button type="button" class="primary-btn" data-note-template-action="create">＋ Create New Template</button></div>`;
}
function renderTradeNoteTemplateEditorQuestion(question,index) {
  const typeOptions = NOTE_TEMPLATE_QUESTION_TYPES.map(type=>`<option value="${type.value}"${question.type===type.value?" selected":""}>${safeText(type.label)}</option>`).join("");
  return `<article class="note-template-editor-question" data-template-question-row="${index}" data-question-id="${safeText(question.id||"")}">
    <div class="note-template-editor-question-top"><strong>Question ${index+1}</strong><button type="button" class="danger-link" data-note-template-action="remove-question" data-question-index="${index}">Remove</button></div>
    <label>Question *<input data-template-question-label="${index}" maxlength="180" value="${safeText(question.label||"")}" placeholder="Enter your question"></label>
    <label>Question Type<select data-template-question-type="${index}">${typeOptions}</select></label>
    <label>Options (one per line, used for choice questions)<textarea rows="3" data-template-question-options="${index}" placeholder="Yes&#10;No&#10;Not sure">${safeText((question.options||[]).join("\n"))}</textarea></label>
    <label class="checkbox-label"><input type="checkbox" data-template-question-required="${index}"${question.required?" checked":""}><span>Required question</span></label>
  </article>`;
}

function collectTradeNoteTemplateEditorDraftFromDom() {
  if (!$("noteTemplateEditorForm")) return noteTemplateEditorDraft;
  const draft = noteTemplateEditorDraft || {};
  draft.name = String($("noteTemplateEditorName")?.value||"").trim();
  draft.description = String($("noteTemplateEditorDescription")?.value||"").trim();
  draft.modes = [...document.querySelectorAll('input[name="noteTemplateMode"]:checked')].map(input=>input.value);
  draft.questions = [...document.querySelectorAll("[data-template-question-row]")].map(row=>{
    const index = Number(row.dataset.templateQuestionRow);
    const type = row.querySelector(`[data-template-question-type="${index}"]`)?.value || "text";
    return {
      id:row.dataset.questionId || `q-${makeId()}`,
      label:String(row.querySelector(`[data-template-question-label="${index}"]`)?.value||"").trim(),
      type,
      options:String(row.querySelector(`[data-template-question-options="${index}"]`)?.value||"").split(/\r?\n/).map(value=>value.trim()).filter(Boolean),
      required:Boolean(row.querySelector(`[data-template-question-required="${index}"]`)?.checked)
    };
  });
  return draft;
}

function saveTradeNoteTemplateEditor() {
  const draft = collectTradeNoteTemplateEditorDraftFromDom();
  const error = $("noteTemplateEditorError");
  if (!draft?.name) { if(error)error.textContent="Enter a template name."; return; }
  if (!draft.modes?.length) { if(error)error.textContent="Select at least one trading type."; return; }
  if (!draft.questions?.length) { if(error)error.textContent="Add at least one question."; return; }
  for (let index=0; index<draft.questions.length; index++) {
    const question=draft.questions[index];
    if (!question.label) { if(error)error.textContent=`Enter the text for Question ${index+1}.`; return; }
    if (["choice","single","multi"].includes(question.type) && question.options.length<2) {
      if(error)error.textContent=`Add at least two options for Question ${index+1}.`; return;
    }
  }
  const now = new Date().toISOString();
  const saved = {
    id:draft.id || `NT-${makeId()}`,
    name:draft.name,
    description:draft.description||"",
    modes:draft.modes,
    questions:draft.questions.map(question=>({...question,id:question.id||`q-${makeId()}`})),
    createdAt:draft.createdAt||now,
    updatedAt:now
  };
  const previousTemplates = noteTemplates;
  const index = noteTemplates.findIndex(item=>item.id===saved.id);
  if(index>=0) noteTemplates[index]=saved; else noteTemplates.push(saved);
  try { saveCustomNoteTemplates(); }
  catch(error) { noteTemplates=previousTemplates; if($("noteTemplateEditorError"))$("noteTemplateEditorError").textContent="Could not save this template in browser storage: "+error.message; return; }
  noteTemplateEditorDraft=null;
  noteTemplateModalPage="list";
  renderTradeNoteTemplateModal();
  refreshTradeNoteTemplateSelect();
  showToast("Custom template saved.");
}

function handleTradeNoteTemplateModalAction(button) {
  const action=button.dataset.noteTemplateAction;
  const id=button.dataset.templateId||"";
  if(action==="close"){
    if(noteTemplateModalPage==="questions") closeTradeNoteTemplateManager(true);
    else closeTradeNoteTemplateManager(false);
    return;
  }
  if(action==="save-answers"){saveSelectedTradeNoteTemplateAnswers();return;}
  if(action==="remove-selection"){clearSelectedTradeNoteTemplate();showToast("Template removed from this trade.");return;}
  if(action==="edit-answers"){
    noteTemplateAnswerError="";noteTemplateModalPage="questions";renderTradeNoteTemplateModal();return;
  }
  if(action==="catalog-tab"){
    noteTemplateCatalogTab=button.dataset.tab==="custom"?"custom":"builtin";
    renderTradeNoteTemplateModal();return;
  }
  if(action==="select-template"){
    const kind=button.dataset.templateKind;
    setSelectedTradeNoteTemplate(kind==="custom"?`custom:${id}`:id,{});
    noteTemplateAnswerError="";
    noteTemplateModalPage="questions";
    renderTradeNoteTemplateModal();return;
  }
  if(action==="manage"){noteTemplateModalPage="list";renderTradeNoteTemplateModal();return;}
  if(action==="back-chooser"){noteTemplateModalPage="chooser";renderTradeNoteTemplateModal();return;}
  if(action==="back-list"){noteTemplateModalPage="list";noteTemplateEditorDraft=null;renderTradeNoteTemplateModal();return;}
  if(action==="create"){
    noteTemplateEditorDraft={id:"",name:"",description:"",modes:["intraday","swing","longterm"],questions:[],createdAt:""};
    noteTemplateModalPage="editor";renderTradeNoteTemplateModal();return;
  }
  if(action==="add-question"){
    noteTemplateEditorDraft=collectTradeNoteTemplateEditorDraftFromDom()||noteTemplateEditorDraft;
    noteTemplateEditorDraft.questions.push({id:`q-${makeId()}`,label:"",type:"choice",options:["Yes","No","Not sure"],required:true});
    renderTradeNoteTemplateModal();return;
  }
  if(action==="remove-question"){
    noteTemplateEditorDraft=collectTradeNoteTemplateEditorDraftFromDom()||noteTemplateEditorDraft;
    noteTemplateEditorDraft.questions.splice(Number(button.dataset.questionIndex),1);
    renderTradeNoteTemplateModal();return;
  }
  if(action==="edit"){
    noteTemplateEditorDraft=deepClone(noteTemplates.find(item=>item.id===id)||{});
    noteTemplateModalPage="editor";renderTradeNoteTemplateModal();return;
  }
  if(action==="preview"){
    noteTemplatePreviewId=id;noteTemplateModalPage="preview";renderTradeNoteTemplateModal();return;
  }
  if(action==="duplicate"){
    const original=noteTemplates.find(item=>item.id===id);if(!original)return;
    const previous=noteTemplates;
    const copy=deepClone(original);copy.id=`NT-${makeId()}`;copy.name=(copy.name+" Copy").slice(0,80);copy.createdAt=new Date().toISOString();copy.updatedAt=copy.createdAt;
    copy.questions=copy.questions.map(question=>({...question,id:`q-${makeId()}`}));
    noteTemplates=[...noteTemplates,copy];
    try { saveCustomNoteTemplates(); }
    catch(error) { noteTemplates=previous; showToast("Could not duplicate template: "+error.message); return; }
    refreshTradeNoteTemplateSelect();renderTradeNoteTemplateModal();showToast("Template duplicated.");return;
  }
  if(action==="delete"){
    const template=noteTemplates.find(item=>item.id===id);if(!template)return;
    if(!window.confirm(`Delete the custom template “${template.name}”? Saved notes on existing trades will remain.`))return;
    const previous=noteTemplates;
    noteTemplates=noteTemplates.filter(item=>item.id!==id);
    try { saveCustomNoteTemplates(); }
    catch(error) { noteTemplates=previous; showToast("Could not delete template: "+error.message); return; }
    if(selectedNoteTemplateId===`custom:${id}`) clearSelectedTradeNoteTemplate();
    refreshTradeNoteTemplateSelect();renderTradeNoteTemplateModal();showToast("Template deleted. Existing saved trade notes were preserved.");return;
  }
  if(action==="use-preview"){
    setSelectedTradeNoteTemplate(`custom:${id}`,{});
    noteTemplateModalPage="questions";renderTradeNoteTemplateModal();return;
  }
}

function setupTradeNoteTemplateEvents() {
  if (window.__tradeBookTradeNoteTemplatesBound) return;
  window.__tradeBookTradeNoteTemplatesBound = true;
  document.addEventListener("input",event=>{
    if(event.target?.hasAttribute("data-note-template-answer")) collectCurrentTradeNoteTemplateAnswers();
  });
  document.addEventListener("change",event=>{
    if(event.target?.hasAttribute("data-note-template-answer")) collectCurrentTradeNoteTemplateAnswers();
  });
  document.addEventListener("click",event=>{
    const answerButton=event.target.closest("[data-note-template-answer-option]");
    if(answerButton){
      const questionId=answerButton.dataset.questionId;
      const value=answerButton.dataset.answerValue||"";
      const current=String(selectedNoteTemplateAnswers?.[questionId]??"");
      selectedNoteTemplateAnswers={...(selectedNoteTemplateAnswers||{}),[questionId]:current===value?"":value};
      noteTemplateAnswerError="";
      const scrollTop=$("tradeNoteTemplateModal")?.scrollTop||0;
      renderTradeNoteTemplateQuestions($("noteTemplateQuestionContainer"));
      if($("tradeNoteTemplateModal"))$("tradeNoteTemplateModal").scrollTop=scrollTop;
      const error=$("noteTemplateAnswerError");if(error)error.textContent="";
      return;
    }
    const button=event.target.closest("[data-note-template-action]");
    if(button){handleTradeNoteTemplateModalAction(button);return;}
    const manage=event.target.closest("[data-note-template-manage]");
    if(manage){openTradeNoteTemplateManager("chooser");return;}
  });
  document.addEventListener("click",event=>{
    if(event.target?.id==="tradeNoteTemplateModal") closeTradeNoteTemplateManager(false);
  });
  document.addEventListener("submit",event=>{
    if(event.target?.id==="noteTemplateEditorForm"){
      event.preventDefault();saveTradeNoteTemplateEditor();
    }
  });
}
function renderStandardFormFields() {
  Object.values(SECTION_INFO).forEach(info => {
    const container = $(info.container);
    if (container) container.innerHTML = "";
  });

  getStandardFieldsForForm().forEach(field => {
    const info = SECTION_INFO[field.section];
    const container = info ? $(info.container) : null;
    if (!container) return;
    container.appendChild(createStandardInput(field));
  });

  // Attachment controls remain standard UI controls but are not trade-value fields.
  const attachmentContainer = $(SECTION_INFO.attachments.container);
  if (attachmentContainer) {
    const chart = document.createElement("label");
    chart.innerHTML = 'Chart Images<input type="file" id="chartImages" accept="image/*" multiple>';
    attachmentContainer.appendChild(chart);
    const contract = document.createElement("label");
    contract.innerHTML = 'Contract Note<input type="file" id="contractNote" accept="image/*,.pdf">';
    attachmentContainer.appendChild(contract);
    const info = document.createElement("div");
    info.id = "attachmentInfo";
    info.className = "full-width muted-text";
    attachmentContainer.appendChild(info);
  }

  const tradeDate = $("tradeDate");
  if (tradeDate && !tradeDate.value) tradeDate.value = localDateInputValue();
  ["buyQty","buyPrice","buyCharge","extraBuyCharge","sellQty","sellPrice","sellCharge","extraSellCharge"].forEach(id => {
    $(id)?.addEventListener("input",calculateTrade);
  });
  $("chartImages")?.addEventListener("change",handleAttachmentChange);
  $("contractNote")?.addEventListener("change",handleAttachmentChange);
}


function renderCustomFormFields() {
  Object.values(SECTION_INFO).forEach(info => {
    const container = $(info.custom);
    if (container) container.innerHTML = "";
  });

  const ordered = [...fields]
    .filter(field => (field.mode || "intraday") === currentMode && field.inForm !== false)
    .sort((a,b) => numberValue(a.position) - numberValue(b.position) || String(a.id).localeCompare(String(b.id)));

  ordered.forEach(field => {
    const info = SECTION_INFO[field.section] || SECTION_INFO.basic;
    const container = $(info.custom);
    if (!container) return;

    const label = document.createElement("label");
    label.dataset.customField = String(field.id);
    if (field.type === "textarea") label.classList.add("full-width");
    label.appendChild(document.createTextNode(field.label || field.name || "Custom Field"));

    let input;
    if (field.type === "textarea") {
      input = document.createElement("textarea");
      input.rows = 3;
    } else if (field.type === "select") {
      input = document.createElement("select");
      const options = Array.isArray(field.options) ? field.options : [];
      input.innerHTML = '<option value="">Select</option>' + options.map(option =>
        `<option value="${safeText(option)}">${safeText(option)}</option>`
      ).join("");
    } else {
      input = document.createElement("input");
      input.type = ["number","date","text","email","url","tel"].includes(field.type) ? field.type : "text";
      if (field.type === "number") input.step = "any";
    }

    input.id = "custom_" + field.id;
    input.name = "custom_" + field.id;
    input.placeholder = field.placeholder || "";
    input.required = Boolean(field.required);
    label.appendChild(input);
    container.appendChild(label);
  });
}

function collectTradeData() {
  const calculated = calculateTrade();
  return {
    id:editingTradeId || makeId(),
    mode:currentMode,
    date:getFormValue("tradeDate"),
    exitDate:currentMode === "intraday" ? "" : getFormValue("exitDate"),
    voucherNumber:getFormValue("voucherNumber"),
    stockName:getFormValue("stockName"),
    capital:numberValue(getFormValue("capital")),
    leverage:currentMode === "intraday" ? numberValue(getFormValue("leverage")) : 0,
    strategy:getFormValue("strategy"),
    riskReward:getFormValue("riskReward"),
    tradeResult:getFormValue("tradeResult"),
    buyQty:numberValue(getFormValue("buyQty")),
    buyPrice:numberValue(getFormValue("buyPrice")),
    buyStockValue:calculated.buyStockValue,
    buyCharge:numberValue(getFormValue("buyCharge")),
    extraBuyCharge:numberValue(getFormValue("extraBuyCharge")),
    totalBuyCharges:calculated.totalBuyCharges,
    totalBuyValue:calculated.totalBuyValue,
    sellQty:numberValue(getFormValue("sellQty")),
    sellPrice:numberValue(getFormValue("sellPrice")),
    sellStockValue:calculated.sellStockValue,
    sellCharge:numberValue(getFormValue("sellCharge")),
    extraSellCharge:numberValue(getFormValue("extraSellCharge")),
    totalSellCharges:calculated.totalSellCharges,
    totalSellValue:calculated.totalSellValue,
    priceMovement:calculated.priceMovement,
    grossPL:calculated.grossPL,
    totalCharges:calculated.totalCharges,
    netPL:calculated.netPL,
    notes:getFormValue("notes"),
    noteTemplate:collectTradeNoteTemplateSnapshot(),
    customValues:getCustomFieldValues(),
    attachments:currentAttachments,
    updatedAt:new Date().toISOString()
  };
}

function validateTradeFormBeforeSave() {
  const form = $("tradeForm");
  if (!form) return {ok:true};

  const missing = [];
  const controls = form.querySelectorAll("input, select, textarea");

  controls.forEach(control => {
    const type = String(control.type || "").toLowerCase();
    if (control.disabled || type === "hidden" || control.readOnly) return;
    if (type === "file" || control.hasAttribute("data-note-template-answer")) return;
    if (control.id === "notes") return;

    const label = control.closest("label");
    const labelText = label?.firstChild?.textContent?.trim() ||
      label?.querySelector(".field-label")?.textContent?.trim() ||
      control.getAttribute("aria-label") ||
      control.id || "Field";

    if (!String(control.value || "").trim()) missing.push(labelText.replace(/\s+\(₹\)$/, ""));
  });

  const freeNotes = String(getFormValue("notes") || "").trim();
  const selectedTemplate = getSelectedTradeNoteTemplate();
  const templateAnswers = collectCurrentTradeNoteTemplateAnswers();
  const hasTemplateAnswer = Object.values(templateAnswers).some(value => {
    if (Array.isArray(value)) return value.some(item => String(item).trim());
    return String(value ?? "").trim() !== "";
  });
  if (!freeNotes && !hasTemplateAnswer) missing.push("Notes or at least one template answer");

  if (selectedTemplate) {
    selectedTemplate.questions.forEach(question => {
      if (!question.required) return;
      const value = templateAnswers[question.id];
      const filled = Array.isArray(value) ? value.length > 0 : String(value ?? "").trim() !== "";
      if (!filled) missing.push("Template: " + question.label);
    });
  }

  // Keep the normal Add Trade attachment requirement unchanged. Data Quality
  // edits may correct an older record that has no attachment; do not force an
  // unrelated file upload just to save a field correction.
  if (!dataQualityEditMode && (!Array.isArray(currentAttachments) || currentAttachments.length === 0)) {
    missing.push("Attachments");
  }

  if (missing.length) {
    const unique = [...new Set(missing)];
    showToast(
      "Please fill: " + unique.join(", ") + ". Then fill the missing field(s) and try again.",
      5200
    );
    return {ok:false, missing:unique};
  }

  return {ok:true};
}

async function saveTrade(event) {
  event.preventDefault();

  const validation = validateTradeFormBeforeSave();
  if (!validation.ok) return;

  if (!getFormValue("stockName").trim()) {
    showToast("Please enter stock name.");
    return;
  }

  const trade = collectTradeData();
  const dataQualityPageAfterSave = dataQualityEditMode ? (dataQualityReturnCategory || "overview") : null;

  if (!trade.date) {
    showToast("Please select trade date.");
    return;
  }
  if (trade.buyQty < 0 || trade.sellQty < 0) {
    showToast("Quantity cannot be negative.");
    return;
  }
  if (trade.sellQty > trade.buyQty) {
    showToast("Sell quantity cannot exceed buy quantity.");
    return;
  }

  try {
    const index = trades.findIndex(item => String(item.id) === String(trade.id));
    const previousTrade = index >= 0 ? tradeHistoryClone(trades[index]) : null;
    if (index < 0) trade.createdAt = new Date().toISOString();
    else if (previousTrade?.createdAt && !trade.createdAt) trade.createdAt = previousTrade.createdAt;

    const historyEntry = createTradeHistoryEntry(index >= 0 ? "modified" : "added", trade, {
      before: previousTrade, after: tradeHistoryClone(trade)
    });
    await persistTradeWithHistory(trade,historyEntry);

    if (index >= 0) trades[index] = trade;
    else trades.push(trade);
    tradeHistory.unshift(historyEntry);

    showToast(index >= 0 ? "Trade updated." : "Trade saved.");
    resetForm();
    await renderEverything();
    // Keep Graph & Chart live with the latest IndexedDB trade data.
    syncGraphControls();
    renderGraph();
    if (dataQualityPageAfterSave) {
      dataQualityEditMode = false;
      dataQualityReturnCategory = null;
      dataQualityCurrentCategory = dataQualityPageAfterSave === "overview" ? null : dataQualityPageAfterSave;
      setTradingMode("dataquality");
      if (dataQualityCurrentCategory) openDataQualityCategory(dataQualityCurrentCategory);
      showToast("Trade saved. Data quality results have been refreshed.");
    } else {
      showSection("tradeJournalSection");
    }
  } catch(error) {
    console.error(error);
    showToast("Unable to save trade: " + error.message);
  }
}

function resetForm() {
  selectedNoteTemplateId = "";
  selectedNoteTemplateAnswers = {};
  selectedNoteTemplateSnapshot = null;
  $("tradeForm")?.reset();
  renderTradeNoteTemplateFormSummary();
  dataQualityEditMode = false;
  dataQualityReturnCategory = null;
  editingTradeId = null;
  currentAttachments = [];

  if ($("tradeId")) $("tradeId").value = "";
  if ($("leverage")) $("leverage").value = "";

  ["buyCharge","extraBuyCharge","sellCharge","extraSellCharge"].forEach(id => {
    if ($(id)) $(id).value = "";
  });

  if ($("tradeFormTitle")) $("tradeFormTitle").textContent = "Add Trade";
  if ($("saveTradeBtn")) $("saveTradeBtn").textContent = "Save Trade";
  if ($("attachmentInfo")) $("attachmentInfo").textContent = "";

  renderCustomFormFields();
  calculateTrade();
}

function editTrade(id) {
  const trade = trades.find(item => item.id === id);
  if (!trade) return;

  editingTradeId = id;
  currentMode = trade.mode || "intraday";
  selectedNoteTemplateId = String(trade.noteTemplate?.id || "");
  selectedNoteTemplateAnswers = deepClone(trade.noteTemplate?.answers || {});
  selectedNoteTemplateSnapshot = trade.noteTemplate ? deepClone(trade.noteTemplate) : null;
  currentAttachments = Array.isArray(trade.attachments) ? [...trade.attachments] : [];
  setTradingMode(currentMode);
  showSection("tradeFormSection");

  const mapping = {
    tradeDate:trade.date,
    exitDate:trade.exitDate || "",
    voucherNumber:trade.voucherNumber,
    stockName:trade.stockName,
    capital:trade.capital,
    leverage:trade.leverage,
    strategy:trade.strategy,
    riskReward:trade.riskReward,
    tradeResult:trade.tradeResult,
    buyQty:trade.buyQty,
    buyPrice:trade.buyPrice,
    buyCharge:trade.buyCharge || "",
    extraBuyCharge:trade.extraBuyCharge || "",
    sellQty:trade.sellQty,
    sellPrice:trade.sellPrice,
    sellCharge:trade.sellCharge || "",
    extraSellCharge:trade.extraSellCharge || "",
    notes:trade.notes
  };
  Object.entries(mapping).forEach(([key,value]) => {
    if ($(key)) $(key).value = value ?? "";
  });
  if ($("tradeId")) $("tradeId").value = trade.id;

  renderCustomFormFields();
  fields.filter(field => (field.mode || "intraday") === currentMode).forEach(field => {
    const element = $("custom_" + field.id);
    if (element) element.value = trade.customValues?.[field.id] ?? "";
  });
  renderTradeNoteTemplateFormSummary();
  calculateTrade();
  if ($("tradeFormTitle")) $("tradeFormTitle").textContent = dataQualityEditMode ? "Fix Data Quality Issue" : "Edit Trade";
  if ($("saveTradeBtn")) $("saveTradeBtn").textContent = dataQualityEditMode ? "Save Changes" : "Update Trade";
}

async function removeTrade(id) {
  const trade = trades.find(item => String(item.id) === String(id));
  if (!trade) return;
  const linkedActions = corporateActions.filter(item => String(item.tradeId) === String(id));
  const linkedActivities = tradeActivities.filter(item => String(item.tradeId) === String(id));
  const message = `Move ${trade.stockName || "this trade"} to Deleted Trades? It can be recovered for 30 days. Linked Corporate Actions and Trading Activities will be saved with it.`;
  if (!confirm(message)) return;

  try {
    await waitForDatabase();
    const now = new Date().toISOString();
    const historyEntry = createTradeHistoryEntry("deleted",trade,{
      before:tradeHistoryClone(trade),
      after:null,
      linkedCorporateActions:tradeHistoryClone(linkedActions),
      linkedTradeActivities:tradeHistoryClone(linkedActivities),
      deletedAt:now,
      expiresAt:new Date(Date.now()+30*24*60*60*1000).toISOString()
    });
    const stores = ["trades",CORPORATE_ACTIONS_STORE,TRADE_ACTIVITIES_STORE,TRADE_HISTORY_STORE];
    const transaction = db.transaction(stores,"readwrite");
    const done = transactionComplete(transaction);
    transaction.objectStore(TRADE_HISTORY_STORE).put(historyEntry);
    transaction.objectStore("trades").delete(trade.id);
    linkedActions.forEach(item => transaction.objectStore(CORPORATE_ACTIONS_STORE).delete(item.id));
    linkedActivities.forEach(item => transaction.objectStore(TRADE_ACTIVITIES_STORE).delete(item.id));
    await done;

    trades = trades.filter(item => String(item.id) !== String(id));
    corporateActions = corporateActions.filter(item => String(item.tradeId) !== String(id));
    tradeActivities = tradeActivities.filter(item => String(item.tradeId) !== String(id));
    tradeHistory.unshift(historyEntry);
    showToast("Trade moved to Deleted Trades. It can be recovered for 30 days.");
    await renderEverything();
  } catch(error) {
    console.error("Trade archive failed:",error);
    showToast("Delete failed: " + error.message);
  }
}

/* ==========================================
   TRADE HISTORY & RECOVERY
   Tracks Added / Modified / Deleted changes in the account-scoped
   IndexedDB store. Deleted trade snapshots and linked records are held
   for 30 days. Modifying or restoring history never changes manual Win/Loss.
========================================== */

function tradeHistoryClone(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

function createTradeHistoryEntry(action,trade,details={}) {
  const snapshot = trade || details.before || details.after || {};
  const timestamp = details.timestamp || new Date().toISOString();
  return {
    id:makeId(),
    action,
    tradeId:String(snapshot.id ?? details.tradeId ?? ""),
    mode:snapshot.mode || details.mode || "intraday",
    stockName:snapshot.stockName || details.stockName || "Unknown Stock",
    voucherNumber:snapshot.voucherNumber || details.voucherNumber || "",
    timestamp,
    before:details.before === undefined ? null : tradeHistoryClone(details.before),
    after:details.after === undefined ? null : tradeHistoryClone(details.after),
    linkedCorporateActions:tradeHistoryClone(details.linkedCorporateActions || []),
    linkedTradeActivities:tradeHistoryClone(details.linkedTradeActivities || []),
    deletedAt:details.deletedAt || null,
    expiresAt:details.expiresAt || null,
    sourceHistoryId:details.sourceHistoryId || null,
    restoredAt:details.restoredAt || null,
    recoveredAt:details.recoveredAt || null,
    baseline: Boolean(details.baseline)
  };
}

async function persistTradeWithHistory(trade,historyEntry) {
  await waitForDatabase();
  const transaction = db.transaction(["trades",TRADE_HISTORY_STORE],"readwrite");
  const done = transactionComplete(transaction);
  transaction.objectStore("trades").put(trade);
  transaction.objectStore(TRADE_HISTORY_STORE).put(historyEntry);
  await done;
}

async function ensureTradeHistoryBaselines() {
  if (!db || !databaseReady || !Array.isArray(trades) || !Array.isArray(tradeHistory)) return;
  const knownTradeIds = new Set(tradeHistory.map(item => String(item.tradeId)));
  const now = new Date().toISOString();
  const baselineEntries = trades
    .filter(trade => trade?.id != null && !knownTradeIds.has(String(trade.id)))
    .map(trade => createTradeHistoryEntry("baseline",trade,{after:tradeHistoryClone(trade),timestamp:now,baseline:true}));
  if (!baselineEntries.length) return;
  const transaction = db.transaction(TRADE_HISTORY_STORE,"readwrite");
  const done = transactionComplete(transaction);
  baselineEntries.forEach(entry => transaction.objectStore(TRADE_HISTORY_STORE).put(entry));
  await done;
  tradeHistory.push(...baselineEntries);
}

async function purgeExpiredDeletedTradeHistory() {
  if (!db || !databaseReady || !Array.isArray(tradeHistory)) return 0;
  const now = Date.now();
  const expired = tradeHistory.filter(entry => {
    if (entry.action !== "deleted" || entry.recoveredAt) return false;
    const expiry = entry.expiresAt
      ? Date.parse(entry.expiresAt)
      : (Date.parse(entry.deletedAt || entry.timestamp || "") + 30*24*60*60*1000);
    return Number.isFinite(expiry) && expiry <= now;
  });
  if (!expired.length) return 0;
  const transaction = db.transaction(TRADE_HISTORY_STORE,"readwrite");
  const done = transactionComplete(transaction);
  expired.forEach(entry => transaction.objectStore(TRADE_HISTORY_STORE).delete(entry.id));
  await done;
  const ids = new Set(expired.map(entry => String(entry.id)));
  tradeHistory = tradeHistory.filter(entry => !ids.has(String(entry.id)));
  return expired.length;
}

function tradeHistoryModeLabel(mode) {
  return mode === "swing" ? "Swing Trading" : mode === "longterm" ? "Long Term Trading" : "Intraday Trading";
}

function tradeHistoryActionInfo(entry) {
  const action = entry?.action || "existing";
  const values = {
    added:{title:"Trade Added",short:"Added",symbol:"＋",className:"added"},
    modified:{title:"Trade Modified",short:"Modified",symbol:"✎",className:"modified"},
    deleted:{title:"Trade Deleted",short:"Deleted",symbol:"▣",className:"deleted"},
    recovered:{title:"Trade Recovered",short:"Recovered",symbol:"↶",className:"recovered"},
    restored:{title:"Previous Details Restored",short:"Restored",symbol:"↶",className:"restored"},
    baseline:{title:"Existing Trade Snapshot",short:"Existing",symbol:"▤",className:"baseline"}
  };
  return values[action] || values.baseline;
}

function tradeHistoryDateLabel(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("en-IN",{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
}

function tradeHistoryVisibleEntries() {
  const tab = tradeHistoryUiState.tab || "all";
  const query = String(tradeHistoryUiState.search || "").trim().toLowerCase();
  return [...tradeHistory]
    .filter(entry => {
      if (tab === "modified" && entry.action !== "modified") return false;
      if (tab === "deleted" && (entry.action !== "deleted" || entry.recoveredAt)) return false;
      if (entry.action === "deleted" && !entry.recoveredAt) {
        const expiry = entry.expiresAt ? Date.parse(entry.expiresAt) : (Date.parse(entry.deletedAt || entry.timestamp || "") + 30*24*60*60*1000);
        if (Number.isFinite(expiry) && expiry <= Date.now()) return false;
      }
      if (query) {
        const searchable = [entry.stockName,entry.voucherNumber,entry.action,entry.mode,entry.timestamp,entry.tradeId]
          .join(" ").toLowerCase();
        if (!searchable.includes(query)) return false;
      }
      return true;
    })
    .sort((a,b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
}

function renderTradeHistoryList() {
  const list = $("tradeHistoryList");
  if (!list) return;
  document.querySelectorAll("[data-history-tab]").forEach(button => {
    const active = button.dataset.historyTab === tradeHistoryUiState.tab;
    button.classList.toggle("active",active);
    button.setAttribute("aria-selected",active ? "true" : "false");
  });
  const entries = tradeHistoryVisibleEntries();
  if (!entries.length) {
    const labels = {all:"No trade activity has been recorded yet.",modified:"No modified trades found.",deleted:"No deleted trades are waiting for recovery."};
    list.innerHTML = `<div class="trade-history-empty">${safeText(labels[tradeHistoryUiState.tab] || labels.all)}</div>`;
    return;
  }
  list.innerHTML = entries.map(entry => {
    const info = tradeHistoryActionInfo(entry);
    const subtitle = `${entry.stockName || "Unknown Stock"}${entry.voucherNumber ? `  |  ${entry.voucherNumber}` : ""}`;
    const secondary = entry.action === "deleted" && !entry.recoveredAt
      ? `Deleted ${tradeHistoryDateLabel(entry.deletedAt || entry.timestamp)} · Expires ${tradeHistoryDateLabel(entry.expiresAt).split(",").slice(0,2).join(",")}`
      : tradeHistoryDateLabel(entry.timestamp);
    const status = entry.action === "deleted" && entry.recoveredAt ? "Recovered" : (entry.action === "modified" && entry.restoredAt ? "Restored" : info.short);
    return `<button class="trade-history-item ${info.className}" type="button" data-history-open="${safeText(entry.id)}">\n      <span class="trade-history-item-icon" aria-hidden="true">${info.symbol}</span>\n      <span class="trade-history-item-main"><strong>${safeText(info.title)}</strong><small>${safeText(subtitle)}</small><time>${safeText(secondary)}</time></span>\n      <span class="trade-history-item-status ${info.className}">${safeText(status)}</span><b class="trade-history-chevron" aria-hidden="true">›</b>\n    </button>`;
  }).join("");
}

function tradeHistoryFieldValue(trade,key) {
  if (!trade) return "—";
  const value = key.split(".").reduce((current,part) => current?.[part],trade);
  if (key === "attachments") return `${Array.isArray(value) ? value.length : 0} file(s)`;
  if (value === undefined || value === null || value === "") return "—";
  if (key === "tradeResult") {
    const result = getManualTradeResult(trade);
    return result === "unmarked" ? "Not selected" : result.charAt(0).toUpperCase()+result.slice(1);
  }
  if (["capital","buyPrice","sellPrice","buyCharge","extraBuyCharge","sellCharge","extraSellCharge","totalBuyCharges","totalSellCharges","totalBuyValue","totalSellValue","grossPL","totalCharges","netPL","buyStockValue","sellStockValue"].includes(key)) return money(value);
  if (key === "mode") return tradeHistoryModeLabel(value);
  if (key === "attachments") return `${Array.isArray(value) ? value.length : 0} file(s)`;
  return String(value);
}

const TRADE_HISTORY_FIELDS = [
  ["Trade Date","date"],["Exit Date","exitDate"],["Voucher Number","voucherNumber"],["Stock Name","stockName"],["Trading Type","mode"],["Trade Result","tradeResult"],
  ["Capital","capital"],["Leverage","leverage"],["Strategy","strategy"],["Risk / Reward","riskReward"],
  ["Buy Quantity","buyQty"],["Buy Price","buyPrice"],["Buy Charges","totalBuyCharges"],["Buy Value","totalBuyValue"],
  ["Sell Quantity","sellQty"],["Sell Price","sellPrice"],["Sell Charges","totalSellCharges"],["Sell Value","totalSellValue"],
  ["Gross P&L","grossPL"],["Total Charges","totalCharges"],["Net P&L","netPL"],["Notes","notes"],["Attachments","attachments"]
];

function renderTradeHistorySnapshot(trade) {
  if (!trade) return `<div class="trade-history-no-snapshot">No saved trade snapshot is available.</div>`;
  const rows = TRADE_HISTORY_FIELDS.map(([label,key]) => `<div class="trade-history-detail-row"><span>${safeText(label)}</span><strong>${safeText(tradeHistoryFieldValue(trade,key))}</strong></div>`).join("");
  const custom = trade.customValues && Object.keys(trade.customValues).length
    ? `<div class="trade-history-custom-values"><h4>Custom Fields</h4>${Object.entries(trade.customValues).map(([key,value]) => `<div class="trade-history-detail-row"><span>${safeText(fields.find(field => String(field.id)===String(key))?.name || fields.find(field => String(field.id)===String(key))?.label || key)}</span><strong>${safeText(value === "" || value == null ? "—" : value)}</strong></div>`).join("")}</div>` : "";
  return `<div class="trade-history-snapshot-grid">${rows}</div>${custom}`;
}

function renderTradeHistoryComparison(before,after) {
  if (!before || !after) return renderTradeHistorySnapshot(before || after);
  const rows = TRADE_HISTORY_FIELDS.map(([label,key]) => {
    const oldValue = tradeHistoryFieldValue(before,key);
    const newValue = tradeHistoryFieldValue(after,key);
    return `<tr><th>${safeText(label)}</th><td>${safeText(oldValue)}</td><td>${safeText(newValue)}</td></tr>`;
  }).join("");
  const beforeCustom = before.customValues || {}, afterCustom = after.customValues || {};
  const customKeys = [...new Set([...Object.keys(beforeCustom),...Object.keys(afterCustom)])];
  const customRows = customKeys.map(key => {
    const label = fields.find(field => String(field.id)===String(key))?.name || fields.find(field => String(field.id)===String(key))?.label || key;
    return `<tr><th>${safeText(label)}</th><td>${safeText(beforeCustom[key] ?? "—")}</td><td>${safeText(afterCustom[key] ?? "—")}</td></tr>`;
  }).join("");
  return `<div class="trade-history-compare-wrap"><table class="trade-history-compare"><thead><tr><th>Field</th><th>Original (Before)</th><th>Edited (After)</th></tr></thead><tbody>${rows}${customRows}</tbody></table></div>`;
}

function openTradeHistoryDetail(id) {
  const entry = tradeHistory.find(item => String(item.id) === String(id));
  if (!entry) { showToast("Trade history record not found."); return; }
  tradeHistoryUiState.page = "detail";
  tradeHistoryUiState.selectedId = String(id);
  $("tradeHistoryListPage")?.classList.add("hidden");
  $("tradeHistoryListPage")?.classList.remove("active");
  $("tradeHistoryDetailPage")?.classList.remove("hidden");
  $("tradeHistoryDetailPage")?.classList.add("active");
  renderTradeHistoryDetail();
}

function renderTradeHistoryDetail() {
  const entry = tradeHistory.find(item => String(item.id) === String(tradeHistoryUiState.selectedId));
  const content = $("tradeHistoryDetailsContent");
  const actions = $("tradeHistoryDetailsActions");
  if (!entry || !content || !actions) return;
  const info = tradeHistoryActionInfo(entry);
  const recovered = entry.action === "deleted" && Boolean(entry.recoveredAt);
  const restored = entry.action === "modified" && Boolean(entry.restoredAt);
  const snapshot = entry.action === "deleted" ? entry.before : (entry.after || entry.before);
  const mode = entry.mode || snapshot?.mode || "intraday";
  $("tradeHistoryDetailSubtitle").textContent = `${entry.stockName || "Trade"}${entry.voucherNumber ? ` · ${entry.voucherNumber}` : ""}`;

  let body = `<article class="trade-history-detail-card ${info.className}"><div class="trade-history-card-heading"><span class="trade-history-item-icon">${info.symbol}</span><div><h3>${safeText(info.title)}</h3><p>${safeText(tradeHistoryModeLabel(mode))} · ${safeText(tradeHistoryDateLabel(entry.timestamp))}</p></div><span class="trade-history-item-status ${info.className}">${safeText(recovered ? "Recovered" : restored ? "Restored" : info.short)}</span></div>`;
  if (entry.action === "modified") {
    body += `<div class="trade-history-comparison-section"><h4>Previous Values vs New Values</h4>${renderTradeHistoryComparison(entry.before,entry.after)}</div>`;
    if (restored) body += `<p class="trade-history-inline-note">Original values were restored on ${safeText(tradeHistoryDateLabel(entry.restoredAt))}. This history record is retained.</p>`;
  } else {
    body += `<div class="trade-history-snapshot-section"><h4>${entry.action === "deleted" ? "Saved Trade Details Before Deletion" : entry.action === "added" ? "Trade Details When Added" : "Starting Trade Snapshot"}</h4>${renderTradeHistorySnapshot(snapshot)}</div>`;
  }
  if (entry.action === "deleted" && !recovered) {
    body += `<div class="trade-history-retention-inline">Recoverable until ${safeText(tradeHistoryDateLabel(entry.expiresAt))}.</div>`;
  }
  if (entry.action === "deleted" && recovered) {
    body += `<p class="trade-history-inline-note">This trade was recovered on ${safeText(tradeHistoryDateLabel(entry.recoveredAt))}.</p>`;
  }
  body += `</article>`;
  content.innerHTML = body;

  if (entry.action === "deleted" && !recovered) {
    actions.innerHTML = `<button class="primary-btn trade-history-recover-btn" type="button" data-history-recover="${safeText(entry.id)}">↶ Recover Trade</button><button class="danger-btn trade-history-permanent-btn" type="button" data-history-permanent="${safeText(entry.id)}">▣ Permanently Delete</button><p class="trade-history-action-hint">Recovering restores the trade and its linked Corporate Actions / Trading Activities.</p>`;
  } else if (entry.action === "modified" && !restored) {
    const currentExists = trades.some(trade => String(trade.id) === String(entry.tradeId));
    actions.innerHTML = `${currentExists ? `<button class="primary-btn trade-history-recover-btn" type="button" data-history-restore-previous="${safeText(entry.id)}">↶ Restore Previous Details</button>` : `<p class="trade-history-inline-note">This trade is not currently in the Journal. Recover the deleted trade first.</p>`}<button class="danger-btn trade-history-permanent-btn" type="button" data-history-permanent="${safeText(entry.id)}">▣ Permanently Delete History</button><p class="trade-history-action-hint">Restore Previous Details replaces the current Journal values with the saved Original (Before) values.</p>`;
  } else if (entry.action === "modified" && restored) {
    actions.innerHTML = `<p class="trade-history-inline-note">Previous details have already been restored. The history record remains available for review.</p><button class="danger-btn trade-history-permanent-btn" type="button" data-history-permanent="${safeText(entry.id)}">▣ Permanently Delete History</button>`;
  } else {
    actions.innerHTML = `<p class="trade-history-action-hint">This entry is kept as a read-only activity record.</p>`;
  }
}

function showTradeHistoryList() {
  tradeHistoryUiState.page = "list";
  tradeHistoryUiState.selectedId = null;
  $("tradeHistoryDetailPage")?.classList.add("hidden");
  $("tradeHistoryDetailPage")?.classList.remove("active");
  $("tradeHistoryListPage")?.classList.remove("hidden");
  $("tradeHistoryListPage")?.classList.add("active");
  renderTradeHistoryList();
}

async function recoverDeletedTradeHistory(id) {
  const entry = tradeHistory.find(item => String(item.id) === String(id));
  if (!entry || entry.action !== "deleted" || entry.recoveredAt) return;
  const expiry = entry.expiresAt
    ? Date.parse(entry.expiresAt)
    : (Date.parse(entry.deletedAt || entry.timestamp || "") + 30*24*60*60*1000);
  if (Number.isFinite(expiry) && expiry <= Date.now()) {
    await purgeExpiredDeletedTradeHistory();
    renderTradeHistoryList();
    renderTradeHistoryDetail();
    showToast("The 30-day recovery period has expired. This trade cannot be recovered.");
    return;
  }
  if (trades.some(trade => String(trade.id) === String(entry.tradeId))) {
    showToast("A trade with this record ID already exists in the Journal. No data was overwritten.");
    return;
  }
  if (!confirm(`Recover ${entry.stockName || "this trade"} to the Journal? It will be restored with the saved details from before deletion.`)) return;
  try {
    const restoredTrade = tradeHistoryClone(entry.before);
    if (!restoredTrade?.id) throw new Error("The saved trade snapshot is incomplete.");
    const actions = Array.isArray(entry.linkedCorporateActions) ? entry.linkedCorporateActions : [];
    const activities = Array.isArray(entry.linkedTradeActivities) ? entry.linkedTradeActivities : [];
    const now = new Date().toISOString();
    const recoveredEvent = createTradeHistoryEntry("recovered",restoredTrade,{before:null,after:restoredTrade,timestamp:now,sourceHistoryId:entry.id});
    const updatedDeletedEntry = {...entry,recoveredAt:now};
    const transaction = db.transaction(["trades",CORPORATE_ACTIONS_STORE,TRADE_ACTIVITIES_STORE,TRADE_HISTORY_STORE],"readwrite");
    const done = transactionComplete(transaction);
    transaction.objectStore("trades").put(restoredTrade);
    actions.forEach(item => transaction.objectStore(CORPORATE_ACTIONS_STORE).put(item));
    activities.forEach(item => transaction.objectStore(TRADE_ACTIVITIES_STORE).put(item));
    transaction.objectStore(TRADE_HISTORY_STORE).put(updatedDeletedEntry);
    transaction.objectStore(TRADE_HISTORY_STORE).put(recoveredEvent);
    await done;

    trades.push(restoredTrade);
    corporateActions = corporateActions.filter(item => !actions.some(saved => String(saved.id)===String(item.id))).concat(actions);
    tradeActivities = tradeActivities.filter(item => !activities.some(saved => String(saved.id)===String(item.id))).concat(activities);
    tradeHistory = tradeHistory.map(item => String(item.id)===String(entry.id) ? updatedDeletedEntry : item);
    tradeHistory.unshift(recoveredEvent);
    await renderEverything();
    renderTradeHistoryDetail();
    renderTradeHistoryList();
    showToast("Trade recovered successfully with its saved details.");
  } catch(error) {
    console.error("Trade recovery failed:",error);
    showToast("Could not recover trade: " + error.message);
  }
}

async function restorePreviousTradeDetails(id) {
  const entry = tradeHistory.find(item => String(item.id) === String(id));
  if (!entry || entry.action !== "modified" || entry.restoredAt) return;
  const current = trades.find(trade => String(trade.id) === String(entry.tradeId));
  if (!current) { showToast("This trade is not currently in the Journal."); return; }
  if (!entry.before?.id) { showToast("The original trade details are not available."); return; }
  if (!confirm(`Restore ${entry.stockName || "this trade"} to the Original (Before) values? Current Journal values will be replaced. The change will be recorded in Trade History.`)) return;
  try {
    const restored = tradeHistoryClone(entry.before);
    const now = new Date().toISOString();
    const updatedEntry = {...entry,restoredAt:now};
    const restoreEvent = createTradeHistoryEntry("restored",restored,{before:tradeHistoryClone(current),after:restored,timestamp:now,sourceHistoryId:entry.id});
    const transaction = db.transaction(["trades",TRADE_HISTORY_STORE],"readwrite");
    const done = transactionComplete(transaction);
    transaction.objectStore("trades").put(restored);
    transaction.objectStore(TRADE_HISTORY_STORE).put(updatedEntry);
    transaction.objectStore(TRADE_HISTORY_STORE).put(restoreEvent);
    await done;
    trades = trades.map(trade => String(trade.id)===String(restored.id) ? restored : trade);
    tradeHistory = tradeHistory.map(item => String(item.id)===String(entry.id) ? updatedEntry : item);
    tradeHistory.unshift(restoreEvent);
    await renderEverything();
    renderTradeHistoryDetail();
    renderTradeHistoryList();
    showToast("Original trade details restored. The restore action was added to history.");
  } catch(error) {
    console.error("Trade detail restore failed:",error);
    showToast("Could not restore previous details: " + error.message);
  }
}

async function permanentlyDeleteTradeHistoryEntry(id) {
  const entry = tradeHistory.find(item => String(item.id) === String(id));
  if (!entry) return;
  const isDeleted = entry.action === "deleted" && !entry.recoveredAt;
  const message = isDeleted
    ? `Permanently delete the saved copy of ${entry.stockName || "this trade"}? It will no longer be recoverable. This cannot be undone.`
    : `Permanently delete this ${entry.action === "modified" ? "modification history" : "activity history"} entry? The current Journal trade will not be deleted. This cannot be undone.`;
  if (!confirm(message)) return;
  try {
    await deleteFromStore(TRADE_HISTORY_STORE,entry.id);
    tradeHistory = tradeHistory.filter(item => String(item.id)!==String(entry.id));
    tradeHistoryUiState.selectedId = null;
    showTradeHistoryList();
    showToast(isDeleted ? "Saved deleted-trade copy permanently removed." : "History entry permanently deleted. The Journal trade was not changed.");
  } catch(error) {
    showToast("Permanent deletion failed: " + error.message);
  }
}

function setupTradeHistoryEvents() {
  $("tradeHistoryHomeBackBtn")?.addEventListener("click",showTradeBookHome);
  $("tradeHistoryDetailBackBtn")?.addEventListener("click",showTradeHistoryList);
  $("tradeHistorySearch")?.addEventListener("input",event => {
    tradeHistoryUiState.search = event.target.value || "";
    renderTradeHistoryList();
  });
  document.querySelectorAll("[data-history-tab]").forEach(button => button.addEventListener("click",() => {
    tradeHistoryUiState.tab = button.dataset.historyTab || "all";
    renderTradeHistoryList();
  }));
  $("tradeHistoryList")?.addEventListener("click",event => {
    const item = event.target.closest("[data-history-open]");
    if (item) openTradeHistoryDetail(item.dataset.historyOpen);
  });
  $("tradeHistoryDetailsActions")?.addEventListener("click",event => {
    const recover = event.target.closest("[data-history-recover]");
    const restore = event.target.closest("[data-history-restore-previous]");
    const permanent = event.target.closest("[data-history-permanent]");
    if (recover) recoverDeletedTradeHistory(recover.dataset.historyRecover);
    else if (restore) restorePreviousTradeDetails(restore.dataset.historyRestorePrevious);
    else if (permanent) permanentlyDeleteTradeHistoryEntry(permanent.dataset.historyPermanent);
  });
}

function attachmentSummary(trade) {
  const list = Array.isArray(trade.attachments) ? trade.attachments : [];
  return list.length ? list.map(item => item.name || item.type || "Attachment").join(", ") : "";
}

function formatJournalValue(field,trade) {
  const displayTrade = ["swing","longterm"].includes(trade?.mode || currentMode) ? getTradeActivityAdjustedTrade(trade) : trade;
  let value;
  if (field.standard) value = displayTrade[field.key];
  else value = trade.customValues?.[field.customId];
  if (["buyPrice","sellPrice","capital","buyStockValue","buyCharge","extraBuyCharge","totalBuyCharges","totalBuyValue","sellStockValue","sellCharge","extraSellCharge","totalSellCharges","totalSellValue","priceMovement","grossPL","totalCharges","netPL"].includes(field.key)) return money(value);
  if (field.key === "attachments") return attachmentSummary(trade);
  return value ?? "";
}

function getTradeAttachmentsByCategory(trade, category) {
  const list = Array.isArray(trade?.attachments) ? trade.attachments : [];
  return list.filter(item => {
    const itemCategory = String(item?.category || "").toLowerCase();
    const itemType = String(item?.type || "").toLowerCase();
    const itemName = String(item?.name || "").toLowerCase();

    if (category === "chart") {
      return itemCategory === "chart" ||
        itemType.startsWith("image/") ||
        /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(itemName);
    }

    if (category === "contract") {
      return itemCategory === "contract" ||
        itemType === "application/pdf" ||
        /\.pdf$/i.test(itemName);
    }

    return false;
  });
}

function renderViewChooser(trade) {
  const content = $("viewTradeContent");
  if (!content) return;

  const chartAttachments = getTradeAttachmentsByCategory(trade, "chart");
  const contractAttachments = getTradeAttachmentsByCategory(trade, "contract");

  const options = [
    `<button type="button" class="view-choice-btn" data-view-choice="details">
      <span class="view-choice-title">Trade Details</span>
      <span class="view-choice-sub">View complete trade information</span>
    </button>`
  ];

  if (contractAttachments.length) {
    options.push(
      `<button type="button" class="view-choice-btn" data-view-choice="contract">
        <span class="view-choice-title">Contact Note</span>
        <span class="view-choice-sub">${contractAttachments.length} file${contractAttachments.length === 1 ? "" : "s"}</span>
      </button>`
    );
  }

  if (chartAttachments.length) {
    options.push(
      `<button type="button" class="view-choice-btn" data-view-choice="chart">
        <span class="view-choice-title">Image / Chart</span>
        <span class="view-choice-sub">${chartAttachments.length} image${chartAttachments.length === 1 ? "" : "s"}</span>
      </button>`
    );
  }

  content.innerHTML = `
    <div class="view-choice-grid">
      ${options.join("")}
    </div>
  `;

  const heading = $("viewModal")?.querySelector(".modal-heading h2");
  if (heading) heading.textContent = "View";
}

function renderTradeDetailsView(trade) {
  const content = $("viewTradeContent");
  if (!content) return;

  const fieldsForView = getAllJournalFields();
  const rows = fieldsForView.map(field => [field.label,formatJournalValue(field,trade)]);
  if (trade.noteTemplate && typeof trade.noteTemplate === "object") {
    rows.push(["Notes Template",formatTradeNoteTemplateSummary(trade.noteTemplate)]);
  }
  rows.push(["Chart / Contract Attachments",attachmentSummary(trade)]);

  content.innerHTML = `
    <div class="view-subnav">
      <button type="button" class="secondary-btn view-back-btn" data-view-choice="back">← Back</button>
    </div>
    <div class="table-wrap"><table><tbody>
      ${rows.map(([label,value]) => `<tr><th>${safeText(label)}</th><td>${safeText(value)}</td></tr>`).join("")}
    </tbody></table></div>
  `;

  const heading = $("viewModal")?.querySelector(".modal-heading h2");
  if (heading) heading.textContent = "Trade Details";
}

function dataUrlToBlob(dataUrl) {
  const value = String(dataUrl || "");
  const match = value.match(/^data:([^;,]+)?(?:;base64)?,([\s\S]*)$/i);
  if (!match) return null;
  const mime = match[1] || "application/octet-stream";
  const isBase64 = /;base64,/i.test(value);
  try {
    if (isBase64) {
      const binary = atob(match[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], {type:mime});
    }
    return new Blob([decodeURIComponent(match[2])], {type:mime});
  } catch (error) {
    return null;
  }
}

function downloadAttachment(item) {
  const data = String(item?.data || "");
  const name = String(item?.name || "TradeBook-Attachment");
  if (!data) {
    showToast("Attachment data is unavailable.");
    return;
  }

  const blob = dataUrlToBlob(data);
  const url = blob ? URL.createObjectURL(blob) : data;
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();

  if (blob) setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function openImageFullScreen(item) {
  const data = String(item?.data || "");
  const name = safeText(item?.name || "Image / Chart");
  if (!data) return;

  const existing = document.getElementById("attachmentImageLightbox");
  existing?.remove();

  const overlay = document.createElement("div");
  overlay.id = "attachmentImageLightbox";
  overlay.className = "attachment-image-lightbox";
  overlay.innerHTML = `
    <div class="attachment-image-lightbox-inner">
      <div class="attachment-image-lightbox-head">
        <strong>${name}</strong>
        <button type="button" class="icon-btn" data-close-attachment-lightbox aria-label="Close">×</button>
      </div>
      <div class="attachment-image-lightbox-body">
        <img src="${data}" alt="${name}">
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const close = () => overlay.remove();
  overlay.querySelector("[data-close-attachment-lightbox]")?.addEventListener("click", close);
  overlay.addEventListener("click", event => {
    if (event.target === overlay) close();
  });
}

function renderAttachmentView(trade, category) {
  const content = $("viewTradeContent");
  if (!content) return;

  const list = getTradeAttachmentsByCategory(trade, category);
  const title = category === "contract" ? "Contact Note" : "Image / Chart";

  if (!list.length) {
    renderViewChooser(trade);
    showToast("No attachment found.");
    return;
  }

  const items = list.map((item, index) => {
    const data = String(item?.data || "");
    const name = safeText(item?.name || `${title} ${index + 1}`);
    const rawType = String(item?.type || "").toLowerCase();
    const isPdf = category === "contract" || rawType === "application/pdf" || /\.pdf$/i.test(item?.name || "");

    if (isPdf) {
      return `
        <div class="attachment-preview-card">
          <div class="attachment-preview-head">
            <div class="attachment-preview-name">${name}</div>
            <button type="button" class="secondary-btn attachment-download-btn"
              data-download-attachment="${index}">Download</button>
          </div>
          <div class="attachment-pdf-wrap">
            <iframe class="attachment-pdf-frame" src="${data}" title="${name}"></iframe>
          </div>
          <div class="attachment-open-row">
            <a class="secondary-btn attachment-open-btn" href="${data}" target="_blank" rel="noopener">Open PDF</a>
          </div>
        </div>
      `;
    }

    return `
      <div class="attachment-preview-card">
        <div class="attachment-preview-head">
          <div class="attachment-preview-name">${name}</div>
          <button type="button" class="secondary-btn attachment-download-btn"
            data-download-attachment="${index}">Download</button>
        </div>
        <button type="button" class="attachment-image-button" data-full-image="${index}" aria-label="View full image">
          <img class="attachment-preview-image" src="${data}" alt="${name}">
        </button>
      </div>
    `;
  }).join("");

  content.innerHTML = `
    <div class="view-subnav">
      <button type="button" class="secondary-btn view-back-btn" data-view-choice="back">← Back</button>
    </div>
    <div class="attachment-preview-list">${items}</div>
  `;

  content.querySelectorAll("[data-download-attachment]").forEach(button => {
    button.addEventListener("click", () => {
      const item = list[Number(button.dataset.downloadAttachment)];
      downloadAttachment(item);
    });
  });

  content.querySelectorAll("[data-full-image]").forEach(button => {
    button.addEventListener("click", () => {
      const item = list[Number(button.dataset.fullImage)];
      openImageFullScreen(item);
    });
  });

  const heading = $("viewModal")?.querySelector(".modal-heading h2");
  if (heading) heading.textContent = title;
}

function viewTrade(id) {
  const trade = trades.find(item => item.id === id);
  const content = $("viewTradeContent");
  if (!trade || !content) return;

  content.dataset.viewTradeId = String(id);
  renderViewChooser(trade);
  $("viewModal")?.classList.remove("hidden");
}

/* ==========================================
   JOURNAL
========================================== */

function getVisibleTrades() {
  return trades.filter(trade => (trade.mode || "intraday") === currentMode);
}

function renderJournal() {
  const head = $("journalHead");
  const body = $("journalBody");
  if (!head || !body) return;

  const search = getFormValue("journalSearch").toLowerCase().trim();
  const columns = getAllJournalFields();
  columns.push({key:"attachments",label:"Attachments",standard:true,position:999999});

  head.innerHTML = `<tr>${columns.map(column => `<th>${safeText(column.label)}</th>`).join("")}<th>Actions</th></tr>`;

  const visible = getVisibleTrades().filter(trade => {
    const searchable = [
      trade.stockName,trade.voucherNumber,trade.notes,trade.strategy,
      ...Object.values(trade.customValues || {})
    ].join(" ").toLowerCase();
    return searchable.includes(search);
  }).sort((a,b) => String(getPerformanceDate(b) || "").localeCompare(String(getPerformanceDate(a) || "")));

  if ($("journalTradeCount")) $("journalTradeCount").textContent = visible.length + " trades";
  if (!visible.length) {
    body.innerHTML = `<tr><td colspan="${columns.length + 1}" class="empty-cell">No trades found.</td></tr>`;
    return;
  }

  body.innerHTML = visible.map(trade => `<tr>
    ${columns.map(column => `<td>${safeText(formatJournalValue(column,trade))}</td>`).join("")}
    <td><div class="table-action">
      <button class="small-btn" data-view-trade="${safeText(trade.id)}">View</button>
      <button class="small-btn" data-edit-trade="${safeText(trade.id)}">Edit</button>
      <button class="small-btn" data-delete-trade="${safeText(trade.id)}">Delete</button>
      ${["swing","longterm"].includes(currentMode) ? `<button class="small-btn ca-journal-action ${getCorporateActionsForTrade(trade.id).length ? "ca-has-action" : "ca-no-action"}" data-ca-trade="${safeText(trade.id)}" title="Corporate Action">CA</button><button class="small-btn ta-journal-action ${getTradeActivitiesForTrade(trade.id).length ? "ta-has-action" : "ta-no-action"}" data-ta-trade="${safeText(trade.id)}" title="Trading Activity">TA</button>` : ""}
    </div></td>
  </tr>`).join("");
}

/* ==========================================
   ADVANCED JOURNAL FILTER
   Read-only filtering across existing trade records.
   Does not mutate trades, P&L, or manual Win/Loss results.
========================================== */

function advancedFilterModeLabel(mode) {
  return mode === "intraday" ? "Intraday Trading" : mode === "swing" ? "Swing Trading" : mode === "longterm" ? "Long Term Trading" : "All Trading Types";
}

function getAdvancedFilterDate(trade) {
  const mode = trade?.mode || "intraday";
  return String((mode === "swing" || mode === "longterm" ? (trade.exitDate || trade.customValues?.exitDate || trade.customValues?.exit_date || trade.date) : trade.date) || "").slice(0, 10);
}

function getAdvancedFilterPL(trade) {
  const mode = trade?.mode || "intraday";
  const displayTrade = (mode === "swing" || mode === "longterm") ? getTradeActivityAdjustedTrade(trade) : trade;
  return numberValue(displayTrade?.netPL);
}

function getAdvancedFilterFormValue(id) {
  return String($(id)?.value ?? "").trim();
}

function populateAdvancedFilterStocks() {
  const select = $("advancedFilterStock");
  if (!select) return;
  const previous = select.value;
  const selectedMode = getAdvancedFilterFormValue("advancedFilterTradingType") || "all";
  const stockNames = [...new Set(trades
    .filter(trade => selectedMode === "all" || (trade.mode || "intraday") === selectedMode)
    .map(trade => String(trade.stockName || "").trim())
    .filter(Boolean))]
    .sort((a,b) => a.localeCompare(b));
  select.innerHTML = `<option value="">All Stocks</option>${stockNames.map(name => `<option value="${safeText(name)}">${safeText(name)}</option>`).join("")}`;
  if (stockNames.includes(previous)) select.value = previous;
}

function clearAdvancedFilterForm() {
  const form = $("advancedFilterForm");
  if (form) form.reset();
  const resultAll = document.querySelector('input[name="advancedFilterResult"][value="all"]');
  if (resultAll) resultAll.checked = true;
  populateAdvancedFilterStocks();
}

function openAdvancedFilterPage() {
  if (advancedFilterState.originMode !== currentMode) {
    advancedFilterState.originMode = currentMode;
    advancedFilterState.originSectionId = "tradeJournalSection";
    advancedFilterState.criteria = null;
    clearAdvancedFilterForm();
  }
  populateAdvancedFilterStocks();
  showSection("advancedFilterSection");
}

function renderAdvancedFilterPage() {
  populateAdvancedFilterStocks();
}

function getAdvancedFilterCriteria() {
  const result = document.querySelector('input[name="advancedFilterResult"]:checked')?.value || "all";
  return {
    tradingType: getAdvancedFilterFormValue("advancedFilterTradingType") || "all",
    dateFrom: getAdvancedFilterFormValue("advancedFilterDateFrom"),
    dateTo: getAdvancedFilterFormValue("advancedFilterDateTo"),
    stockName: getAdvancedFilterFormValue("advancedFilterStock"),
    voucher: getAdvancedFilterFormValue("advancedFilterVoucher"),
    result,
    minPL: getAdvancedFilterFormValue("advancedFilterMinPL"),
    maxPL: getAdvancedFilterFormValue("advancedFilterMaxPL"),
    reason: getAdvancedFilterFormValue("advancedFilterReason")
  };
}

function getAdvancedFilterResults(criteria) {
  return trades.filter(trade => {
    const mode = trade.mode || "intraday";
    if (criteria.tradingType !== "all" && mode !== criteria.tradingType) return false;
    const date = getAdvancedFilterDate(trade);
    if (criteria.dateFrom && (!date || date < criteria.dateFrom)) return false;
    if (criteria.dateTo && (!date || date > criteria.dateTo)) return false;
    if (criteria.stockName && String(trade.stockName || "") !== criteria.stockName) return false;
    if (criteria.voucher && !String(trade.voucherNumber || "").toLowerCase().includes(criteria.voucher.toLowerCase())) return false;
    if (criteria.result !== "all" && getManualTradeResult(trade) !== criteria.result) return false;

    const pl = getAdvancedFilterPL(trade);
    if (criteria.minPL !== "" && pl < Number(criteria.minPL)) return false;
    if (criteria.maxPL !== "" && pl > Number(criteria.maxPL)) return false;

    if (criteria.reason) {
      const searchable = [trade.notes,trade.strategy,trade.reason,...Object.values(trade.customValues || {})]
        .join(" ").toLowerCase();
      if (!searchable.includes(criteria.reason.toLowerCase())) return false;
    }
    return true;
  }).sort((a,b) => getAdvancedFilterDate(b).localeCompare(getAdvancedFilterDate(a)));
}

function advancedFilterDateLabel(value) {
  const parts = String(value || "").slice(0,10).split("-").map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return "—";
  return new Date(parts[0],parts[1]-1,parts[2]).toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
}

function advancedFilterCriteriaSummary(criteria) {
  const lines = [
    ["Trading Type",advancedFilterModeLabel(criteria.tradingType)],
    ["Date Range",`${criteria.dateFrom ? advancedFilterDateLabel(criteria.dateFrom) : "Any"} – ${criteria.dateTo ? advancedFilterDateLabel(criteria.dateTo) : "Any"}`],
    ["Stock Name",criteria.stockName || "All Stocks"],
    ["Voucher Number",criteria.voucher || "All Vouchers"],
    ["Trade Result",criteria.result === "all" ? "All" : criteria.result === "win" ? "Win" : "Loss"],
    ["P&L",`${criteria.minPL !== "" ? money(criteria.minPL) : "Any"} – ${criteria.maxPL !== "" ? money(criteria.maxPL) : "Any"}`]
  ];
  if (criteria.reason) lines.push(["Reason / Notes",criteria.reason]);
  return `<div class="advanced-filter-summary-heading"><span aria-hidden="true">✓</span><strong>Filter Applied</strong></div><dl>${lines.map(([label,value]) => `<div><dt>${safeText(label)}</dt><dd>${safeText(value)}</dd></div>`).join("")}</dl>`;
}

function applyAdvancedFilter() {
  const criteria = getAdvancedFilterCriteria();
  if (criteria.dateFrom && criteria.dateTo && criteria.dateFrom > criteria.dateTo) {
    showToast("Date From cannot be later than Date To.");
    return;
  }
  if (criteria.minPL !== "" && criteria.maxPL !== "" && Number(criteria.minPL) > Number(criteria.maxPL)) {
    showToast("Minimum P&L cannot be greater than Maximum P&L.");
    return;
  }
  advancedFilterState.criteria = criteria;
  showSection("filteredTradesSection");
}

function renderAdvancedFilteredTrades() {
  const criteria = advancedFilterState.criteria;
  const summary = $("advancedFilterAppliedSummary");
  const body = $("filteredTradesBody");
  if (!criteria || !body || !summary) return;
  const matching = getAdvancedFilterResults(criteria);
  summary.innerHTML = advancedFilterCriteriaSummary(criteria);
  if ($("filteredTradesCount")) {
    $("filteredTradesCount").textContent = `${matching.length} ${matching.length === 1 ? "Trade" : "Trades"} Found`;
  }
  if (!matching.length) {
    body.innerHTML = `<tr><td colspan="5" class="empty-cell">No trades match the selected filters.</td></tr>`;
    return;
  }
  body.innerHTML = matching.map(trade => {
    const mode = trade.mode || "intraday";
    const pl = getAdvancedFilterPL(trade);
    return `<tr>
      <td>${safeText(advancedFilterDateLabel(getAdvancedFilterDate(trade)))}</td>
      <td>${safeText(trade.voucherNumber || "—")}</td>
      <td>${safeText(trade.stockName || "—")}</td>
      <td><span class="advanced-filter-mode-badge ${safeText(mode)}">${safeText(advancedFilterModeLabel(mode))}</span></td>
      <td class="${pl >= 0 ? "profit" : "loss"}">${safeText(money(pl))}</td>
    </tr>`;
  }).join("");
}

function returnFromAdvancedFilterToJournal() {
  const originMode = advancedFilterState.originMode || currentMode;
  const originSection = advancedFilterState.originSectionId || "tradeJournalSection";
  if (currentMode !== originMode) setTradingMode(originMode);
  showSection(originSection);
}

/* ==========================================
   TRADING ACTIVITY (SWING + LONG TERM ONLY)
   Activity records live in their own IndexedDB store.
   Original trade records and manual Win/Loss results are preserved.
========================================== */

function getTradeActivitiesForTrade(tradeId, records = tradeActivities) {
  return (Array.isArray(records) ? records : [])
    .filter(item => String(item.tradeId) === String(tradeId))
    .sort((a,b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id)));
}

function getTradeActivityPosition(trade, records = tradeActivities) {
  if (!trade) return null;
  const baseBuyQty = Math.max(0, numberValue(trade.buyQty));
  const baseSellQty = Math.max(0, numberValue(trade.sellQty));
  const baseBuyPrice = Math.max(0, numberValue(trade.buyPrice));
  const baseSellPrice = Math.max(0, numberValue(trade.sellPrice));
  const baseBuyGross = Math.max(0, numberValue(trade.buyStockValue) || (baseBuyQty * baseBuyPrice));
  const baseSellGross = Math.max(0, numberValue(trade.sellStockValue) || (baseSellQty * baseSellPrice));
  const baseBuyCharges = Math.max(0, numberValue(trade.totalBuyCharges) || (numberValue(trade.buyCharge) + numberValue(trade.extraBuyCharge)));
  const baseSellCharges = Math.max(0, numberValue(trade.totalSellCharges) || (numberValue(trade.sellCharge) + numberValue(trade.extraSellCharge)));

  let currentQty = Math.max(0, baseBuyQty - baseSellQty);
  let averageBuyPrice = baseBuyPrice;
  let totalBuyQty = baseBuyQty;
  let totalSellQty = baseSellQty;
  let totalBuyGross = baseBuyGross;
  let totalSellGross = baseSellGross;
  let totalBuyCharges = baseBuyCharges;
  let totalSellCharges = baseSellCharges;
  let activityRealizedGross = 0;
  let valid = true;

  const linked = getTradeActivitiesForTrade(trade.id, records);
  linked.forEach(activity => {
    const quantity = Math.max(0, numberValue(activity.quantity));
    const price = Math.max(0, numberValue(activity.price));
    const charges = Math.max(0, numberValue(activity.charges));
    if (!(quantity > 0) || !(price > 0)) { valid = false; return; }
    if (activity.type === "buy") {
      const nextQty = currentQty + quantity;
      averageBuyPrice = nextQty > 0 ? ((currentQty * averageBuyPrice) + (quantity * price)) / nextQty : price;
      currentQty = nextQty;
      totalBuyQty += quantity;
      totalBuyGross += quantity * price;
      totalBuyCharges += charges;
    } else if (activity.type === "sell") {
      if (quantity > currentQty + 1e-8) { valid = false; return; }
      activityRealizedGross += quantity * (price - averageBuyPrice);
      currentQty = Math.max(0, currentQty - quantity);
      totalSellQty += quantity;
      totalSellGross += quantity * price;
      totalSellCharges += charges;
    } else {
      valid = false;
    }
  });

  const baseGrossPL = numberValue(trade.grossPL);
  const savedBaseCharges = Number.isFinite(Number(trade.totalCharges)) && trade.totalCharges !== ""
    ? numberValue(trade.totalCharges)
    : (baseBuyCharges + baseSellCharges);
  const totalCharges = savedBaseCharges + (totalBuyCharges - baseBuyCharges) + (totalSellCharges - baseSellCharges);
  const grossPL = baseGrossPL + activityRealizedGross;
  return {
    valid,
    currentQty,
    averageBuyPrice,
    totalBuyQty,
    totalSellQty,
    totalBuyGross,
    totalSellGross,
    totalBuyCharges,
    totalSellCharges,
    totalCharges,
    currentAmount:currentQty * averageBuyPrice,
    totalBuyAmount:totalBuyGross,
    totalSellAmount:totalSellGross,
    realizedActivityGross:activityRealizedGross,
    grossPL,
    netPL:grossPL - totalCharges,
    averageSellPrice:totalSellQty > 0 ? totalSellGross / totalSellQty : baseSellPrice
  };
}

function getTradeActivityAdjustedTrade(trade) {
  const linked = getTradeActivitiesForTrade(trade?.id);
  if (!trade || !linked.length) return trade;
  const summary = getTradeActivityPosition(trade);
  if (!summary) return trade;
  const allocatedBuyCharges = summary.totalBuyQty > 0
    ? summary.totalBuyCharges * (summary.currentQty / summary.totalBuyQty)
    : 0;
  return {
    ...trade,
    // Journal quantity/value columns show the latest open position, not the original entry quantity.
    buyQty:summary.currentQty,
    buyPrice:summary.averageBuyPrice,
    buyStockValue:summary.currentAmount,
    buyCharge:numberValue(trade.buyCharge),
    extraBuyCharge:numberValue(trade.extraBuyCharge) + linked.filter(item => item.type === "buy").reduce((sum,item) => sum + numberValue(item.charges),0),
    totalBuyCharges:summary.totalBuyCharges,
    totalBuyValue:summary.currentAmount + allocatedBuyCharges,
    sellQty:summary.totalSellQty,
    sellPrice:summary.averageSellPrice,
    sellStockValue:summary.totalSellGross,
    sellCharge:numberValue(trade.sellCharge),
    extraSellCharge:numberValue(trade.extraSellCharge) + linked.filter(item => item.type === "sell").reduce((sum,item) => sum + numberValue(item.charges),0),
    totalSellCharges:summary.totalSellCharges,
    totalSellValue:summary.totalSellGross - summary.totalSellCharges,
    priceMovement:summary.averageSellPrice - summary.averageBuyPrice,
    grossPL:summary.grossPL,
    totalCharges:summary.totalCharges,
    netPL:summary.netPL
    // tradeResult is deliberately carried over unchanged from the saved trade.
  };
}

function tradeActivityMoney(value) { return money(numberValue(value)); }
function tradeActivityDateLabel(activity) {
  const value = activity?.createdAt || activity?.date || "";
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
}
function tradeActivityVoucherLabel(trade) {
  return `${trade.voucherNumber || "No Voucher"} — ${trade.stockName || "Unnamed Stock"}`;
}
function getTradingActivityContentId(mode = currentMode) {
  return mode === "longterm" ? "longtermTradingActivityContent" : "swingTradingActivityContent";
}
function getTradeActivityDetailContentId(mode = currentMode) {
  return mode === "longterm" ? "longtermTradeActivityDetailContent" : "swingTradeActivityDetailContent";
}
function getTradeActivitySectionId(mode = currentMode) {
  return mode === "longterm" ? "longtermTradingActivitySection" : "swingTradingActivitySection";
}
function getTradeActivityDetailSectionId(mode = currentMode) {
  return mode === "longterm" ? "longtermTradeActivityDetailSection" : "swingTradeActivityDetailSection";
}

function renderTradeActivityRows(list) {
  if (!list.length) return `<tr><td colspan="11" class="empty-cell">No trading activities recorded yet.</td></tr>`;
  return list.map((item,index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${safeText(tradeActivityDateLabel(item))}</td>
      <td>${safeText(item.voucherNumber || "—")}</td>
      <td>${safeText(item.stockName || "—")}</td>
      <td><span class="ta-type-badge ${item.type === "buy" ? "buy" : "sell"}">${item.type === "buy" ? "Buy" : "Sell"}</span></td>
      <td>${numberValue(item.quantity).toLocaleString("en-IN")}</td>
      <td>${tradeActivityMoney(item.price)}</td>
      <td>${tradeActivityMoney(item.amount)}</td>
      <td>${tradeActivityMoney(item.charges)}</td>
      <td>${safeText(item.reason || "—")}</td>
      <td><div class="table-action"><button type="button" class="small-btn" data-ta-edit="${safeText(item.id)}" aria-label="Edit activity">✎</button><button type="button" class="small-btn danger-small-btn" data-ta-delete="${safeText(item.id)}" aria-label="Delete activity">⌫</button></div></td>
    </tr>`).join("");
}

function renderTradingActivityList() {
  const state = tradingActivityUiState;
  const modeActivities = tradeActivities.filter(item => item.mode === currentMode);
  const voucherFilter = String($("taVoucherFilter")?.value || "");
  const search = String($("taActivitySearch")?.value || "").trim().toLowerCase();
  let filtered = modeActivities.slice();
  if (state.view === "buy" || state.view === "sell") filtered = filtered.filter(item => item.type === state.view);
  else if (state.listFilter === "buy" || state.listFilter === "sell") filtered = filtered.filter(item => item.type === state.listFilter);
  if (voucherFilter) filtered = filtered.filter(item => String(item.tradeId) === voucherFilter);
  if (search) filtered = filtered.filter(item => [item.voucherNumber,item.stockName,item.reason,item.type].join(" ").toLowerCase().includes(search));
  filtered.sort((a,b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  const activeLabel = state.view === "buy" ? "Buy Activities" : state.view === "sell" ? "Sell Activities" : state.listFilter === "buy" ? "Buy Activities" : state.listFilter === "sell" ? "Sell Activities" : "All Activities";
  const modeTrades = getVisibleTrades().slice().sort((a,b) => String(a.voucherNumber || "").localeCompare(String(b.voucherNumber || "")));
  const voucherOptions = modeTrades.map(trade => `<option value="${safeText(trade.id)}" ${voucherFilter === String(trade.id) ? "selected" : ""}>${safeText(tradeActivityVoucherLabel(trade))}</option>`).join("");
  const secondaryFilters = state.view === "all" ? `
    <div class="ta-subfilters" role="group" aria-label="Filter all activities">
      <button type="button" class="ta-subfilter ${state.listFilter === "buy" ? "active" : ""}" data-ta-list-filter="buy">Buy Activities</button>
      <button type="button" class="ta-subfilter ${state.listFilter === "sell" ? "active" : ""}" data-ta-list-filter="sell">Sell Activities</button>
    </div>` : `
    <div class="ta-subfilters" role="group" aria-label="Activity list">
      <span class="ta-subfilter active-static">All ${state.view === "buy" ? "Buy" : "Sell"} Activities</span>
    </div>`;

  const allBuy = modeActivities.filter(item => item.type === "buy");
  const allSell = modeActivities.filter(item => item.type === "sell");
  const totalBuyQty = allBuy.reduce((sum,item) => sum + numberValue(item.quantity),0);
  const totalSellQty = allSell.reduce((sum,item) => sum + numberValue(item.quantity),0);
  const totalCharges = modeActivities.reduce((sum,item) => sum + numberValue(item.charges),0);

  return `
    <div class="ta-page-shell">
      <div class="section-heading ta-page-heading"><div><h2>Trading Activity</h2><p>Record and review additional Buy and Sell activity for ${currentMode === "longterm" ? "Long Term" : "Swing"} trades.</p></div></div>
      <div class="ta-toolbar-row">
        <div class="ta-main-tabs" role="tablist" aria-label="Trading activity views">
          <button type="button" class="ta-main-tab ${state.view === "all" ? "active" : ""}" data-ta-view="all">All Activities</button>
          <button type="button" class="ta-main-tab ${state.view === "buy" ? "active" : ""}" data-ta-view="buy">Buy</button>
          <button type="button" class="ta-main-tab ${state.view === "sell" ? "active" : ""}" data-ta-view="sell">Sell</button>
        </div>
        <div class="ta-top-actions">
          <button type="button" class="ta-action-btn buy" data-ta-add="buy">＋ Buy</button>
          <button type="button" class="ta-action-btn sell" data-ta-add="sell">＋ Sell</button>
        </div>
      </div>
      ${secondaryFilters}
      <div class="ta-filter-row">
        <label class="ta-voucher-filter">Voucher <select id="taVoucherFilter"><option value="">All Vouchers</option>${voucherOptions}</select></label>
        <input id="taActivitySearch" type="search" placeholder="Search voucher, stock or reason..." value="${safeText($("taActivitySearch")?.value || "")}">
      </div>
      <div class="ta-table-card">
        <div class="ta-table-heading"><h3>${safeText(activeLabel)}</h3><span>${filtered.length} record${filtered.length === 1 ? "" : "s"}</span></div>
        <div class="table-wrap"><table class="ta-table"><thead><tr><th>#</th><th>Date &amp; Time</th><th>Voucher</th><th>Stock</th><th>Type</th><th>Qty</th><th>Price</th><th>Amount</th><th>Charges</th><th>Reason</th><th>Action</th></tr></thead><tbody>${renderTradeActivityRows(filtered)}</tbody></table></div>
      </div>
      <div class="ta-summary-strip">
        <div><span>Total Buy Qty</span><strong>${totalBuyQty.toLocaleString("en-IN")}</strong></div>
        <div><span>Total Sell Qty</span><strong>${totalSellQty.toLocaleString("en-IN")}</strong></div>
        <div><span>Activities</span><strong>${modeActivities.length}</strong></div>
        <div><span>Activity Charges</span><strong>${tradeActivityMoney(totalCharges)}</strong></div>
      </div>
    </div>`;
}

function renderTradeActivityForm() {
  const state = tradingActivityUiState;
  const type = state.formType === "sell" ? "sell" : "buy";
  const editing = state.editId ? tradeActivities.find(item => String(item.id) === String(state.editId)) : null;
  const selectedTradeId = editing?.tradeId || state.tradeId || "";
  const selectedTrade = trades.find(item => String(item.id) === String(selectedTradeId) && (item.mode || "intraday") === currentMode);
  const summary = selectedTrade ? getTradeActivityPosition(selectedTrade) : null;
  const options = getVisibleTrades().slice().sort((a,b) => String(a.voucherNumber || "").localeCompare(String(b.voucherNumber || ""))).map(trade => `<option value="${safeText(trade.id)}" ${String(trade.id) === String(selectedTradeId) ? "selected" : ""}>${safeText(tradeActivityVoucherLabel(trade))}</option>`).join("");
  const quantity = editing ? numberValue(editing.quantity) : "";
  const price = editing ? numberValue(editing.price) : "";
  const charges = editing ? numberValue(editing.charges) : "0.00";
  const reason = editing ? editing.reason || "" : "";
  const amount = numberValue(quantity) * numberValue(price);
  const details = selectedTrade && summary ? `
    <div class="ta-voucher-details">
      <div class="ta-details-title">Selected Trade Details</div>
      <div class="ta-details-grid">
        <div><span>Stock Name</span><strong>${safeText(selectedTrade.stockName || "—")}</strong></div>
        <div><span>Current Quantity</span><strong>${summary.currentQty.toLocaleString("en-IN")}</strong></div>
        <div><span>Current Total Amount</span><strong>${tradeActivityMoney(summary.currentAmount)}</strong></div>
        <div><span>Total Buy Amount</span><strong>${tradeActivityMoney(summary.totalBuyAmount)}</strong></div>
        <div><span>Total Charges</span><strong>${tradeActivityMoney(summary.totalCharges)}</strong></div>
      </div>
    </div>` : `<div class="ta-voucher-placeholder">Select a Voucher Number to load its current trade details.</div>`;

  return `
    <div class="ta-page-shell">
      <div class="ta-form-heading"><button type="button" class="icon-btn ta-back-btn" data-ta-back-list aria-label="Back to activities">←</button><div><h2>${editing ? "Edit" : "Add"} ${type === "buy" ? "Buy" : "Sell"} Activity</h2><p>Enter a new activity for an existing ${currentMode === "longterm" ? "Long Term" : "Swing"} trade.</p></div></div>
      <form id="tradeActivityForm" class="ta-form" novalidate>
        <input type="hidden" id="taActivityId" value="${safeText(editing?.id || "")}">
        <input type="hidden" id="taActivityType" value="${type}">
        <div class="ta-form-card">
          <label class="ta-field ta-full-field">Voucher Number <span class="required-mark">*</span>
            <select id="taTradeVoucher" required ${editing ? "disabled" : ""}><option value="">Select Voucher Number</option>${options}</select>
          </label>
          ${details}
        </div>
        <div class="ta-form-card ta-new-details ${type}">
          <h3>New ${type === "buy" ? "Buy" : "Sell"} Details</h3>
          <div class="ta-input-grid">
            <label class="ta-field">${type === "buy" ? "Buy" : "Sell"} Quantity <span class="required-mark">*</span><input id="taActivityQuantity" type="number" min="0.000001" step="any" inputmode="decimal" value="${quantity === "" ? "" : safeText(quantity)}" required placeholder="Enter quantity"></label>
            <label class="ta-field">${type === "buy" ? "Buy" : "Sell"} Price (per unit) <span class="required-mark">*</span><input id="taActivityPrice" type="number" min="0.000001" step="any" inputmode="decimal" value="${price === "" ? "" : safeText(price)}" required placeholder="Enter price"></label>
            <label class="ta-field">${type === "buy" ? "New Buy" : "New Sell"} Amount<input id="taActivityAmount" type="text" value="${amount ? tradeActivityMoney(amount) : "₹0.00"}" readonly></label>
            <label class="ta-field">Total Charges<input id="taActivityCharges" type="number" min="0" step="any" inputmode="decimal" value="${safeText(charges)}" placeholder="0.00"></label>
            <label class="ta-field ta-reason-field">Reason <span class="required-mark">*</span><textarea id="taActivityReason" maxlength="300" rows="3" required placeholder="Type the reason for this ${type} activity...">${safeText(reason)}</textarea><small>Type your own reason. Up to 300 characters.</small></label>
          </div>
        </div>
        <div class="ta-form-actions"><button type="button" class="secondary-btn" data-ta-cancel>Cancel</button><button type="submit" class="primary-btn ta-save-btn">✓ Save Activity</button></div>
      </form>
    </div>`;
}

function renderTradingActivityPage() {
  const root = $(getTradingActivityContentId());
  if (!root) return;
  if (tradingActivityUiState.mode !== currentMode) {
    tradingActivityUiState = {mode:currentMode,screen:"list",view:"all",listFilter:"all",tradeId:null,formType:"buy",editId:null};
  }
  root.innerHTML = tradingActivityUiState.screen === "form" ? renderTradeActivityForm() : renderTradingActivityList();
}

function getTradeActivityBeforeSummary(trade) {
  const buyQty = Math.max(0,numberValue(trade.buyQty));
  const sellQty = Math.max(0,numberValue(trade.sellQty));
  const currentQty = Math.max(0,buyQty-sellQty);
  const price = numberValue(trade.buyPrice);
  return {
    currentQty,
    averageBuyPrice:price,
    currentAmount:currentQty*price,
    totalBuyAmount:numberValue(trade.buyStockValue) || buyQty*price,
    totalCharges:numberValue(trade.totalCharges)
  };
}

function renderTradeActivityDetailPage() {
  const root = $(getTradeActivityDetailContentId());
  if (!root) return;
  const trade = trades.find(item => String(item.id) === String(tradeActivityDetailTradeId));
  if (!trade) {
    root.innerHTML = `<div class="ta-detail-page"><button type="button" class="icon-btn ta-back-btn" data-ta-detail-back>←</button><div class="ta-empty-state"><h2>Trade not found</h2><p>This journal entry may have been deleted.</p></div></div>`;
    return;
  }
  const records = getTradeActivitiesForTrade(trade.id);
  const modeName = trade.mode === "longterm" ? "Long Term" : "Swing";
  if (!records.length) {
    root.innerHTML = `
      <div class="ta-detail-page">
        <div class="ta-detail-heading"><button type="button" class="icon-btn ta-back-btn" data-ta-detail-back aria-label="Back to Journal">←</button><div><h2>Trade Activity (TA)</h2><p>${safeText(trade.voucherNumber || "")} · ${safeText(modeName)} Trading</p></div></div>
        <div class="ta-empty-state"><div class="ta-empty-icon">▤</div><h3>No Activity in this Trade</h3><p>This trade has no Buy or Sell activity.</p></div>
      </div>`;
    return;
  }
  const latest = records[records.length-1];
  const before = getTradeActivityBeforeSummary(trade);
  const after = getTradeActivityPosition(trade);
  const actionName = latest.type === "buy" ? "Buy" : "Sell";
  root.innerHTML = `
    <div class="ta-detail-page">
      <div class="ta-detail-heading"><button type="button" class="icon-btn ta-back-btn" data-ta-detail-back aria-label="Back to Journal">←</button><div><h2>Trade Activity (TA)</h2><p>${safeText(trade.voucherNumber || "")} · ${safeText(modeName)} Trading</p></div></div>
      <div class="ta-activity-title ${latest.type}">${latest.type === "buy" ? "🛒" : "↘"} <strong>${actionName} Activity</strong> – ${safeText(trade.stockName || "Trade")} (${safeText(trade.voucherNumber || "")})</div>
      <div class="ta-before-after-grid">
        <article class="ta-before-card"><h3>Before</h3><dl><div><dt>Quantity</dt><dd>${before.currentQty.toLocaleString("en-IN")}</dd></div><div><dt>Avg. Price</dt><dd>${tradeActivityMoney(before.averageBuyPrice)}</dd></div><div><dt>Total Amount</dt><dd>${tradeActivityMoney(before.currentAmount)}</dd></div></dl></article>
        <div class="ta-change-arrow" aria-hidden="true">≫</div>
        <article class="ta-after-card"><h3>After</h3><dl><div><dt>Quantity</dt><dd>${after.currentQty.toLocaleString("en-IN")}</dd></div><div><dt>Avg. Price</dt><dd>${tradeActivityMoney(after.averageBuyPrice)}</dd></div><div><dt>Total Amount</dt><dd>${tradeActivityMoney(after.currentAmount)}</dd></div></dl></article>
      </div>
    </div>`;
}

function openTradeActivityDetail(tradeId) {
  const trade = trades.find(item => String(item.id) === String(tradeId));
  if (!trade || !["swing","longterm"].includes(trade.mode || "intraday")) return;
  currentMode = trade.mode;
  tradeActivityDetailTradeId = String(trade.id);
  showSection(getTradeActivityDetailSectionId(currentMode));
}

function openTradeActivityForm(type, editId = null) {
  tradingActivityUiState = {
    ...tradingActivityUiState,
    mode:currentMode,
    screen:"form",
    formType:type === "sell" ? "sell" : "buy",
    editId:editId ? String(editId) : null,
    tradeId:editId ? (tradeActivities.find(item => String(item.id) === String(editId))?.tradeId || null) : null
  };
  renderTradingActivityPage();
}

function validateTradeActivitySequence(trade, records) {
  const baseQty = Math.max(0,numberValue(trade?.buyQty)-numberValue(trade?.sellQty));
  let qty = baseQty;
  const sorted = (records || []).slice().sort((a,b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || String(a.id).localeCompare(String(b.id)));
  for (const item of sorted) {
    const amount = numberValue(item.quantity);
    if (!(amount > 0)) return {ok:false,message:"Activity quantity must be greater than zero."};
    if (item.type === "buy") qty += amount;
    else if (item.type === "sell") {
      if (amount > qty + 1e-8) return {ok:false,message:`This activity would sell more than the available quantity. Available at that point: ${qty}.`};
      qty -= amount;
    }
  }
  return {ok:true,remaining:qty};
}

async function saveTradeActivity(event) {
  event.preventDefault();
  const form = $("tradeActivityForm");
  if (!form) return;
  const id = String($("taActivityId")?.value || "").trim();
  const existing = id ? tradeActivities.find(item => String(item.id) === id) : null;
  const type = $("taActivityType")?.value === "sell" ? "sell" : "buy";
  const tradeId = String($("taTradeVoucher")?.value || existing?.tradeId || "").trim();
  const trade = trades.find(item => String(item.id) === tradeId && (item.mode || "intraday") === currentMode);
  const quantity = numberValue($("taActivityQuantity")?.value);
  const price = numberValue($("taActivityPrice")?.value);
  const charges = numberValue($("taActivityCharges")?.value);
  const reason = String($("taActivityReason")?.value || "").trim();
  if (!trade) { showToast("Select a valid Voucher Number."); return; }
  if (!(quantity > 0)) { showToast("Enter a quantity greater than zero."); return; }
  if (!(price > 0)) { showToast("Enter a price greater than zero."); return; }
  if (charges < 0) { showToast("Charges cannot be negative."); return; }
  if (!reason) { showToast("Enter the reason for this activity."); $("taActivityReason")?.focus(); return; }

  const candidate = {
    id:existing?.id || makeId(),
    tradeId:String(trade.id),
    mode:currentMode,
    type,
    voucherNumber:String(trade.voucherNumber || ""),
    stockName:String(trade.stockName || ""),
    quantity,
    price,
    amount:quantity*price,
    charges,
    reason,
    createdAt:existing?.createdAt || new Date().toISOString(),
    updatedAt:new Date().toISOString()
  };
  const nextRecords = tradeActivities.filter(item => String(item.id) !== String(candidate.id));
  nextRecords.push(candidate);
  const sequence = validateTradeActivitySequence(trade,getTradeActivitiesForTrade(trade.id,nextRecords));
  if (!sequence.ok) { showToast(sequence.message); return; }

  const saveButton = form.querySelector('button[type="submit"]');
  if (saveButton) { saveButton.disabled=true; saveButton.textContent="Saving..."; }
  try {
    await putIntoStore(TRADE_ACTIVITIES_STORE,candidate);
    if (existing) tradeActivities = tradeActivities.map(item => String(item.id) === String(candidate.id) ? candidate : item);
    else tradeActivities.push(candidate);
    // Return to the All Activities page with the matching Buy/Sell sub-filter selected.
    tradingActivityUiState = {...tradingActivityUiState,screen:"list",view:"all",listFilter:type,editId:null,tradeId:null};
    renderJournal();
    renderTradingActivityPage();
    showToast(existing ? `${type === "buy" ? "Buy" : "Sell"} activity updated.` : `${type === "buy" ? "Buy" : "Sell"} activity saved.`);
  } catch(error) {
    console.error("Trade Activity save failed:",error);
    showToast("Unable to save activity: " + (error?.message || "Unknown error"));
    if (saveButton) { saveButton.disabled=false; saveButton.textContent="✓ Save Activity"; }
  }
}

async function deleteTradeActivity(activityId) {
  const activity = tradeActivities.find(item => String(item.id) === String(activityId));
  if (!activity) return;
  const trade = trades.find(item => String(item.id) === String(activity.tradeId));
  if (!trade) { showToast("The linked trade could not be found."); return; }
  if (!confirm(`Delete this ${activity.type} activity for ${activity.stockName || "this trade"}?`)) return;
  const nextRecords = tradeActivities.filter(item => String(item.id) !== String(activity.id));
  const sequence = validateTradeActivitySequence(trade,getTradeActivitiesForTrade(trade.id,nextRecords));
  if (!sequence.ok) {
    showToast("This activity cannot be deleted because later Sell activity would exceed the remaining quantity. Edit or remove the linked Sell activity first.",6500);
    return;
  }
  try {
    await deleteFromStore(TRADE_ACTIVITIES_STORE,activity.id);
    tradeActivities = nextRecords;
    renderJournal();
    renderTradingActivityPage();
    showToast("Trading activity deleted.");
  } catch(error) {
    showToast("Unable to delete activity: " + error.message);
  }
}

function handleTradeActivityClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  const journalTa = target.closest("[data-ta-trade]");
  if (journalTa) { openTradeActivityDetail(journalTa.dataset.taTrade); return true; }
  const detailBack = target.closest("[data-ta-detail-back]");
  if (detailBack) { showSection("tradeJournalSection"); return true; }
  const viewButton = target.closest("[data-ta-view]");
  if (viewButton) {
    tradingActivityUiState = {...tradingActivityUiState,mode:currentMode,screen:"list",view:viewButton.dataset.taView,listFilter:"all"};
    renderTradingActivityPage(); return true;
  }
  const listFilter = target.closest("[data-ta-list-filter]");
  if (listFilter) {
    tradingActivityUiState = {...tradingActivityUiState,listFilter:listFilter.dataset.taListFilter};
    renderTradingActivityPage(); return true;
  }
  const addButton = target.closest("[data-ta-add]");
  if (addButton) { openTradeActivityForm(addButton.dataset.taAdd); return true; }
  const backList = target.closest("[data-ta-back-list], [data-ta-cancel]");
  if (backList) {
    tradingActivityUiState = {...tradingActivityUiState,screen:"list",editId:null,tradeId:null};
    renderTradingActivityPage(); return true;
  }
  const edit = target.closest("[data-ta-edit]");
  if (edit) { openTradeActivityForm(tradeActivities.find(item => String(item.id) === String(edit.dataset.taEdit))?.type || "buy",edit.dataset.taEdit); return true; }
  const remove = target.closest("[data-ta-delete]");
  if (remove) { deleteTradeActivity(remove.dataset.taDelete); return true; }
  return false;
}

function setupTradeActivityEvents() {
  document.addEventListener("submit",event => {
    if (event.target?.id === "tradeActivityForm") saveTradeActivity(event);
  });
  document.addEventListener("change",event => {
    if (event.target?.id === "taTradeVoucher") {
      tradingActivityUiState = {...tradingActivityUiState,tradeId:event.target.value || null};
      renderTradingActivityPage();
    }
    if (event.target?.id === "taVoucherFilter") {
      const select = event.target;
      const root = $(getTradingActivityContentId());
      if (root) {
        const y = window.scrollY;
        renderTradingActivityPage();
        window.scrollTo(0,y);
      }
    }
  });
  document.addEventListener("input",event => {
    if (event.target?.id === "taActivityQuantity" || event.target?.id === "taActivityPrice") {
      const amount = numberValue($("taActivityQuantity")?.value) * numberValue($("taActivityPrice")?.value);
      if ($("taActivityAmount")) $("taActivityAmount").value = tradeActivityMoney(amount);
    }
    if (event.target?.id === "taActivitySearch") {
      const root = $(getTradingActivityContentId());
      if (root) {
        const y = window.scrollY;
        const start = event.target.selectionStart;
        const end = event.target.selectionEnd;
        renderTradingActivityPage();
        const next = $("taActivitySearch");
        if (next) { next.focus(); try { next.setSelectionRange(start,end); } catch(e){} }
        window.scrollTo(0,y);
      }
    }
  });
  document.addEventListener("click",event => {
    if (handleTradeActivityClick(event)) return;
  });
}

/* ==========================================
   CORPORATE ACTIONS (SWING + LONG TERM ONLY)
   Kept in a separate IndexedDB store. Original
   trade rows and their manually-entered P/L are
   never overwritten by a corporate action.
========================================== */

const CORPORATE_ACTION_TYPES = [
  {key:"Stock Split", title:"Stock Split", subtitle:"Increase or consolidate the number of shares", icon:"⇄", tone:"green", example:"Example: 1 : 2"},
  {key:"Bonus Shares", title:"Bonus Shares", subtitle:"Free additional shares issued by the company", icon:"✚", tone:"gold", example:"Example: 1 : 1"},
  {key:"Dividend", title:"Dividend", subtitle:"Cash dividend received per eligible share", icon:"₹", tone:"blue", example:"Example: ₹28 / share"},
  {key:"Symbol Change", title:"Symbol Change", subtitle:"Change in the stock trading symbol or name", icon:"↻", tone:"purple", example:"Example: ABC → ABCX"}
];

function corporateActionSectionId(mode = currentMode) {
  return mode === "longterm" ? "longtermCorporateActionsSection" : "swingCorporateActionsSection";
}
function corporateActionContentId(mode = currentMode) {
  return mode === "longterm" ? "longtermCorporateActionsContent" : "swingCorporateActionsContent";
}
function getCorporateActionsForMode(mode = currentMode) {
  return corporateActions.filter(item => item.mode === mode);
}
function getCorporateActionsForTrade(tradeId) {
  return corporateActions.filter(item => String(item.tradeId) === String(tradeId))
    .sort((a,b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}
function corporateVoucherText(trade) {
  const voucher = String(trade?.voucherNumber || "").trim() || "No Voucher Number";
  const stock = String(trade?.stockName || "Unknown Stock").trim();
  const date = String(trade?.date || "").slice(0,10);
  return `${voucher} – ${stock}${date ? ` (${date})` : ""}`;
}
function corporateActionTypeMeta(type) {
  return CORPORATE_ACTION_TYPES.find(item => item.key === type) || CORPORATE_ACTION_TYPES[0];
}
function formatCorporateDate(value) {
  if (!value) return "—";
  const raw = String(value).slice(0,10);
  const parts = raw.split("-");
  return parts.length === 3 ? `${parts[2]} ${new Date(`${raw}T00:00:00`).toLocaleString("en-IN",{month:"short"})} ${parts[0]}` : safeText(raw);
}
function corporateRatioFactor(ratio, kind) {
  const match = String(ratio || "").trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (!match) return 0;
  const oldUnits = Number(match[1]), newUnits = Number(match[2]);
  if (!(oldUnits > 0) || !(newUnits > 0)) return 0;
  return kind === "Bonus Shares" ? (oldUnits + newUnits) / oldUnits : newUnits / oldUnits;
}
function getCorporateTradeRemainingQty(trade) {
  const activitySummary = ["swing","longterm"].includes(trade?.mode || currentMode) ? getTradeActivityPosition(trade) : null;
  return activitySummary ? activitySummary.currentQty : Math.max(0, numberValue(trade?.buyQty) - numberValue(trade?.sellQty));
}
function getCorporateTradeSnapshot(trade) {
  const fields = getAllJournalFields().map(field => ({
    key:field.key,
    label:field.label,
    value:formatJournalValue(field,trade)
  }));
  fields.push({key:"attachments",label:"Attachments",value:attachmentSummary(trade)});
  return fields;
}
function corporateSnapshotTable(rows) {
  if (!Array.isArray(rows) || !rows.length) return `<p class="muted-text">No journal fields available.</p>`;
  return `<div class="ca-snapshot-grid">${rows.map(row => `
    <div class="ca-snapshot-item"><span>${safeText(row.label)}</span><strong>${safeText(row.value || "—")}</strong></div>
  `).join("")}</div>`;
}
function corporateOriginalTradeCard(trade) {
  const fields = getCorporateTradeSnapshot(trade);
  return `
    <details class="ca-original-details" open>
      <summary>Original Trade Details <span>(Auto-filled from Journal · ${fields.length} fields)</span></summary>
      ${corporateSnapshotTable(fields)}
    </details>
  `;
}
function corporateActionHistoryList(type) {
  const history = getCorporateActionsForMode().filter(item => !type || item.type === type);
  if (!history.length) return `<div class="ca-empty-state">No ${type ? safeText(type.toLowerCase()) : "corporate"} actions recorded yet.</div>`;
  return `<div class="ca-history-list">${history.map(item => {
    const meta = corporateActionTypeMeta(item.type);
    return `<button type="button" class="ca-history-row" data-ca-open-record="${safeText(item.id)}">
      <span class="ca-type-icon ${meta.tone}">${meta.icon}</span>
      <span class="ca-history-main"><strong>${safeText(item.stockName || "Stock")} · ${safeText(item.voucherNumber || "No Voucher")}</strong><small>${safeText(item.type)} ${item.details?.ratio ? `· ${safeText(item.details.ratio)}` : ""} · ${safeText(formatCorporateDate(item.date))}</small></span>
      <span class="ca-row-arrow">›</span>
    </button>`;
  }).join("")}</div>`;
}
function renderCorporateActionHome() {
  return `
    <div class="ca-page-head"><div><h2>Corporate Actions</h2><p>Record company actions and review their effect on existing trades.</p></div></div>
    <div class="ca-type-grid">${CORPORATE_ACTION_TYPES.map(item => `
      <button type="button" class="ca-type-card ${item.tone}" data-ca-type="${safeText(item.key)}">
        <span class="ca-type-icon ${item.tone}">${item.icon}</span><span class="ca-type-copy"><strong>${safeText(item.title)}</strong><small>${safeText(item.subtitle)}</small><em>${safeText(item.example)}</em></span><span class="ca-row-arrow">›</span>
      </button>`).join("")}</div>
    <div class="ca-panel"><div class="ca-panel-head"><h3>Recent Actions</h3><span>${getCorporateActionsForMode().length} recorded</span></div>${corporateActionHistoryList("")}</div>
  `;
}
function renderCorporateActionTypePage(type) {
  const meta = corporateActionTypeMeta(type);
  return `
    <div class="ca-page-head"><div><h2>${safeText(meta.title)}</h2><p>${safeText(meta.subtitle)}.</p></div><button type="button" class="secondary-btn" data-ca-back-home>← Corporate Actions</button></div>
    <button type="button" class="primary-btn ca-add-action-btn" data-ca-add-action="${safeText(type)}">＋ Add Action</button>
    <div class="ca-panel ca-help-panel"><strong>${safeText(meta.title)}</strong><span>${safeText(meta.example)}</span></div>
    <div class="ca-panel"><div class="ca-panel-head"><h3>Recent ${safeText(meta.title)} Actions</h3></div>${corporateActionHistoryList(type)}</div>
  `;
}
function renderCorporateActionForm(type, selectedTrade) {
  const meta = corporateActionTypeMeta(type);
  const modeTrades = getVisibleTrades().slice().sort((a,b) => String(b.date || "").localeCompare(String(a.date || "")));
  const options = modeTrades.map(trade => `<option value="${safeText(trade.id)}" ${selectedTrade && String(trade.id) === String(selectedTrade.id) ? "selected" : ""}>${safeText(corporateVoucherText(trade))}</option>`).join("");
  const details = selectedTrade ? corporateOriginalTradeCard(selectedTrade) : `<div class="ca-select-prompt">Select a Voucher Number to load all original Journal details automatically.</div>`;
  let actionFields = `<label>Action Date *<input id="caActionDate" type="date" value="${localDateInputValue()}" required></label>`;
  const beforeQty = selectedTrade ? getCorporateTradeRemainingQty(selectedTrade) : 0;
  if (type === "Stock Split" || type === "Bonus Shares") {
    const placeholder = type === "Stock Split" ? "1:2" : "1:1";
    const ratio = type === "Stock Split" ? "1:2" : "1:1";
    const factor = corporateRatioFactor(ratio,type);
    const qtyAfter = beforeQty * factor;
    const priceAfter = selectedTrade ? numberValue(selectedTrade.buyPrice) / (factor || 1) : 0;
    actionFields += `
      <label>${type === "Stock Split" ? "Split Ratio" : "Bonus Ratio"} *<input id="caRatio" type="text" value="${ratio}" placeholder="${placeholder}" required></label>
      <label>Quantity Before<input id="caQuantityBefore" value="${beforeQty}" readonly></label>
      <label>Quantity After *<input id="caQuantityAfter" type="number" min="0" step="any" value="${qtyAfter}" required></label>
      <label>Buy Price Before<input id="caPriceBefore" value="${selectedTrade ? money(selectedTrade.buyPrice) : "₹0.00"}" readonly></label>
      <label>Adjusted Buy Price *<input id="caAdjustedBuyPrice" type="number" min="0" step="any" value="${priceAfter.toFixed(2)}" required></label>
      <label>Current Market Price<input id="caMarketPrice" type="number" min="0" step="any" placeholder="Enter current market price"></label>
      <label>Current Holding Value<input id="caHoldingValue" value="₹0.00" readonly></label>
      <div class="ca-calculated-summary" id="caCalculatedSummary"><span>Adjusted Buy Value</span><strong id="caAdjustedBuyValue">₹0.00</strong><span>Allocated Buy Charges</span><strong id="caAllocatedBuyCharges">₹0.00</strong><span>Remaining Investment</span><strong id="caTotalInvestment">₹0.00</strong></div>
    `;
  } else if (type === "Dividend") {
    actionFields += `
      <label>Dividend Per Share (₹) *<input id="caDividendPerShare" type="number" min="0" step="any" placeholder="e.g. 28.00" required></label>
      <label>Eligible Quantity<input id="caEligibleQty" type="number" min="0" step="any" value="${beforeQty}" readonly></label>
      <label>Dividend Amount (₹)<input id="caDividendAmount" value="₹0.00" readonly></label>
      <div class="ca-note-line">Dividend is recorded as cash income. Original trade quantity and buy price remain unchanged.</div>
    `;
  } else {
    actionFields += `
      <label>Old Symbol<input id="caOldSymbol" value="${safeText(selectedTrade?.stockName || "")}" readonly></label>
      <label>New Symbol *<input id="caNewSymbol" type="text" placeholder="Enter new trading symbol" required></label>
      <label>New Company Name (Optional)<input id="caNewCompanyName" type="text" placeholder="Enter new name"></label>
      <div class="ca-note-line">Symbol change updates the reference shown in this Corporate Action record. The original Journal trade remains unchanged for audit history.</div>
    `;
  }
  return `
    <div class="ca-page-head"><div><h2>Add ${safeText(type)} Action</h2><p>Choose the original trade first. Its existing Journal data will load below.</p></div><button type="button" class="secondary-btn" data-ca-back-type>← Back</button></div>
    <form id="corporateActionForm" class="ca-form">
      <div class="ca-panel ca-voucher-panel">
        <label>Voucher Number *<select id="caVoucherSelect" required><option value="">Select Voucher Number</option>${options}</select></label>
        ${modeTrades.length ? "" : `<p class="ca-error-note">No trades found in ${currentMode === "swing" ? "Swing Trading" : "Long Term Trading"}. Add a trade first.</p>`}
      </div>
      ${details}
      ${selectedTrade ? `<div class="ca-panel"><h3>New ${safeText(type)} Details</h3><div class="ca-form-grid">${actionFields}<label class="ca-full-field">Notes (Optional)<textarea id="caActionNotes" rows="2" placeholder="Add a note about this action"></textarea></label></div></div>` : ""}
      <div class="ca-form-actions"><button type="button" class="secondary-btn" data-ca-reset>Reset</button><button type="submit" class="primary-btn" ${selectedTrade ? "" : "disabled"}>✓ Save Action</button></div>
    </form>
  `;
}
function renderCorporateActionSuccess(action) {
  return `
    <div class="ca-success-screen"><div class="ca-success-mark">✓</div><h2>Action Saved Successfully</h2>
      <p>${safeText(action.type)} has been saved for Voucher Number <strong>${safeText(action.voucherNumber || "—")}</strong>.</p>
      <div class="ca-panel ca-success-details"><div><span>Stock</span><strong>${safeText(action.stockName || "—")}</strong></div><div><span>Action Date</span><strong>${safeText(formatCorporateDate(action.date))}</strong></div><div><span>Action Type</span><strong>${safeText(action.type)}</strong></div></div>
      <button type="button" class="primary-btn" data-ca-view-journal="${safeText(action.tradeId)}">View in Journal</button>
      <button type="button" class="secondary-btn" data-ca-back-home>Back to Corporate Actions</button>
    </div>
  `;
}
function renderCorporateActionDetail(trade, action) {
  if (!action) {
    return `
      <div class="ca-page-head"><div><h2>Corporate Action Details</h2><p>Voucher: ${safeText(corporateVoucherText(trade))}</p></div><button type="button" class="secondary-btn ca-top-back-btn" data-ca-return>← Back</button></div>
      <div class="ca-no-action-card"><div class="ca-no-action-icon">—</div><h3>No Corporate Action Recorded</h3><p>No stock split, bonus shares, dividend, or symbol change has been recorded for this voucher.</p></div>
    `;
  }
  const mode = corporateActionTypeMeta(action.type);
  const all = getCorporateActionsForTrade(trade.id);
  const current = corporateActionPageState.actionId ? all.find(item => item.id === corporateActionPageState.actionId) || action : action;
  const before = corporateActionPageState.beforeAfter !== "after";
  const selector = all.length > 1 ? `<label class="ca-action-selector">Corporate Action<select id="caDetailActionSelect">${all.map(item => `<option value="${safeText(item.id)}" ${item.id === current.id ? "selected" : ""}>${safeText(item.type)} · ${safeText(formatCorporateDate(item.date))}</option>`).join("")}</select></label>` : "";
  const details = current.details || {};
  let mainContent = "";
  if (before) {
    mainContent = `<div class="ca-panel"><h3>Before – Original Journal Details</h3>${corporateSnapshotTable(current.beforeSnapshot || [])}</div>`;
  } else {
    let adjustedRows = [];
    if (current.type === "Stock Split" || current.type === "Bonus Shares") {
      adjustedRows = [
        ["Quantity Before", details.quantityBefore],
        ["Quantity After", details.quantityAfter],
        ["Original Buy Price", money(details.buyPriceBefore)],
        ["Adjusted Buy Price", money(details.adjustedBuyPrice)],
        ["Ratio", details.ratio],
        ["Current Market Price", details.marketPrice ? money(details.marketPrice) : "—"],
        ["Current Holding Value", details.holdingValue ? money(details.holdingValue) : "—"],
        ["Adjusted Buy Value", money(details.adjustedBuyValue)],
        ["Allocated Buy Charges", money(details.allocatedBuyCharges)],
        ["Total Trade Charges (unchanged)", money(details.totalCharges)],
        ["Remaining Investment", money(details.totalInvestment)]
      ];
    } else if (current.type === "Dividend") {
      adjustedRows = [["Eligible Quantity",details.eligibleQty],["Dividend Per Share",money(details.dividendPerShare)],["Dividend Income",money(details.dividendAmount)],["Original Trade Quantity","Unchanged"],["Original Buy Price","Unchanged"]];
    } else {
      adjustedRows = [["Old Symbol",details.oldSymbol],["New Symbol",details.newSymbol],["New Company Name",details.newCompanyName || "—"]];
    }
    mainContent = `<div class="ca-panel"><h3>After – Corporate Action Result</h3>${corporateSnapshotTable(adjustedRows.map(([label,value]) => ({label,value:String(value ?? "—")})))}</div>
      <details class="ca-original-details"><summary>Original Journal Fields (kept unchanged for audit)</summary>${corporateSnapshotTable(current.beforeSnapshot || [])}</details>`;
  }
  return `
    <div class="ca-page-head"><div><h2>Corporate Action – ${safeText(current.voucherNumber || "Voucher")}</h2><p>${safeText(current.stockName || trade.stockName || "")} · ${safeText(current.type)} · ${safeText(formatCorporateDate(current.date))}</p></div><div class="ca-detail-actions"><span class="ca-applied-badge">CA Applied</span><button type="button" class="secondary-btn ca-top-back-btn" data-ca-return>← Back</button></div></div>
    ${selector}
    <div class="ca-before-after"><button type="button" class="${before ? "active" : ""}" data-ca-before-after="before">Before (Original)</button><button type="button" class="${!before ? "active" : ""}" data-ca-before-after="after">After (Adjusted)</button></div>
    ${mainContent}
    <div class="ca-info-note">Corporate Action details are stored separately. Original Journal data, manual Trade Result, charges and historical P/L are not overwritten.</div>
  `;
}
function renderCorporateActionPage() {
  if (!(["swing","longterm"].includes(currentMode))) return;
  const content = $(corporateActionContentId());
  if (!content) return;
  const state = corporateActionPageState;
  if (state.mode !== currentMode) {
    corporateActionPageState = {mode:currentMode,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
  }
  const current = corporateActionPageState;
  if (current.screen === "home") content.innerHTML = renderCorporateActionHome();
  else if (current.screen === "type") content.innerHTML = renderCorporateActionTypePage(current.type);
  else if (current.screen === "form") {
    const trade = current.tradeId ? trades.find(item => String(item.id) === String(current.tradeId)) : null;
    content.innerHTML = renderCorporateActionForm(current.type,trade);
  } else if (current.screen === "success") {
    const action = corporateActions.find(item => String(item.id) === String(current.actionId));
    content.innerHTML = action ? renderCorporateActionSuccess(action) : renderCorporateActionHome();
  } else if (current.screen === "detail") {
    const trade = trades.find(item => String(item.id) === String(current.tradeId));
    const tradeActions = getCorporateActionsForTrade(current.tradeId);
    const action = (current.actionId ? tradeActions.find(item => String(item.id) === String(current.actionId)) : null) || tradeActions[0] || null;
    content.innerHTML = trade ? renderCorporateActionDetail(trade,action) : `<div class="ca-empty-state">Trade not found.</div><button type="button" class="secondary-btn" data-ca-return>← Back</button>`;
  }
}
function openCorporateActionSection(screen = "home") {
  const sectionId = corporateActionSectionId();
  corporateActionPageState = {mode:currentMode,screen,type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
  showSection(sectionId);
  renderCorporateActionPage();
}
function openCorporateActionForTrade(tradeId) {
  corporateActionPageState = {mode:currentMode,screen:"detail",type:"Stock Split",tradeId:String(tradeId),actionId:null,origin:"journal",beforeAfter:"before"};
  showSection(corporateActionSectionId());
  renderCorporateActionPage();
}
function calculateCorporateActionFormPreview() {
  const trade = trades.find(item => String(item.id) === String(corporateActionPageState.tradeId));
  const type = corporateActionPageState.type;
  if (!trade) return;
  if (type === "Stock Split" || type === "Bonus Shares") {
    const ratio = $("caRatio")?.value || "";
    const factor = corporateRatioFactor(ratio,type);
    const quantityBefore = getCorporateTradeRemainingQty(trade);
    const quantityAfter = factor > 0 ? quantityBefore * factor : 0;
    const currentSummary = ["swing","longterm"].includes(trade.mode || currentMode) ? getTradeActivityPosition(trade) : null;
    const adjustedPrice = factor > 0 ? numberValue(currentSummary?.averageBuyPrice ?? trade.buyPrice) / factor : 0;
    const qty = $("caQuantityAfter");
    const price = $("caAdjustedBuyPrice");
    if (qty && qty.dataset.manual !== "1") qty.value = quantityAfter ? String(Number(quantityAfter.toFixed(6))) : "";
    if (price && price.dataset.manual !== "1") price.value = adjustedPrice ? adjustedPrice.toFixed(2) : "";
    const currentQty = numberValue(qty?.value);
    const currentPrice = numberValue(price?.value);
    const market = numberValue($("caMarketPrice")?.value);
    const totalBuy = currentQty * currentPrice;
    const adjustedTrade = ["swing","longterm"].includes(trade.mode || currentMode) ? getTradeActivityAdjustedTrade(trade) : trade;
    const originalBuyQty = numberValue(adjustedTrade.buyQty);
    const allocatedBuyCharges = originalBuyQty > 0 ? numberValue(adjustedTrade.totalBuyCharges) * (quantityBefore / originalBuyQty) : 0;
    if ($("caHoldingValue")) $("caHoldingValue").value = market > 0 ? money(currentQty * market) : "—";
    if ($("caAdjustedBuyValue")) $("caAdjustedBuyValue").textContent = money(totalBuy);
    if ($("caAllocatedBuyCharges")) $("caAllocatedBuyCharges").textContent = money(allocatedBuyCharges);
    if ($("caTotalInvestment")) $("caTotalInvestment").textContent = money(totalBuy + allocatedBuyCharges);
  } else if (type === "Dividend") {
    const qty = numberValue($("caEligibleQty")?.value);
    const perShare = numberValue($("caDividendPerShare")?.value);
    if ($("caDividendAmount")) $("caDividendAmount").value = money(qty * perShare);
  }
}
async function saveCorporateAction(event) {
  event.preventDefault();
  const form = $("corporateActionForm");
  if (!form) return;
  const tradeId = $("caVoucherSelect")?.value;
  const trade = trades.find(item => String(item.id) === String(tradeId));
  if (!trade) { showToast("Select a valid Voucher Number."); return; }
  const type = corporateActionPageState.type;
  const date = $("caActionDate")?.value || "";
  if (!date) { showToast("Select the Corporate Action date."); return; }
  const beforeSnapshot = getCorporateTradeSnapshot(trade);
  const details = {stockNameBefore:trade.stockName || "", totalCharges:numberValue(trade.totalCharges)};
  if (type === "Stock Split" || type === "Bonus Shares") {
    const ratio = $("caRatio")?.value.trim() || "";
    const factor = corporateRatioFactor(ratio,type);
    const quantityBefore = getCorporateTradeRemainingQty(trade);
    const quantityAfter = numberValue($("caQuantityAfter")?.value);
    const adjustedBuyPrice = numberValue($("caAdjustedBuyPrice")?.value);
    const marketPrice = numberValue($("caMarketPrice")?.value);
    if (!(factor > 0) || !/^[0-9.]+\s*:\s*[0-9.]+$/.test(ratio)) { showToast("Enter a valid ratio, for example 1:2."); return; }
    if (!(quantityBefore > 0) || !(quantityAfter > 0) || !(adjustedBuyPrice > 0)) { showToast("Quantity and adjusted buy price must be greater than zero."); return; }
    details.ratio = ratio;
    details.factor = factor;
    details.quantityBefore = quantityBefore;
    details.quantityAfter = quantityAfter;
    details.buyPriceBefore = numberValue(getTradeActivityPosition(trade)?.averageBuyPrice ?? trade.buyPrice);
    details.adjustedBuyPrice = adjustedBuyPrice;
    details.marketPrice = marketPrice;
    details.holdingValue = marketPrice > 0 ? quantityAfter * marketPrice : 0;
    details.adjustedBuyValue = quantityAfter * adjustedBuyPrice;
    const originalBuyQty = numberValue(trade.buyQty);
    details.allocatedBuyCharges = originalBuyQty > 0 ? numberValue(trade.totalBuyCharges) * (quantityBefore / originalBuyQty) : 0;
    details.totalBuyValue = details.adjustedBuyValue + details.allocatedBuyCharges;
    details.totalInvestment = details.totalBuyValue;
  } else if (type === "Dividend") {
    const perShare = numberValue($("caDividendPerShare")?.value);
    const eligibleQty = numberValue($("caEligibleQty")?.value);
    if (!(perShare > 0) || !(eligibleQty > 0)) { showToast("Enter a valid dividend per share."); return; }
    details.dividendPerShare = perShare;
    details.eligibleQty = eligibleQty;
    details.dividendAmount = perShare * eligibleQty;
  } else {
    const newSymbol = String($("caNewSymbol")?.value || "").trim().toUpperCase();
    if (!newSymbol) { showToast("Enter the new trading symbol."); return; }
    details.oldSymbol = String(trade.stockName || "");
    details.newSymbol = newSymbol;
    details.newCompanyName = String($("caNewCompanyName")?.value || "").trim();
  }
  const action = {
    id:makeId(),
    tradeId:String(trade.id),
    mode:currentMode,
    voucherNumber:String(trade.voucherNumber || ""),
    stockName:String(trade.stockName || ""),
    type,
    date,
    details,
    notes:String($("caActionNotes")?.value || "").trim(),
    beforeSnapshot,
    createdAt:new Date().toISOString()
  };
  try {
    await putIntoStore(CORPORATE_ACTIONS_STORE,action);
    corporateActions.push(action);
    corporateActionPageState.screen = "success";
    corporateActionPageState.actionId = action.id;
    renderCorporateActionPage();
    showToast("Action Saved Successfully.");
  } catch (error) {
    console.error("Corporate Action save failed:",error);
    showToast("Unable to save Corporate Action: " + error.message);
  }
}
function handleCorporateActionClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return false;
  const typeButton = target.closest("[data-ca-type]");
  if (typeButton) {
    corporateActionPageState = {...corporateActionPageState,mode:currentMode,screen:"type",type:typeButton.dataset.caType,tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
    renderCorporateActionPage(); return true;
  }
  const addButton = target.closest("[data-ca-add-action]");
  if (addButton) {
    corporateActionPageState = {...corporateActionPageState,screen:"form",type:addButton.dataset.caAddAction,tradeId:null,actionId:null};
    renderCorporateActionPage(); return true;
  }
  const backHome = target.closest("[data-ca-back-home]");
  if (backHome) { corporateActionPageState = {...corporateActionPageState,screen:"home",tradeId:null,actionId:null}; renderCorporateActionPage(); return true; }
  const backType = target.closest("[data-ca-back-type]");
  if (backType) { corporateActionPageState.screen="type"; corporateActionPageState.tradeId=null; renderCorporateActionPage(); return true; }
  const reset = target.closest("[data-ca-reset]");
  if (reset) { corporateActionPageState.tradeId=null; renderCorporateActionPage(); return true; }
  const beforeAfter = target.closest("[data-ca-before-after]");
  if (beforeAfter) { corporateActionPageState.beforeAfter=beforeAfter.dataset.caBeforeAfter; renderCorporateActionPage(); return true; }
  const returnButton = target.closest("[data-ca-return]");
  if (returnButton) {
    if (corporateActionPageState.origin === "journal") { showSection("tradeJournalSection"); }
    else { corporateActionPageState.screen="type"; renderCorporateActionPage(); }
    return true;
  }
  const viewJournal = target.closest("[data-ca-view-journal]");
  if (viewJournal) { showSection("tradeJournalSection"); return true; }
  const historyButton = target.closest("[data-ca-open-record]");
  if (historyButton) {
    const action = corporateActions.find(item => item.id === historyButton.dataset.caOpenRecord);
    if (!action) return true;
    corporateActionPageState = {mode:currentMode,screen:"detail",type:action.type,tradeId:String(action.tradeId),actionId:action.id,origin:"type",beforeAfter:"before"};
    renderCorporateActionPage(); return true;
  }
  return false;
}
function setupCorporateActionFormEvents() {
  document.addEventListener("submit",event => {
    if (event.target?.id === "corporateActionForm") saveCorporateAction(event);
  });
  document.addEventListener("input",event => {
    const id = event.target?.id || "";
    if (id === "caQuantityAfter" || id === "caAdjustedBuyPrice") event.target.dataset.manual="1";
    if (["caRatio","caQuantityAfter","caAdjustedBuyPrice","caMarketPrice","caDividendPerShare"].includes(id)) calculateCorporateActionFormPreview();
  });
  document.addEventListener("change",event => {
    const id = event.target?.id || "";
    if (id === "caVoucherSelect") {
      corporateActionPageState.tradeId=event.target.value || null;
      renderCorporateActionPage();
    } else if (id === "caDetailActionSelect") {
      corporateActionPageState.actionId=event.target.value;
      renderCorporateActionPage();
    } else if (id === "caRatio") {
      const qty = $("caQuantityAfter"), price = $("caAdjustedBuyPrice");
      if (qty) delete qty.dataset.manual;
      if (price) delete price.dataset.manual;
      calculateCorporateActionFormPreview();
    }
  });
  document.addEventListener("click",event => {
    if (handleCorporateActionClick(event)) return;
    const caButton = event.target instanceof Element ? event.target.closest("[data-ca-trade]") : null;
    if (caButton) { openCorporateActionForTrade(caButton.dataset.caTrade); return; }
  });
}


/* ==========================================
   DASHBOARD - EXACTLY 8 METRICS
   Eight dashboard metrics only
========================================== */

function renderDashboard() {
  if (typeof customDashboardApplyToSection === "function" && customDashboardApplyToSection("intraday")) return;
  const list = getVisibleTrades();
  const total = list.length;
  const gross = list.reduce((s,t) => s + numberValue(t.grossPL),0);
  const charges = list.reduce((s,t) => s + numberValue(t.totalCharges),0);
  const net = list.reduce((s,t) => s + numberValue(t.netPL),0);
  const {wins, losses} = countManualTradeResults(list);
  const winRate = total ? wins / total * 100 : 0;
  const lossRate = total ? losses / total * 100 : 0;

  const values = {
    dashTotalTrades:total,
    dashWins:wins,
    dashLosses:losses,
    dashWinRate:winRate.toFixed(1) + "%",
    dashLossRate:lossRate.toFixed(1) + "%",
    dashGrossPL:money(gross),
    dashCharges:money(charges),
    dashNetPL:money(net)
  };

  Object.entries(values).forEach(([id,value]) => {
    if ($(id)) $(id).textContent = value;
  });

  if ($("dashNetPL")) {
    $("dashNetPL").className = net >= 0 ? "profit" : "loss";
  }
}

/* ==========================================
   PERIOD OVERVIEW
========================================== */

function renderPeriodOverview() {
  const start = getFormValue("periodStartDate");
  const end = getFormValue("periodEndDate");

  const filtered = getVisibleTrades().filter(trade => {
    // Swing + Long Term use Exit Date for period performance. Older records
    // without Exit Date fall back to the stored trade date in
    // getPerformanceDate(), preserving existing data.
    const performanceDate = getPerformanceDate(trade);
    if (start && performanceDate < start) return false;
    if (end && performanceDate > end) return false;
    return true;
  });

  const gross = filtered.reduce((s,t) => s + numberValue(t.grossPL),0);
  const charges = filtered.reduce((s,t) => s + numberValue(t.totalCharges),0);
  const net = filtered.reduce((s,t) => s + numberValue(t.netPL),0);

  if ($("periodGrossPL")) $("periodGrossPL").textContent = money(gross);
  if ($("periodTotalCharges")) $("periodTotalCharges").textContent = money(charges);
  if ($("periodNetPL")) $("periodNetPL").textContent = money(net);
  if ($("periodMessage")) {
    $("periodMessage").textContent =
      filtered.length + " trades in selected period.";
  }
  const actionContainer = $("periodCorporateActions");
  const actionPanel = actionContainer?.closest(".ca-period-panel");
  if (actionPanel) actionPanel.classList.toggle("hidden", !["swing","longterm"].includes(currentMode));
  if (actionContainer && ["swing","longterm"].includes(currentMode)) {
    const actions = getCorporateActionsForMode().filter(item => (!start || item.date >= start) && (!end || item.date <= end))
      .sort((a,b) => String(b.date || "").localeCompare(String(a.date || "")));
    actionContainer.innerHTML = actions.length ? `<div class="table-wrap"><table class="ca-period-table"><thead><tr><th>Date</th><th>Voucher Number</th><th>Stock</th><th>Action</th><th>Details</th></tr></thead><tbody>${actions.map(item => `<tr><td>${safeText(formatCorporateDate(item.date))}</td><td>${safeText(item.voucherNumber || "—")}</td><td>${safeText(item.stockName || "—")}</td><td>${safeText(item.type)}</td><td>${safeText(item.details?.ratio || item.details?.newSymbol || (item.details?.dividendAmount ? money(item.details.dividendAmount) : "—"))}</td></tr>`).join("")}</tbody></table></div>` : `<div class="ca-empty-state">No Corporate Actions recorded in this period.</div>`;
  }
}


/* ==========================================
   PERIOD COMPARE
   Read-only comparison of saved trades for the active trading workspace.
   It uses the same saved P&L values and manually selected Win/Loss results
   as the existing Dashboard / Period Overview. It does not update trades,
   recalculate P&L, alter manual tradeResult, or change IndexedDB.
========================================== */

function periodCompareModeLabel(mode = currentMode) {
  return mode === "swing" ? "Swing Trading" :
    mode === "longterm" ? "Long Term Trading" : "Intraday Trading";
}

function periodCompareTradeDate(trade, mode = currentMode) {
  const raw = (mode === "swing" || mode === "longterm")
    ? (trade?.exitDate || trade?.customValues?.exitDate || trade?.customValues?.exit_date || trade?.date || "")
    : (trade?.date || "");
  const value = String(raw || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day ? value : "";
}

function periodCompareMonthLabel(value) {
  const [year, month] = String(value || "").split("-").map(Number);
  if (!year || !month) return String(value || "—");
  return new Date(year, month - 1, 1).toLocaleDateString("en-IN", {month:"short", year:"numeric"});
}

function periodCompareOptionValues(view = periodCompareView) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonthValue = `${currentYear}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const dates = trades
    .filter(trade => (trade.mode || "intraday") === currentMode)
    .map(trade => periodCompareTradeDate(trade, currentMode))
    .filter(Boolean)
    .sort();

  const firstYear = dates.length ? Number(dates[0].slice(0, 4)) : currentYear - 5;
  const startYear = Math.max(1900, Math.min(firstYear, currentYear - 5));
  // Offer the current period even when there are no trades saved in it yet.
  // Future-dated records do not push the selectors into future months/years.
  const latestMonth = currentMonthValue;
  const lastMonthYear = currentYear;
  const lastMonthNumber = now.getMonth() + 1;

  if (view === "yearly") {
    const lastYear = currentYear;
    const values = [];
    for (let year = startYear; year <= lastYear; year += 1) values.push(String(year));
    return values;
  }

  const values = [];
  for (let year = startYear; year <= lastMonthYear; year += 1) {
    const lastMonth = year === lastMonthYear ? lastMonthNumber : 12;
    const firstMonth = year === startYear ? 1 : 1;
    for (let month = firstMonth; month <= lastMonth; month += 1) {
      values.push(`${year}-${String(month).padStart(2, "0")}`);
    }
  }
  return values;
}

function periodCompareDefaultValues(view = periodCompareView, options = periodCompareOptionValues(view)) {
  if (!options.length) return {periodA:"",periodB:""};
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const previousDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const previousMonth = `${previousDate.getFullYear()}-${String(previousDate.getMonth() + 1).padStart(2, "0")}`;
  const currentYear = String(now.getFullYear());
  const previousYear = String(now.getFullYear() - 1);
  const defaultB = view === "monthly" ? currentMonth : currentYear;
  const defaultA = view === "monthly" ? previousMonth : previousYear;
  const periodB = options.includes(defaultB) ? defaultB : options[options.length - 1];
  let periodA = options.includes(defaultA) ? defaultA : options[Math.max(0, options.indexOf(periodB) - 1)];
  if (periodA === periodB && options.length > 1) periodA = options[Math.max(0, options.length - 2)];
  return {periodA, periodB};
}

function populatePeriodCompareSelectors() {
  const selectA = $("periodComparePeriodA");
  const selectB = $("periodComparePeriodB");
  if (!selectA || !selectB) return;

  const options = periodCompareOptionValues(periodCompareView);
  const saved = periodCompareSelection[periodCompareView] || {periodA:"",periodB:""};
  const defaults = periodCompareDefaultValues(periodCompareView, options);
  const nextA = options.includes(saved.periodA) ? saved.periodA : defaults.periodA;
  const nextB = options.includes(saved.periodB) && saved.periodB !== nextA
    ? saved.periodB
    : (defaults.periodB !== nextA ? defaults.periodB : options[options.length - 1]);

  const labelFor = value => periodCompareView === "monthly" ? periodCompareMonthLabel(value) : value;
  const optionsHTML = options.map(value => `<option value="${value}">${labelFor(value)}</option>`).join("");
  selectA.innerHTML = optionsHTML || `<option value="">No periods available</option>`;
  selectB.innerHTML = optionsHTML || `<option value="">No periods available</option>`;
  selectA.value = nextA;
  selectB.value = nextB;
  periodCompareSelection[periodCompareView] = {periodA:selectA.value,periodB:selectB.value};
}

function periodCompareTradesForPeriod(periodValue, view = periodCompareView) {
  if (!periodValue) return [];
  return trades.filter(trade => {
    if ((trade.mode || "intraday") !== currentMode) return false;
    const date = periodCompareTradeDate(trade, currentMode);
    if (!date) return false;
    return view === "monthly" ? date.slice(0, 7) === periodValue : date.slice(0, 4) === periodValue;
  });
}

function periodCompareAggregate(list) {
  const grossValues = list.map(trade => numberValue(trade.grossPL));
  const netValues = list.map(trade => numberValue(trade.netPL));
  const wins = list.filter(trade => getManualTradeResult(trade) === "win").length;
  const losses = list.filter(trade => getManualTradeResult(trade) === "loss").length;
  const grossProfit = grossValues.reduce((sum, value) => sum + Math.max(0, value), 0);
  const grossLoss = grossValues.reduce((sum, value) => sum + Math.max(0, -value), 0);
  const netProfit = netValues.reduce((sum, value) => sum + value, 0);
  const positiveNet = netValues.filter(value => value > 0);
  const negativeNet = netValues.filter(value => value < 0);
  return {
    total:list.length,
    wins,
    losses,
    winRate:list.length ? wins / list.length * 100 : 0,
    netProfit,
    grossProfit,
    grossLoss,
    charges:list.reduce((sum, trade) => sum + numberValue(trade.totalCharges), 0),
    averageProfit:positiveNet.length ? positiveNet.reduce((sum, value) => sum + value, 0) / positiveNet.length : 0,
    averageLoss:negativeNet.length ? Math.abs(negativeNet.reduce((sum, value) => sum + value, 0)) / negativeNet.length : 0,
    profitFactor:grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? Infinity : 0),
    bestTrade:netValues.length ? netValues.reduce((best,value) => Math.max(best,value), -Infinity) : null,
    worstTrade:netValues.length ? netValues.reduce((worst,value) => Math.min(worst,value), Infinity) : null
  };
}

function periodCompareMoney(value, signed = false) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const amount = Number(value);
  const absolute = Math.abs(amount).toLocaleString("en-IN", {minimumFractionDigits:2, maximumFractionDigits:2});
  if (signed && amount > 0) return `+₹${absolute}`;
  if (amount < 0) return `-₹${absolute}`;
  return `₹${absolute}`;
}

function periodCompareNumber(value, digits = 1) {
  return Number(value || 0).toLocaleString("en-IN", {minimumFractionDigits:digits, maximumFractionDigits:digits});
}

function periodCompareDelta(a, b, type = "number") {
  if (a === null || a === undefined || b === null || b === undefined) return {label:"—",tone:"neutral"};
  if (type === "factor" && (!Number.isFinite(Number(a)) || !Number.isFinite(Number(b)))) {
    if (!Number.isFinite(Number(a)) && !Number.isFinite(Number(b))) return {label:"No change",tone:"neutral"};
    return Number.isFinite(Number(b))
      ? {label:"−∞",tone:"negative"}
      : {label:"∞",tone:"positive"};
  }
  const delta = Number(b) - Number(a);
  const tone = delta > 0 ? "positive" : delta < 0 ? "negative" : "neutral";
  if (type === "money") {
    const percent = Number(a) !== 0 ? ` (${delta > 0 ? "+" : ""}${periodCompareNumber(delta / Math.abs(Number(a)) * 100, 1)}%)` : "";
    return {label:`${periodCompareMoney(delta, true)}${percent}`,tone};
  }
  if (type === "rate") {
    return {label:`${delta > 0 ? "+" : ""}${periodCompareNumber(delta, 1)} pp`,tone};
  }
  if (type === "factor") {
    return {label:`${delta > 0 ? "+" : ""}${periodCompareNumber(delta, 2)}`,tone};
  }
  const percent = Number(a) !== 0 ? ` (${delta > 0 ? "+" : ""}${periodCompareNumber(delta / Math.abs(Number(a)) * 100, 1)}%)` : "";
  return {label:`${delta > 0 ? "+" : ""}${periodCompareNumber(delta, 0)}${percent}`,tone};
}

function periodCompareMetricRows(a, b) {
  const rows = [
    ["Total Trades","total","number"],
    ["Winning Trades","wins","number"],
    ["Losing Trades","losses","number"],
    ["Win Rate","winRate","rate"],
    ["Net Profit","netProfit","money"],
    ["Gross Profit","grossProfit","money"],
    ["Gross Loss","grossLoss","money"],
    ["Total Charges","charges","money"],
    ["Average Profit / Trade","averageProfit","money"],
    ["Average Loss / Trade","averageLoss","money"],
    ["Profit Factor","profitFactor","factor"],
    ["Best Trade","bestTrade","money"],
    ["Worst Trade","worstTrade","money"]
  ];
  return rows.map(([label,key,type]) => {
    const av = a[key];
    const bv = b[key];
    const delta = periodCompareDelta(av,bv,type);
    let valueA = "—";
    let valueB = "—";
    if (type === "money") {
      valueA = periodCompareMoney(av);
      valueB = periodCompareMoney(bv);
    } else if (type === "rate") {
      valueA = `${periodCompareNumber(av,1)}%`;
      valueB = `${periodCompareNumber(bv,1)}%`;
    } else if (type === "factor") {
      valueA = Number.isFinite(av) ? periodCompareNumber(av,2) : "∞";
      valueB = Number.isFinite(bv) ? periodCompareNumber(bv,2) : "∞";
    } else {
      valueA = Number(av || 0).toLocaleString("en-IN");
      valueB = Number(bv || 0).toLocaleString("en-IN");
    }
    const inverse = key === "losses" || key === "grossLoss" || key === "charges" || key === "averageLoss";
    const tone = key === "total" ? "neutral" :
      (inverse ? (delta.tone === "positive" ? "negative" : delta.tone === "negative" ? "positive" : "neutral") : delta.tone);
    return {label,valueA,valueB,change:delta.label,tone};
  });
}

function periodCompareRenderCards(a, b, labelA, labelB) {
  const difference = b.netProfit - a.netProfit;
  const percent = a.netProfit !== 0 ? ` (${difference > 0 ? "+" : ""}${periodCompareNumber(difference / Math.abs(a.netProfit) * 100,1)}%)` : "";
  const changeText = `${periodCompareMoney(difference,true)}${percent}`;
  const tone = difference > 0 ? "positive" : difference < 0 ? "negative" : "neutral";
  const cards = [
    {name:"Period A",label:labelA,value:periodCompareMoney(a.netProfit),tone:"period-a"},
    {name:"Period B",label:labelB,value:periodCompareMoney(b.netProfit),tone:"period-b"},
    {name:"Change (B vs A)",label:"Net Profit",value:changeText,tone:`period-change ${tone}`}
  ];
  $("periodCompareSummaryCards").innerHTML = cards.map(card => `
    <article class="period-compare-stat-card ${card.tone}">
      <div class="period-compare-stat-heading"><strong>${card.name}</strong><span>${card.label}</span></div>
      <small>${card.name === "Change (B vs A)" ? "Net Profit Difference" : "Net Profit"}</small>
      <strong class="period-compare-stat-value">${card.value}</strong>
    </article>
  `).join("");
}

function periodCompareRenderSummary(a, b, labelA, labelB) {
  const rows = periodCompareMetricRows(a,b);
  $("periodCompareSummaryTable").innerHTML = `
    <div class="period-compare-table-heading"><h3>Performance Summary</h3><p>Period A and Period B comparison</p></div>
    <div class="period-compare-table-scroll">
      <table class="period-compare-table">
        <thead><tr><th>Metric</th><th>${labelA}</th><th>${labelB}</th><th>Change</th></tr></thead>
        <tbody>${rows.map(row => `<tr>
          <th scope="row">${row.label}</th>
          <td>${row.valueA}</td>
          <td>${row.valueB}</td>
          <td class="period-compare-change ${row.tone}">${row.change}</td>
        </tr>`).join("")}</tbody>
      </table>
    </div>
    ${a.total || b.total ? "" : `<p class="period-compare-empty">No trades were found in either selected period.</p>`}
  `;
}

function periodCompareBarRow(label, value, maxValue, colorClass, valueLabel) {
  const width = maxValue > 0 ? Math.min(100, Math.abs(value) / maxValue * 100) : 0;
  const signClass = value < 0 ? "negative" : "";
  return `<div class="period-compare-bar-row">
    <span class="period-compare-bar-label">${label}</span>
    <div class="period-compare-bar-track"><span class="${colorClass} ${signClass}" style="width:${width.toFixed(2)}%"></span></div>
    <strong>${valueLabel}</strong>
  </div>`;
}

function periodCompareDonut(label, rate, periodTone) {
  const safeRate = Math.max(0, Math.min(100, Number(rate) || 0));
  return `<div class="period-compare-donut-item">
    <div class="period-compare-donut ${periodTone}" style="--period-rate:${safeRate}%"><span>${periodCompareNumber(safeRate,1)}%</span></div>
    <strong>${label}</strong>
  </div>`;
}

function periodCompareRenderCharts(a, b, labelA, labelB) {
  const maxNet = Math.max(Math.abs(a.netProfit),Math.abs(b.netProfit),1);
  const maxGross = Math.max(a.grossProfit + a.grossLoss,b.grossProfit + b.grossLoss,1);
  $("periodCompareCharts").innerHTML = `
    <article class="period-compare-chart-card">
      <h3>Net Profit Comparison</h3>
      ${periodCompareBarRow(labelA,a.netProfit,maxNet,"period-a-bar",periodCompareMoney(a.netProfit))}
      ${periodCompareBarRow(labelB,b.netProfit,maxNet,"period-b-bar",periodCompareMoney(b.netProfit))}
    </article>
    <article class="period-compare-chart-card">
      <h3>Gross Profit / Gross Loss</h3>
      <div class="period-compare-gross-legend"><span class="profit-key">Gross Profit</span><span class="loss-key">Gross Loss</span></div>
      ${[["Period A",a],["Period B",b]].map(([label,stats]) => `
        <div class="period-compare-gross-row">
          <strong>${label}</strong>
          <div class="period-compare-gross-bars">
            <span class="gross-profit-bar" style="width:${Math.min(100,stats.grossProfit/maxGross*100).toFixed(2)}%"></span>
            <span class="gross-loss-bar" style="width:${Math.min(100,stats.grossLoss/maxGross*100).toFixed(2)}%"></span>
          </div>
          <small>+${periodCompareMoney(stats.grossProfit)} / -${periodCompareMoney(stats.grossLoss)}</small>
        </div>
      `).join("")}
    </article>
    <article class="period-compare-chart-card">
      <h3>Win Rate Comparison</h3>
      <div class="period-compare-donuts">
        ${periodCompareDonut(labelA,a.winRate,"period-a-donut")}
        ${periodCompareDonut(labelB,b.winRate,"period-b-donut")}
      </div>
    </article>
  `;
}

function renderPeriodCompareResults() {
  const selectA = $("periodComparePeriodA");
  const selectB = $("periodComparePeriodB");
  if (!selectA || !selectB) return;
  const valueA = selectA.value;
  const valueB = selectB.value;
  periodCompareSelection[periodCompareView] = {periodA:valueA,periodB:valueB};
  if (!valueA || !valueB || valueA === valueB) {
    $("periodCompareSummaryCards").innerHTML = "";
    $("periodCompareSummaryTable").innerHTML = `<p class="period-compare-empty">Select two different periods to compare.</p>`;
    $("periodCompareCharts").innerHTML = "";
    return;
  }
  const tradesA = periodCompareTradesForPeriod(valueA);
  const tradesB = periodCompareTradesForPeriod(valueB);
  const statsA = periodCompareAggregate(tradesA);
  const statsB = periodCompareAggregate(tradesB);
  const labelA = periodCompareView === "monthly" ? periodCompareMonthLabel(valueA) : valueA;
  const labelB = periodCompareView === "monthly" ? periodCompareMonthLabel(valueB) : valueB;
  periodCompareRenderCards(statsA,statsB,labelA,labelB);
  periodCompareRenderSummary(statsA,statsB,labelA,labelB);
  periodCompareRenderCharts(statsA,statsB,labelA,labelB);
}

function renderPeriodCompare() {
  const modeTitle = $("periodCompareModeTitle");
  if (modeTitle) modeTitle.textContent = periodCompareModeLabel(currentMode);

  document.querySelectorAll("[data-period-compare-view]").forEach(button => {
    const active = button.dataset.periodCompareView === periodCompareView;
    button.classList.toggle("active",active);
    button.setAttribute("aria-pressed",String(active));
  });
  document.querySelectorAll("[data-period-compare-tab]").forEach(button => {
    const active = button.dataset.periodCompareTab === periodCompareTab;
    button.classList.toggle("active",active);
    button.setAttribute("aria-selected",String(active));
  });
  $("periodCompareSummaryPanel")?.classList.toggle("hidden",periodCompareTab !== "summary");
  $("periodCompareChartPanel")?.classList.toggle("hidden",periodCompareTab !== "chart");

  populatePeriodCompareSelectors();
  renderPeriodCompareResults();
}

function setupPeriodCompareEvents() {
  if (window.__tradeBookPeriodCompareEventsBound) return;
  window.__tradeBookPeriodCompareEventsBound = true;

  document.addEventListener("click",event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const viewButton = target.closest("[data-period-compare-view]");
    if (viewButton) {
      const nextView = viewButton.dataset.periodCompareView;
      if (!["monthly","yearly"].includes(nextView)) return;
      const selectA = $("periodComparePeriodA");
      const selectB = $("periodComparePeriodB");
      if (selectA && selectB && periodCompareView) {
        periodCompareSelection[periodCompareView] = {periodA:selectA.value,periodB:selectB.value};
      }
      periodCompareView = nextView;
      renderPeriodCompare();
      return;
    }

    const tabButton = target.closest("[data-period-compare-tab]");
    if (tabButton) {
      const nextTab = tabButton.dataset.periodCompareTab;
      if (!["summary","chart"].includes(nextTab)) return;
      periodCompareTab = nextTab;
      renderPeriodCompare();
      return;
    }

    if (target.closest("[data-period-compare-swap]")) {
      const selectA = $("periodComparePeriodA");
      const selectB = $("periodComparePeriodB");
      if (!selectA || !selectB) return;
      const previousA = selectA.value;
      selectA.value = selectB.value;
      selectB.value = previousA;
      periodCompareSelection[periodCompareView] = {periodA:selectA.value,periodB:selectB.value};
      renderPeriodCompareResults();
      return;
    }

    if (target.closest('[data-period-compare-action="compare"]')) {
      renderPeriodCompareResults();
      return;
    }
  });

  document.addEventListener("change",event => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.id !== "periodComparePeriodA" && target.id !== "periodComparePeriodB") return;
    periodCompareSelection[periodCompareView] = {
      periodA:$("periodComparePeriodA")?.value || "",
      periodB:$("periodComparePeriodB")?.value || ""
    };
  });
}


/* ==========================================
   TRADEBOOK NATIVE SPREADSHEET WORKSPACE
   The same TradeBook-owned toolbar is moved between Broker and Reports.
   The existing TradeBook table models remain the source of truth.
========================================== */
let tradeBookSheetContext = "broker";
let tradeBookSheetCellSaveTimer = null;

function activateTradeBookSheetContext(kind) {
  const context = kind === "report" ? "report" : "broker";
  const host = $("tbOcBrokerControlsHost");
  const mount = $(context === "report" ? "reportOpenCalcToolbarMount" : "brokerOpenCalcToolbarMount");
  if (!host || !mount) return;
  if (host.parentElement !== mount) mount.appendChild(host);
  tradeBookSheetContext = context;
  const root = $("tbOcBrokerToolbar");
  if (root) root.dataset.sheetContext = context;
  syncTradeBookFormulaBar(context);
  syncTradeBookToolbarFromSelection(context);
  syncTradeBookHistoryButtons();
}

function tradeBookColumnName(index) {
  let n = Number(index) + 1, result = "";
  while (n > 0) { const remainder = (n - 1) % 26; result = String.fromCharCode(65 + remainder) + result; n = Math.floor((n - 1) / 26); }
  return result;
}

function tradeBookCellAddress(row, column) {
  return tradeBookColumnName(column) + String(Number(row) + 1);
}

function tradeBookGetRawCell(kind, row, column) {
  if (kind === "report") return String(getReportRows()[row]?.[column] ?? "");
  return String(brokerData.rows[row]?.[column] ?? "");
}

function tradeBookCellNumber(kind, row, column, visited) {
  const raw = tradeBookGetRawCell(kind, row, column).trim();
  if (!raw) return 0;
  if (!raw.startsWith("=")) {
    const number = Number(raw.replace(/[,₹$]/g, ""));
    return Number.isFinite(number) ? number : 0;
  }
  const key = row + ":" + column;
  if (visited.has(key)) throw new Error("Circular reference");
  visited.add(key);
  try { return tradeBookEvaluateFormula(kind, raw.slice(1), visited); }
  finally { visited.delete(key); }
}

function tradeBookEvaluateFormula(kind, source, visited = new Set()) {
  const tokens = String(source).match(/[A-Za-z]{1,3}[0-9]+|[A-Za-z]+|(?:\d+\.?\d*|\.\d+)|[()+\-*/^,:]/g) || [];
  const compact = String(source).replace(/\s+/g, "");
  if (!tokens.length || tokens.join("") !== compact) throw new Error("Invalid formula");
  let at = 0;
  const peek = () => tokens[at];
  const take = () => tokens[at++];
  const readReference = token => {
    const match = /^([A-Z]{1,3})([1-9]\d*)$/i.exec(token || "");
    if (!match) throw new Error("Invalid cell reference");
    let column = 0;
    for (const letter of match[1].toUpperCase()) column = column * 26 + letter.charCodeAt(0) - 64;
    return { row: Number(match[2]) - 1, column: column - 1 };
  };
  const readPrimary = () => {
    const token = take();
    if (token === "+") return readPrimary();
    if (token === "-") return -Number(readPrimary());
    if (token === "(") { const value = readExpression(); if (take() !== ")") throw new Error("Missing )"); return value; }
    if (token === undefined) throw new Error("Missing value");
    if (/^(?:\d+\.?\d*|\.\d+)$/.test(token)) return Number(token);
    if (/^[A-Za-z]{1,3}[0-9]+$/.test(token)) {
      const first = readReference(token);
      if (peek() === ":") {
        take(); const second = readReference(take());
        const values = [];
        for (let r = Math.min(first.row, second.row); r <= Math.max(first.row, second.row); r++) {
          for (let c = Math.min(first.column, second.column); c <= Math.max(first.column, second.column); c++) values.push(tradeBookCellNumber(kind, r, c, visited));
        }
        return values;
      }
      return tradeBookCellNumber(kind, first.row, first.column, visited);
    }
    if (/^[A-Za-z]+$/.test(token)) {
      const fn = token.toUpperCase();
      if (take() !== "(") throw new Error("Unknown name " + token);
      const args = [];
      while (peek() !== ")" && at < tokens.length) {
        args.push(readExpression());
        if (peek() === ",") take(); else break;
      }
      if (take() !== ")") throw new Error("Missing )");
      const values = args.flat(Infinity).map(Number).filter(Number.isFinite);
      if (fn === "SUM") return values.reduce((a,b) => a+b, 0);
      if (fn === "AVERAGE") return values.length ? values.reduce((a,b) => a+b, 0) / values.length : 0;
      if (fn === "MIN") return values.length ? Math.min(...values) : 0;
      if (fn === "MAX") return values.length ? Math.max(...values) : 0;
      if (fn === "COUNT") return values.length;
      if (fn === "PRODUCT") return values.reduce((a,b) => a*b, 1);
      throw new Error("Unsupported function " + fn);
    }
    throw new Error("Invalid formula token");
  };
  const readPower = () => { let value = readPrimary(); while (peek() === "^") { take(); value = Math.pow(Number(value), Number(readPrimary())); } return value; };
  const readTerm = () => { let value = readPower(); while (peek() === "*" || peek() === "/") { const op = take(); const rhs = Number(readPower()); value = op === "*" ? Number(value) * rhs : (rhs === 0 ? NaN : Number(value) / rhs); } return value; };
  const readExpression = () => { let value = readTerm(); while (peek() === "+" || peek() === "-") { const op = take(); const rhs = Number(readTerm()); value = op === "+" ? Number(value) + rhs : Number(value) - rhs; } return value; };
  const result = Number(readExpression());
  if (at !== tokens.length || !Number.isFinite(result)) throw new Error("Formula result is not a finite number");
  return result;
}

function tradeBookDisplayCell(kind, row, column) {
  const raw = tradeBookGetRawCell(kind, row, column);
  if (!raw.trim().startsWith("=")) return raw;
  try {
    const value = tradeBookCellNumber(kind, row, column, new Set());
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(8)));
  } catch (_) { return "#ERROR"; }
}

function syncTradeBookFormulaBar(kind = tradeBookSheetContext) {
  const input = $("tbSheetFormulaInput"), name = $("tbSheetNameBox"), info = $("tbSheetSelectionInfo");
  if (!input || !name || !info) return;
  const report = kind === "report";
  const range = report ? selectedReportRange : selectedBrokerRange;
  const bounds = sheetRangeBounds(range);
  const selected = report ? selectedReportCell : selectedBrokerCell;
  if (!bounds) {
    name.value = selected ? tradeBookCellAddress(...selected.split(":").map(Number)) : "A1";
    info.textContent = "1R × 1C";
    input.value = selected ? tradeBookGetRawCell(kind, ...selected.split(":").map(Number)) : "";
    return;
  }
  const rows = bounds.r2 - bounds.r1 + 1, columns = bounds.c2 - bounds.c1 + 1;
  const startAddress = tradeBookCellAddress(bounds.r1, bounds.c1);
  const endAddress = tradeBookCellAddress(bounds.r2, bounds.c2);
  name.value = rows === 1 && columns === 1 ? startAddress : startAddress + ":" + endAddress;
  info.textContent = rows + "R × " + columns + "C";
  input.value = tradeBookGetRawCell(kind, bounds.r1, bounds.c1);
  input.dataset.dirty = "0";
}

function commitTradeBookFormulaBar() {
  const input = $("tbSheetFormulaInput");
  if (!input) return;
  const kind = tradeBookSheetContext;
  const range = kind === "report" ? selectedReportRange : selectedBrokerRange;
  const bounds = sheetRangeBounds(range);
  if (!bounds) return;
  const row = bounds.r1, column = bounds.c1, value = input.value;
  clearTimeout(tradeBookSheetCellSaveTimer);
  if (kind === "report") {
    pushReportHistory(currentReportPeriod);
    saveReportCell(row, column, value);
    clearTimeout(tradeBookSheetCellSaveTimer);
    tradeBookSheetCellSaveTimer = null;
    saveReportToDatabase().then(() => renderReportTable()).catch(error => showToast("Cell save failed: " + error.message));
  } else {
    pushBrokerHistory();
    while (brokerData.rows.length <= row) brokerData.rows.push(Array(brokerData.headings.length).fill(""));
    while (brokerData.rows[row].length < brokerData.headings.length) brokerData.rows[row].push("");
    brokerData.rows[row][column] = value;
    saveBrokerData();
    renderBrokerSheet();
  }
  const status = $(kind === "report" ? "reportOpenCalcStatus" : "brokerOpenCalcStatus");
  if (status) status.textContent = "Saved on this device";
}

function syncTradeBookToolbarFromSelection(kind = tradeBookSheetContext) {
  const report = kind === "report";
  const style = report ? getReportToolbarStyleSnapshot() : getBrokerToolbarStyleSnapshot();
  if (!style) return;
  const size = $("tbOcBrokerFontSize"), family = $("tbOcBrokerFontFamily");
  if (size) size.value = String(style.fontSize || 14);
  if (family) family.value = style.fontFamily || "Arial";
  const textColor = $("tbOcBrokerTextColor"), cellColor = $("tbOcBrokerCellColor");
  if (textColor && /^#[0-9a-f]{6}$/i.test(style.color || "")) textColor.value = style.color;
  if (cellColor && /^#[0-9a-f]{6}$/i.test(style.background || "")) cellColor.value = style.background;
  const textSwatch = $("tbOcBrokerTextColorSwatch"), fillSwatch = $("tbOcBrokerCellColorSwatch");
  if (textSwatch) textSwatch.style.background = style.color || "#edf3fc";
  if (fillSwatch) fillSwatch.style.background = style.background || "#111c2e";
  $("tbOcBrokerTextColorBtn")?.style.setProperty("--tb-active-text-color", style.color || "#edf3fc");
  $("tbOcBrokerBoldBtn")?.classList.toggle("active", !!style.bold);
  $("tbOcBrokerItalicBtn")?.classList.toggle("active", !!style.italic);
  $("tbOcBrokerWrapBtn")?.classList.toggle("active", style.wrap !== false);
  document.querySelectorAll("[data-tb-oc-broker-halign]").forEach(button => button.classList.toggle("active", button.dataset.tbOcBrokerHalign === (style.align || "left")));
  document.querySelectorAll("[data-tb-oc-broker-valign]").forEach(button => button.classList.toggle("active", button.dataset.tbOcBrokerValign === (style.vertical || "middle")));
}

function getBrokerToolbarStyleSnapshot() {
  const style = cloneSpreadsheetStyle(brokerData.defaultStyle);
  if (selectedBrokerCell) {
    const [row,column] = selectedBrokerCell.split(":").map(Number);
    return cloneSpreadsheetStyle({...style, ...(brokerData.columnStyles[column] || {}), ...(brokerData.cells[row + ":" + column] || {})});
  }
  if (selectedBrokerColumn !== null) return cloneSpreadsheetStyle({...style, ...(brokerData.columnStyles[selectedBrokerColumn] || {})});
  return style;
}

function getReportToolbarStyleSnapshot() {
  const config = getReportConfig();
  const style = cloneSpreadsheetStyle(config.defaultStyle);
  if (selectedReportCell) {
    const [row,column] = selectedReportCell.split(":").map(Number);
    return cloneSpreadsheetStyle({...style, ...(config.columnStyles[column] || {}), ...(config.cells[row + ":" + column] || {})});
  }
  if (selectedReportColumn !== null) return cloneSpreadsheetStyle({...style, ...(config.columnStyles[selectedReportColumn] || {})});
  return style;
}

function syncTradeBookHistoryButtons() {
  const report = tradeBookSheetContext === "report";
  const stack = report ? (reportHistory[currentReportPeriod] || {undo:[],redo:[]}) : brokerHistory;
  const undo = $("tbOcBrokerUndoBtn"), redo = $("tbOcBrokerRedoBtn");
  if (undo) undo.disabled = !(stack.undo && stack.undo.length);
  if (redo) redo.disabled = !(stack.redo && stack.redo.length);
}

const TRADEBOOK_TEXT_COLOR_PRESETS = [
  ["#FFFFFF", "#BDBDBD", "#757575", "#424242", "#000000"],
  ["#F44336", "#FF9800", "#FFEB3B", "#8BC34A", "#4CAF50"],
  ["#2196F3", "#00BCD4", "#651FFF", "#9C27B0", "#E91E63"]
];
const TRADEBOOK_CELL_COLOR_PRESETS = [
  ["#FFFFFF", "#FFF3E0", "#FFF9C4", "#E8F5E9", "#B9F6CA"],
  ["#E1F5FE", "#BBDEFB", "#E1BEE7", "#F8BBD0", "#FFCDD2"],
  ["#FFC107", "#FF9800", "#00C853", "#03A9F4", "#2962FF"]
];

function tradeBookPaletteInput(kind) {
  return $(kind === "background" ? "tbOcBrokerCellColor" : "tbOcBrokerTextColor");
}

function closeTradeBookColorPalette() {
  const palette = $("tbOcBrokerColorPalette");
  if (palette) {
    palette.hidden = true;
    palette.style.removeProperty("top");
    palette.style.removeProperty("left");
    palette.style.removeProperty("right");
  }
  document.body.classList.remove("tradebook-palette-open");
  $("tbOcBrokerTextColorBtn")?.setAttribute("aria-expanded", "false");
  $("tbOcBrokerCellColorBtn")?.setAttribute("aria-expanded", "false");
}

function positionTradeBookColorPalette(kind, button) {
  const palette = $("tbOcBrokerColorPalette");
  if (!palette || palette.hidden || !button) return;
  const viewport = window.visualViewport;
  const minX = Math.max(8, viewport?.offsetLeft || 0) + 0;
  const minY = Math.max(8, viewport?.offsetTop || 0) + 0;
  const maxX = (viewport ? viewport.offsetLeft + viewport.width : window.innerWidth) - 8;
  const maxY = (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - 8;
  const anchor = button.getBoundingClientRect();
  const box = palette.getBoundingClientRect();
  const width = Math.min(box.width || 340, maxX - minX);
  const leftWanted = kind === "background" ? anchor.right - width : anchor.left;
  const left = Math.max(minX, Math.min(leftWanted, maxX - width));
  const height = Math.min(box.height, maxY - minY);
  let top = anchor.top - height - 8;
  if (top < minY) top = Math.min(maxY - height, anchor.bottom + 8);
  top = Math.max(minY, Math.min(top, maxY - height));
  palette.style.left = `${Math.round(left)}px`;
  palette.style.right = "auto";
  palette.style.top = `${Math.round(top)}px`;
}

function applyTradeBookPaletteColor(kind, value, close = true) {
  const color = String(value || "").trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(color)) {
    showToast("Enter a valid 6-digit hex color.");
    return false;
  }
  const input = tradeBookPaletteInput(kind);
  if (!input) return false;
  input.value = color.toLowerCase();
  const property = kind === "background" ? "background" : "color";
  const swatch = $(kind === "background" ? "tbOcBrokerCellColorSwatch" : "tbOcBrokerTextColorSwatch");
  if (swatch) swatch.style.background = color;
  if ($("tbOcBrokerColorHex")) {
    $("tbOcBrokerColorHex").value = color;
    $("tbOcBrokerColorHex").dataset.appliedValue = color;
  }
  $("tbOcBrokerColorPreview")?.style.setProperty("background-color", color);
  if (tradeBookSheetContext === "report") applyReportFormatting(property, color.toLowerCase());
  else applyBrokerFormatting(property, color.toLowerCase());
  if (close) closeTradeBookColorPalette();
  return true;
}

function openTradeBookColorPalette(kind) {
  const palette = $("tbOcBrokerColorPalette");
  const grid = $("tbOcBrokerPaletteGrid");
  const button = $(kind === "background" ? "tbOcBrokerCellColorBtn" : "tbOcBrokerTextColorBtn");
  if (!palette || !grid || !button) return;
  const alreadyOpen = !palette.hidden && palette.dataset.kind === kind;
  closeTradeBookColorPalette();
  if (alreadyOpen) return;
  palette.dataset.kind = kind;
  $("tbOcBrokerPaletteTitle").textContent = kind === "background" ? "Cell Background" : "Text Color";
  const active = String(tradeBookPaletteInput(kind)?.value || (kind === "background" ? SPREADSHEET_DEFAULT_STYLE.background : SPREADSHEET_DEFAULT_STYLE.color)).toUpperCase();
  const presets = kind === "background" ? TRADEBOOK_CELL_COLOR_PRESETS : TRADEBOOK_TEXT_COLOR_PRESETS;
  grid.replaceChildren();
  presets.flat().forEach(color => {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = "tb-color-preset" + (color === active ? " active" : "");
    swatch.style.backgroundColor = color;
    swatch.title = color;
    swatch.setAttribute("aria-label", color);
    swatch.addEventListener("click", () => applyTradeBookPaletteColor(kind, color));
    grid.appendChild(swatch);
  });
  const hex = $("tbOcBrokerColorHex");
  if (hex) { hex.value = active; hex.dataset.appliedValue = active; }
  $("tbOcBrokerColorPreview")?.style.setProperty("background-color", active);
  palette.hidden = false;
  palette.dataset.kind = kind;
  document.body.classList.add("tradebook-palette-open");
  button.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => positionTradeBookColorPalette(kind, button));
}

let tradeBookKeyboardDockListenersBound = false;
let tradeBookIdleVisualViewportHeight = Math.max(
  Number(window.visualViewport?.height || 0),
  Number(window.innerHeight || 0)
);
let tradeBookIdleLayoutViewportHeight = Number(window.innerHeight || 0);
let tradeBookKeyboardDockSessionActive = false;
let tradeBookKeyboardWasDetected = false;

function updateTradeBookToolboxButtonState() {
  const button = $("tbOcBrokerToolboxBtn");
  if (!button) return;
  // The Toolbox button is the only control that decides visibility.
  // Keyboard state changes the dock position, never its open/closed state.
  const manuallyOpen = document.body.classList.contains("tradebook-toolbox-open");
  button.setAttribute("aria-pressed", String(manuallyOpen));
}

// Start the dock at the moment a spreadsheet cell enters edit mode. This avoids
// relying on a resize event arriving before the mobile keyboard animation starts.
function beginTradeBookKeyboardDockSession() {
  const viewport = window.visualViewport;
  const visualHeight = Number(viewport?.height || window.innerHeight || 0);
  const layoutHeight = Number(window.innerHeight || visualHeight);
  tradeBookIdleVisualViewportHeight = visualHeight;
  tradeBookIdleLayoutViewportHeight = layoutHeight;
  tradeBookKeyboardDockSessionActive = true;
  tradeBookKeyboardWasDetected = false;
  // Clear only the legacy dismiss flag. Preserve an explicit Toolbox choice;
  // entering edit mode or opening the keyboard must not open it automatically.
  document.body.classList.remove("tradebook-toolbox-dismissed");
  document.body.classList.add("tradebook-keyboard-visible");
  updateTradeBookToolboxButtonState();
}

function syncTradeBookKeyboardDockPosition() {
  const bundle = $("tbOcBrokerToolbarBundle");
  const body = document.body;
  const editing = body.classList.contains("tradebook-cell-edit-active");
  if (!bundle) return;

  const viewport = window.visualViewport;
  const visualHeight = Number(viewport?.height || window.innerHeight || 0);
  const layoutHeight = Number(window.innerHeight || visualHeight);
  const virtualKeyboardHeight = Number(
    navigator.virtualKeyboard?.boundingRect?.height || 0
  );

  if (!editing) {
    body.classList.remove("tradebook-keyboard-visible", "tradebook-toolbox-dismissed");
    bundle.style.removeProperty("bottom");
    tradeBookKeyboardDockSessionActive = false;
    tradeBookKeyboardWasDetected = false;
    tradeBookIdleVisualViewportHeight = visualHeight;
    tradeBookIdleLayoutViewportHeight = layoutHeight;
    updateTradeBookToolboxButtonState();
    return;
  }

  const visualShrink = Math.max(0, tradeBookIdleVisualViewportHeight - visualHeight);
  const layoutShrink = Math.max(0, tradeBookIdleLayoutViewportHeight - layoutHeight);
  const keyboardDetected = virtualKeyboardHeight > 90 || visualShrink > 110 || layoutShrink > 110;
  const wasDetected = tradeBookKeyboardWasDetected;

  if (keyboardDetected) {
    tradeBookKeyboardDockSessionActive = true;
    tradeBookKeyboardWasDetected = true;
    body.classList.add("tradebook-keyboard-visible");
  } else if (wasDetected) {
    // A previously visible IME has returned the viewport to its idle size.
    // This handles Android Back even when the cell input retains focus.
    tradeBookKeyboardWasDetected = false;
    tradeBookKeyboardDockSessionActive = false;
    // The keyboard is now closed. Keep the user's Toolbox choice so an
    // explicitly opened toolbar moves back to the sheet's bottom dock.
    body.classList.remove("tradebook-keyboard-visible", "tradebook-toolbox-dismissed");
  } else if (tradeBookKeyboardDockSessionActive) {
    // Keep the dock available while the keyboard is opening. A delayed IME
    // viewport event will confirm it; the first focus event must not hide it.
    body.classList.add("tradebook-keyboard-visible");
  }

  // If only the visual viewport shrinks, the layout viewport still extends
  // behind the keyboard, so raise the fixed dock by the measured IME height.
  if (virtualKeyboardHeight > 90 && visualShrink < 110 && layoutShrink < 110) {
    bundle.style.bottom = `calc(${Math.round(virtualKeyboardHeight)}px + env(safe-area-inset-bottom, 0px))`;
  } else if (visualShrink > layoutShrink + 80) {
    const dockOffset = Math.max(0, visualShrink - Number(viewport?.offsetTop || 0));
    bundle.style.bottom = `calc(${Math.round(dockOffset)}px + env(safe-area-inset-bottom, 0px))`;
  } else {
    // With resizes-content, bottom:0 is already above the keyboard.
    bundle.style.removeProperty("bottom");
  }
  updateTradeBookToolboxButtonState();
}

function bindTradeBookKeyboardDockViewport() {
  if (tradeBookKeyboardDockListenersBound) return;
  tradeBookKeyboardDockListenersBound = true;
  const update = () => requestAnimationFrame(() => {
    syncTradeBookKeyboardDockPosition();
    const palette = $("tbOcBrokerColorPalette");
    if (palette && !palette.hidden) {
      const kind = palette.dataset.kind || "color";
      const button = $(kind === "background" ? "tbOcBrokerCellColorBtn" : "tbOcBrokerTextColorBtn");
      positionTradeBookColorPalette(kind, button);
    }
  });
  window.visualViewport?.addEventListener("resize", update, { passive: true });
  window.visualViewport?.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update, { passive: true });
  window.addEventListener("orientationchange", update, { passive: true });
  // Chromium on Android exposes the keyboard geometry API in supported builds.
  // Use it as an extra signal; keep VisualViewport/window as fallbacks.
  navigator.virtualKeyboard?.addEventListener?.("geometrychange", update);
  document.addEventListener("focusin", event => {
    if (event.target?.matches?.(".report-cell-input.tradebook-cell-editing, .broker-cell-input.tradebook-cell-editing")) {
      if (document.body.classList.contains("tradebook-cell-edit-active")) {
        tradeBookKeyboardDockSessionActive = true;
        document.body.classList.add("tradebook-keyboard-visible");
        updateTradeBookToolboxButtonState();
      }
      update();
    }
  });
  document.addEventListener("focusout", () => window.setTimeout(update, 80));
  update();
}

function restoreTradeBookEditFocus(kind) {
  if (!document.body.classList.contains("tradebook-cell-edit-active")) return;
  const isReport = kind === "report";
  const selected = isReport ? selectedReportCell : selectedBrokerCell;
  if (!selected) return;
  const container = $(isReport ? "reportTableContainer" : "brokerTableContainer");
  const selector = isReport ? `[data-report-input="${selected}"]` : `[data-broker-input="${selected}"]`;
  const input = container?.querySelector(selector);
  if (!input) return;
  const [row, column] = selected.split(":").map(Number);
  const rawValue = tradeBookGetRawCell(kind, row, column);
  input.dataset.tradeBookOriginalValue = rawValue;
  input.value = rawValue;
  input.readOnly = false;
  input.classList.add("tradebook-cell-editing");
  requestAnimationFrame(() => {
    if (!input.isConnected || !document.body.classList.contains("tradebook-cell-edit-active")) return;
    try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
    syncTradeBookKeyboardDockPosition();
  });
}

function toggleTradeBookSheetFullscreen() {
  const target = $(tradeBookSheetContext === "report" ? "reportsSection" : "brokerWorkspace");
  if (!target) return;
  if (document.fullscreenElement === target) {
    document.exitFullscreen?.().catch?.(() => {});
    return;
  }
  if (target.requestFullscreen) {
    target.requestFullscreen().catch(() => target.classList.toggle("tradebook-sheet-fullscreen"));
  } else {
    target.classList.toggle("tradebook-sheet-fullscreen");
  }
}

function setupTradeBookNativeSheetToolbar() {
  const bundle = $("tbOcBrokerToolbarBundle");
  if (!bundle || bundle.dataset.nativeWired === "1") return;
  bundle.dataset.nativeWired = "1";
  bindTradeBookKeyboardDockViewport();
  const byId = id => $(id);
  const wrapTask = task => Promise.resolve().then(task).catch(error => showToast(error?.message || "Spreadsheet action failed."));
  const apply = (property, value) => tradeBookSheetContext === "report" ? applyReportFormatting(property, value) : applyBrokerFormatting(property, value);
  const toggle = property => tradeBookSheetContext === "report" ? toggleReportFormatting(property) : toggleBrokerFormatting(property);
  const colorPicker = id => {
    const input = byId(id);
    if (!input) return;
    try { if (typeof input.showPicker === "function") input.showPicker(); else input.click(); } catch (_) { input.click(); }
  };
  byId("tbOcBrokerTextColorBtn")?.addEventListener("click", () => openTradeBookColorPalette("color"));
  byId("tbOcBrokerCellColorBtn")?.addEventListener("click", () => openTradeBookColorPalette("background"));
  byId("tbOcBrokerPaletteClose")?.addEventListener("click", closeTradeBookColorPalette);
  bundle.addEventListener("click", event => {
    const control = event.target.closest("button");
    if (!control || control.id === "tbOcBrokerCustomColorBtn" || control.id === "tbOcBrokerDeleteRowBtn") return;
    if (event.target.closest("input,select,textarea")) return;
    requestAnimationFrame(() => {
      if (!document.body.classList.contains("tradebook-cell-edit-active")) return;
      const editor = document.querySelector(".tradebook-cell-editing");
      if (!editor || editor.readOnly || editor === document.activeElement) return;
      try { editor.focus({ preventScroll: true }); } catch (_) { editor.focus(); }
      syncTradeBookKeyboardDockPosition();
    });
  });
  byId("tbOcBrokerCustomColorBtn")?.addEventListener("click", () => colorPicker($("tbOcBrokerColorPalette")?.dataset.kind === "background" ? "tbOcBrokerCellColor" : "tbOcBrokerTextColor"));
  byId("tbOcBrokerColorHex")?.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyTradeBookPaletteColor($("tbOcBrokerColorPalette")?.dataset.kind || "color", event.target.value);
    }
  });
  byId("tbOcBrokerColorHex")?.addEventListener("change", event => {
    const kind = $("tbOcBrokerColorPalette")?.dataset.kind || "color";
    const color = String(event.target.value || "").trim().toUpperCase();
    if (color === event.target.dataset.appliedValue) return;
    if (/^#[0-9A-F]{6}$/.test(color)) applyTradeBookPaletteColor(kind, color);
  });
  byId("tbOcBrokerPaletteReset")?.addEventListener("click", () => {
    const kind = $("tbOcBrokerColorPalette")?.dataset.kind || "color";
    const property = kind === "background" ? "background" : "color";
    applyTradeBookPaletteColor(kind, SPREADSHEET_DEFAULT_STYLE[property]);
  });
  byId("tbOcBrokerFullscreenBtn")?.addEventListener("click", toggleTradeBookSheetFullscreen);
  byId("tbOcBrokerTextColor")?.addEventListener("change", event => { apply("color", event.target.value); closeTradeBookColorPalette(); });
  byId("tbOcBrokerCellColor")?.addEventListener("change", event => { apply("background", event.target.value); closeTradeBookColorPalette(); });
  byId("tbOcBrokerFontSize")?.addEventListener("change", event => apply("fontSize", Number(event.target.value)));
  byId("tbOcBrokerFontFamily")?.addEventListener("change", event => apply("fontFamily", event.target.value));
  byId("tbOcBrokerBoldBtn")?.addEventListener("click", () => toggle("bold"));
  byId("tbOcBrokerItalicBtn")?.addEventListener("click", () => toggle("italic"));
  byId("tbOcBrokerWrapBtn")?.addEventListener("click", () => toggle("wrap"));
  bundle.querySelectorAll("[data-tb-oc-broker-halign]").forEach(button => button.addEventListener("click", () => apply("align", button.dataset.tbOcBrokerHalign)));
  bundle.querySelectorAll("[data-tb-oc-broker-valign]").forEach(button => button.addEventListener("click", () => apply("vertical", button.dataset.tbOcBrokerValign)));
  byId("tbOcBrokerSaveBtn")?.addEventListener("click", () => wrapTask(() => { if (tradeBookSheetContext === "report") return saveAllReportData(); saveBrokerData(); const status = $("brokerOpenCalcStatus"); if (status) status.textContent = "Saved on this device"; showToast("Broker sheet saved."); }));
  byId("tbOcBrokerUndoBtn")?.addEventListener("click", () => tradeBookSheetContext === "report" ? undoReport() : undoBroker());
  byId("tbOcBrokerRedoBtn")?.addEventListener("click", () => tradeBookSheetContext === "report" ? redoReport() : redoBroker());
  byId("tbOcBrokerInsertRowBtn")?.addEventListener("click", () => wrapTask(() => tradeBookSheetContext === "report" ? insertReportRowBelowSelected() : insertBrokerRowBelowSelected()));
  byId("tbOcBrokerInsertColumnBtn")?.addEventListener("click", () => wrapTask(() => tradeBookSheetContext === "report" ? insertReportColumnRightOfSelected() : insertBrokerColumnRightOfSelected()));
  byId("tbOcBrokerMergeBtn")?.addEventListener("click", () => mergeRangeIntoModel(tradeBookSheetContext === "report" ? "report" : "broker"));
  byId("tbOcBrokerAddRowBtn")?.addEventListener("click", () => wrapTask(() => tradeBookSheetContext === "report" ? addReportRow() : addBrokerRow()));
  byId("tbOcBrokerDeleteRowBtn")?.addEventListener("click", event => {
    // Keep the confirmation call in this exact user click handler. Do not defer
    // it with Promise.resolve(), requestAnimationFrame(), or an async wrapper;
    // mobile browsers can suppress native confirmation prompts after deferral.
    event.preventDefault();
    event.stopPropagation();
    closeTradeBookColorPalette();
    const kind = getActiveTradeBookSheetKind();
    const rowIndex = getSelectedTradeBookRowIndex(kind);
    if (rowIndex === null) {
      showToast("Select a cell or row first. A whole-column selection cannot be deleted as a row.");
      return;
    }
    const visibleRowCount = kind === "report"
      ? (Number.isInteger(getReportConfig(currentReportPeriod).sheetRowCount)
          ? getReportConfig(currentReportPeriod).sheetRowCount
          : Math.max(30, getReportRows(currentReportPeriod).length + 10))
      : (Number.isInteger(brokerData?.sheetRowCount)
          ? brokerData.sheetRowCount
          : Math.max(30, (Array.isArray(brokerData?.rows) ? brokerData.rows.length : 0) + 10));
    if (rowIndex < 0 || rowIndex >= visibleRowCount) {
      showToast("Select a visible sheet row first.");
      return;
    }
    const message = kind === "report"
      ? `Delete ${currentReportPeriod} report row ${rowIndex + 1}? The rows below it will move up.`
      : `Delete Broker row ${rowIndex + 1}? The rows below it will move up.`;
    let confirmed = false;
    try { confirmed = window.confirm(message); }
    catch (error) { showToast("Could not open delete confirmation: " + (error?.message || error)); return; }
    if (!confirmed) return;

    const deletion = kind === "report"
      ? deleteReportRow(rowIndex, {confirmed:true})
      : deleteBrokerRow(rowIndex, {confirmed:true});
    if (deletion && typeof deletion.catch === "function") {
      deletion.catch(error => showToast("Row delete failed: " + (error?.message || error)));
    }
  });
  byId("tbOcBrokerAddColumnBtn")?.addEventListener("click", () => wrapTask(() => tradeBookSheetContext === "report" ? addReportColumn() : addBrokerColumn()));
  byId("tbOcBrokerDeleteColumnBtn")?.addEventListener("click", () => wrapTask(() => tradeBookSheetContext === "report" ? deleteReportColumn() : deleteBrokerColumn()));
  byId("tbOcBrokerExportBtn")?.addEventListener("click", event => {
    event.stopPropagation();
    byId("tbOcBrokerExportMenu")?.classList.toggle("hidden");
  });
  bundle.querySelectorAll("[data-tb-oc-broker-export]").forEach(item => item.addEventListener("click", () => {
    byId("tbOcBrokerExportMenu")?.classList.add("hidden");
    const kind = tradeBookSheetContext;
    const format = item.dataset.tbOcBrokerExport;
    if (format === "csv") kind === "report" ? exportCurrentReportCSV() : exportBrokerCSV();
    else if (format === "pdf") kind === "report" ? exportCurrentReportPDF() : exportBrokerPDF();
    else if (format === "xlsx") exportTradeBookSheetXlsx(kind);
  }));
  const toolboxButton = byId("tbOcBrokerToolboxBtn");
  // Do not let the Toolbox control steal focus from the active spreadsheet cell.
  // Otherwise the cell's blur handler closes editing before the button can toggle.
  toolboxButton?.addEventListener("pointerdown", event => {
    event.preventDefault();
  });
  toolboxButton?.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    const body = document.body;
    if (body.classList.contains("tradebook-palette-open")) closeTradeBookColorPalette();

    // One predictable toggle in every state: ON shows the toolbar, OFF hides it.
    // CSS/viewport handling places it above the keyboard when present, or at
    // the bottom of the sheet when the keyboard is closed.
    body.classList.remove("tradebook-toolbox-dismissed");
    body.classList.toggle("tradebook-toolbox-open");
    updateTradeBookToolboxButtonState();
  });
  document.addEventListener("click", event => {
    if (!event.target.closest("#tbOcBrokerSheetActions .export-menu-wrap, #tbOcBrokerControlsHost .tb-sheet-export-wrap")) byId("tbOcBrokerExportMenu")?.classList.add("hidden");
    if (!event.target.closest("#tbOcBrokerToolbarBundle")) closeTradeBookColorPalette();
  });
  const formula = byId("tbSheetFormulaInput");
  formula?.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); formula.dataset.dirty = "0"; commitTradeBookFormulaBar(); }
  });
  formula?.addEventListener("blur", () => {
    if (formula.dataset.dirty === "1") { formula.dataset.dirty = "0"; commitTradeBookFormulaBar(); }
  });
  formula?.addEventListener("input", () => { formula.dataset.dirty = "1"; });
  bundle.querySelectorAll("button,input,select").forEach(control => { control.disabled = false; });
  syncTradeBookHistoryButtons();
}

function exportTradeBookSheetXlsx(kind) {
  const report = kind === "report";
  const headings = report ? getReportConfig().headings.slice() : brokerData.headings.slice();
  const rows = report ? getReportRows().map(row => row.slice()) : brokerData.rows.map(row => row.slice());
  const sheetName = report ? "Reports" : "Broker";
  const xml = value => String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
  const colName = tradeBookColumnName;
  const sheetRows = [headings, ...rows];
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${sheetRows.map((row,ri) => `<row r="${ri+1}">${row.map((value,ci) => { const ref=colName(ci)+String(ri+1); const text=String(value ?? ""); if (/^=/.test(text)) return `<c r="${ref}"><f>${xml(text.slice(1))}</f></c>`; if (!text) return ""; return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`; }).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheetXml
  };
  const encoder = new TextEncoder();
  const crcTable = exportTradeBookSheetXlsx.crcTable || (exportTradeBookSheetXlsx.crcTable = (() => { const table = new Uint32Array(256); for (let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);table[n]=c>>>0;}return table; })());
  const crc32 = bytes => { let crc=0xffffffff; for (const byte of bytes) crc=crcTable[(crc^byte)&255]^(crc>>>8); return (crc^0xffffffff)>>>0; };
  const le16 = (n) => [n & 255, (n >>> 8) & 255];
  const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  const chunks = [], central = []; let offset = 0;
  Object.entries(files).forEach(([name, content]) => {
    const nameBytes = encoder.encode(name), data = encoder.encode(content), crc = crc32(data);
    const local = new Uint8Array([0x50,0x4b,0x03,0x04,...le16(20),...le16(0),...le16(0),...le16(0),...le16(0),...le32(crc),...le32(data.length),...le32(data.length),...le16(nameBytes.length),...le16(0),...nameBytes,...data]);
    chunks.push(local);
    const cd = new Uint8Array([0x50,0x4b,0x01,0x02,...le16(20),...le16(20),...le16(0),...le16(0),...le16(0),...le16(0),...le32(crc),...le32(data.length),...le32(data.length),...le16(nameBytes.length),...le16(0),...le16(0),...le16(0),...le16(0),...le32(0),...le32(offset),...nameBytes]);
    central.push(cd); offset += local.length;
  });
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array([0x50,0x4b,0x05,0x06,...le16(0),...le16(0),...le16(central.length),...le16(central.length),...le32(centralSize),...le32(offset),...le16(0)]);
  const blob = new Blob([...chunks, ...central, end], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = report ? `${currentMode}-${currentReportPeriod}-TradeBook.xlsx` : "TradeBook-Broker.xlsx";
  document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  showToast("Excel workbook exported.");
}

/* ==========================================
   BROKER TRANSACTION DETAILS - SHEETS STYLE
========================================== */

function defaultBrokerData(){
  return {headings:["Date","Amount Received","Amount Paid"],rows:[],widths:[108,108,108],rowHeights:{},cells:{},columnStyles:{},merges:[],defaultStyle:cloneSpreadsheetStyle()};
}
function loadBrokerData(){
  const saved=readJSON(BROKER_DATA_KEY,null);
  brokerData=saved && Array.isArray(saved.headings) ? saved : defaultBrokerData();
  // Migrate the previous Broker column order without losing existing values.
  if (brokerData.headings.length >= 3 && brokerData.headings[0] === "Date" && brokerData.headings[1] === "Amount Paid" && brokerData.headings[2] === "Amount Received") {
    brokerData.rows = (brokerData.rows || []).map(row => [row?.[0] ?? "", row?.[2] ?? "", row?.[1] ?? ""]);
    const oldWidths = Array.isArray(brokerData.widths) ? brokerData.widths : [];
    brokerData.widths = [oldWidths[0] || 120, oldWidths[2] || 170, oldWidths[1] || 150];
    const oldCells = brokerData.cells || {};
    const newCells = {};
    Object.entries(oldCells).forEach(([key, value]) => {
      const [row, col] = key.split(":").map(Number);
      if (col === 0) newCells[row + ":0"] = value;
      else if (col === 1) newCells[row + ":2"] = value;
      else if (col === 2) newCells[row + ":1"] = value;
    });
    brokerData.cells = newCells;
    const oldStyles = brokerData.columnStyles || {};
    brokerData.columnStyles = {0: oldStyles[0] || {}, 1: oldStyles[2] || {}, 2: oldStyles[1] || {}};
    saveBrokerData();
  }
  if(brokerData.headings.length===0) brokerData.headings=["Date","Amount Received","Amount Paid"];
  brokerData.widths=Array.isArray(brokerData.widths)?brokerData.widths:[];
  brokerData.headings.forEach((_,i)=>{ if(!brokerData.widths[i]) brokerData.widths[i]=108; });
  if (brokerData.compactWidthsVersion !== 2) {
    brokerData.widths = brokerData.headings.map((_,i) => {
      const width = Number(brokerData.widths[i]) || 120;
      return width === 120 ? 108 : width;
    });
    brokerData.compactWidthsVersion = 2;
  }
  brokerData.rowHeights=brokerData.rowHeights||{};
  // Normalize legacy oversized broker rows so the editable cell itself is the
  // compact row, without blank space above/below it.
  if (brokerData.compactRowHeightsVersion !== 2) {
    Object.keys(brokerData.rowHeights).forEach(key => {
      const h = Number(brokerData.rowHeights[key]);
      if (!Number.isFinite(h) || h > 60 || h < 32) brokerData.rowHeights[key] = 44;
    });
    brokerData.compactRowHeightsApplied = true;
    brokerData.compactRowHeightsVersion = 2;
  }
  brokerData.cells=brokerData.cells||{}; brokerData.columnStyles=brokerData.columnStyles||{}; brokerData.merges=Array.isArray(brokerData.merges)?brokerData.merges:[]; brokerData.defaultStyle=cloneSpreadsheetStyle(brokerData.defaultStyle || SPREADSHEET_DEFAULT_STYLE); syncThemeSpreadsheetDefaultColors(brokerData.defaultStyle);
}
function saveBrokerData(){ writeJSON(BROKER_DATA_KEY,brokerData); }
function brokerColumnName(index){let n=index+1,r="";while(n){let rem=(n-1)%26;r=String.fromCharCode(65+rem)+r;n=Math.floor((n-1)/26);}return r;}
function brokerStyle(style){
  return [style.color?`color:${style.color}`:"",style.background?`background:${style.background}`:"",style.fontSize?`font-size:${style.fontSize}px`:"",style.fontFamily?`font-family:${style.fontFamily}`:"",style.bold?"font-weight:bold":"",style.italic?"font-style:italic":"",style.align?`text-align:${style.align}`:"",style.vertical?`vertical-align:${style.vertical}`:"",style.wrap===false?"white-space:nowrap":"white-space:pre-wrap"].filter(Boolean).join(";");
}
function renderBrokerSheetCore(){
  if (currentSection === "brokerWorkspace") activateTradeBookSheetContext("broker");
  installSheetSelectionViewportListeners();
  const c=$("brokerTableContainer"); if(!c)return;
  const h=brokerData.headings; brokerData.merges=Array.isArray(brokerData.merges)?brokerData.merges:[];
  const header=h.map((heading,col)=>`<th data-broker-select-column="${col}" style="width:${Number(brokerData.widths[col])||120}px"><div class="sheet-col-letter">${brokerColumnName(col)}</div><div class="report-header-content"><input class="report-heading-input" data-broker-heading="${col}" value="${safeText(heading)}" aria-label="Column heading ${col+1}"></div><span class="report-resize-handle" data-broker-resize-column="${col}"></span></th>`).join("");
  if (!Number.isInteger(brokerData.sheetRowCount) || brokerData.sheetRowCount < 1) brokerData.sheetRowCount = Math.max(30, brokerData.rows.length + 10);
  brokerData.sheetRowCount = Math.max(brokerData.sheetRowCount, brokerData.rows.length);
  const visibleRows=brokerData.sheetRowCount;
  const body=Array.from({length:visibleRows},(_,r)=>{const row=brokerData.rows[r]||Array(h.length).fill("");const height=Number(brokerData.rowHeights[r])||40;const cells=[];for(let col=0;col<h.length;col++){const merge=findMergeAt(brokerData.merges,r,col);if(merge&&(r!==merge.r1||col!==merge.c1))continue;const key=r+":"+col;const merged={...brokerData.defaultStyle,...(brokerData.columnStyles[col]||{}),...(brokerData.cells[key]||{})};const css=brokerStyle(merged);const colspan=merge?merge.c2-merge.c1+1:1;const rowspan=merge?merge.r2-merge.r1+1:1;cells.push(`<td colspan="${colspan}" rowspan="${rowspan}" data-broker-cell="${key}" style="${css};height:${height}px"><textarea readonly class="report-cell-input broker-cell-input" data-broker-input="${key}" aria-label="${safeText(h[col])} row ${r+1}" style="${css}">${safeText(tradeBookDisplayCell("broker",r,col))}</textarea></td>`);}return `<tr data-broker-row="${r}" style="height:${height}px"><td class="report-row-number"><span>${r+1}</span><span class="report-row-resize" data-broker-resize-row="${r}"></span></td>${cells.join("")}</tr>`}).join("");
  c.innerHTML=`<table class="report-table broker-sheet"><thead><tr><th class="report-row-number sheet-corner">#</th>${header}</tr></thead><tbody>${body}</tbody></table>`;
  attachBrokerEvents(); updateMergeButtonState("broker");
  if(selectedBrokerRange) updateBrokerRangeSelection(selectedBrokerRange,false);
  requestAnimationFrame(() => { renderSheetSelectionHandles("broker"); restoreTradeBookEditFocus("broker"); });
}
function renderBrokerSheet(){
  const container = $("brokerTableContainer");
  if (!container) return;
  try {
    renderBrokerSheetCore();
    if (!container.querySelector(".broker-sheet")) throw new Error("The Broker sheet table was not created.");
    container.dataset.tradebookSheetBuild = "native-v2";
    const status = $("brokerOpenCalcStatus");
    if (status && !/Saved|Saving|Failed/.test(status.textContent || "")) status.textContent = "TradeBook Native Sheet v2";
  } catch (error) {
    console.error("TradeBook Broker Sheet render failed:", error);
    container.innerHTML = `<div class="sheet-render-error" role="alert"><strong>TradeBook Sheet could not be displayed.</strong><span>${safeText(error?.message || "Unknown rendering error")}</span><small>Refresh the page after confirming the latest TradeBook files are deployed.</small></div>`;
    const status = $("brokerOpenCalcStatus");
    if (status) status.textContent = "Sheet failed to load";
  }
}

function brokerSelectedCells(){
  const b = sheetRangeBounds(selectedBrokerRange);
  if(b){
    const cells = [];
    for(let row=b.r1; row<=b.r2; row++){
      for(let column=b.c1; column<=b.c2; column++){
        cells.push({row,column});
      }
    }
    return cells;
  }
  if(!selectedBrokerCell) return [];
  const [r,c]=selectedBrokerCell.split(":").map(Number);
  return [{row:r,column:c}];
}
function getBrokerInheritanceStyle() {
  if (selectedBrokerCell) {
    const [row,column] = selectedBrokerCell.split(":").map(Number);
    return cloneSpreadsheetStyle({
      ...(brokerData.columnStyles[column] || {}),
      ...(brokerData.cells[row + ":" + column] || {})
    });
  }
  if (selectedBrokerColumn !== null) {
    return cloneSpreadsheetStyle(brokerData.columnStyles[selectedBrokerColumn] || brokerData.defaultStyle);
  }
  return cloneSpreadsheetStyle(brokerData.defaultStyle);
}
function applyBrokerFormatting(type,value){
  pushBrokerHistory();
  const cells=brokerSelectedCells();
  if(cells.length){cells.forEach(({row,column})=>{const key=row+":"+column;brokerData.cells[key]=brokerData.cells[key]||{};brokerData.cells[key][type]=value;});}
  else if(selectedBrokerColumn!==null){brokerData.columnStyles[selectedBrokerColumn]=brokerData.columnStyles[selectedBrokerColumn]||{};brokerData.columnStyles[selectedBrokerColumn][type]=value;}
  else {showToast("Select a cell or column first.");return;}
  saveBrokerData();renderBrokerSheet();syncBrokerToolbarToSelection();
}
function resetBrokerFormatting(){
  const cells=brokerSelectedCells();
  if(!cells.length && selectedBrokerColumn===null){showToast("Select a cell or column first.");return;}
  pushBrokerHistory();
  if(cells.length){
    cells.forEach(({row,column})=>{
      brokerData.cells[row+":"+column]=cloneSpreadsheetStyle();
    });
  }else if(selectedBrokerColumn!==null){
    delete brokerData.columnStyles[selectedBrokerColumn];
  }
  saveBrokerData();
  renderBrokerSheet();
  syncBrokerToolbarToSelection();
  showToast("Formatting reset to default.");
}

function toggleBrokerFormatting(type){
  pushBrokerHistory();
  brokerData.defaultStyle=cloneSpreadsheetStyle(brokerData.defaultStyle);
  const cells=brokerSelectedCells();
  let value;
  if(cells.length){
    const {row,column}=cells[0];
    const key=row+":"+column;
    const current=brokerData.cells[key]?.[type] ?? brokerData.columnStyles[column]?.[type] ?? SPREADSHEET_DEFAULT_STYLE[type];
    value=!current;
    cells.forEach(({row,column})=>{const k=row+":"+column;brokerData.cells[k]=brokerData.cells[k]||{};brokerData.cells[k][type]=value;});
  } else if(selectedBrokerColumn!==null){
    const st=brokerData.columnStyles[selectedBrokerColumn]||(brokerData.columnStyles[selectedBrokerColumn]={});
    value=!(st[type] ?? SPREADSHEET_DEFAULT_STYLE[type]);
    st[type]=value;
  } else {showToast("Select a cell or column first.");return;}
  saveBrokerData();renderBrokerSheet();
}
async function insertBrokerRowBelowSelected(){
  pushBrokerHistory();
  const rowsBefore=deepClone(brokerData.rows);
  const rowHeightsBefore=deepClone(brokerData.rowHeights||{});
  const cellsBefore=deepClone(brokerData.cells||{});
  const mergesBefore=deepClone(brokerData.merges||[]);
  const insertIndex=selectedBrokerCell
    ? Math.min(brokerData.rows.length,Number(String(selectedBrokerCell).split(":")[0])+1)
    : brokerData.rows.length;
  if(!Number.isInteger(insertIndex)||insertIndex<0) return;

  brokerData.rows.splice(insertIndex,0,Array(brokerData.headings.length).fill(""));
  const newCells={};
  Object.entries(brokerData.cells||{}).forEach(([key,value])=>{
    const [row,col]=key.split(":").map(Number);
    newCells[(row>=insertIndex?row+1:row)+":"+col]=value;
  });
  brokerData.cells=newCells;
  const newHeights={};
  Object.entries(brokerData.rowHeights||{}).forEach(([key,value])=>{
    const row=Number(key);
    newHeights[row>=insertIndex?row+1:row]=value;
  });
  newHeights[insertIndex]=44;
  brokerData.rowHeights=newHeights;
  remapReportMergesForRowInsert(brokerData,insertIndex);
  try{
    saveBrokerData();
    selectedBrokerCell=insertIndex+":0";
    selectedBrokerColumn=null;
    renderBrokerSheet();
    showToast("Row inserted below selected row.");
  }catch(error){
    brokerData.rows=rowsBefore;
    brokerData.rowHeights=rowHeightsBefore;
    brokerData.cells=cellsBefore;
    brokerData.merges=mergesBefore;
    renderBrokerSheet();
    showToast("Row insert failed: "+error.message);
  }
}

async function insertBrokerColumnRightOfSelected(){
  pushBrokerHistory();
  const before=deepClone(brokerData);
  const insertIndex=selectedBrokerColumn!==null
    ? Math.min(brokerData.headings.length,Number(selectedBrokerColumn)+1)
    : brokerData.headings.length;
  if(!Number.isInteger(insertIndex)||insertIndex<0) return;
  brokerData.headings.splice(insertIndex,0,"New Column");
  brokerData.widths.splice(insertIndex,0,120);
  const newStyles={};
  Object.entries(brokerData.columnStyles||{}).forEach(([key,value])=>{
    const col=Number(key);
    newStyles[col>=insertIndex?col+1:col]=value;
  });
  brokerData.columnStyles=newStyles;
  const newCells={};
  Object.entries(brokerData.cells||{}).forEach(([key,value])=>{
    const [row,col]=key.split(":").map(Number);
    newCells[row+":"+(col>=insertIndex?col+1:col)]=value;
  });
  brokerData.cells=newCells;
  brokerData.rows.forEach(row=>row.splice(insertIndex,0,""));
  remapReportMergesForColumnInsert(brokerData,insertIndex);
  try{
    saveBrokerData();
    selectedBrokerColumn=insertIndex;
    selectedBrokerCell=null;
    renderBrokerSheet();
    showToast("Column inserted to the right of selected column.");
  }catch(error){
    brokerData=before;
    renderBrokerSheet();
    showToast("Column insert failed: "+error.message);
  }
}

function addBrokerRow(){
  const before=deepClone(brokerData);
  pushBrokerHistory();
  brokerData.rows.push(Array(brokerData.headings.length).fill(""));
  brokerData.sheetRowCount = Math.max(Number(brokerData.sheetRowCount) || 30, brokerData.rows.length);
  try{saveBrokerData();renderBrokerSheet();}
  catch(error){brokerData=before;renderBrokerSheet();showToast("Row add failed: "+error.message);}
}
function deleteBrokerRow(rowIndex = null, options = {}) {
  const r = Number.isInteger(rowIndex) ? rowIndex : getSelectedTradeBookRowIndex("broker");
  if (r === null) { showToast("Select a cell or row first. A whole-column selection cannot be deleted as a row."); return false; }
  const visibleCount = Number.isInteger(brokerData?.sheetRowCount) ? brokerData.sheetRowCount : Math.max(30, (Array.isArray(brokerData?.rows) ? brokerData.rows.length : 0) + 10);
  if (!Number.isInteger(r) || r < 0 || r >= visibleCount) { showToast("Select a visible Broker row first."); return false; }
  const visibleRow = $("brokerTableContainer")?.querySelector(`[data-broker-row="${r}"]`);
  if (!visibleRow) { showToast("The selected Broker row is not visible in the sheet."); return false; }
  if (!options.confirmed) {
    let confirmed = false;
    try { confirmed = window.confirm(`Delete Broker row ${r + 1}? The rows below it will move up.`); }
    catch (error) { showToast("Could not open delete confirmation: " + (error?.message || error)); return false; }
    if (!confirmed) return false;
  }
  const before = deepClone(brokerData);
  try {
    pushBrokerHistory();
    const previousLength = brokerData.rows.length;
    const previousVisibleCount = Math.max(visibleCount, previousLength);
    if (r < brokerData.rows.length) deleteTradeBookRowFromModel(brokerData.rows, brokerData, r);
    else remapTradeBookRowMetadataAfterDelete(brokerData, r);
    brokerData.sheetRowCount = Math.max(1, previousVisibleCount - 1);
    if (brokerData.rows.length > brokerData.sheetRowCount) brokerData.sheetRowCount = brokerData.rows.length;
    if (brokerData.rows.length !== previousLength - (r < previousLength ? 1 : 0)) throw new Error("The selected Broker row was not removed correctly.");
    saveBrokerData();
    selectedBrokerCell = null; selectedBrokerRange = null; selectedBrokerColumn = null;
    renderBrokerSheet();
    showToast(`Broker row ${r + 1} deleted.`);
    return true;
  } catch (error) {
    brokerData = before; renderBrokerSheet();
    showToast("Row delete failed: " + (error?.message || error));
    return false;
  }
}
function addBrokerColumn(){
  const name=prompt("Enter new column heading:");
  if(name===null)return;
  if(!name.trim()){showToast("Column heading cannot be empty.");return;}
  const before=deepClone(brokerData);
  pushBrokerHistory();
  brokerData.headings.push(name.trim());
  brokerData.widths.push(108);
  brokerData.rows.forEach(row=>row.push(""));
  try{saveBrokerData();renderBrokerSheet();}
  catch(error){brokerData=before;renderBrokerSheet();showToast("Column add failed: "+error.message);}
}
function editBrokerColumn(){
  if(selectedBrokerColumn===null){showToast("Select a column heading first.");return;}
  const i=Number(selectedBrokerColumn);
  if(!Number.isInteger(i)||i<0||i>=brokerData.headings.length)return;
  const name=prompt("Edit column heading:",brokerData.headings[i]);
  if(name===null)return;
  if(!name.trim()){showToast("Column heading cannot be empty.");return;}
  const before=deepClone(brokerData);
  pushBrokerHistory();
  brokerData.headings[i]=name.trim();
  try{saveBrokerData();renderBrokerSheet();}
  catch(error){brokerData=before;renderBrokerSheet();showToast("Column edit failed: "+error.message);}
}
function deleteBrokerColumn(){
  if(selectedBrokerColumn===null){showToast("Select a column heading first.");return;}
  if(brokerData.headings.length<=1){showToast("At least one column must remain.");return;}
  const i=Number(selectedBrokerColumn);
  if(!Number.isInteger(i)||i<0||i>=brokerData.headings.length)return;
  if(!confirm(`Delete column '${brokerData.headings[i]}'?`))return;
  pushBrokerHistory();
  const before=deepClone(brokerData);
  brokerData.headings.splice(i,1);
  brokerData.widths.splice(i,1);
  brokerData.rows.forEach(row=>row.splice(i,1));
  const cells={};
  Object.entries(brokerData.cells||{}).forEach(([key,value])=>{
    const [row,col]=key.split(":").map(Number);
    if(col<i)cells[key]=value;
    else if(col>i)cells[row+":"+(col-1)]=value;
  });
  brokerData.cells=cells;
  const styles={};
  Object.entries(brokerData.columnStyles||{}).forEach(([key,value])=>{
    const col=Number(key);
    if(col<i)styles[col]=value;
    else if(col>i)styles[col-1]=value;
  });
  brokerData.columnStyles=styles;
  remapReportMergesForColumnDelete(brokerData,i);
  selectedBrokerColumn=null;
  selectedBrokerCell=null;
  selectedBrokerRange=null;
  try{saveBrokerData();renderBrokerSheet();}
  catch(error){brokerData=before;renderBrokerSheet();showToast("Column delete failed: "+error.message);}
}
function bindTradeBookCellEditing(input, kind) {
  if (!input || input.dataset.tradeBookEditBound === "1") return;
  input.dataset.tradeBookEditBound = "1";
  input.readOnly = true;
  const enterEdit = () => {
    if (!input.readOnly) return;
    if (kind === "report") pushReportHistory(currentReportPeriod);
    else pushBrokerHistory();
    const key = input.dataset[kind === "report" ? "reportInput" : "brokerInput"];
    const [row, column] = String(key || "0:0").split(":").map(Number);
    const rawValue = tradeBookGetRawCell(kind, row, column);
    input.dataset.tradeBookOriginalValue = rawValue;
    input.value = rawValue;
    input.readOnly = false;
    input.classList.add("tradebook-cell-editing");
    document.body.classList.add("tradebook-cell-edit-active");
    beginTradeBookKeyboardDockSession();
    try { input.focus({preventScroll:true}); } catch (_) { input.focus(); }
    const length = input.value.length;
    try { input.setSelectionRange(length, length); } catch (_) {}
    requestAnimationFrame(syncTradeBookKeyboardDockPosition);
    const status = $(kind === "report" ? "reportOpenCalcStatus" : "brokerOpenCalcStatus");
    if (status) status.textContent = "Editing cell…";
  };
  input.addEventListener("dblclick", event => { event.preventDefault(); enterEdit(); });
  let lastTap = 0;
  input.addEventListener("click", () => {
    if (!input.readOnly) {
      try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
      requestAnimationFrame(syncTradeBookKeyboardDockPosition);
      return;
    }
    const now = Date.now();
    if (now - lastTap <= 420) enterEdit();
    lastTap = now;
  });
  input.addEventListener("blur", () => {
    window.setTimeout(() => {
      const active = document.activeElement;
      const toolbar = $("tbOcBrokerToolbarBundle");
      const toolboxButton = $("tbOcBrokerToolboxBtn");
      if (toolbar && active && toolbar.contains(active)) return;
      if (toolboxButton && active === toolboxButton) return;
      const nextEditor = active?.closest?.(".report-cell-input.tradebook-cell-editing, .broker-cell-input.tradebook-cell-editing");
      if (nextEditor) return;
      document.body.classList.remove("tradebook-cell-edit-active", "tradebook-keyboard-visible", "tradebook-toolbox-open", "tradebook-toolbox-dismissed");
      tradeBookKeyboardDockSessionActive = false;
      tradeBookKeyboardWasDetected = false;
      syncTradeBookKeyboardDockPosition();
      if (!input.isConnected || input.readOnly) return;
      input.readOnly = true;
      input.classList.remove("tradebook-cell-editing");
      const key = input.dataset[kind === "report" ? "reportInput" : "brokerInput"];
      const [row, column] = String(key || "0:0").split(":").map(Number);
      input.value = tradeBookDisplayCell(kind, row, column);
      const status = $(kind === "report" ? "reportOpenCalcStatus" : "brokerOpenCalcStatus");
      if (status) status.textContent = "Saved on this device";
      closeTradeBookColorPalette();
    }, 120);
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape" && !input.readOnly) {
      event.preventDefault();
      const original = input.dataset.tradeBookOriginalValue ?? "";
      input.value = original;
      input.dispatchEvent(new Event("input", {bubbles:true}));
      input.blur();
    }
    if (event.key === "Enter" && !event.shiftKey && !input.readOnly) {
      event.preventDefault();
      input.blur();
    }
  });
}

function attachBrokerEvents(){
  document.querySelectorAll("[data-broker-input]").forEach(input=>{bindTradeBookCellEditing(input,"broker");input.addEventListener("focus",()=>{const [r,c]=input.dataset.brokerInput.split(":").map(Number);updateBrokerRangeSelection({start:{row:r,column:c},end:{row:r,column:c}},false);requestAnimationFrame(()=>renderSheetSelectionHandles("broker"));});input.addEventListener("input",()=>{const [r,c]=input.dataset.brokerInput.split(":").map(Number);while(brokerData.rows.length<=r)brokerData.rows.push(Array(brokerData.headings.length).fill(""));brokerData.sheetRowCount=Math.max(Number(brokerData.sheetRowCount)||30,r+1);brokerData.rows[r][c]=input.value;saveBrokerData();const status=$("brokerOpenCalcStatus");if(status)status.textContent="Saved on this device";syncTradeBookFormulaBar("broker");});input.addEventListener("paste",e=>{const t=e.clipboardData?.getData("text/plain")||"";if(!t.includes("\t")&&!t.includes("\n"))return;e.preventDefault();pushBrokerHistory();const [sr,sc]=input.dataset.brokerInput.split(":").map(Number);t.replace(/\r/g,"").split("\n").forEach((line,ro)=>line.split("\t").forEach((v,co)=>{const r=sr+ro,c=sc+co;while(brokerData.rows.length<=r)brokerData.rows.push(Array(brokerData.headings.length).fill(""));while(brokerData.headings.length<=c){const newCol=brokerData.headings.length;brokerData.headings.push("New Column");brokerData.widths.push(108);brokerData.columnStyles[newCol]=getBrokerInheritanceStyle();}while(brokerData.rows[r].length<=c)brokerData.rows[r].push("");brokerData.rows[r][c]=v;}));saveBrokerData();renderBrokerSheet();});});
  document.querySelectorAll("[data-broker-cell]").forEach(cell=>cell.addEventListener("click",e=>{if(e.target.closest("textarea,input,button"))return;const [row,col]=cell.dataset.brokerCell.split(":").map(Number);if(e.shiftKey&&selectedBrokerCell){const [sr,sc]=selectedBrokerCell.split(":").map(Number);updateBrokerRangeSelection({start:{row:sr,column:sc},end:{row:row,column:col}});}else updateBrokerRangeSelection({start:{row:row,column:col},end:{row:row,column:col}});requestAnimationFrame(()=>syncBrokerToolbarToSelection());}));
  document.querySelectorAll("[data-broker-row]").forEach(rowEl=>rowEl.querySelector(".report-row-number")?.addEventListener("click",()=>{const row=Number(rowEl.dataset.brokerRow);if(!Number.isFinite(row))return;updateBrokerRangeSelection({start:{row:row,column:0},end:{row:row,column:Math.max(0,brokerData.headings.length-1)}});showToast("Row selected.");}));
  document.querySelectorAll("[data-broker-select-column]").forEach(h=>h.addEventListener("click",e=>{
    const dragClick=sheetColumnDragClickState.broker;
    if(dragClick.header===h){dragClick.header=null;if(dragClick.timer)clearTimeout(dragClick.timer);dragClick.timer=null;e.preventDefault();e.stopImmediatePropagation();return;}
    if(e.target.closest("input,.report-resize-handle"))return;
    const col=Number(h.dataset.brokerSelectColumn);
    const maxRow=Math.max(0,brokerData.rows.length-1);
    updateBrokerRangeSelection({start:{row:0,column:col},end:{row:maxRow,column:col}});
    showToast("Column selected. Drag the ↔ handle at the header edge to resize.");
  }));
    document.querySelectorAll("[data-broker-heading]").forEach(i=>i.addEventListener("change",()=>{pushBrokerHistory();const c=Number(i.dataset.brokerHeading);brokerData.headings[c]=i.value.trim()||brokerData.headings[c];saveBrokerData();}));
  document.querySelectorAll("[data-broker-resize-column]").forEach(handle=>handle.addEventListener("pointerdown",e=>brokerResizeColumn(e,Number(handle.dataset.brokerResizeColumn))));
  document.querySelectorAll("[data-broker-resize-row]").forEach(handle=>handle.addEventListener("pointerdown",e=>brokerResizeRow(e,Number(handle.dataset.brokerResizeRow))));
}
function brokerResizeColumn(e,col){
  pushBrokerHistory();
  e.preventDefault();
  e.stopPropagation();
  const handle=e.currentTarget;
  try{handle.setPointerCapture?.(e.pointerId);}catch(_e){}
  const startX=e.clientX;
  const startW=Number(brokerData.widths[col])||150;
  let raf=0;
  const applyWidth=()=>{
    raf=0;
    const width=Math.max(60,startW+currentClientX-startX);
    brokerData.widths[col]=width;
    const table=document.querySelector("#brokerTableContainer table");
    if(table){
      table.querySelectorAll("tr").forEach(tr=>{
        const cell=tr.children[col+1];
        if(cell) cell.style.width=width+"px";
      });
    }
    handle.closest("th")?.style.setProperty("width",width+"px");
  };
  let currentClientX=startX;
  const move=ev=>{
    currentClientX=ev.clientX;
    if(!raf) raf=requestAnimationFrame(applyWidth);
  };
  const up=()=>{
    if(raf){cancelAnimationFrame(raf);raf=0;applyWidth();}
    document.removeEventListener("pointermove",move);
    document.removeEventListener("pointerup",up);
    document.removeEventListener("pointercancel",up);
    saveBrokerData();
  };
  document.addEventListener("pointermove",move,{passive:false});
  document.addEventListener("pointerup",up,{once:true});
  document.addEventListener("pointercancel",up,{once:true});
}
function brokerResizeRow(e,row){pushBrokerHistory();e.preventDefault();const startY=e.clientY,startH=Number(brokerData.rowHeights[row])||44;const move=ev=>{brokerData.rowHeights[row]=Math.max(24,startH+ev.clientY-startY);renderBrokerSheet();};const up=()=>{document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",up);saveBrokerData();};document.addEventListener("pointermove",move);document.addEventListener("pointerup",up);}
function setupBrokerToolbar(){
  $("brokerMergeBtn")?.addEventListener("click",()=>mergeRangeIntoModel("broker"));
  $("brokerUndoBtn")?.addEventListener("click", undoBroker);
  $("brokerRedoBtn")?.addEventListener("click", redoBroker);
  $("brokerAddRowBtn")?.addEventListener("click",addBrokerRow);
  $("brokerInsertRowBtn")?.addEventListener("click",insertBrokerRowBelowSelected);
  $("brokerInsertColumnBtn")?.addEventListener("click",insertBrokerColumnRightOfSelected);$("brokerDeleteRowBtn")?.addEventListener("click",deleteBrokerRow);$("brokerSaveBtn")?.addEventListener("click",()=>{saveBrokerData();if($("brokerMessage"))$("brokerMessage").textContent="Transaction details saved successfully.";});$("brokerAddColumnBtn")?.addEventListener("click",addBrokerColumn);$("brokerEditColumnBtn")?.addEventListener("click",editBrokerColumn);$("brokerDeleteColumnBtn")?.addEventListener("click",deleteBrokerColumn);
  $("brokerTextColor")?.addEventListener("input",e=>applyBrokerFormatting("color",e.target.value));$("brokerCellColor")?.addEventListener("input",e=>applyBrokerFormatting("background",e.target.value));$("brokerFontSize")?.addEventListener("change",e=>applyBrokerFormatting("fontSize",e.target.value));$("brokerFontFamily")?.addEventListener("change",e=>applyBrokerFormatting("fontFamily",e.target.value));document.querySelectorAll("[data-broker-halign]").forEach(button=>button.addEventListener("click",()=>{applyBrokerFormatting("align",button.dataset.brokerHalign);document.querySelectorAll("[data-broker-halign]").forEach(x=>x.classList.toggle("active",x===button));}));document.querySelectorAll("[data-broker-valign]").forEach(button=>button.addEventListener("click",()=>{applyBrokerFormatting("vertical",button.dataset.brokerValign);document.querySelectorAll("[data-broker-valign]").forEach(x=>x.classList.toggle("active",x===button));}));$("brokerBoldBtn")?.addEventListener("click",()=>toggleBrokerFormatting("bold"));$("brokerItalicBtn")?.addEventListener("click",()=>toggleBrokerFormatting("italic"));$("brokerWrapBtn")?.addEventListener("click",()=>toggleBrokerFormatting("wrap"));$("brokerResetFormatBtn")?.addEventListener("click",resetBrokerFormatting);
  setupExportMenu("brokerExportBtn", "brokerExportMenu", {
    "broker-csv": exportBrokerCSV,
    "broker-pdf": exportBrokerPDF
  });
}

/* ==========================================
   CSV EXPORT
========================================== */

function csvEscape(value) {
  return '"' + String(value ?? "").replace(/"/g,'""') + '"';
}

function downloadFile(filename,content,type) {
  const blob = new Blob([content],{type});
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}

function setupExportMenu(triggerId, menuId, actions) {
  const trigger = $(triggerId);
  const menu = $(menuId);
  if (!trigger || !menu) return;
  trigger.onclick = e => {
    e.stopPropagation();
    document.querySelectorAll(".export-menu:not(.hidden)").forEach(other => {
      if (other !== menu) other.classList.add("hidden");
    });
    menu.classList.toggle("hidden");
  };
  menu.querySelectorAll("[data-export-action]").forEach(item => {
    item.onclick = e => {
      e.stopPropagation();
      menu.classList.add("hidden");
      const action = actions[item.dataset.exportAction];
      if (typeof action === "function") action();
    };
  });
}
if (!window.__tradeLedgerExportMenuBound) {
  document.addEventListener("click", () => document.querySelectorAll(".export-menu").forEach(menu => menu.classList.add("hidden")));
  window.__tradeLedgerExportMenuBound = true;
}
function getJournalExportColumns() {
  const columns = getAllJournalFields().map(field => ({label:field.label,key:field.key,field}));
  columns.push({label:"Attachments",key:"attachments",field:{key:"attachments",label:"Attachments"}});
  return columns;
}
function getJournalExportRows() {
  const columns = getJournalExportColumns();
  return getVisibleTrades().map(trade => columns.map(column => column.key === "attachments" ? attachmentSummary(trade) : formatJournalValue(column.field,trade)));
}
function getJournalExportTitle() {
  const modeName = currentMode === "intraday" ? "Intraday Trading" : currentMode === "swing" ? "Swing Trading" : "Long Term Trading";
  return `${modeName} - Trade Journal`;
}
function exportJournalCSV() {
  const columns = getJournalExportColumns();
  const rows = getJournalExportRows();
  const output = [
    columns.map(column => csvEscape(column.label)).join(","),
    ...rows.map(row => columns.map((_, index) => csvEscape(row[index] ?? "")).join(","))
  ];
  const csv = "\uFEFF" + output.join("\r\n") + "\r\n";
  downloadFile(
    getJournalExportTitle().replace(/[^a-z0-9]+/gi,"-").toLowerCase() + ".csv",
    csv,
    "text/csv;charset=utf-8"
  );
  showToast("CSV exported. Columns are preserved for Excel/Google Sheets.");
}
function pdfSafeText(value) {
  return String(value ?? "")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildTablePDF(title, headings, rows) {
  // Landscape PDF with content-based column widths. If all columns cannot
  // fit legibly, columns are split across horizontal page groups.
  const pageW = 842, pageH = 595, margin = 26;
  const usableW = pageW - margin * 2;
  const usableH = pageH - margin * 2 - 42;
  const baseFont = 7.5;
  const headerFont = 8;
  const lineH = 10;
  const minColW = 62;
  const maxColW = 165;
  const allRows = [headings, ...rows];

  function textLen(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim().length;
  }

  function preferredWidth(col) {
    let maxLen = textLen(headings[col]);
    for (const row of rows) maxLen = Math.max(maxLen, textLen(row[col]));
    return Math.max(minColW, Math.min(maxColW, 10 + maxLen * 4.2));
  }

  const widths = headings.map((_, col) => preferredWidth(col));

  function makeColumnGroups() {
    const groups = [];
    let group = [];
    let total = 0;
    widths.forEach((w, i) => {
      if (group.length && total + w > usableW) {
        groups.push(group);
        group = [];
        total = 0;
      }
      group.push(i);
      total += w;
    });
    if (group.length) groups.push(group);
    return groups.length ? groups : [headings.map((_, i) => i)];
  }

  function wrapText(value, width, fontSize) {
    const raw = String(value ?? "").replace(/\r/g, "").trim();
    if (!raw) return [""];
    const charsPerLine = Math.max(5, Math.floor((width - 8) / (fontSize * 0.52)));
    const words = raw.split(/\s+/);
    const lines = [];
    let line = "";
    for (const word of words) {
      if (word.length > charsPerLine) {
        if (line) { lines.push(line); line = ""; }
        for (let i = 0; i < word.length; i += charsPerLine) {
          lines.push(word.slice(i, i + charsPerLine));
        }
        continue;
      }
      const candidate = line ? line + " " + word : word;
      if (candidate.length <= charsPerLine) line = candidate;
      else { if (line) lines.push(line); line = word; }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }

  function pdfSafeText(value) {
    return String(value ?? "")
      .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "?")
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
  }

  const objects = [];
  const pageObjectIds = [];
  const contentObjectIds = [];
  function addObject(body) { objects.push(body); return objects.length; }

  const fontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pagesId = addObject(null);
  const catalogId = addObject(null);
  const groups = makeColumnGroups();

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex];
    const groupWidth = group.reduce((sum, col) => sum + widths[col], 0);
    const scale = groupWidth > usableW ? usableW / groupWidth : 1;
    const groupWidths = group.map(col => widths[col] * scale);

    let rowHeights = [];
    for (let r = 0; r < allRows.length; r++) {
      let maxLines = 1;
      group.forEach((col, local) => {
        const font = r === 0 ? headerFont : baseFont;
        maxLines = Math.max(maxLines, wrapText(allRows[r][col], groupWidths[local], font).length);
      });
      rowHeights.push(Math.min(46, Math.max(18, maxLines * lineH + 6)));
    }

    let rowStart = 0;
    while (rowStart < allRows.length) {
      let rowEnd = rowStart;
      let usedH = 0;
      while (rowEnd < allRows.length && usedH + rowHeights[rowEnd] <= usableH) {
        usedH += rowHeights[rowEnd];
        rowEnd++;
      }
      if (rowEnd === rowStart) rowEnd++;

      const content = [];
      const pageTitle = groups.length > 1
        ? `${title} — Columns ${groupIndex + 1}/${groups.length}`
        : title;
      content.push(`BT /F1 15 Tf 1 0 0 1 ${margin} ${pageH-28} Tm (${pdfSafeText(pageTitle)}) Tj ET`);
      content.push(`BT /F1 7 Tf 1 0 0 1 ${margin} ${pageH-40} Tm (TradeBook) Tj ET`);

      let y = pageH - 54;
      for (let r = rowStart; r < rowEnd; r++) {
        const h = rowHeights[r];
        const isHeader = r === 0;
        let x = margin;

        group.forEach((col, local) => {
          const w = groupWidths[local];
          content.push(isHeader ? "0.90 0.93 0.96 rg" : "1 1 1 rg");
          content.push(`${x.toFixed(2)} ${(y-h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
          content.push("0.45 0.45 0.45 RG 0.45 w");
          content.push(`${x.toFixed(2)} ${(y-h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);

          const font = isHeader ? headerFont : baseFont;
          const lines = wrapText(allRows[r][col], w, font);
          const lineCount = Math.min(lines.length, Math.floor((h - 5) / lineH));
          for (let li = 0; li < lineCount; li++) {
            const yy = y - 11 - li * lineH;
            content.push(`BT /F1 ${font} Tf 0 0 0 rg 1 0 0 1 ${(x+4).toFixed(2)} ${yy.toFixed(2)} Tm (${pdfSafeText(lines[li])}) Tj ET`);
          }
          x += w;
        });
        y -= h;
      }

      const body = content.join("\n");
      contentObjectIds.push(addObject(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`));
      pageObjectIds.push(addObject(null));
      rowStart = rowEnd;
    }
  }

  objects[pagesId - 1] =
    `<< /Type /Pages /Kids [${pageObjectIds.map(id => id + " 0 R").join(" ")}] /Count ${pageObjectIds.length} >>`;
  pageObjectIds.forEach((id, i) => {
    objects[id - 1] =
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentObjectIds[i]} 0 R >>`;
  });
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;

  let pdf = "%PDF-1.4\n%1234\n";
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i+1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10,"0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length+1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf], {type:"application/pdf"});
}

function downloadPDF(filename, title, headings, rows) {
  const blob = buildTablePDF(title, headings, rows);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast("PDF exported.");
}

function exportJournalPDF() {
  const columns = getJournalExportColumns(), rows = getJournalExportRows(), title = getJournalExportTitle();
  downloadPDF(title.replace(/[^a-z0-9]+/gi,"-").toLowerCase()+".pdf", title, columns.map(c=>c.label), rows);
}

function exportBrokerCSV() {
  const output=[brokerData.headings.map(csvEscape).join(","),...brokerData.rows.map(row=>brokerData.headings.map((_,i)=>csvEscape(row[i]||"")).join(","))];
  downloadFile("TradeLedger-Broker-Transactions.csv","\uFEFF"+output.join("\r\n"),"text/csv;charset=utf-8"); showToast("CSV exported.");
}
function exportBrokerPDF() {
  const title = "TradeBook - Broker Transactions";
  const rows = brokerData.rows.map(row => brokerData.headings.map((_,i)=>row[i]||""));
  downloadPDF("TradeLedger-Broker-Transactions.pdf", title, brokerData.headings, rows);
}


/* ==========================================
   FIELD MANAGER
========================================== */

function getFieldSettings() {
  const allModes = readJSON(MODE_SETTINGS_KEY,null);
  if (allModes && allModes[currentMode]) return allModes[currentMode];
  return readJSON(SETTINGS_KEY,{});
}
function saveFieldSettings(settings) {
  const allModes = readJSON(MODE_SETTINGS_KEY,{});
  allModes[currentMode] = settings;
  writeJSON(MODE_SETTINGS_KEY,allModes);
}
function ensureModeFieldSettings() {
  const existing = readJSON(MODE_SETTINGS_KEY,null);
  if (existing && existing.intraday && existing.swing && existing.longterm) return;
  const global = readJSON(SETTINGS_KEY,{});
  const modes = existing || {};
  ["intraday","swing","longterm"].forEach(mode => {
    if (!modes[mode]) modes[mode] = JSON.parse(JSON.stringify(global || {}));
  });
  modes.intraday.date = {...(modes.intraday.date||{}), hidden:false, deleted:false, label:"Entry Date"};
  modes.intraday.exitDate = {...(modes.intraday.exitDate||{}), hidden:true};
  modes.intraday.leverage = {...(modes.intraday.leverage||{}), hidden:false, deleted:false};
  ["swing","longterm"].forEach(mode => {
    modes[mode].date = {...(modes[mode].date||{}), hidden:false, deleted:false, label:"Entry Date"};
    modes[mode].exitDate = {...(modes[mode].exitDate||{}), hidden:false, deleted:false, label:"Exit Date"};
    modes[mode].leverage = {...(modes[mode].leverage||{}), hidden:true};
  });
  writeJSON(MODE_SETTINGS_KEY,modes);
}
function isFieldAllowedForMode(key) {
  if (currentMode === "intraday") return key !== "exitDate";
  return key !== "leverage";
}
function getModeStandardFields() {
  const settings = getFieldSettings();
  return STANDARD_FIELDS.filter(field => isFieldAllowedForMode(field.key)).map(field => ({
    ...field,
    label: settings[field.key]?.label || field.label,
    placeholder: settings[field.key]?.placeholder || "",
    type: settings[field.key]?.type || field.type,
    section: settings[field.key]?.section || field.section,
    options: Array.isArray(settings[field.key]?.options) ? settings[field.key].options : []
  }));
}

function normalizeStandardPositions() {
  const settings = getFieldSettings();
  getModeStandardFields().forEach((field,index) => {
    settings[field.key] = {...(settings[field.key] || {}),position:getStandardFieldPosition(field.key)};
  });
  saveFieldSettings(settings);
}

function getUnifiedFieldOrder() {
  const settings = getFieldSettings();
  const standard = getModeStandardFields().map(field => ({
    id: field.key,
    kind: "standard",
    field,
    position: getStandardFieldPosition(field.key),
    label: settings[field.key]?.label || field.label,
    deleted: Boolean(settings[field.key]?.deleted),
    hidden: Boolean(settings[field.key]?.hidden)
  }));
  const custom = fields.filter(field => (field.mode || "intraday") === currentMode).map(field => ({
    id: String(field.id),
    kind: "custom",
    field,
    position: numberValue(field.position) || 9999,
    label: field.label || field.name || "Custom Field",
    deleted: false,
    hidden: Boolean(field.hidden)
  }));
  return [...standard, ...custom].sort((a,b) =>
    a.position - b.position || String(a.id).localeCompare(String(b.id))
  );
}

function getActiveFieldManagerList() {
  const workspaceId = currentMode === "intraday" ? "intradayWorkspace" :
    currentMode === "swing" ? "swingWorkspace" :
    currentMode === "longterm" ? "longtermWorkspace" : "";
  const workspace = workspaceId ? $(workspaceId) : null;
  return workspace?.querySelector(".mode-field-manager-list") || workspace?.querySelector("#fieldManagerList");
}

function renderFieldList() {
  const container = getActiveFieldManagerList();
  if (!container) return;

  const ordered = getUnifiedFieldOrder();
  const html = ordered.map((item,index) => {
    const first = index === 0;
    const last = index === ordered.length - 1;
    const field = item.field;
    const status = item.kind === "standard"
      ? (item.deleted ? " · Deleted from Add Trade" : item.hidden ? " · Hidden from Journal" : "")
      : (item.hidden ? " · Hidden from Journal" : "");

    return `<div class="field-manager-item">
      <div class="field-manager-info">
        <strong>${safeText(item.label)}</strong>
        <small>ID: <code>${safeText(item.id)}</code> · ${item.kind === "standard" ? "Standard" : "Custom"} · ${safeText(field.section || "basic")} · ${safeText(field.type || "text")}${status}</small>
      </div>
      <div class="field-manager-actions">
        <button type="button" class="field-arrow-btn" data-move-unified="${safeText(item.id)}" data-kind="${item.kind}" data-direction="up" ${first ? "disabled" : ""}>↑</button>
        <button type="button" class="field-arrow-btn" data-move-unified="${safeText(item.id)}" data-kind="${item.kind}" data-direction="down" ${last ? "disabled" : ""}>↓</button>
        <button type="button" data-edit-${item.kind}="${safeText(item.id)}">Edit</button>
        <button type="button" class="delete-field-btn" data-delete-${item.kind}="${safeText(item.id)}">${item.kind === "standard" && item.deleted ? "Restore" : "Delete"}</button>
        <button type="button" data-toggle-${item.kind}="${safeText(item.id)}">${item.hidden ? "Show" : "Hide"}</button>
      </div>
    </div>`;
  }).join("");

  container.innerHTML = `<h3>All Fields</h3>
    <p class="muted-text field-manager-note">Field Manager controls the same field definitions used by Add Trade and Journal. Edit changes the field definition, Hide hides it from Journal without deleting saved values, Delete removes the field from the form/Journal while preserving existing trade data, and ↑ / ↓ changes the shared column order.</p>
    ${html || '<p class="muted-text">No fields available.</p>'}`;
}

async function moveUnifiedField(id,kind,direction) {
  const ordered = getUnifiedFieldOrder();
  const index = ordered.findIndex(item => item.kind === kind && String(item.id) === String(id));
  if (index < 0) return;
  const target = index + (direction === "up" ? -1 : 1);
  if (target < 0 || target >= ordered.length) return;

  [ordered[index],ordered[target]] = [ordered[target],ordered[index]];

  try {
    const settings = getFieldSettings();
    for (let i=0; i<ordered.length; i++) {
      const item = ordered[i];
      if (item.kind === "standard") {
        settings[item.id] = {...(settings[item.id] || {}), position:i+1};
      } else {
        const field = {...item.field, position:i+1};
        await putIntoStore("fields",field);
        fields = fields.map(existing => String(existing.id) === String(field.id) ? field : existing);
      }
    }
    saveFieldSettings(settings);
    renderFieldList();
    renderStandardFormFields();
    renderCustomFormFields();
    renderJournal();
    showToast("Field order updated.");
  } catch(error) {
    console.error(error);
    showToast("Unable to change field order: " + error.message);
  }
}

async function toggleStandardField(key) {
  const settings=getFieldSettings();
  const current=settings[key]||{};
  settings[key]={...current,hidden:!current.hidden};
  saveFieldSettings(settings);
  renderFieldList(); renderJournal();
  showToast(settings[key].hidden ? "Field hidden from Journal." : "Field shown in Journal.");
}

async function deleteStandardField(key) {
  const field=getModeStandardFields().find(item=>item.key===key); if(!field)return;
  const settings=getFieldSettings(); const current=settings[key]||{};
  const deleted=!current.deleted;
  if(deleted && !confirm("Delete '"+(current.label||field.label)+"' from Add Trade and Journal? Stored trade values will be preserved.")) return;
  settings[key]={...current,deleted};
  saveFieldSettings(settings);
  renderFieldList(); renderStandardFormFields(); renderCustomFormFields(); renderJournal();
  showToast(deleted ? "Field deleted from form and Journal." : "Field restored.");
}

function openFieldModal(){ $("fieldManagerModal")?.classList.remove("hidden"); }
function closeFieldModal(){
  $("fieldManagerModal")?.classList.add("hidden"); $("fieldForm")?.reset();
  if($("fieldId"))$("fieldId").value=""; if($("fieldCustomId"))$("fieldCustomId").value="";
  if($("fieldModalTitle"))$("fieldModalTitle").textContent="Add Custom Field";
  if($("fieldType"))$("fieldType").disabled=false; if($("fieldSection"))$("fieldSection").disabled=false;
}
function editStandardField(key){
  const field=getModeStandardFields().find(item=>item.key===key); if(!field)return;
  const current=getFieldSettings()[key]||{};
  if($("fieldId"))$("fieldId").value="standard:"+key;
  if($("fieldCustomId"))$("fieldCustomId").value=key;
  if($("fieldName"))$("fieldName").value=current.label||field.label;
  if($("fieldPlaceholder"))$("fieldPlaceholder").value=current.placeholder||"";
  if($("fieldType")){ $("fieldType").value=field.type; $("fieldType").disabled=false; }
  if($("fieldSection")){ $("fieldSection").value=field.section; $("fieldSection").disabled=false; }
  if($("fieldOptions"))$("fieldOptions").value=(current.options||[]).join(", ");
  if($("fieldPosition"))$("fieldPosition").value=current.position||getStandardFieldPosition(key);
  if($("fieldInForm"))$("fieldInForm").checked=true;
  if($("fieldRequired"))$("fieldRequired").checked=false;
  if($("fieldModalTitle"))$("fieldModalTitle").textContent="Edit Standard Field";
  openFieldModal();
}
function editCustomField(id){
  const field=fields.find(item=>String(item.id)===String(id)); if(!field)return;
  if($("fieldId"))$("fieldId").value=field.id; if($("fieldCustomId"))$("fieldCustomId").value=field.id;
  if($("fieldName"))$("fieldName").value=field.label||field.name||""; if($("fieldPlaceholder"))$("fieldPlaceholder").value=field.placeholder||"";
  if($("fieldType")){ $("fieldType").value=field.type||"text"; $("fieldType").disabled=false; }
  if($("fieldSection")){ $("fieldSection").value=field.section||"basic"; $("fieldSection").disabled=false; }
  if($("fieldOptions"))$("fieldOptions").value=(field.options||[]).join(", "); if($("fieldPosition"))$("fieldPosition").value=field.position||1;
  if($("fieldInForm"))$("fieldInForm").checked=field.inForm!==false; if($("fieldRequired"))$("fieldRequired").checked=Boolean(field.required);
  if($("fieldModalTitle"))$("fieldModalTitle").textContent="Edit Custom Field"; openFieldModal();
}

async function saveField(event){
  event.preventDefault();
  const id=$("fieldId")?.value||"", label=$("fieldName")?.value.trim()||"", placeholder=$("fieldPlaceholder")?.value.trim()||"", requestedCustomId=$("fieldCustomId")?.value.trim()||"";
  if(!label){showToast("Enter a field heading.");return;}
  try{
    if(id.startsWith("standard:")){
      const key=id.slice(9); const standard=STANDARD_FIELDS.find(item=>item.key===key); if(!standard)return;
      const settings=getFieldSettings();
      settings[key]={...(settings[key]||{}),label,placeholder,
        type:$("fieldType")?.value || standard.type,
        section:$("fieldSection")?.value || standard.section,
        options:($("fieldOptions")?.value||"").split(",").map(x=>x.trim()).filter(Boolean),
        position:numberValue($("fieldPosition")?.value)||getStandardFieldPosition(key)};
      saveFieldSettings(settings);
      closeFieldModal(); renderFieldList(); renderStandardFormFields(); renderJournal(); showToast("Standard field updated."); return;
    }
    const original=id?fields.find(item=>String(item.id)===String(id)):null;
    if(id&&!original)throw new Error("Custom field was not found.");
    const cleanCustomId=requestedCustomId.replace(/[^A-Za-z0-9_-]/g,"").replace(/^-+/,"").slice(0,80);
    const nextId=cleanCustomId||(original?String(original.id):makeId());
    const duplicate=fields.find(item=>(item.mode || "intraday")===currentMode && String(item.id)===nextId&&String(item.id)!==String(original?.id||"")); if(duplicate)throw new Error("This Field ID is already in use.");
    const maxPosition=fields.reduce((m,f)=>Math.max(m,numberValue(f.position)),0);
    const field={...(original||{}),id:nextId,label,name:label,placeholder,type:$("fieldType")?.value||"text",section:$("fieldSection")?.value||"basic",options:($("fieldOptions")?.value||"").split(",").map(x=>x.trim()).filter(Boolean),position:original?numberValue($("fieldPosition")?.value)||original.position||1:maxPosition+1,inForm:$("fieldInForm")?.checked!==false,required:Boolean($("fieldRequired")?.checked),hidden:original?Boolean(original.hidden):false,mode:original?.mode || currentMode};
    if(original&&String(original.id)!==String(field.id)){
      const tx=db.transaction(["trades","fields"],"readwrite"), ts=tx.objectStore("trades"), fs=tx.objectStore("fields"), req=ts.getAll();
      await new Promise((resolve,reject)=>{req.onsuccess=()=>{(req.result||[]).forEach(trade=>{if(trade.customValues&&Object.prototype.hasOwnProperty.call(trade.customValues,String(original.id))){trade.customValues[field.id]=trade.customValues[String(original.id)];delete trade.customValues[String(original.id)];ts.put(trade);}});fs.delete(original.id);fs.put(field);resolve();};req.onerror=()=>reject(req.error);});
      await transactionComplete(tx);
    } else await putIntoStore("fields",field);
    fields=original?fields.map(item=>String(item.id)===String(id)?field:item):[...fields,field];
    if(original&&String(original.id)!==String(field.id)) trades=trades.map(trade=>{const cv={...(trade.customValues||{})};if(Object.prototype.hasOwnProperty.call(cv,String(original.id))){cv[field.id]=cv[String(original.id)];delete cv[String(original.id)];return {...trade,customValues:cv};}return trade;});
    closeFieldModal(); renderFieldList(); renderStandardFormFields(); renderCustomFormFields(); renderJournal(); showToast(original?"Custom field updated.":"Custom field added.");
  }catch(error){console.error(error);showToast("Unable to save field: "+error.message);}
}

async function toggleCustomField(id){const original=fields.find(item=>String(item.id)===String(id));if(!original)return;const field={...original,hidden:!original.hidden};try{await putIntoStore("fields",field);fields=fields.map(item=>String(item.id)===String(id)?field:item);renderFieldList();renderCustomFormFields();renderJournal();showToast(field.hidden?"Field hidden from Journal.":"Field shown in Journal.");}catch(error){showToast("Unable to update field: "+error.message);}}
async function deleteCustomField(id){const field=fields.find(item=>String(item.id)===String(id));if(!field)return;if(!confirm("Delete custom field "+(field.label||field.name)+"? Existing trade values will be preserved but the field definition will be removed."))return;try{await deleteFromStore("fields",field.id);fields=fields.filter(item=>String(item.id)!==String(id));renderFieldList();renderCustomFormFields();renderJournal();showToast("Custom field deleted.");}catch(error){showToast("Unable to delete field: "+error.message);}}

/* ==========================================
   SPREADSHEET UNDO / REDO HISTORY
========================================== */

const reportHistory = {
  daily:{undo:[],redo:[]},
  weekly:{undo:[],redo:[]},
  monthly:{undo:[],redo:[]},
  yearly:{undo:[],redo:[]}
};
const brokerHistory = {undo:[],redo:[]};
const HISTORY_LIMIT = 80;

function deepClone(value){
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function reportHistorySnapshot(period=currentReportPeriod){
  return {
    period,
    data: deepClone(reportData[period] || []),
    settings: deepClone(reportSettings[period] || getReportConfig(period)),
    selectedCell: selectedReportCell,
    selectedColumn: selectedReportColumn,
    selectedRange: deepClone(selectedReportRange)
  };
}

function brokerHistorySnapshot(){
  return {
    data: deepClone(brokerData),
    selectedCell: selectedBrokerCell,
    selectedColumn: selectedBrokerColumn,
    selectedRange: deepClone(selectedBrokerRange)
  };
}

function pushReportHistory(period=currentReportPeriod){
  const stack = reportHistory[period] || (reportHistory[period]={undo:[],redo:[]});
  stack.undo.push(reportHistorySnapshot(period));
  if(stack.undo.length>HISTORY_LIMIT) stack.undo.shift();
  stack.redo.length=0;
  updateHistoryButtons();
}

function pushBrokerHistory(){
  brokerHistory.undo.push(brokerHistorySnapshot());
  if(brokerHistory.undo.length>HISTORY_LIMIT) brokerHistory.undo.shift();
  brokerHistory.redo.length=0;
  updateHistoryButtons();
}

function restoreReportHistorySnapshot(snapshot){
  const period=snapshot.period || currentReportPeriod;
  reportData[period]=deepClone(snapshot.data || []);
  reportSettings[period]=deepClone(snapshot.settings || {});
  selectedReportCell=snapshot.selectedCell ?? null;
  selectedReportColumn=snapshot.selectedColumn ?? null;
  selectedReportRange=deepClone(snapshot.selectedRange) || null;
  currentReportPeriod=period;
  saveReportToDatabase().then(()=>{
    renderReportTable();
    syncReportToolbarToSelection();
    updateHistoryButtons();
  }).catch(error=>showToast("Undo/Redo save failed: "+error.message));
}

function restoreBrokerHistorySnapshot(snapshot){
  brokerData=deepClone(snapshot.data || defaultBrokerData());
  selectedBrokerCell=snapshot.selectedCell ?? null;
  selectedBrokerColumn=snapshot.selectedColumn ?? null;
  selectedBrokerRange=deepClone(snapshot.selectedRange) || null;
  saveBrokerData();
  renderBrokerSheet();
  syncBrokerToolbarToSelection();
  updateHistoryButtons();
}

function undoReport(){
  const stack=reportHistory[currentReportPeriod];
  if(!stack?.undo.length){showToast("Nothing to undo.");return;}
  const current=reportHistorySnapshot(currentReportPeriod);
  const previous=stack.undo.pop();
  stack.redo.push(current);
  restoreReportHistorySnapshot(previous);
}

function redoReport(){
  const stack=reportHistory[currentReportPeriod];
  if(!stack?.redo.length){showToast("Nothing to redo.");return;}
  const current=reportHistorySnapshot(currentReportPeriod);
  const next=stack.redo.pop();
  stack.undo.push(current);
  restoreReportHistorySnapshot(next);
}

function undoBroker(){
  if(!brokerHistory.undo.length){showToast("Nothing to undo.");return;}
  const current=brokerHistorySnapshot();
  const previous=brokerHistory.undo.pop();
  brokerHistory.redo.push(current);
  restoreBrokerHistorySnapshot(previous);
}

function redoBroker(){
  if(!brokerHistory.redo.length){showToast("Nothing to redo.");return;}
  const current=brokerHistorySnapshot();
  const next=brokerHistory.redo.pop();
  brokerHistory.undo.push(current);
  restoreBrokerHistorySnapshot(next);
}

function updateHistoryButtons(){
  const rh=reportHistory[currentReportPeriod] || {undo:[],redo:[]};
  const ru=$("reportUndoBtn"), rr=$("reportRedoBtn"), bu=$("brokerUndoBtn"), br=$("brokerRedoBtn");
  if(ru) ru.disabled=!rh.undo.length;
  if(rr) rr.disabled=!rh.redo.length;
  if(bu) bu.disabled=!brokerHistory.undo.length;
  if(br) br.disabled=!brokerHistory.redo.length;
  syncTradeBookHistoryButtons();
}

/* ==========================================
   REPORTS & ANALYTICS
========================================== */

function getReportRows(period = currentReportPeriod) {
  if (!Array.isArray(reportData[period])) reportData[period] = [];
  return reportData[period];
}

function getReportConfig(period = currentReportPeriod) {
  if (!reportSettings[period]) {
    reportSettings[period] = {
      headings:[...REPORT_HEADINGS[period]],
      widths:[108,108,108,108,108],
      rowHeights:{},
      cells:{},
      columnStyles:{},
      defaultStyle:cloneSpreadsheetStyle()
    };
  }

  const config = reportSettings[period];

  if (!Array.isArray(config.headings)) {
    config.headings = [...REPORT_HEADINGS[period]];
  }

  if (!Array.isArray(config.widths)) config.widths = [];

  if (!config.rowHeights) config.rowHeights = {};
  // Keep spreadsheet rows compact. Older versions could leave an oversized
  // saved row height, which makes the 44px editable cell appear with large
  // blank areas above and below it. Normalize those legacy oversized rows once.
  if (config.compactRowHeightsVersion !== 5) {
    Object.keys(config.rowHeights).forEach(key => {
      config.rowHeights[key] = 44;
    });
    config.compactRowHeightsApplied = true;
    config.compactRowHeightsVersion = 5;
  }
  if (!config.cells) config.cells = {};
  if (!Array.isArray(config.merges)) config.merges = [];
  if (!config.columnStyles) config.columnStyles = {};
  config.defaultStyle = cloneSpreadsheetStyle(config.defaultStyle || SPREADSHEET_DEFAULT_STYLE);
  syncThemeSpreadsheetDefaultColors(config.defaultStyle);

  while (config.headings.length < 5) {
    config.headings.push(REPORT_HEADINGS[period][config.headings.length]);
  }

  while (config.widths.length < config.headings.length) {
    config.widths.push(108);
  }
  if (config.compactWidthsVersion !== 2) {
    config.widths = config.headings.map((_,i) => {
      const width = Number(config.widths[i]) || 120;
      return width === 120 ? 108 : width;
    });
    config.compactWidthsVersion = 2;
  }

  // Ensure old report rows are extended for additional columns.
  getReportRows(period).forEach(row => {
    while (row.length < config.headings.length) row.push("");
  });

  return config;
}


function remapReportMergesForRowInsert(config, index) {
  config.merges = (config.merges || []).map(merge => {
    if (index <= merge.r1) return {...merge, r1:merge.r1 + 1, r2:merge.r2 + 1};
    if (index <= merge.r2) return {...merge, r2:merge.r2 + 1};
    return merge;
  });
}

function remapReportMergesForRowDelete(config, index) {
  const next = [];
  (config.merges || []).forEach(merge => {
    if (index < merge.r1) next.push({...merge, r1:merge.r1 - 1, r2:merge.r2 - 1});
    else if (index > merge.r2) next.push(merge);
    else if (merge.r1 !== merge.r2) next.push({...merge, r2:merge.r2 - 1});
    // A merge spanning only the removed row disappears with that row.
  });
  config.merges = next;
}

function remapReportMergesForColumnInsert(config, index) {
  config.merges = (config.merges || []).map(merge => {
    if (index <= merge.c1) return {...merge, c1:merge.c1 + 1, c2:merge.c2 + 1};
    if (index <= merge.c2) return {...merge, c2:merge.c2 + 1};
    return merge;
  });
}

function remapReportMergesForColumnDelete(config, index) {
  const next = [];
  (config.merges || []).forEach(merge => {
    if (index < merge.c1) next.push({...merge, c1:merge.c1 - 1, c2:merge.c2 - 1});
    else if (index > merge.c2) next.push(merge);
    else if (merge.c1 !== merge.c2) next.push({...merge, c2:merge.c2 - 1});
    // A merge spanning only the removed column disappears with that column.
  });
  config.merges = next;
}

function setReportPeriod(period) {
  if (!REPORT_HEADINGS[period]) return;

  captureReportInputs();
  currentReportPeriod = period;
  selectedReportCell = null;
  selectedReportColumn = null;
  selectedReportRange = null;

  document.querySelectorAll(".report-tab").forEach(button => {
    button.classList.toggle("active",button.dataset.reportPeriod === period);
  });

  renderReportTable();
  updateHistoryButtons();
}

/* Add/Edit/Delete controls are inserted into the existing Reports section. */
function ensureReportColumnToolbar(container) {
  let toolbar = $("reportColumnToolbar");

  /*
   * The Reports toolbar already exists in index.html and contains the full
   * Broker-matching control set. Do NOT replace its innerHTML on every
   * render; doing so used to remove the row/merge/history controls and
   * their handlers. Keep the existing toolbar and only normalize its class
   * and wire the column-specific controls once.
   */
  if (!toolbar) {
    toolbar = document.createElement("div");
    toolbar.id = "reportColumnToolbar";
    toolbar.className = "report-column-toolbar report-toolbar sheet-actions-grid";
    toolbar.innerHTML = `
      <div class="sheet-action-icon-row">
        <span class="history-button-group" aria-label="Undo and Redo controls">
          <button type="button" id="reportUndoBtn" class="sheet-icon-btn history-icon-btn" title="Undo" aria-label="Undo">${sheetInlineIcon("undo")}</button>
          <button type="button" id="reportRedoBtn" class="sheet-icon-btn history-icon-btn" title="Redo" aria-label="Redo">${sheetInlineIcon("redo")}</button>
        </span>
        <button type="button" id="reportInsertColumnBtn" class="sheet-icon-btn" title="Insert column between selected and next column" aria-label="Insert column between selected and next column">${sheetInlineIcon("column")}</button>
        <button type="button" id="reportInsertRowBtn" class="sheet-icon-btn" title="Insert row between selected and next row" aria-label="Insert row between selected and next row">${sheetInlineIcon("row")}</button>
        <button type="button" id="reportMergeBtn" class="sheet-icon-btn" title="Merge selected cells" aria-label="Merge selected cells">${mergeIconSVG(false)}</button>
      </div>
      <div class="sheet-action-row">
        <button type="button" id="reportAddRowBtn" class="primary-btn">+ Add Row</button>
        <button type="button" id="reportDeleteRowBtn" class="secondary-btn">Delete Selected Row</button>
      </div>
      <div class="sheet-action-row">
        <button type="button" id="reportAddColumnBtn" class="primary-btn">+ Add Column</button>
        <button type="button" id="reportEditColumnBtn" class="secondary-btn">Edit Selected Column</button>
      </div>
      <div class="sheet-action-row">
        <button type="button" id="reportDeleteColumnBtn" class="danger-btn">Delete Selected Column</button>
        <div class="export-menu-wrap">
          <button type="button" id="reportExportBtn" class="secondary-btn export-menu-trigger" title="Export" aria-label="Export">Export ▾</button>
          <div id="reportExportMenu" class="export-menu hidden">
            <button type="button" data-export-action="report-csv">Export CSV</button>
            <button type="button" data-export-action="report-pdf">Export PDF</button>
          </div>
        </div>
      </div>
    `;
    container.parentElement?.insertBefore(toolbar, container);
  } else {
    toolbar.classList.add("report-column-toolbar", "report-toolbar", "sheet-actions-grid");
    toolbar.classList.remove("report-sheet-actions");
  }

  /* Column controls are not wired by setupReportToolbar, so wire them once. */
  if (toolbar.dataset.columnControlsWired !== "1") {
    $("reportAddColumnBtn")?.addEventListener("click", addReportColumn);
    $("reportEditColumnBtn")?.addEventListener("click", editReportColumn);
    $("reportDeleteColumnBtn")?.addEventListener("click", deleteReportColumn);
    setupExportMenu("reportExportBtn", "reportExportMenu", {
      "report-csv": exportCurrentReportCSV,
      "report-pdf": exportCurrentReportPDF
    });
    toolbar.dataset.columnControlsWired = "1";
  }
}

function reportColumnName(index) {
  let n = Number(index) + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function normalizeSheetRange(range) {
  if (!range || !range.start || !range.end) return null;
  return {start:{row:Number(range.start.row),column:Number(range.start.column)},end:{row:Number(range.end.row),column:Number(range.end.column)}};
}
function sheetRangeBounds(range) {
  const r=normalizeSheetRange(range); if(!r) return null;
  return {r1:Math.min(r.start.row,r.end.row),r2:Math.max(r.start.row,r.end.row),c1:Math.min(r.start.column,r.end.column),c2:Math.max(r.start.column,r.end.column)};
}

// Resolve the shared toolbar's active sheet from its current DOM mount first;
// the context dataset is retained as a fallback for older/partially mounted layouts.
function getActiveTradeBookSheetKind() {
  // Prefer the toolbar's actual mount point; it is moved between the two sheet
  // workspaces. The dataset is a fallback for older/partially mounted layouts.
  const host = $("tbOcBrokerControlsHost");
  if (host?.closest("#reportOpenCalcToolbarMount")) return "report";
  if (host?.closest("#brokerOpenCalcToolbarMount")) return "broker";
  const toolbar = $("tbOcBrokerToolbar");
  const context = toolbar?.dataset?.sheetContext;
  if (context === "report" || context === "broker") return context;
  if (currentSection === "reportsSection") return "report";
  if (currentSection === "brokerWorkspace") return "broker";
  return tradeBookSheetContext === "report" ? "report" : "broker";
}

function getSelectedTradeBookRowIndex(kind = getActiveTradeBookSheetKind()) {
  const report = kind === "report";
  const container = $(report ? "reportTableContainer" : "brokerTableContainer");
  if (!container) return null;
  // The DOM attributes are kebab-case (data-report-row, data-broker-input),
  // while dataset properties are camelCase (reportRow, brokerInput). Keep the
  // two forms separate; interpolating dataset keys into selectors was the bug
  // that caused both sheet types to lose the selected row.
  const inputKey = report ? "reportInput" : "brokerInput";
  const cellKey = report ? "reportCell" : "brokerCell";
  const rowKey = report ? "reportRow" : "brokerRow";
  const inputAttr = report ? "data-report-input" : "data-broker-input";
  const cellAttr = report ? "data-report-cell" : "data-broker-cell";
  const rowAttr = report ? "data-report-row" : "data-broker-row";

  // While editing, use the editor's explicit row coordinate first. This is
  // more reliable than stale range state after mobile focus moves to toolbar.
  const activeEditor = container.querySelector(`.tradebook-cell-editing[${inputAttr}]`) ||
    (document.activeElement?.matches?.(`[${inputAttr}]`) ? document.activeElement : null);
  const editorKey = activeEditor?.dataset?.[inputKey];
  if (editorKey) {
    const row = Number(String(editorKey).split(":")[0]);
    if (Number.isInteger(row) && row >= 0 && container.querySelector(`[${rowAttr}="${row}"]`)) return row;
  }

  const range = report ? selectedReportRange : selectedBrokerRange;
  const bounds = sheetRangeBounds(range);
  if (bounds) {
    // Column-header selection marks every row number in the selected column.
    // Detect that full-column range before looking for a selected row marker.
    const modelRowCount = report ? getReportRows().length : brokerData.rows.length;
    const isWholeColumn = bounds.c1 === bounds.c2 && bounds.r1 === 0 &&
      modelRowCount > 1 && bounds.r2 >= modelRowCount - 1;
    if (isWholeColumn) return null;
  }

  // A row-number selection is unambiguous and is preferred over an older cell range.
  const selectedRowNumber = container.querySelector(".report-row-number[data-selected-row='true']");
  const selectedRow = selectedRowNumber?.closest(`tr[${rowAttr}]`);
  if (selectedRow) {
    const row = Number(selectedRow.dataset[rowKey]);
    if (Number.isInteger(row) && row >= 0) return row;
  }

  if (bounds) {
    if (Number.isInteger(bounds.r1) && bounds.r1 >= 0 &&
        container.querySelector(`[${rowAttr}="${bounds.r1}"]`)) return bounds.r1;
  }

  // A selected cell class is a reliable fallback if the JS selection variable
  // was lost during a touch/blur transition.
  const selectedCell = container.querySelector(`[${cellAttr}].report-selected-range, [${cellAttr}].report-selected-cell`);
  if (selectedCell) {
    const key = selectedCell.dataset[cellKey];
    const row = Number(String(key || "").split(":")[0]);
    if (Number.isInteger(row) && row >= 0 && container.querySelector(`[${rowAttr}="${row}"]`)) return row;
  }

  const selectedCellKey = report ? selectedReportCell : selectedBrokerCell;
  if (selectedCellKey) {
    const row = Number(String(selectedCellKey).split(":")[0]);
    if (Number.isInteger(row) && row >= 0 && container.querySelector(`[${rowAttr}="${row}"]`)) return row;
  }
  return null;
}

function remapTradeBookRowMetadataAfterDelete(config, index) {
  const nextCells = {};
  Object.entries(config.cells || {}).forEach(([key, value]) => {
    const [row, column] = key.split(":").map(Number);
    if (row < index) nextCells[key] = value;
    else if (row > index) nextCells[(row - 1) + ":" + column] = value;
  });
  config.cells = nextCells;

  const nextHeights = {};
  Object.entries(config.rowHeights || {}).forEach(([key, value]) => {
    const row = Number(key);
    if (row < index) nextHeights[row] = value;
    else if (row > index) nextHeights[row - 1] = value;
  });
  config.rowHeights = nextHeights;
  remapReportMergesForRowDelete(config, index);
}

function deleteTradeBookRowFromModel(rows, config, index) {
  if (!Array.isArray(rows) || !Number.isInteger(index) || index < 0 || index >= rows.length) {
    throw new RangeError("The selected row does not exist.");
  }
  rows.splice(index, 1);
  remapTradeBookRowMetadataAfterDelete(config || {}, index);
  return rows.length;
}
function sheetRangeContains(range,row,column) {
  const b=sheetRangeBounds(range); return !!b && row>=b.r1 && row<=b.r2 && column>=b.c1 && column<=b.c2;
}
function findMergeAt(merges,row,column) { return (merges||[]).find(m=>row>=m.r1&&row<=m.r2&&column>=m.c1&&column<=m.c2) || null; }
function findMergeAnchor(merges,row,column) { const m=findMergeAt(merges,row,column); return m ? {row:m.r1,column:m.c1} : {row,column}; }
let sheetSelectionViewportListenersInstalled = false;

function installSheetSelectionViewportListeners(){
  if (sheetSelectionViewportListenersInstalled) return;
  sheetSelectionViewportListenersInstalled = true;

  ["reportTableContainer","brokerTableContainer"].forEach(id => {
    const container = $(id);
    if (!container) return;

    container.addEventListener("scroll", () => {
      if (id === "reportTableContainer") renderSheetSelectionHandles("report");
      else renderSheetSelectionHandles("broker");
    }, {passive:true});
  });

  window.addEventListener("resize", () => {
    renderSheetSelectionHandles("report");
    renderSheetSelectionHandles("broker");
  }, {passive:true});
}

function clearSheetSelectionHandles(kind = null){
  document.querySelectorAll(".sheet-range-handle").forEach(el=>{
    if (!kind || el.dataset.sheetKind === kind) el.remove();
  });
}
function sheetCellAtPoint(kind,x,y){
  const selector=kind==="report"?"[data-report-cell],[data-report-input]":"[data-broker-cell],[data-broker-input]";
  let el=document.elementFromPoint(x,y);
  if(!el) return null;
  el=el.closest(selector);
  if(!el) return null;
  const key=el.dataset[kind==="report"?"reportCell":"brokerCell"] || el.dataset[kind==="report"?"reportInput":"brokerInput"];
  if(!key) return null;
  const [row,column]=key.split(":").map(Number);
  return Number.isFinite(row)&&Number.isFinite(column)?{row,column}:null;
}
function getRenderedSheetCell(kind, row, column) {
  const cellAttr = kind === "report" ? "data-report-cell" : "data-broker-cell";
  let el = document.querySelector(`[${cellAttr}="${row}:${column}"]`);
  if (el) return el;

  const model = kind === "report" ? getReportConfig() : brokerData;
  const merge = findMergeAt(model.merges || [], row, column);
  if (merge) {
    return document.querySelector(
      `[${cellAttr}="${merge.r1}:${merge.c1}"]`
    );
  }
  return null;
}

function renderSheetSelectionHandles(kind){
  clearSheetSelectionHandles(kind);

  const range = kind === "report" ? selectedReportRange : selectedBrokerRange;
  const b = sheetRangeBounds(range);
  if (!b) return;

  const container = $(kind === "report" ? "reportTableContainer" : "brokerTableContainer");
  if (!container) return;

  const first = getRenderedSheetCell(kind, b.r1, b.c1);
  const last  = getRenderedSheetCell(kind, b.r2, b.c2);
  if (!first || !last) return;

  /*
   * The sheet container is horizontally/vertically scrollable.
   * getBoundingClientRect() is viewport-relative, while our handles are
   * absolutely positioned inside the scrollable container. Therefore the
   * current scroll offsets MUST be added to the calculated coordinates.
   * Without this, the handles disappear as soon as the sheet is scrolled.
   */
  const cr = container.getBoundingClientRect();
  const fr = first.getBoundingClientRect();
  const lr = last.getBoundingClientRect();

  const positions = [
    { name: "start", left: fr.left - cr.left + container.scrollLeft, top: fr.top - cr.top + container.scrollTop },
    { name: "end", left: lr.right - cr.left + container.scrollLeft, top: lr.bottom - cr.top + container.scrollTop }
  ];

  const bStartForSheetHandle = {row:b.r1, column:b.c1};
  const bEndForSheetHandle = {row:b.r2, column:b.c2};
  positions.forEach(pos => {
    const h = document.createElement("span");
    h.className = "sheet-range-handle sheet-range-handle-" + pos.name;
    h.dataset.sheetHandle = pos.name;
    h.dataset.sheetKind = kind;
    h.style.left = pos.left + "px";
    h.style.top = pos.top + "px";
    container.appendChild(h);

    let pointerId = null;

    h.addEventListener("pointerdown", event => {
      event.preventDefault();
      event.stopPropagation();

      pointerId = event.pointerId;
      try { h.setPointerCapture?.(pointerId); } catch (e) {}

      const fixed = pos.name === "start"
        ? {row:b.r2, column:b.c2}
        : {row:b.r1, column:b.c1};
      let latestCell = pos.name === "start" ? bStartForSheetHandle : bEndForSheetHandle;

      const move = ev => {
        if (ev.pointerId !== pointerId) return;

        const cell = sheetCellAtPoint(kind, ev.clientX, ev.clientY);
        if (!cell) return;
        latestCell = cell;

        const next = pos.name === "start"
          ? {start:cell, end:fixed}
          : {start:fixed, end:cell};

        if (kind === "report") {
          updateReportRangeSelection(next, false);
        } else {
          updateBrokerRangeSelection(next, false);
        }

        ev.preventDefault();
      };

      const cleanup = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        document.removeEventListener("pointercancel", cancel);
        pointerId = null;
      };
      const up = ev => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        const finalRange = pos.name === "start"
          ? {start:latestCell, end:fixed}
          : {start:fixed, end:latestCell};
        if (kind === "report") updateReportRangeSelection(finalRange, true);
        else updateBrokerRangeSelection(finalRange, true);
      };
      const cancel = ev => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
        if (kind === "report") updateReportRangeSelection(range, true);
        else updateBrokerRangeSelection(range, true);
      };

      document.addEventListener("pointermove", move, {passive:false});
      document.addEventListener("pointerup", up, {passive:false});
      document.addEventListener("pointercancel", cancel, {passive:false});
    }, {passive:false});
  });
}

function updateReportRangeSelection(range, rebuildHandles = true){
  selectedReportRange=normalizeSheetRange(range);
  if(selectedReportRange){ const a=findMergeAnchor(getReportConfig().merges,selectedReportRange.start.row,selectedReportRange.start.column); selectedReportCell=a.row+":"+a.column; selectedReportColumn=a.column; }
  const container=$("reportTableContainer");
  container?.querySelectorAll(".report-selected-cell,.report-selected-range").forEach(x=>x.classList.remove("report-selected-cell","report-selected-range"));
  container?.querySelectorAll("[data-selected-row]").forEach(x=>x.removeAttribute("data-selected-row"));
  const b=sheetRangeBounds(selectedReportRange);
  container?.querySelectorAll("[data-report-select-column]").forEach(header=>header.removeAttribute("data-selected-column"));
  if(b) {
    container?.querySelectorAll("[data-report-cell]").forEach(cell=>{const [r,c]=cell.dataset.reportCell.split(":").map(Number);if(r>=b.r1&&r<=b.r2&&c>=b.c1&&c<=b.c2)cell.classList.add("report-selected-range");});
    container?.querySelectorAll("[data-report-row]").forEach(rowEl=>{const r=Number(rowEl.dataset.reportRow);if(r>=b.r1&&r<=b.r2)rowEl.querySelector(".report-row-number")?.setAttribute("data-selected-row","true");});
    container?.querySelectorAll("[data-report-select-column]").forEach(header=>{const c=Number(header.dataset.reportSelectColumn);if(c>=b.c1&&c<=b.c2)header.setAttribute("data-selected-column","true");});
  }
  syncReportToolbarToSelection(); updateMergeButtonState("report");
  syncTradeBookFormulaBar("report"); syncTradeBookToolbarFromSelection("report");
  if (rebuildHandles) requestAnimationFrame(()=>renderSheetSelectionHandles("report"));
}
function updateBrokerRangeSelection(range, rebuildHandles = true){
  selectedBrokerRange=normalizeSheetRange(range);
  if(selectedBrokerRange){ const a=findMergeAnchor(brokerData.merges,selectedBrokerRange.start.row,selectedBrokerRange.start.column); selectedBrokerCell=a.row+":"+a.column; selectedBrokerColumn=a.column; }
  const container=$("brokerTableContainer");
  container?.querySelectorAll(".report-selected-cell,.report-selected-range").forEach(x=>x.classList.remove("report-selected-cell","report-selected-range"));
  container?.querySelectorAll("[data-selected-row]").forEach(x=>x.removeAttribute("data-selected-row"));
  const b=sheetRangeBounds(selectedBrokerRange);
  container?.querySelectorAll("[data-broker-select-column]").forEach(header=>header.removeAttribute("data-selected-column"));
  if(b) {
    container?.querySelectorAll("[data-broker-cell]").forEach(cell=>{const [r,c]=cell.dataset.brokerCell.split(":").map(Number);if(r>=b.r1&&r<=b.r2&&c>=b.c1&&c<=b.c2)cell.classList.add("report-selected-range");});
    container?.querySelectorAll("[data-broker-row]").forEach(rowEl=>{const r=Number(rowEl.dataset.brokerRow);if(r>=b.r1&&r<=b.r2)rowEl.querySelector(".report-row-number")?.setAttribute("data-selected-row","true");});
    container?.querySelectorAll("[data-broker-select-column]").forEach(header=>{const c=Number(header.dataset.brokerSelectColumn);if(c>=b.c1&&c<=b.c2)header.setAttribute("data-selected-column","true");});
  }
  syncBrokerToolbarToSelection(); updateMergeButtonState("broker");
  syncTradeBookFormulaBar("broker"); syncTradeBookToolbarFromSelection("broker");
  if (rebuildHandles) requestAnimationFrame(()=>renderSheetSelectionHandles("broker"));
}
function enableMobileColumnRangeSelection(selector, kind){
  const dataKey=kind==="report"?"reportSelectColumn":"brokerSelectColumn";
  document.querySelectorAll(selector).forEach(header=>{
    let dragging=false, startCol=null, lastCol=null, pointerId=null;
    const cleanup=(move,up,cancel)=>{
      document.removeEventListener("pointermove",move);
      document.removeEventListener("pointerup",up);
      document.removeEventListener("pointercancel",cancel);
      pointerId=null; startCol=null; lastCol=null;
    };
    header.addEventListener("pointerdown",event=>{
      if(event.target.closest("input,button,.report-resize-handle,.report-column-resize,.report-col-resize")) return;
      if(event.button!==undefined&&event.button!==0) return;
      startCol=Number(header.dataset[dataKey]);
      if(!Number.isFinite(startCol)) return;
      lastCol=startCol; pointerId=event.pointerId; dragging=false;
      try{header.setPointerCapture?.(pointerId);}catch(e){}
      const move=ev=>{
        if(pointerId!==ev.pointerId) return;
        const el=document.elementFromPoint(ev.clientX,ev.clientY)?.closest(selector);
        if(!el || el.closest(".report-table")!==header.closest(".report-table")) return;
        const col=Number(el.dataset[dataKey]);
        if(!Number.isFinite(col)||col===lastCol) return;
        dragging=true; lastCol=col;
        const maxRow=Math.max(0,(kind==="report"?getReportRows():brokerData.rows).length-1);
        const next={start:{row:0,column:startCol},end:{row:maxRow,column:col}};
        if(kind==="report") updateReportRangeSelection(next); else updateBrokerRangeSelection(next);
      };
      const up=ev=>{
        if(pointerId!==ev.pointerId) return;
        if(dragging){
          const a=Math.min(startCol,lastCol), b=Math.max(startCol,lastCol);
          const maxRow=Math.max(0,(kind==="report"?getReportRows():brokerData.rows).length-1);
          const finalRange={start:{row:0,column:a},end:{row:maxRow,column:b}};
          if(kind==="report") updateReportRangeSelection(finalRange); else updateBrokerRangeSelection(finalRange);
          showToast(`${b-a+1} columns selected. Tap Merge to combine them.`);
          const clickState=sheetColumnDragClickState[kind];
          clickState.header=header;
          if(clickState.timer) clearTimeout(clickState.timer);
          clickState.timer=setTimeout(()=>{if(clickState.header===header)clickState.header=null;clickState.timer=null;},350);
        }
        cleanup(move,up,cancel);
      };
      const cancel=ev=>{
        if(pointerId!==ev.pointerId) return;
        cleanup(move,up,cancel);
      };
      document.addEventListener("pointermove",move,{passive:true});
      document.addEventListener("pointerup",up,{passive:true});
      document.addEventListener("pointercancel",cancel,{passive:true});
    },{passive:true});
  });
}


/* ==========================================
   MOBILE RANGE SELECTION (CELLS + ROWS)
   Google Sheets-like contiguous rectangular
   selection by touch drag in any direction.
========================================== */
function enableMobileCellRangeSelection(selector, kind){
  document.querySelectorAll(selector).forEach(input=>{
    let start=null, dragging=false, pointerId=null;
    const getRangeCell = el => {
      const node=el?.closest?.(selector);
      if(!node) return null;
      const key=node.dataset[kind==='report'?'reportInput':'brokerInput'];
      if(!key) return null;
      const [row,column]=key.split(':').map(Number);
      return {row,column};
    };
    input.addEventListener('pointerdown',event=>{
      if(event.button!==0) return;
      const cell=getRangeCell(input); if(!cell) return;
      start=cell; dragging=false; pointerId=event.pointerId;
      try{input.setPointerCapture?.(pointerId);}catch(e){}
      const move=ev=>{
        if(pointerId!==ev.pointerId || !start) return;
        const cell2=getRangeCell(document.elementFromPoint(ev.clientX,ev.clientY));
        if(!cell2) return;
        if(cell2.row!==start.row || cell2.column!==start.column){
          dragging=true;
          ev.preventDefault();
          const range={start,end:cell2};
          if(kind==='report') updateReportRangeSelection(range);
          else updateBrokerRangeSelection(range);
        }
      };
      const up=ev=>{
        if(pointerId!==ev.pointerId) return;
        document.removeEventListener('pointermove',move);
        document.removeEventListener('pointerup',up);
        if(dragging){
          ev.preventDefault();
          showToast('Range selected. Tap Merge to combine the selected cells.');
        }
        start=null; dragging=false; pointerId=null;
      };
      document.addEventListener('pointermove',move,{passive:false});
      document.addEventListener('pointerup',up,{passive:false});
    },{passive:true});
  });
}

function enableMobileRowRangeSelection(selector, kind){
  document.querySelectorAll(selector).forEach(handle=>{
    let startRow=null, dragging=false, pointerId=null;
    handle.addEventListener('pointerdown',event=>{
      if(event.button!==0) return;
      const row=Number(handle.closest('[data-report-row],[data-broker-row]')?.dataset[kind==='report'?'reportRow':'brokerRow']);
      if(!Number.isFinite(row)) return;
      startRow=row; dragging=false; pointerId=event.pointerId;
      try{handle.setPointerCapture?.(pointerId);}catch(e){}
      const move=ev=>{
        if(pointerId!==ev.pointerId || startRow===null) return;
        const el=document.elementFromPoint(ev.clientX,ev.clientY)?.closest(selector);
        if(!el) return;
        const row2=Number(el.closest('[data-report-row],[data-broker-row]')?.dataset[kind==='report'?'reportRow':'brokerRow']);
        if(!Number.isFinite(row2) || row2===startRow) return;
        dragging=true; ev.preventDefault();
        const maxCol=Math.max(0,(kind==='report'?getReportConfig().headings:brokerData.headings).length-1);
        const range={start:{row:startRow,column:0},end:{row:row2,column:maxCol}};
        if(kind==='report') updateReportRangeSelection(range);
        else updateBrokerRangeSelection(range);
      };
      const up=ev=>{
        if(pointerId!==ev.pointerId) return;
        document.removeEventListener('pointermove',move);
        document.removeEventListener('pointerup',up);
        if(dragging){ev.preventDefault();showToast('Rows selected. Tap Merge to combine the selected cells.');}
        startRow=null;dragging=false;pointerId=null;
      };
      document.addEventListener('pointermove',move,{passive:false});
      document.addEventListener('pointerup',up,{passive:false});
    },{passive:true});
  });
}

function mergeIconSVG(unmerge=false){
  if(unmerge){
    return `<svg class="sheet-inline-icon" viewBox="0 0 64 64" aria-hidden="true">
      <g fill="none" stroke="#f2edf2" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M8 20h16M40 20h16M8 44h16M40 44h16"/>
        <path d="M16 32h32"/>
        <path d="M28 26l10 6-10 6M36 26l-10 6 10 6"/>
      </g>
    </svg>`;
  }
  return `<svg class="sheet-inline-icon" viewBox="0 0 64 64" aria-hidden="true">
    <g fill="none" stroke="#f2edf2" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8 20h16M40 20h16M8 44h16M40 44h16"/>
      <path d="M16 32h32"/>
      <path d="M26 26l-10 6 10 6M38 26l10 6-10 6"/>
    </g>
  </svg>`;
}

function updateMergeButtonState(kind){
  const btn = $("tbOcBrokerMergeBtn") || $(kind === "report" ? "reportMergeBtn" : "brokerMergeBtn");
  if (!btn) return;

  const range = kind === "report" ? selectedReportRange : selectedBrokerRange;
  const b = sheetRangeBounds(range);
  const merges = kind === "report"
    ? (getReportConfig().merges || [])
    : (brokerData.merges || []);

  const exact = b && merges.find(m =>
    m.r1 === b.r1 && m.r2 === b.r2 &&
    m.c1 === b.c1 && m.c2 === b.c2
  );

  btn.innerHTML = mergeIconSVG(!!exact);
  btn.title = exact ? "Unmerge selected cells" : "Merge selected cells";
  btn.setAttribute("aria-label", btn.title);
  btn.dataset.mergeState = exact ? "unmerge" : "merge";
}

function mergeRangeIntoModel(kind){
  const isReport=kind==="report", range=isReport?selectedReportRange:selectedBrokerRange, b=sheetRangeBounds(range);
  if(!b || (b.r1===b.r2&&b.c1===b.c2)){showToast("Select two or more cells to merge.");return;}
  const model=isReport?getReportConfig():brokerData; if(!Array.isArray(model.merges))model.merges=[];
  const exact=model.merges.find(m=>m.r1===b.r1&&m.r2===b.r2&&m.c1===b.c1&&m.c2===b.c2);
  if(exact){ if(isReport)pushReportHistory(currentReportPeriod);else pushBrokerHistory(); model.merges=model.merges.filter(m=>m!==exact); if(isReport)saveReportToDatabase().then(renderReportTable);else{saveBrokerData();renderBrokerSheet();} showToast("Cells unmerged."); return; }
  if(model.merges.some(m=>!(b.r2<m.r1||b.r1>m.r2||b.c2<m.c1||b.c1>m.c2))){showToast("Selected range overlaps an existing merged range.");return;}
  if(isReport)pushReportHistory(currentReportPeriod);else pushBrokerHistory();
  const rows=isReport?getReportRows():brokerData.rows;
  for(let r=b.r1;r<=b.r2;r++)for(let c=b.c1;c<=b.c2;c++)if(!(r===b.r1&&c===b.c1)&&rows[r])rows[r][c]="";
  model.merges.push({r1:b.r1,r2:b.r2,c1:b.c1,c2:b.c2});
  if(isReport)saveReportToDatabase().then(renderReportTable).catch(e=>showToast("Merge save failed: "+e.message));else{saveBrokerData();renderBrokerSheet();}
  showToast("Cells merged.");
}
function renderReportTableCore() {
  if (currentSection === "reportsSection") activateTradeBookSheetContext("report");
  installSheetSelectionViewportListeners();
  const container = $("reportTableContainer");
  if (!container) return;
  const rows = getReportRows();
  const config = getReportConfig();
  const count = config.headings.length;
  const headerHTML = config.headings.map((heading,column) => `
    <th data-report-select-column="${column}" style="width:${numberValue(config.widths[column]) || 120}px">
      <div class="sheet-col-letter">${reportColumnName(column)}</div>
      <div class="report-header-content"><input class="report-heading-input" data-report-heading="${column}" value="${safeText(heading)}" aria-label="Column heading ${column+1}"></div>
      <span class="report-resize-handle" data-resize-column="${column}"></span>
    </th>`).join("");
  if (!Number.isInteger(config.sheetRowCount) || config.sheetRowCount < 1) config.sheetRowCount = Math.max(30, rows.length + 10);
  config.sheetRowCount = Math.max(config.sheetRowCount, rows.length);
  const visibleRows = config.sheetRowCount;
  const bodyHTML = Array.from({length:visibleRows},(_,rowIndex) => {
    const row = rows[rowIndex] || Array(count).fill("");
    const height = numberValue(config.rowHeights[rowIndex]) || 40;
    const cells = [];
    for(let column=0;column<count;column++){
      const heading=config.headings[column];
      const merge=findMergeAt(config.merges||[],rowIndex,column);
      if(merge && (rowIndex!==merge.r1 || column!==merge.c1)) continue;
      const key=rowIndex+":"+column;
      const merged={...config.defaultStyle,...(config.columnStyles[column]||{}),...(config.cells[key]||{})};
      const css=[merged.color?"color:"+merged.color:"",merged.background?"background:"+merged.background:"",merged.fontSize?"font-size:"+merged.fontSize+"px":"",merged.fontFamily?"font-family:"+merged.fontFamily:"",merged.bold?"font-weight:bold":"",merged.italic?"font-style:italic":"",merged.align?"text-align:"+merged.align:"",merged.vertical?"vertical-align:"+merged.vertical:"",merged.wrap===false?"white-space:nowrap":"white-space:pre-wrap"].filter(Boolean).join(";");
      const colspan=merge?merge.c2-merge.c1+1:1, rowspan=merge?merge.r2-merge.r1+1:1;
      cells.push(`<td colspan="${colspan}" rowspan="${rowspan}" style="${css};height:${height}px" data-report-cell="${key}"><textarea readonly class="report-cell-input" data-report-input="${key}" aria-label="${safeText(heading)} row ${rowIndex+1}" style="${css}">${safeText(tradeBookDisplayCell("report",rowIndex,column))}</textarea></td>`);
    }
    return `<tr data-report-row="${rowIndex}" style="height:${height}px"><td class="report-row-number"><span>${rowIndex+1}</span><span class="report-row-resize" data-resize-row="${rowIndex}"></span></td>${cells.join("")}</tr>`;
  }).join("");
  container.innerHTML=`<table class="report-table"><thead><tr><th class="report-row-number sheet-corner">#</th>${headerHTML}</tr></thead><tbody>${bodyHTML}</tbody></table>`;
  attachReportCellEvents();
  if(selectedReportRange) updateReportRangeSelection(selectedReportRange,false);
  requestAnimationFrame(()=>{ renderSheetSelectionHandles("report"); restoreTradeBookEditFocus("report"); });
}

function renderReportTable() {
  const container = $("reportTableContainer");
  if (!container) return;
  try {
    renderReportTableCore();
    if (!container.querySelector(".report-table")) throw new Error("The Reports sheet table was not created.");
    container.dataset.tradebookSheetBuild = "native-v2";
    const status = $("reportOpenCalcStatus");
    if (status && !/Saved|Saving|Failed/.test(status.textContent || "")) status.textContent = "TradeBook Native Sheet v2";
  } catch (error) {
    console.error("TradeBook Reports Sheet render failed:", error);
    container.innerHTML = `<div class="sheet-render-error" role="alert"><strong>TradeBook Reports Sheet could not be displayed.</strong><span>${safeText(error?.message || "Unknown rendering error")}</span><small>Refresh the page after confirming the latest TradeBook files are deployed.</small></div>`;
    const status = $("reportOpenCalcStatus");
    if (status) status.textContent = "Sheet failed to load";
  }
}

/* ==========================================
   REPORT EXPORT
========================================== */

function getCurrentReportExportTitle() {
  const modeName = currentMode === "intraday" ? "Intraday Trading" : currentMode === "swing" ? "Swing Trading" : "Long Term Trading";
  const periodName = String(currentReportPeriod || "daily").charAt(0).toUpperCase() + String(currentReportPeriod || "daily").slice(1);
  return `${modeName} - ${periodName} Report`;
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportCurrentReportCSV() {
  captureReportInputs();
  const rows = getReportRows();
  const config = getReportConfig();
  const output = [config.headings.map(csvEscape).join(",")];
  rows.forEach(row => {
    output.push(config.headings.map((_, i) => csvEscape(row[i] || "")).join(","));
  });
  const blob = new Blob(["\ufeff" + output.join("\r\n")], {type:"text/csv;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = getCurrentReportExportTitle().replace(/[^a-z0-9]+/gi,"-").toLowerCase() + ".csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("CSV exported.");
}

function exportCurrentReportPDF() {
  captureReportInputs();
  const rows = getReportRows();
  const config = getReportConfig();
  const title = getCurrentReportExportTitle();
  downloadPDF(title.replace(/[^a-z0-9]+/gi,"-").toLowerCase()+".pdf", title, config.headings, rows);
}


/* ==========================================
   REPORT COLUMN MANAGEMENT
========================================== */

async function addReportColumn() {
  const heading = prompt("Enter new column heading:");
  if (heading === null) return;
  const name = heading.trim();
  if (!name) {
    showToast("Column heading cannot be empty.");
    return;
  }

  captureReportInputs();
  pushReportHistory(currentReportPeriod);
  const period = currentReportPeriod;
  const rowsBefore = deepClone(getReportRows(period));
  const configBefore = deepClone(getReportConfig(period));
  const config = getReportConfig(period);
  const rows = getReportRows(period);
  config.headings.push(name);
  config.widths.push(108);
  rows.forEach(row => row.push(""));

  try {
    await saveReportToDatabase();
    renderReportTable();
    showToast("New column added.");
  } catch(error) {
    reportData[period] = rowsBefore;
    reportSettings[period] = configBefore;
    renderReportTable();
    showToast("Column add failed: " + error.message);
  }
}

async function editReportColumn() {
  if (selectedReportColumn === null) {
    showToast("Select a column heading first.");
    return;
  }
  const config = getReportConfig();
  const index = selectedReportColumn;
  if (index < 0 || index >= config.headings.length) return;
  const updated = prompt("Edit column heading:",config.headings[index]);
  if (updated === null) return;
  if (!updated.trim()) {
    showToast("Column heading cannot be empty.");
    return;
  }

  captureReportInputs();
  pushReportHistory(currentReportPeriod);
  const period = currentReportPeriod;
  const configBefore = deepClone(getReportConfig(period));
  getReportConfig(period).headings[index] = updated.trim();
  try {
    await saveReportToDatabase();
    renderReportTable();
    selectedReportColumn = index;
    showToast("Column heading updated.");
  } catch(error) {
    reportSettings[period] = configBefore;
    renderReportTable();
    showToast("Column edit failed: " + error.message);
  }
}

async function deleteReportColumn() {
  if (selectedReportColumn === null) {
    showToast("Select a column heading first.");
    return;
  }

  const config = getReportConfig();
  const index = selectedReportColumn;

  if (config.headings.length <= 1) {
    showToast("At least one report column must remain.");
    return;
  }

  if (!confirm("Delete column '" + config.headings[index] +
      "' and all its values from this report period?")) return;

  captureReportInputs();
  pushReportHistory(currentReportPeriod);
  const period = currentReportPeriod;
  const rowsBefore = deepClone(getReportRows(period));
  const configBefore = deepClone(getReportConfig(period));

  config.headings.splice(index,1);
  config.widths.splice(index,1);

  getReportRows().forEach(row => row.splice(index,1));

  const remapped = {};
  Object.entries(config.cells).forEach(([key,value]) => {
    const [row,column] = key.split(":").map(Number);
    if (column < index) remapped[key] = value;
    if (column > index) remapped[row + ":" + (column - 1)] = value;
  });
  config.cells = remapped;

  const newStyles = {};
  Object.entries(config.columnStyles).forEach(([key,value]) => {
    const column = Number(key);
    if (column < index) newStyles[column] = value;
    if (column > index) newStyles[column - 1] = value;
  });
  config.columnStyles = newStyles;
  remapReportMergesForColumnDelete(config,index);

  selectedReportColumn = null;
  selectedReportCell = null;

  try {
    await saveReportToDatabase();
    renderReportTable();
    showToast("Column deleted.");
  } catch(error) {
    reportData[period] = rowsBefore;
    reportSettings[period] = configBefore;
    renderReportTable();
    showToast("Column delete failed: " + error.message);
  }
}

/* ==========================================
   REPORT DATA SAVING
========================================== */

function saveReportCell(rowIndex,column,value) {
  const rows = getReportRows();
  const config = getReportConfig();
  while (rows.length <= rowIndex) rows.push(Array(config.headings.length).fill(""));
  while (rows[rowIndex].length < config.headings.length) rows[rowIndex].push("");
  rows[rowIndex][column] = value;
  config.sheetRowCount = Math.max(Number(config.sheetRowCount) || 30, rowIndex + 1);
  clearTimeout(tradeBookSheetCellSaveTimer);
  tradeBookSheetCellSaveTimer = setTimeout(() => {
    saveReportToDatabase().then(() => {
      const status = $("reportOpenCalcStatus");
      if (status) status.textContent = "Saved on this device";
    }).catch(error => {
      const status = $("reportOpenCalcStatus");
      if (status) status.textContent = "Save failed — use Save to retry";
      console.error("TradeBook report cell autosave failed:", error);
    });
  }, 450);
}

function captureReportInputs() {
  const existingRows = getReportRows();
  document.querySelectorAll("[data-report-input]").forEach(input => {
    const [row,column] = input.dataset.reportInput.split(":").map(Number);
    if (row < existingRows.length || input.value !== "") saveReportCell(row,column,input.value);
  });

  document.querySelectorAll("[data-report-heading]").forEach(input => {
    const column = Number(input.dataset.reportHeading);
    const config = getReportConfig();
    if (column < 5) {
      config.headings[column] =
        input.value.trim() || REPORT_HEADINGS[currentReportPeriod][column];
    } else {
      config.headings[column] = input.value.trim() || "New Column";
    }
  });
}

async function addReportRow() {
  pushReportHistory(currentReportPeriod);
  captureReportInputs();
  const rows = getReportRows();
  const config = getReportConfig();
  const oldLength = rows.length;

  rows.push(Array(config.headings.length).fill(""));

  try {
    await saveReportToDatabase();
    renderReportTable();
    showToast("Report row added.");
  } catch(error) {
    rows.splice(oldLength,1);
    renderReportTable();
    showToast("Save failed: " + error.message);
  }
}

async function insertReportRowBelowSelected() {
  captureReportInputs();
  pushReportHistory(currentReportPeriod);
  const period = currentReportPeriod;
  const rowsBefore = deepClone(getReportRows(period));
  const configBefore = deepClone(getReportConfig(period));
  const rows = getReportRows(period);
  const config = getReportConfig(period);
  let insertIndex = rows.length;

  if (selectedReportCell) {
    const selectedRow = Number(String(selectedReportCell).split(":")[0]);
    if (Number.isFinite(selectedRow)) insertIndex = Math.min(rows.length, selectedRow + 1);
  }

  rows.splice(insertIndex, 0, Array(config.headings.length).fill(""));

  const newCells = {};
  Object.entries(config.cells).forEach(([key,value]) => {
    const [row,column] = key.split(":").map(Number);
    const nextRow = row >= insertIndex ? row + 1 : row;
    newCells[nextRow + ":" + column] = value;
  });
  config.cells = newCells;

  const newHeights = {};
  Object.entries(config.rowHeights).forEach(([key,value]) => {
    const row = Number(key);
    const nextRow = row >= insertIndex ? row + 1 : row;
    newHeights[nextRow] = value;
  });
  newHeights[insertIndex] = 44;
  config.rowHeights = newHeights;
  remapReportMergesForRowInsert(config,insertIndex);

  try {
    await saveReportToDatabase();
    selectedReportCell = insertIndex + ":0";
    selectedReportColumn = null;
    renderReportTable();
    showToast("Row inserted below selected row.");
  } catch(error) {
    reportData[period] = rowsBefore;
    reportSettings[period] = configBefore;
    renderReportTable();
    showToast("Row insert failed: " + error.message);
  }
}

async function insertReportColumnRightOfSelected() {
  captureReportInputs();
  pushReportHistory(currentReportPeriod);
  const period = currentReportPeriod;
  const rowsBefore = deepClone(getReportRows(period));
  const configBefore = deepClone(getReportConfig(period));
  const config = getReportConfig(period);
  const rows = getReportRows(period);
  let insertIndex = config.headings.length;

  if (selectedReportColumn !== null) {
    insertIndex = Math.min(config.headings.length, Number(selectedReportColumn) + 1);
  }

  config.headings.splice(insertIndex, 0, "New Column");
  config.widths.splice(insertIndex, 0, 120);

  const newStyles = {};
  Object.entries(config.columnStyles).forEach(([key,value]) => {
    const column = Number(key);
    const nextColumn = column >= insertIndex ? column + 1 : column;
    newStyles[nextColumn] = value;
  });
  config.columnStyles = newStyles;

  const newCells = {};
  Object.entries(config.cells).forEach(([key,value]) => {
    const [row,column] = key.split(":").map(Number);
    const nextColumn = column >= insertIndex ? column + 1 : column;
    newCells[row + ":" + nextColumn] = value;
  });
  config.cells = newCells;

  rows.forEach(row => row.splice(insertIndex, 0, ""));
  remapReportMergesForColumnInsert(config,insertIndex);

  try {
    await saveReportToDatabase();
    selectedReportColumn = insertIndex;
    selectedReportCell = null;
    renderReportTable();
    showToast("Column inserted to the right of selected column.");
  } catch(error) {
    reportData[period] = rowsBefore;
    reportSettings[period] = configBefore;
    renderReportTable();
    showToast("Column insert failed: " + error.message);
  }
}

async function deleteReportRow(index = null, options = {}) {
  const period = currentReportPeriod;
  const targetIndex = Number.isInteger(index) ? index : getSelectedTradeBookRowIndex("report");
  const container = $("reportTableContainer");
  const visibleRow = Number.isInteger(targetIndex) ? container?.querySelector(`[data-report-row="${targetIndex}"]`) : null;
  const initialRows = getReportRows(period);
  const initialConfig = getReportConfig(period);
  const visibleCount = Number.isInteger(initialConfig.sheetRowCount) ? initialConfig.sheetRowCount : Math.max(30, initialRows.length + 10);
  if (targetIndex === null || !Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= visibleCount || !visibleRow) {
    showToast("Select a visible report row first.");
    return false;
  }
  if (!options.confirmed) {
    let confirmed = false;
    try { confirmed = window.confirm(`Delete ${period} report row ${targetIndex + 1}? The rows below it will move up.`); }
    catch (error) { showToast("Could not open delete confirmation: " + (error?.message || error)); return false; }
    if (!confirmed) return false;
  }
  captureReportInputs();
  clearTimeout(tradeBookSheetCellSaveTimer);
  tradeBookSheetCellSaveTimer = null;
  const rows = getReportRows(period);
  const config = getReportConfig(period);
  const rowsBefore = deepClone(rows);
  const configBefore = deepClone(config);
  const selectionBefore = {cell:selectedReportCell,column:selectedReportColumn,range:deepClone(selectedReportRange)};
  try {
    pushReportHistory(period);
    const previousLength = rows.length;
    const previousVisibleCount = Math.max(visibleCount, previousLength);
    if (targetIndex < rows.length) deleteTradeBookRowFromModel(rows, config, targetIndex);
    else remapTradeBookRowMetadataAfterDelete(config, targetIndex);
    config.sheetRowCount = Math.max(1, previousVisibleCount - 1);
    if (rows.length > config.sheetRowCount) config.sheetRowCount = rows.length;
    if (rows.length !== previousLength - (targetIndex < previousLength ? 1 : 0)) throw new Error("The selected report row was not removed correctly.");
    selectedReportCell = null; selectedReportColumn = null; selectedReportRange = null;
    saveReportsLocally();
    renderReportTable();
    const status = $("reportOpenCalcStatus");
    if (status) status.textContent = "Saving deleted row…";
    await saveReportToDatabase();
    if (status) status.textContent = "Saved on this device";
    showToast(`${period.charAt(0).toUpperCase() + period.slice(1)} report row ${targetIndex + 1} deleted.`);
    return true;
  } catch (error) {
    reportData[period] = rowsBefore; reportSettings[period] = configBefore;
    selectedReportCell = selectionBefore.cell; selectedReportColumn = selectionBefore.column; selectedReportRange = selectionBefore.range;
    saveReportsLocally(); renderReportTable();
    const status = $("reportOpenCalcStatus");
    if (status) status.textContent = "Delete failed — use Save to retry";
    showToast("Row delete failed: " + (error?.message || error));
    return false;
  }
}
async function saveReportColumn(column) {
  captureReportInputs();
  await saveReportToDatabase();
  showToast("Column saved.");
}

async function saveAllReportData() {
  captureReportInputs();
  await saveReportToDatabase();

  if ($("reportMessage")) {
    $("reportMessage").textContent = "Report saved successfully.";
  }
  showToast("Report saved.");
}

/* ==========================================
   REPORT CELL EVENTS
========================================== */

function attachReportCellEvents() {

  document.querySelectorAll("[data-report-cell]").forEach(cell => {
    cell.addEventListener("click", event => {
      if (event.target.closest("textarea,input,button")) return;
      const [row,column] = cell.dataset.reportCell.split(":").map(Number);
      updateReportRangeSelection({start:{row,column},end:{row,column}});
      requestAnimationFrame(() => syncReportToolbarToSelection());
    });
  });

  document.querySelectorAll("[data-report-row]").forEach(rowEl => {
    rowEl.querySelector(".report-row-number")?.addEventListener("click", () => {
      const row = Number(rowEl.dataset.reportRow);
      if (!Number.isFinite(row)) return;
      updateReportRangeSelection({start:{row,column:0},end:{row,column:Math.max(0,getReportConfig().headings.length-1)}});
      showToast("Row selected.");
    });
  });

  document.querySelectorAll("[data-report-input]").forEach(input => {
    bindTradeBookCellEditing(input,"report");
    input.addEventListener("focus",() => {
      const [fr,fc]=input.dataset.reportInput.split(":").map(Number);
      updateReportRangeSelection({start:{row:fr,column:fc},end:{row:fr,column:fc}},false);
      requestAnimationFrame(()=>renderSheetSelectionHandles("report"));
    });

    input.addEventListener("input",() => {
      const [row,column] = input.dataset.reportInput.split(":").map(Number);
      saveReportCell(row,column,input.value);
      syncTradeBookFormulaBar("report");
    });
  });

  document.querySelectorAll("[data-report-input]").forEach(input => {
    input.addEventListener("paste", event => {
      const text = event.clipboardData?.getData("text/plain") || "";
      if (!text.includes("\t") && !text.includes("\n")) return;
      event.preventDefault();
      pushReportHistory(currentReportPeriod);
      const [startRow,startCol] = input.dataset.reportInput.split(":").map(Number);
      const matrix = text.replace(/\r/g, "").split("\n").map(line => line.split("\t"));
      const rows = getReportRows();
      const config = getReportConfig();
      matrix.forEach((values,rOffset) => {
        const r = startRow + rOffset;
        while (rows.length <= r) rows.push(Array(config.headings.length).fill(""));
        values.forEach((value,cOffset) => {
          const c = startCol + cOffset;
          while (config.headings.length <= c) {
            const newCol = config.headings.length;
            config.headings.push("New Column");
            config.widths.push(108);
            delete config.columnStyles[newCol];
          }
          while (rows[r].length <= c) rows[r].push("");
          rows[r][c] = value;
        });
      });
      saveReportToDatabase().then(renderReportTable).catch(error => showToast("Paste save failed: " + error.message));
    });
  });

  document.querySelectorAll("[data-report-select-column]").forEach(header => {
    header.addEventListener("click",event => {
      const dragClick=sheetColumnDragClickState.report;
      if(dragClick.header===header){dragClick.header=null;if(dragClick.timer)clearTimeout(dragClick.timer);dragClick.timer=null;event.preventDefault();event.stopImmediatePropagation();return;}
      if (event.target.closest("button,input,.report-resize-handle")) return;

      const col=Number(header.dataset.reportSelectColumn);
      const maxRow=Math.max(0,getReportRows().length-1);
      if(event.shiftKey&&selectedReportColumn!==null){
        updateReportRangeSelection({start:{row:0,column:selectedReportColumn},end:{row:maxRow,column:col}});
      } else {
        updateReportRangeSelection({start:{row:0,column:col},end:{row:maxRow,column:col}});
      }
      showToast("Column selected. Drag the ↔ handle at the header edge to resize.");
    });
  });

  document.querySelectorAll("[data-report-heading]").forEach(input => {
    input.addEventListener("focus",() => {
      pushReportHistory(currentReportPeriod);
      selectedReportColumn = Number(input.dataset.reportHeading);
      selectedReportCell = null;
      selectedReportRange = null;
      const container=$("reportTableContainer");
      container?.querySelectorAll(".report-selected-cell,.report-selected-range").forEach(cell=>cell.classList.remove("report-selected-cell","report-selected-range"));
      container?.querySelectorAll("[data-report-select-column]").forEach(header=>header.removeAttribute("data-selected-column"));
      clearSheetSelectionHandles();
      syncReportToolbarToSelection();
    });

    input.addEventListener("change",async () => {
      const column = Number(input.dataset.reportHeading);
      const config = getReportConfig();

      config.headings[column] = input.value.trim() ||
        (column < 5
          ? REPORT_HEADINGS[currentReportPeriod][column]
          : "New Column");

      try {
        await saveReportToDatabase();
      } catch(error) {
        showToast("Heading save failed: " + error.message);
      }
    });
  });

  document.querySelectorAll("[data-delete-report-row]").forEach(button => {
    button.addEventListener("click",() => {
      deleteReportRow(Number(button.dataset.deleteReportRow))
        .catch(error => showToast("Row delete failed: " + (error?.message || error)));
    });
  });

  attachColumnResizeEvents();
  attachRowResizeEvents();
}

/* ==========================================
   REPORT RESIZING
========================================== */

document.addEventListener("keydown", event => {
  const active = document.activeElement?.closest?.("[data-report-input]");
  if (!active) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
    const text = active.value || "";
    navigator.clipboard?.writeText(text).catch(() => {});
  }
});

function attachColumnResizeEvents() {
  document.querySelectorAll("[data-resize-column]").forEach(handle => {
    handle.addEventListener("pointerdown",event => {
      pushReportHistory(currentReportPeriod);
      event.preventDefault();
      event.stopPropagation();
      try { handle.setPointerCapture?.(event.pointerId); } catch (e) {}

      const column = Number(handle.dataset.resizeColumn);
      const config = getReportConfig();
      const startX = event.clientX;
      const startWidth = numberValue(config.widths[column]) || 150;

      let raf = 0;
      let currentClientX = startX;
      const applyWidth = () => {
        raf = 0;
        config.widths[column] = Math.max(80,startWidth + currentClientX - startX);
        const table = $("reportTableContainer")?.querySelector("table");
        if (table) {
          table.querySelectorAll("tr").forEach(row => {
            const cell = row.children[column + 1];
            if (cell) cell.style.width = config.widths[column] + "px";
          });
        }
      };
      const move = moveEvent => {
        currentClientX = moveEvent.clientX;
        if (!raf) raf = requestAnimationFrame(applyWidth);
      };

      const end = async () => {
        if (raf) { cancelAnimationFrame(raf); applyWidth(); }
        document.removeEventListener("pointermove",move);
        document.removeEventListener("pointerup",end);
        document.removeEventListener("pointercancel",end);
        try {
          await saveReportToDatabase();
        } catch(error) {
          showToast("Column width save failed: " + error.message);
        }
      };

      document.addEventListener("pointermove",move,{passive:false});
      document.addEventListener("pointerup",end,{once:true});
      document.addEventListener("pointercancel",end,{once:true});
    });
  });
}

function attachRowResizeEvents() {
  document.querySelectorAll("[data-resize-row]").forEach(handle => {
    handle.addEventListener("pointerdown",event => {
      pushReportHistory(currentReportPeriod);
      event.preventDefault();

      const rowIndex = Number(handle.dataset.resizeRow);
      const row = handle.closest("tr");
      const startY = event.clientY;
      const startHeight = row?.getBoundingClientRect().height || 44;
      const config = getReportConfig();

      const move = moveEvent => {
        const height = Math.max(32,startHeight + moveEvent.clientY - startY);
        config.rowHeights[rowIndex] = height;
        if (row) row.style.height = height + "px";
      };

      const end = async () => {
        document.removeEventListener("pointermove",move);
        document.removeEventListener("pointerup",end);
        try {
          await saveReportToDatabase();
        } catch(error) {
          showToast("Row height save failed: " + error.message);
        }
      };

      document.addEventListener("pointermove",move);
      document.addEventListener("pointerup",end);
    });
  });
}

/* ==========================================
   REPORT FORMATTING
========================================== */

function getSelectedReportCells() {
  if (!selectedReportCell) return [];
  const [row,column] = selectedReportCell.split(":").map(Number);
  return [{row,column}];
}

function getReportInheritanceStyle() {
  const config = getReportConfig();
  if (selectedReportCell) {
    const [row,column] = selectedReportCell.split(":").map(Number);
    return cloneSpreadsheetStyle({
      ...(config.columnStyles[column] || {}),
      ...(config.cells[row + ":" + column] || {})
    });
  }
  if (selectedReportColumn !== null) {
    return cloneSpreadsheetStyle(config.columnStyles[selectedReportColumn] || config.defaultStyle);
  }
  return cloneSpreadsheetStyle(config.defaultStyle);
}

function readRenderedSpreadsheetStyle(target, fallback) {
  const style = cloneSpreadsheetStyle(fallback);
  if (!target) return style;
  const computed = getComputedStyle(target);
  const inline = target.style || {};
  const rgbToHex = rgb => {
    const m = String(rgb).match(/\d+(?:\.\d+)?/g);
    if (!m || m.length < 3) return null;
    return "#" + m.slice(0,3).map(v => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2,"0")).join("");
  };
  const fontSize = parseFloat(inline.fontSize) || parseFloat(computed.fontSize);
  if (Number.isFinite(fontSize)) style.fontSize = Math.round(fontSize);
  const family = inline.fontFamily || computed.fontFamily;
  if (family) style.fontFamily = String(family).split(",")[0].trim().replace(/^['"]|['"]$/g, "");
  const color = inline.color || computed.color;
  const background = inline.backgroundColor || computed.backgroundColor;
  style.color = rgbToHex(color) || style.color;
  style.background = rgbToHex(background) || style.background;
  style.align = inline.textAlign || computed.textAlign || style.align;
  style.vertical = inline.verticalAlign || computed.verticalAlign || style.vertical;
  const whiteSpace = inline.whiteSpace || computed.whiteSpace;
  style.wrap = whiteSpace !== "nowrap";
  style.bold = inline.fontWeight ? Number(inline.fontWeight) >= 600 || inline.fontWeight === "bold" : (Number(computed.fontWeight) >= 600 || computed.fontWeight === "bold");
  style.italic = inline.fontStyle ? inline.fontStyle === "italic" : computed.fontStyle === "italic";
  return style;
}

function syncReportToolbarToSelection() {
  const config = getReportConfig();
  let style = cloneSpreadsheetStyle(config.defaultStyle);

  if (selectedReportCell) {
    const [row, column] = selectedReportCell.split(":").map(Number);
    const stored = {
      ...(config.columnStyles[column] || {}),
      ...(config.cells[row + ":" + column] || {})
    };
    style = cloneSpreadsheetStyle(stored);
    const input = document.querySelector(`[data-report-input="${row}:${column}"]`);
    const target = input || document.querySelector(`[data-report-cell="${row}:${column}"]`);
    style = readRenderedSpreadsheetStyle(target, style);
  } else if (selectedReportColumn !== null) {
    style = cloneSpreadsheetStyle(config.columnStyles[selectedReportColumn] || config.defaultStyle);
    // When a column is selected, use the first existing cell in that column
    // only if the column itself has no explicit style. This prevents an old
    // toolbar value from leaking into a newly selected column.
    if (!config.columnStyles[selectedReportColumn] && getReportRows().length) {
      const target = document.querySelector(`[data-report-input="0:${selectedReportColumn}"]`);
      if (target) style = readRenderedSpreadsheetStyle(target, style);
    }
  }

  const size = $("reportFontSize"), family = $("reportFontFamily"), textColor = $("reportTextColor"), cellColor = $("reportCellColor");
  if (size) size.value = String(style.fontSize);
  if (family) family.value = style.fontFamily;
  if (textColor && /^#[0-9a-f]{6}$/i.test(style.color)) textColor.value = style.color;
  if (cellColor && /^#[0-9a-f]{6}$/i.test(style.background)) cellColor.value = style.background;
  updateSpreadsheetColorSwatch("reportText", style.color);
  updateSpreadsheetColorSwatch("reportBackground", style.background);
  document.querySelectorAll("[data-report-halign]").forEach(btn => btn.classList.toggle("active", btn.dataset.reportHalign === style.align));
  document.querySelectorAll("[data-report-valign]").forEach(btn => btn.classList.toggle("active", btn.dataset.reportValign === style.vertical));
  $("reportBoldBtn")?.classList.toggle("active", !!style.bold);
  $("reportItalicBtn")?.classList.toggle("active", !!style.italic);
  $("reportWrapBtn")?.classList.toggle("active", style.wrap !== false);
}

function syncBrokerToolbarToSelection() {
  let style = cloneSpreadsheetStyle(brokerData.defaultStyle);

  if (selectedBrokerCell) {
    const [row, column] = selectedBrokerCell.split(":").map(Number);
    const stored = {
      ...(brokerData.columnStyles[column] || {}),
      ...(brokerData.cells[row + ":" + column] || {})
    };
    style = cloneSpreadsheetStyle(stored);
    const input = document.querySelector(`[data-broker-input="${row}:${column}"]`);
    const target = input || document.querySelector(`[data-broker-cell="${row}:${column}"]`);
    style = readRenderedSpreadsheetStyle(target, style);
  } else if (selectedBrokerColumn !== null) {
    style = cloneSpreadsheetStyle(brokerData.columnStyles[selectedBrokerColumn] || brokerData.defaultStyle);
    if (!brokerData.columnStyles[selectedBrokerColumn] && brokerData.rows.length) {
      const target = document.querySelector(`[data-broker-input="0:${selectedBrokerColumn}"]`);
      if (target) style = readRenderedSpreadsheetStyle(target, style);
    }
  }

  const size = $("brokerFontSize"), family = $("brokerFontFamily"), textColor = $("brokerTextColor"), cellColor = $("brokerCellColor");
  if (size) size.value = String(style.fontSize);
  if (family) family.value = style.fontFamily;
  if (textColor && /^#[0-9a-f]{6}$/i.test(style.color)) textColor.value = style.color;
  if (cellColor && /^#[0-9a-f]{6}$/i.test(style.background)) cellColor.value = style.background;
  updateSpreadsheetColorSwatch("brokerText", style.color);
  updateSpreadsheetColorSwatch("brokerBackground", style.background);
  document.querySelectorAll("[data-broker-halign]").forEach(btn => btn.classList.toggle("active", btn.dataset.brokerHalign === style.align));
  document.querySelectorAll("[data-broker-valign]").forEach(btn => btn.classList.toggle("active", btn.dataset.brokerValign === style.vertical));
  $("brokerBoldBtn")?.classList.toggle("active", !!style.bold);
  $("brokerItalicBtn")?.classList.toggle("active", !!style.italic);
  $("brokerWrapBtn")?.classList.toggle("active", style.wrap !== false);
}

function applyReportFormatting(property,value) {
  pushReportHistory(currentReportPeriod);
  const config = getReportConfig();
  const selected = getSelectedReportCells();

  if (selected.length) {
    selected.forEach(({row,column}) => {
      const key = row + ":" + column;
      config.cells[key] = config.cells[key] || {};
      config.cells[key][property] = value;
    });
  } else if (selectedReportColumn !== null) {
    const column = selectedReportColumn;
    config.columnStyles[column] = config.columnStyles[column] || {};
    config.columnStyles[column][property] = value;
  } else {
    showToast("Select a cell or column first.");
    return;
  }

  saveReportToDatabase()
    .then(() => { renderReportTable(); syncReportToolbarToSelection(); })
    .catch(error => showToast("Formatting save failed: " + error.message));
}

function resetReportFormatting(){
  const config=getReportConfig();
  const selected=getSelectedReportCells();
  if(!selected.length && selectedReportColumn===null){showToast("Select a cell or column first.");return;}
  pushReportHistory(currentReportPeriod);
  if(selected.length){
    selected.forEach(({row,column})=>{
      config.cells[row+":"+column]=cloneSpreadsheetStyle();
    });
  }else if(selectedReportColumn!==null){
    delete config.columnStyles[selectedReportColumn];
  }
  saveReportToDatabase().then(()=>{renderReportTable();syncReportToolbarToSelection();showToast("Formatting reset to default.");}).catch(error=>showToast("Formatting reset failed: "+error.message));
}

function toggleReportFormatting(property) {
  pushReportHistory(currentReportPeriod);
  const config = getReportConfig();
  const selected = getSelectedReportCells();
  let value;

  if (selected.length) {
    const {row,column} = selected[0];
    const key = row + ":" + column;
    const current = config.cells[key]?.[property] ?? config.columnStyles[column]?.[property] ?? SPREADSHEET_DEFAULT_STYLE[property];
    value = !current;
    selected.forEach(({row,column}) => {
      const k = row + ":" + column;
      config.cells[k] = config.cells[k] || {};
      config.cells[k][property] = value;
    });
  } else if (selectedReportColumn !== null) {
    const column = selectedReportColumn;
    const st = config.columnStyles[column] || (config.columnStyles[column] = {});
    value = !(st[property] ?? SPREADSHEET_DEFAULT_STYLE[property]);
    st[property] = value;
  } else {
    showToast("Select a cell or column first.");
    return;
  }

  saveReportToDatabase()
    .then(() => { renderReportTable(); syncReportToolbarToSelection(); })
    .catch(error => showToast(error.message));
}

/* ==========================================
   GOOGLE DRIVE CONNECTION - CLOUDFLARE WORKER
========================================== */

function getDriveConnection() {
  return readJSON(DRIVE_CONNECTION_KEY, null);
}

function saveDriveConnection(data) {
  writeJSON(DRIVE_CONNECTION_KEY, data);
}

function showDriveMessage(message, isError = false) {
  const element = $("driveMessage");
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error", Boolean(isError));
  element.classList.toggle("success", !isError);
}

function currentDriveUser() {
  const user = auth?.currentUser;
  if (!user || !activeStorageUid || user.uid !== activeStorageUid) {
    throw new Error("Sign in to your TradeBook account before using Google Drive.");
  }
  return user;
}

// All Drive access is server-side. The browser sends only a Firebase ID token;
// Google refresh tokens and OAuth client secrets remain encrypted in Worker KV.
async function driveWorkerRequest(path, options = {}) {
  const user = currentDriveUser();
  const idToken = await user.getIdToken();
  const method = String(options.method || "GET").toUpperCase();
  const hasBody = options.body !== undefined && options.body !== null;
  const payload = hasBody
    ? (typeof options.body === "string" ? options.body : JSON.stringify(options.body))
    : null;

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, DRIVE_WORKER_URL + path, true);
    xhr.timeout = 300000;
    xhr.setRequestHeader("Authorization", "Bearer " + idToken);
    if (hasBody) xhr.setRequestHeader("Content-Type", "application/json");

    if (typeof options.onUploadProgress === "function") {
      xhr.upload.onprogress = event => {
        if (event.lengthComputable) options.onUploadProgress(event.loaded, event.total);
      };
    }
    if (typeof options.onUploadComplete === "function") {
      xhr.upload.onload = options.onUploadComplete;
    }
    if (typeof options.onDownloadProgress === "function") {
      xhr.onprogress = event => {
        if (event.lengthComputable) options.onDownloadProgress(event.loaded, event.total);
      };
    }

    xhr.onload = () => {
      let data = {};
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : {}; }
      catch (_) { return reject(new Error("The Drive Worker returned an unreadable response.")); }
      if (xhr.status < 200 || xhr.status >= 300 || data?.ok === false) {
        return reject(new Error(data?.error || "Google Drive request failed (HTTP " + xhr.status + ")."));
      }
      resolve(data);
    };
    xhr.onerror = () => reject(new Error("Could not reach the Google Drive service. Check your internet connection."));
    xhr.ontimeout = () => reject(new Error("Google Drive request timed out. Please try again."));
    xhr.onabort = () => reject(new Error("Google Drive request was cancelled."));
    xhr.send(payload);
  });
}

function formatDriveDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

function formatDriveSize(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function renderDriveBackupFiles() {
  const select = $("driveBackupSelect");
  const list = $("driveBackupList");
  if (select) {
    const previous = select.value || driveBackupFileId || "";
    select.innerHTML = "";
    if (!driveBackupFiles.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No backup found in Google Drive";
      select.appendChild(option);
    } else {
      driveBackupFiles.forEach(file => {
        const option = document.createElement("option");
        option.value = file.id;
        option.textContent = `${file.name} — ${formatDriveDate(file.modifiedTime)}`;
        select.appendChild(option);
      });
      if (driveBackupFiles.some(file => file.id === previous)) select.value = previous;
      else select.selectedIndex = 0;
      driveBackupFileId = select.value || null;
    }
    select.disabled = !driveBackupFiles.length || !getDriveConnection()?.connected;
  }
  if (list) {
    list.innerHTML = "";
    if (driveBackupFiles.length) {
      const latest = driveBackupFiles[0];
      const row = document.createElement("div");
      row.className = "drive-file-summary";
      const name = document.createElement("strong");
      name.textContent = latest.name;
      const details = document.createElement("span");
      details.textContent = `${formatDriveDate(latest.modifiedTime)} · ${formatDriveSize(latest.size)}`;
      row.append(name, details);
      list.appendChild(row);
      if ($("driveBackupInfo")) {
        $("driveBackupInfo").textContent = `Latest backup: ${formatDriveDate(latest.modifiedTime)} · ${latest.name} · ${formatDriveSize(latest.size)}`;
      }
    } else if ($("driveBackupInfo")) {
      $("driveBackupInfo").textContent = "No Google Drive backup is available yet.";
    }
  }
  updateDriveStatus();
}

function updateDriveStatus() {
  const saved = getDriveConnection();
  const statusUnavailable = Boolean(saved?.statusUnavailable);
  const connected = Boolean(saved?.connected) && !statusUnavailable;
  if ($("driveStatus")) {
    $("driveStatus").textContent = statusUnavailable
      ? "Could not verify the Google Drive connection. Check your internet and retry."
      : connected
        ? `Connected${saved.googleEmail ? " · " + saved.googleEmail : " to Google Drive"}`
        : "Google Drive is not connected.";
  }
  if ($("driveConnectionBadge")) {
    $("driveConnectionBadge").textContent = statusUnavailable ? "Status Unavailable" : connected ? "Connected" : "Not Connected";
    $("driveConnectionBadge").classList.toggle("connected", connected);
    $("driveConnectionBadge").classList.toggle("disconnected", !connected);
  }
  if ($("connectDriveBtn")) {
    $("connectDriveBtn").disabled = driveRequestInProgress;
    $("connectDriveBtn").textContent = connected ? "Reconnect Google Drive" : "Connect Google Drive";
  }
  if ($("disconnectDriveBtn")) $("disconnectDriveBtn").disabled = !connected || driveRequestInProgress;
  if ($("driveBackupBtn")) $("driveBackupBtn").disabled = !connected || driveRequestInProgress;
  if ($("refreshDriveBackupsBtn")) $("refreshDriveBackupsBtn").disabled = !connected || driveRequestInProgress;
  if ($("restoreDriveBackupBtn")) {
    $("restoreDriveBackupBtn").disabled = !connected || !driveBackupFiles.length || driveRequestInProgress;
  }
  if ($("driveBackupSelect")) {
    $("driveBackupSelect").disabled = !connected || !driveBackupFiles.length || driveRequestInProgress;
  }
}

function setDriveProgress(kind, message, percent = null) {
  const root = $(kind === "backup" ? "driveBackupProgress" : "driveRestoreProgress");
  const text = $(kind === "backup" ? "driveBackupProgressText" : "driveRestoreProgressText");
  const label = $(kind === "backup" ? "driveBackupProgressPercent" : "driveRestoreProgressPercent");
  const track = root?.querySelector(".drive-progress-track");
  const fill = $(kind === "backup" ? "driveBackupProgressFill" : "driveRestoreProgressFill");
  if (!root) return;
  root.classList.remove("hidden", "completed", "failed");
  if (text) text.textContent = message;
  if (label) label.classList.remove("hidden");
  if (track) track.classList.remove("hidden");
  if (fill) {
    fill.classList.toggle("indeterminate", percent === null);
    fill.style.width = percent === null ? "36%" : `${Math.max(0, Math.min(100, percent))}%`;
  }
  if (label) label.textContent = percent === null ? "Working" : `${Math.round(percent)}%`;
}

function finishDriveProgress(kind, message, state = "completed") {
  const root = $(kind === "backup" ? "driveBackupProgress" : "driveRestoreProgress");
  const text = $(kind === "backup" ? "driveBackupProgressText" : "driveRestoreProgressText");
  const label = $(kind === "backup" ? "driveBackupProgressPercent" : "driveRestoreProgressPercent");
  const track = root?.querySelector(".drive-progress-track");
  if (!root) return;
  root.classList.remove("hidden", "completed", "failed");
  root.classList.add(state === "failed" ? "failed" : "completed");
  if (text) text.textContent = message;
  if (label) label.classList.add("hidden");
  if (track) track.classList.add("hidden");
}

function hideDriveProgress(kind) {
  const root = $(kind === "backup" ? "driveBackupProgress" : "driveRestoreProgress");
  if (root) root.classList.add("hidden");
}

async function loadDriveBackups(options = {}) {
  try {
    const result = await driveWorkerRequest("/api/drive/backups");
    driveBackupFiles = Array.isArray(result.files) ? result.files.slice() : [];
    driveBackupFiles.sort((a, b) => new Date(b.modifiedTime || 0) - new Date(a.modifiedTime || 0));
    renderDriveBackupFiles();
    return driveBackupFiles;
  } catch (error) {
    if (!options.quiet) showDriveMessage(error.message, true);
    throw error;
  }
}

async function refreshDriveConnectionStatus(options = {}) {
  try {
    const result = await driveWorkerRequest("/api/drive/status");
    const old = getDriveConnection() || {};
    saveDriveConnection({
      connected: Boolean(result.connected),
      statusUnavailable: false,
      googleEmail: result.googleEmail || null,
      connectedAt: result.connectedAt || old.connectedAt || null,
      lastBackupAt: old.lastBackupAt || null
    });
    if (!result.connected) {
      driveBackupFiles = [];
      driveBackupFileId = null;
      renderDriveBackupFiles();
    } else {
      await loadDriveBackups({ quiet: true });
    }
    updateDriveStatus();
    return Boolean(result.connected);
  } catch (error) {
    const old = getDriveConnection() || {};
    saveDriveConnection({ ...old, statusUnavailable: true });
    driveBackupFiles = [];
    renderDriveBackupFiles();
    if (!options.quiet) showDriveMessage(error.message, true);
    updateDriveStatus();
    return false;
  }
}

async function connectGoogleDrive() {
  if (driveRequestInProgress) return;
  driveRequestInProgress = true;
  updateDriveStatus();
  showDriveMessage("Preparing secure Google authorization...");
  try {
    const result = await driveWorkerRequest("/api/drive/connect", { method: "POST", body: {} });
    const authorizationUrl = new URL(result.authorizationUrl || "");
    if (authorizationUrl.protocol !== "https:" || authorizationUrl.hostname !== "accounts.google.com") {
      throw new Error("The Drive Worker returned an invalid Google authorization URL.");
    }
    showDriveMessage("Opening Google authorization. Sign in and approve TradeBook Backup.");
    window.location.assign(authorizationUrl.toString());
  } catch (error) {
    driveRequestInProgress = false;
    showDriveMessage("Google Drive connection failed: " + error.message, true);
    updateDriveStatus();
  }
}

async function disconnectGoogleDrive() {
  if (driveRequestInProgress) return;
  if (!confirm("Disconnect Google Drive from this TradeBook account? Your existing backup files will remain in your Google Drive.")) return;
  driveRequestInProgress = true;
  updateDriveStatus();
  try {
    await driveWorkerRequest("/api/drive/disconnect", { method: "POST", body: {} });
    saveDriveConnection({ connected: false, statusUnavailable: false, googleEmail: null, connectedAt: null, lastBackupAt: null });
    driveBackupFiles = [];
    driveBackupFileId = null;
    renderDriveBackupFiles();
    showDriveMessage("Google Drive disconnected. Existing backup files remain in your Google Drive.");
  } catch (error) {
    showDriveMessage(error.message, true);
  } finally {
    driveRequestInProgress = false;
    updateDriveStatus();
  }
}

async function refreshDriveBackups() {
  if (driveRequestInProgress) return;
  driveRequestInProgress = true;
  updateDriveStatus();
  showDriveMessage("Refreshing Google Drive backup list...");
  try {
    await loadDriveBackups();
    showDriveMessage("Google Drive backup list updated.");
  } catch (error) {
    showDriveMessage(error.message, true);
  } finally {
    driveRequestInProgress = false;
    updateDriveStatus();
  }
}

function clearDriveLinkBeforeAccountDeletion(user) {
  if (!user) return Promise.reject(new Error("Please sign in again before deleting your account."));
  return driveWorkerRequest("/api/drive/account-delete", { method: "POST", body: {} }).then(() => {
    if (activeStorageUid === user.uid) {
      localStorage.removeItem(accountStorageKey(DRIVE_CONNECTION_KEY));
    }
    driveBackupFiles = [];
    driveBackupFileId = null;
  });
}

/* ==========================================
   BACKUP DATA
========================================== */

async function createDriveBackupData() {
  captureReportInputs();
  await saveReportToDatabase();
  const openCalcWorkbooks = window.TradeBookOpenCalc
    ? await window.TradeBookOpenCalc.exportBackup()
    : { format:"opencalc-workbooks-v1", workbooks:{}, exportedAt:new Date().toISOString() };

  return {
    app:"TradeBook",
    version:12,
    backupDate:new Date().toISOString(),
    trades,
    fields,
    noteTemplates:sanitizeNoteTemplates(noteTemplates),
    corporateActions,
    tradeActivities,
    tradeHistory,
    
    // Keep the active-mode settings for older restore code and also include
    // the complete mode map so Intraday, Swing and Long Term settings survive.
    columnSettings:getFieldSettings(),
    modeFieldSettings:readJSON(MODE_SETTINGS_KEY,{}),
    legacyFieldSettings:readJSON(SETTINGS_KEY,{}),
    reports:reportData,
    reportSettings,
    brokerData,
    openCalcWorkbooks,
    metadata:{
      openCalcWorkbooks:true,
      reportStorage:"IndexedDB + localStorage",
      fieldSettingsStorage:"All trading modes",
      tradeModes:["intraday","swing","longterm"],
      includesTradeAttachments:true,
      includesCorporateActions:true,
      includesTradingActivities:true,
      includesTradeHistory:true
    }
  };
}

function validateBackup(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid backup file.");
  }
  if (!Array.isArray(data.trades)) {
    throw new Error("Backup does not contain a valid trades list.");
  }
  if (!Array.isArray(data.fields)) {
    throw new Error("Backup does not contain a valid fields list.");
  }
  if (data.noteTemplates !== undefined && !Array.isArray(data.noteTemplates)) {
    throw new Error("Backup does not contain a valid custom note templates list.");
  }
  (data.noteTemplates || []).forEach((template,index) => {
    if (!template || typeof template !== "object" || !template.id || !String(template.name || "").trim() || !Array.isArray(template.questions)) {
      throw new Error("Invalid custom note template at row " + (index + 1));
    }
  });
  if (data.reports !== undefined &&
      (!data.reports || typeof data.reports !== "object" ||
       Array.isArray(data.reports))) {
    throw new Error("Invalid reports data.");
  }
  if (data.openCalcWorkbooks !== undefined) {
    if (!data.openCalcWorkbooks || data.openCalcWorkbooks.format !== "opencalc-workbooks-v1" ||
        !data.openCalcWorkbooks.workbooks || typeof data.openCalcWorkbooks.workbooks !== "object" ||
        Array.isArray(data.openCalcWorkbooks.workbooks)) {
      throw new Error("Invalid OpenCalc workbook backup data.");
    }
  }
  if (data.brokerData !== undefined &&
      (!data.brokerData || typeof data.brokerData !== "object" || Array.isArray(data.brokerData))) {
    throw new Error("Invalid broker transaction data.");
  }
  if (data.reportSettings !== undefined &&
      (!data.reportSettings || typeof data.reportSettings !== "object" ||
       Array.isArray(data.reportSettings))) {
    throw new Error("Invalid report settings.");
  }
  if (data.modeFieldSettings !== undefined &&
      (!data.modeFieldSettings || typeof data.modeFieldSettings !== "object" ||
       Array.isArray(data.modeFieldSettings))) {
    throw new Error("Invalid trading-mode field settings.");
  }
  if (data.legacyFieldSettings !== undefined &&
      (!data.legacyFieldSettings || typeof data.legacyFieldSettings !== "object" ||
       Array.isArray(data.legacyFieldSettings))) {
    throw new Error("Invalid legacy field settings.");
  }
  if (data.corporateActions !== undefined && !Array.isArray(data.corporateActions)) {
    throw new Error("Invalid corporate actions list.");
  }
  if (data.tradeActivities !== undefined && !Array.isArray(data.tradeActivities)) {
    throw new Error("Invalid trading activities list.");
  }
  if (data.tradeHistory !== undefined && !Array.isArray(data.tradeHistory)) {
    throw new Error("Invalid trade history list.");
  }

  data.trades.forEach((trade,index) => {
    if (!trade || typeof trade !== "object" || trade.id == null) {
      throw new Error("Invalid trade record at row " + (index + 1));
    }
  });

  data.fields.forEach((field,index) => {
    if (!field || typeof field !== "object" || field.id == null) {
      throw new Error("Invalid custom field at row " + (index + 1));
    }
  });

  (data.corporateActions || []).forEach((item,index) => {
    if (!item || typeof item !== "object" || item.id == null || item.tradeId == null || !item.type) {
      throw new Error("Invalid corporate action at row " + (index + 1));
    }
  });
  (data.tradeActivities || []).forEach((item,index) => {
    if (!item || typeof item !== "object" || item.id == null || item.tradeId == null || !["buy","sell"].includes(item.type) || !(numberValue(item.quantity) > 0) || !(numberValue(item.price) > 0)) {
      throw new Error("Invalid trading activity at row " + (index + 1));
    }
  });

  return true;
}

/* ==========================================
   BACKUP TO GOOGLE DRIVE - WORKER UPLOAD
========================================== */

async function backupToGoogleDrive() {
  if (driveRequestInProgress) return;
  driveRequestInProgress = true;
  updateDriveStatus();
  setDriveProgress("backup", "Preparing your TradeBook data...");
  showDriveMessage("Preparing backup...");
  try {
    const backup = await createDriveBackupData();
    const jsonText = JSON.stringify(backup);
    const bytes = new TextEncoder().encode(jsonText).byteLength;
    if (!jsonText || bytes > DRIVE_BACKUP_MAX_BYTES) {
      throw new Error("Backup is larger than the 40 MB limit supported by the Drive Worker. Reduce attachment sizes and try again.");
    }

    setDriveProgress("backup", "Sending backup data to the secure service...", 0);
    const result = await driveWorkerRequest("/api/drive/backup", {
      method: "POST",
      body: jsonText,
      onUploadProgress: (loaded, total) => {
        const percent = total > 0 ? Math.min(100, (loaded / total) * 100) : null;
        setDriveProgress("backup", "Sending backup data to the secure service...", percent);
      },
      onUploadComplete: () => setDriveProgress("backup", "Saving backup in Google Drive...")
    });

    const file = result.file || {};
    driveBackupFileId = file.id || null;
    const old = getDriveConnection() || {};
    saveDriveConnection({
      ...old,
      connected: true,
      lastBackupAt: file.modifiedTime || new Date().toISOString(),
      backupFileId: driveBackupFileId,
      backupFileName: file.name || "TradeLedger-Backup.json"
    });
    finishDriveProgress("backup", "Backup Completed");
    await loadDriveBackups({ quiet: true }).catch(() => {});
    showDriveMessage(`Backup completed successfully${file.name ? `: ${file.name}` : ""}.`);
    showToast("Google Drive backup completed.");
  } catch (error) {
    console.error("Google Drive backup failed:", error);
    showDriveMessage(error.message, true);
    finishDriveProgress("backup", "Backup Failed", "failed");
  } finally {
    driveRequestInProgress = false;
    updateDriveStatus();
  }
}

/* ==========================================
   RESTORE VALIDATION
========================================== */

function validateStoreRecords(store,records,storeName) {
  const keyPath = store.keyPath;

  records.forEach((record,index) => {
    if (!record || typeof record !== "object") {
      throw new Error(
        "Invalid " + storeName + " record at row " + (index + 1)
      );
    }

    if (typeof keyPath === "string") {
      if (record[keyPath] === undefined || record[keyPath] === null) {
        throw new Error(storeName + " record is missing key: " + keyPath);
      }
    } else if (Array.isArray(keyPath)) {
      if (keyPath.some(key =>
        record[key] === undefined || record[key] === null
      )) {
        throw new Error(storeName + " record does not match database key structure.");
      }
    } else if (record.id === undefined || record.id === null) {
      throw new Error(storeName + " record is missing its ID.");
    }
  });
}

function putRestoreRecord(store,record) {
  if (store.keyPath === null) store.put(record,record.id);
  else store.put(record);
}

/* ==========================================
   FULL RESTORE
========================================== */

async function applyFullBackupToDatabase(data) {
  validateBackup(data);
  await waitForDatabase();

  const requiredStores = ["trades","fields","reports",CORPORATE_ACTIONS_STORE,TRADE_ACTIVITIES_STORE,TRADE_HISTORY_STORE];

  for (const name of requiredStores) {
    if (!db.objectStoreNames.contains(name)) {
      throw new Error("Required database store is missing: " + name);
    }
  }

  const backupTrades = data.trades;
  const backupFields = data.fields;
  const backupCorporateActions = Array.isArray(data.corporateActions) ? data.corporateActions : [];
  const backupTradeActivities = Array.isArray(data.tradeActivities) ? data.tradeActivities : [];
  // Older backups predate this feature. Preserve the current local history
  // when restoring one of those legacy files instead of silently clearing it.
  const backupTradeHistory = Array.isArray(data.tradeHistory) ? data.tradeHistory : tradeHistory.slice();

  const restoredReports = data.reports || {
    daily:[],weekly:[],monthly:[],yearly:[]
  };

  const restoredSettings = data.reportSettings || {};
  const restoredColumnSettings = data.columnSettings || {};
  const restoredModeSettings = data.modeFieldSettings || null;
  const restoredLegacyFieldSettings = data.legacyFieldSettings || {};
  const restoredBroker = data.brokerData || {headings:["Date","Amount Received","Amount Paid"],rows:[],widths:[120,170,150],rowHeights:{},cells:{},columnStyles:{},defaultStyle:{},merges:[]};
  restoredBroker.merges=Array.isArray(restoredBroker.merges)?restoredBroker.merges:[];

  const checkTransaction = db.transaction(requiredStores,"readonly");
  const checkDone = transactionComplete(checkTransaction);

  try {
    validateStoreRecords(
      checkTransaction.objectStore("trades"),backupTrades,"trades"
    );
    validateStoreRecords(
      checkTransaction.objectStore("fields"),backupFields,"fields"
    );
    validateStoreRecords(
      checkTransaction.objectStore("reports"),
      [{id:"main-reports",data:restoredReports,settings:restoredSettings}],
      "reports"
    );
    validateStoreRecords(
      checkTransaction.objectStore(CORPORATE_ACTIONS_STORE),
      backupCorporateActions,
      CORPORATE_ACTIONS_STORE
    );
    validateStoreRecords(
      checkTransaction.objectStore(TRADE_ACTIVITIES_STORE),
      backupTradeActivities,
      TRADE_ACTIVITIES_STORE
    );
    validateStoreRecords(
      checkTransaction.objectStore(TRADE_HISTORY_STORE),
      backupTradeHistory,
      TRADE_HISTORY_STORE
    );
    await checkDone;
  } catch(error) {
    try { checkTransaction.abort(); } catch(ignore) {}
    await checkDone.catch(() => {});
    throw error;
  }

  const transaction = db.transaction(requiredStores,"readwrite");
  const done = transactionComplete(transaction);

  const tradeStore = transaction.objectStore("trades");
  const fieldStore = transaction.objectStore("fields");
  const reportStore = transaction.objectStore("reports");
  const corporateActionStore = transaction.objectStore(CORPORATE_ACTIONS_STORE);
  const tradeActivityStore = transaction.objectStore(TRADE_ACTIVITIES_STORE);
  const tradeHistoryStore = transaction.objectStore(TRADE_HISTORY_STORE);

  tradeStore.clear();
  fieldStore.clear();
  reportStore.clear();
  corporateActionStore.clear();
  tradeActivityStore.clear();
  tradeHistoryStore.clear();

  backupTrades.forEach(record => putRestoreRecord(tradeStore,record));
  backupFields.forEach(record => putRestoreRecord(fieldStore,record));

  putRestoreRecord(reportStore,{
    id:"main-reports",
    data:restoredReports,
    settings:restoredSettings,
    updatedAt:new Date().toISOString()
  });
  backupCorporateActions.forEach(record => putRestoreRecord(corporateActionStore,record));
  backupTradeActivities.forEach(record => putRestoreRecord(tradeActivityStore,record));
  backupTradeHistory.forEach(record => putRestoreRecord(tradeHistoryStore,record));

  await done;

  trades = backupTrades;
  fields = backupFields;
  corporateActions = backupCorporateActions;
  tradeActivities = backupTradeActivities;
  tradeHistory = backupTradeHistory;
  corporateActionPageState={mode:currentMode,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
  reportData = restoredReports;
  reportSettings = restoredSettings;
  brokerData = restoredBroker;
  brokerData.defaultStyle = cloneSpreadsheetStyle(brokerData.defaultStyle);
  if (brokerData.headings?.[0] === "Date" && brokerData.headings?.[1] === "Amount Paid" && brokerData.headings?.[2] === "Amount Received") {
    brokerData.rows = (brokerData.rows || []).map(row => [row?.[0] ?? "", row?.[2] ?? "", row?.[1] ?? ""]);
    const ow = Array.isArray(brokerData.widths) ? brokerData.widths : [];
    brokerData.widths = [ow[0] || 120, ow[2] || 170, ow[1] || 150];
    const oc = brokerData.cells || {}, nc = {};
    Object.entries(oc).forEach(([key, value]) => { const [r,c] = key.split(":").map(Number); if(c===0) nc[r+":0"]=value; else if(c===1) nc[r+":2"]=value; else if(c===2) nc[r+":1"]=value; });
    brokerData.cells = nc;
    const os = brokerData.columnStyles || {};
    brokerData.columnStyles = {0:os[0]||{},1:os[2]||{},2:os[1]||{}};
  }
  writeJSON(BROKER_DATA_KEY, brokerData);
  if (data.openCalcWorkbooks && window.TradeBookOpenCalc) {
    await window.TradeBookOpenCalc.restoreBackup(data.openCalcWorkbooks);
  }

  if (Array.isArray(data.noteTemplates)) {
    const previousTemplates = noteTemplates;
    noteTemplates = sanitizeNoteTemplates(data.noteTemplates);
    try {
      writeJSON(NOTE_TEMPLATES_KEY,noteTemplates);
    } catch(error) {
      noteTemplates = previousTemplates;
      console.warn("Trade data was restored, but custom note templates could not be saved to browser storage.",error);
      showToast("Backup restored. Custom templates were not updated because browser storage is full.");
    }
  }

  if (restoredModeSettings) {
    const completeModeSettings = {};
    ["intraday","swing","longterm"].forEach(mode => {
      const value = restoredModeSettings[mode];
      completeModeSettings[mode] = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    });
    writeJSON(MODE_SETTINGS_KEY, completeModeSettings);
    writeJSON(SETTINGS_KEY, restoredLegacyFieldSettings);
  } else {
    // Compatibility with older v18 backups that stored only the active mode.
    saveFieldSettings(restoredColumnSettings);
  }
  saveReportsLocally();

  // Backups created before Trade History existed may not contain baseline
  // entries for their trades. Capture those restored records without inventing
  // any earlier modify/delete events.
  await ensureTradeHistoryBaselines();
  await purgeExpiredDeletedTradeHistory();
  await renderEverything();
}

async function restoreFromGoogleDrive() {
  if (driveRequestInProgress) return;
  const select = $("driveBackupSelect");
  const fileId = String(select?.value || "").trim();
  const selectedFile = driveBackupFiles.find(file => file.id === fileId);
  if (!fileId || !selectedFile) {
    showDriveMessage("Select a backup file from Google Drive first.", true);
    return;
  }
  if (!confirm(
    `Restore ${selectedFile.name}? This replaces the current Trades, Custom Fields, Corporate Actions, Trading Activities, Reports and Broker Sheet data in this TradeBook account. Continue?`
  )) return;

  driveRequestInProgress = true;
  updateDriveStatus();
  setDriveProgress("restore", "Downloading the selected backup...", 0);
  showDriveMessage("Downloading backup from Google Drive...");
  try {
    const result = await driveWorkerRequest("/api/drive/restore", {
      method: "POST",
      body: { fileId },
      onDownloadProgress: (loaded, total) => {
        const percent = total > 0 ? Math.min(100, (loaded / total) * 100) : null;
        setDriveProgress("restore", "Downloading the selected backup...", percent);
      }
    });
    const data = result.backup;
    validateBackup(data);
    setDriveProgress("restore", "Validating backup and restoring TradeBook data...");
    showDriveMessage("Backup downloaded. Restoring your TradeBook data...");
    await applyFullBackupToDatabase(data);
    finishDriveProgress("restore", "Restore Completed");
    showDriveMessage(`Restore completed successfully: ${selectedFile.name}`);
    showToast("TradeBook restored from Google Drive.");
    await refreshDriveBackups().catch(() => {});
  } catch (error) {
    console.error("Google Drive restore failed:", error);
    finishDriveProgress("restore", "Restore Failed", "failed");
    showDriveMessage(error.message, true);
  } finally {
    driveRequestInProgress = false;
    updateDriveStatus();
  }
}

/* ==========================================
   ATTACHMENTS
========================================== */

function readFileAsDataURL(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve({
      name:file.name,
      type:file.type,
      data:reader.result
    });

    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function handleAttachmentChange() {
  try {
    const chartFiles = Array.from($("chartImages")?.files || []);
    const contractFiles = Array.from($("contractNote")?.files || []);

    const files = [
      ...chartFiles.map(file => ({file,category:"chart"})),
      ...contractFiles.map(file => ({file,category:"contract"}))
    ];

    const loaded = await Promise.all(files.map(async item => ({
      ...(await readFileAsDataURL(item.file)),
      category:item.category
    })));

    currentAttachments = [
      ...currentAttachments.filter(item =>
        !files.some(file => file.category === item.category)
      ),
      ...loaded
    ];

    if ($("attachmentInfo")) {
      $("attachmentInfo").textContent =
        currentAttachments.length + " attachment(s) ready.";
    }
  } catch(error) {
    showToast("Could not read attachment: " + error.message);
  }
}

/* ==========================================
   CUSTOM SPREADSHEET COLOUR CHOOSER
========================================== */

const SPREADSHEET_COLOR_PRESETS = [
  "#ef4444", "#22d3ee", "#3b82f6", "#22c55e",
  "#e600e6", "#facc15", "#000000", "#ffffff"
];
let activeSpreadsheetColorTarget = null;
let activeSpreadsheetColorValue = "#edf3fc";
let activeSpreadsheetColorDefault = "#edf3fc";

function ensureSpreadsheetColorModal() {
  if ($("spreadsheetColorModal")) return;
  const modal = document.createElement("div");
  modal.id = "spreadsheetColorModal";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="color-modal-card" role="dialog" aria-modal="true" aria-labelledby="spreadsheetColorTitle">
      <div class="modal-heading"><h2 id="spreadsheetColorTitle">Select colour</h2><button type="button" class="icon-btn" id="spreadsheetColorClose" aria-label="Close">×</button></div>
      <div class="color-palette" id="spreadsheetColorPalette"></div>
      <div class="color-custom-row">
        <button type="button" id="spreadsheetCustomColorBtn">Customised</button>
        <input type="color" id="spreadsheetCustomColorInput" value="#edf3fc" aria-label="Custom colour">
      </div>
      <div class="color-chosen">Chosen colour<div class="color-chosen-swatch" id="spreadsheetChosenColor"></div></div>
      <button type="button" class="color-reset-btn" id="spreadsheetColorResetBtn">Reset</button>
      <div class="color-modal-actions"><button type="button" class="color-cancel-btn" id="spreadsheetColorCancelBtn">Cancel</button><button type="button" class="color-set-btn" id="spreadsheetColorSetBtn">Set</button></div>
    </div>`;
  document.body.appendChild(modal);

  SPREADSHEET_COLOR_PRESETS.forEach(color => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "color-preset";
    b.style.background = color;
    b.dataset.color = color;
    b.title = color;
    b.addEventListener("click", () => chooseSpreadsheetColor(color));
    $("spreadsheetColorPalette").appendChild(b);
  });

  $("spreadsheetCustomColorBtn").addEventListener("click", () => $("spreadsheetCustomColorInput").click());
  $("spreadsheetCustomColorInput").addEventListener("input", e => chooseSpreadsheetColor(e.target.value));
  $("spreadsheetColorClose").addEventListener("click", closeSpreadsheetColorModal);
  $("spreadsheetColorCancelBtn").addEventListener("click", closeSpreadsheetColorModal);
  $("spreadsheetColorSetBtn").addEventListener("click", () => {
    if (!activeSpreadsheetColorTarget) return;
    if (activeSpreadsheetColorTarget === "reportText") applyReportFormatting("color", activeSpreadsheetColorValue);
    if (activeSpreadsheetColorTarget === "reportBackground") applyReportFormatting("background", activeSpreadsheetColorValue);
    if (activeSpreadsheetColorTarget === "brokerText") applyBrokerFormatting("color", activeSpreadsheetColorValue);
    if (activeSpreadsheetColorTarget === "brokerBackground") applyBrokerFormatting("background", activeSpreadsheetColorValue);
    updateSpreadsheetColorSwatch(activeSpreadsheetColorTarget, activeSpreadsheetColorValue);
    closeSpreadsheetColorModal();
  });
  $("spreadsheetColorResetBtn").addEventListener("click", resetSpreadsheetColorOnly);
}

function chooseSpreadsheetColor(color) {
  activeSpreadsheetColorValue = String(color).toLowerCase();
  const chosen = $("spreadsheetChosenColor");
  if (chosen) chosen.style.background = activeSpreadsheetColorValue;
  const custom = $("spreadsheetCustomColorInput");
  if (custom) custom.value = /^#[0-9a-f]{6}$/i.test(activeSpreadsheetColorValue) ? activeSpreadsheetColorValue : "#000000";
  document.querySelectorAll("#spreadsheetColorPalette .color-preset").forEach(btn => btn.classList.toggle("active", btn.dataset.color.toLowerCase() === activeSpreadsheetColorValue));
}

function updateSpreadsheetColorSwatch(target, color) {
  const map = {
    reportText: "reportTextColorSwatch",
    reportBackground: "reportCellColorSwatch",
    brokerText: "brokerTextColorSwatch",
    brokerBackground: "brokerCellColorSwatch"
  };
  const swatch = $(map[target]);
  if (swatch) swatch.style.background = color;
  const inputMap = {
    reportText: "reportTextColor", reportBackground: "reportCellColor",
    brokerText: "brokerTextColor", brokerBackground: "brokerCellColor"
  };
  const input = $(inputMap[target]);
  if (input && /^#[0-9a-f]{6}$/i.test(color)) input.value = color;
}

function getSpreadsheetColorCurrent(target) {
  const inputMap = {
    reportText: "reportTextColor", reportBackground: "reportCellColor",
    brokerText: "brokerTextColor", brokerBackground: "brokerCellColor"
  };
  return $(inputMap[target])?.value || (target.includes("Background") ? "#111c2e" : "#edf3fc");
}

function getSpreadsheetColorDefault(target) {
  return target.includes("Background") ? SPREADSHEET_DEFAULT_STYLE.background : SPREADSHEET_DEFAULT_STYLE.color;
}

function openSpreadsheetColorModal(target) {
  ensureSpreadsheetColorModal();
  activeSpreadsheetColorTarget = target;
  activeSpreadsheetColorDefault = getSpreadsheetColorDefault(target);
  activeSpreadsheetColorValue = getSpreadsheetColorCurrent(target);
  $("spreadsheetColorModal").classList.remove("hidden");
  chooseSpreadsheetColor(activeSpreadsheetColorValue);
}

function closeSpreadsheetColorModal() {
  $("spreadsheetColorModal")?.classList.add("hidden");
  activeSpreadsheetColorTarget = null;
}

function resetSpreadsheetColorOnly() {
  if (!activeSpreadsheetColorTarget) return;
  const target = activeSpreadsheetColorTarget;
  const defaultColor = activeSpreadsheetColorDefault;
  if (target === "reportText") applyReportFormatting("color", defaultColor);
  if (target === "reportBackground") applyReportFormatting("background", defaultColor);
  if (target === "brokerText") applyBrokerFormatting("color", defaultColor);
  if (target === "brokerBackground") applyBrokerFormatting("background", defaultColor);
  updateSpreadsheetColorSwatch(target, defaultColor);
  chooseSpreadsheetColor(defaultColor);
  closeSpreadsheetColorModal();
  showToast("Colour reset to default.");
}

function setupSpreadsheetColorChoosers() {
  ensureSpreadsheetColorModal();
  $("reportTextColorBtn")?.addEventListener("click", () => openSpreadsheetColorModal("reportText"));
  $("reportCellColorBtn")?.addEventListener("click", () => openSpreadsheetColorModal("reportBackground"));
  $("brokerTextColorBtn")?.addEventListener("click", () => openSpreadsheetColorModal("brokerText"));
  $("brokerCellColorBtn")?.addEventListener("click", () => openSpreadsheetColorModal("brokerBackground"));
  [
    ["reportTextColorSwatch","reportTextColor"],["reportCellColorSwatch","reportCellColor"],
    ["brokerTextColorSwatch","brokerTextColor"],["brokerCellColorSwatch","brokerCellColor"]
  ].forEach(([swatchId,inputId]) => {
    const input = $(inputId), swatch = $(swatchId);
    if (input && swatch) swatch.style.background = input.value;
  });
}

/* ==========================================
   REPORT TOOLBAR
========================================== */

function setupReportToolbar() {
  $("reportMergeBtn")?.addEventListener("click",()=>mergeRangeIntoModel("report"));
  $("reportUndoBtn")?.addEventListener("click", undoReport);
  $("reportRedoBtn")?.addEventListener("click", redoReport);
  $("reportTextColor")?.addEventListener("change",event => {
    applyReportFormatting("color",event.target.value);
  });

  $("reportCellColor")?.addEventListener("change",event => {
    applyReportFormatting("background",event.target.value);
  });

  $("reportFontSize")?.addEventListener("change",event => {
    applyReportFormatting("fontSize",event.target.value);
  });

  $("reportFontFamily")?.addEventListener("change",event => {
    applyReportFormatting("fontFamily",event.target.value);
  });

  document.querySelectorAll("[data-report-halign]").forEach(button => {
    button.addEventListener("click", () => {
      applyReportFormatting("align", button.dataset.reportHalign);
      document.querySelectorAll("[data-report-halign]").forEach(x => x.classList.toggle("active", x === button));
    });
  });

  document.querySelectorAll("[data-report-valign]").forEach(button => {
    button.addEventListener("click", () => {
      applyReportFormatting("vertical", button.dataset.reportValign);
      document.querySelectorAll("[data-report-valign]").forEach(x => x.classList.toggle("active", x === button));
    });
  });

  $("reportBoldBtn")?.addEventListener("click",() => {
    toggleReportFormatting("bold");
  });

  $("reportItalicBtn")?.addEventListener("click",() => {
    toggleReportFormatting("italic");
  });

  $("reportWrapBtn")?.addEventListener("click",() => {
    const config = getReportConfig();
    const selected = getSelectedReportCells();

    if (selected.length) {
      const {row,column} = selected[0];
      const key = row + ":" + column;
      config.cells[key] = config.cells[key] || {};
      config.cells[key].wrap = config.cells[key].wrap === false;
    } else if (selectedReportColumn !== null) {
      const column = selectedReportColumn;
      config.columnStyles[column] = config.columnStyles[column] || {};
      config.columnStyles[column].wrap =
        config.columnStyles[column].wrap === false;
    } else {
      showToast("Select a cell or column first.");
      return;
    }

    saveReportToDatabase()
      .then(renderReportTable)
      .catch(error => showToast(error.message));
  });
  $("reportResetFormatBtn")?.addEventListener("click", resetReportFormatting);
}

/* ==========================================
   PERIOD OVERVIEW EVENTS
========================================== */

function setupPeriodOverview() {
  $("periodApplyBtn")?.addEventListener("click",renderPeriodOverview);

  $("periodResetBtn")?.addEventListener("click",() => {
    if ($("periodStartDate")) $("periodStartDate").value = "";
    if ($("periodEndDate")) $("periodEndDate").value = "";
    renderPeriodOverview();
  });
}


/* ==========================================
   GRAPH / CHART
   Uses TradeLedger IndexedDB trade data.
   Bar Chart behavior is preserved. Line Chart uses
   its own automatic Year/Month filters and Net Profit data.
========================================== */

function graphPerformanceDate(trade, mode) {
  if (mode === "swing" || mode === "longterm") {
    return trade.exitDate ||
      trade.customValues?.exitDate ||
      trade.customValues?.exit_date ||
      trade.date ||
      "";
  }
  return trade.date || "";
}

function graphYearOptions() {
  const years = new Set();
  // Keep a predictable range selector while also retaining years found in
  // existing trade data. This never changes or deletes stored trade data.
  for (let y = 2026; y <= 2106; y += 1) years.add(y);
  trades.forEach(trade => {
    const date = graphPerformanceDate(trade, graphMode);
    const y = Number(String(date).slice(0, 4));
    if (y >= 2000 && y <= 2106) years.add(y);
  });
  return Array.from(years).sort((a,b)=>a-b);
}

function graphRangeOptions() {
  if (graphPeriod === "month") {
    // Monthly view: choose the calendar year whose Jan–Dec values are shown.
    return graphYearOptions().map(y => ({value:String(y), label:String(y)}));
  }
  // Yearly view: choose a continuous 10-year range.
  const options = [];
  for (let y = 2026; y <= 2096; y += 10) {
    options.push({value:`${y}-${y+10}`,label:`${y} – ${y+10}`});
  }
  return options;
}

function syncGraphControls() {
  document.querySelectorAll("#graphModeTabs [data-graph-mode]").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.graphMode===graphMode);
  });
  document.querySelectorAll("#graphChartSection [data-chart-type]").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.chartType===graphType);
  });
  document.querySelectorAll("#graphChartSection [data-graph-period]").forEach(btn=>{
    btn.classList.toggle("active",btn.dataset.graphPeriod===graphPeriod);
  });

  const barRangeBlock=$("graphBarRangeBlock");
  const lineYearBlock=$("graphLineYearBlock");
  const lineMonthBlock=$("graphLineMonthBlock");
  const generateBtn=$("generateGraphBtn");

  if(graphType==="line"){
    barRangeBlock?.classList.add("hidden");
    lineYearBlock?.classList.remove("hidden");
    lineMonthBlock?.classList.toggle("hidden",graphPeriod!=="month");
    generateBtn?.classList.add("hidden");
    syncGraphLineControls();
    return;
  }

  barRangeBlock?.classList.remove("hidden");
  lineYearBlock?.classList.add("hidden");
  lineMonthBlock?.classList.add("hidden");
  generateBtn?.classList.remove("hidden");

  const select=$("graphRangeSelect");
  if(!select) return;
  const options=graphRangeOptions();
  const current=graphRange||options[0]?.value||"";
  select.innerHTML=options.map(item=>`<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join("");
  select.value=options.some(item=>item.value===current)?current:(options[0]?.value||"");
  graphRange=select.value;
  $("graphRangeLabel").textContent="Select Range";
}

function graphFilteredTrades() {
  return trades.filter(trade => (trade.mode || "intraday") === graphMode);
}

function graphMonthlyData(year) {
  const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const data = months.map(label=>({label,gross:0,net:0}));
  graphFilteredTrades().forEach(trade => {
    const date = graphPerformanceDate(trade, graphMode);
    if (String(date).slice(0,4) !== String(year)) return;
    const month = Number(String(date).slice(5,7));
    if (month >= 1 && month <= 12) {
      data[month-1].gross += numberValue(trade.grossPL);
      data[month-1].net += numberValue(trade.netPL);
    }
  });
  return data;
}

function graphYearlyData(range) {
  const match = String(range).match(/^(\d{4})-(\d{4})$/);
  if (!match) return [];
  const start=Number(match[1]), end=Number(match[2]);
  const data=[];
  for(let year=start;year<=end;year++){
    let gross=0,net=0;
    graphFilteredTrades().forEach(trade=>{
      const date=graphPerformanceDate(trade,graphMode);
      if(String(date).slice(0,4)===String(year)){
        gross+=numberValue(trade.grossPL);
        net+=numberValue(trade.netPL);
      }
    });
    data.push({label:String(year),gross,net});
  }
  return data;
}

function graphNiceMax(maxAbs){
  if(!maxAbs || maxAbs<=0) return 100;
  const raw=maxAbs*1.12;
  const pow=Math.pow(10,Math.floor(Math.log10(raw)));
  const n=raw/pow;
  const nice=n<=1?1:n<=2?2:n<=5?5:10;
  return nice*pow;
}

function graphMoney(value){
  return "₹ " + (Number(value)||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
}

function renderGraphBarChart(data,title,subtitle){
  const W=900,H=390,left=70,right=24,top=34,bottom=72;
  const plotW=W-left-right,plotH=H-top-bottom;
  const maxAbs=Math.max(...data.flatMap(d=>[Math.abs(d.gross),Math.abs(d.net)]),0);
  const max=graphNiceMax(maxAbs);
  const zeroY=top+plotH/2,scale=plotH/(2*max),slot=plotW/Math.max(data.length,1);
  const groupW=Math.min(46,slot*.72),gap=5,barW=Math.max(3,(groupW-gap)/2);
  let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(title)}">`;
  for(let i=0;i<=4;i++){
    const val=max-(max*2*i/4),y=top+(plotH*i/4);
    svg+=`<line x1="${left}" y1="${y}" x2="${W-right}" y2="${y}" stroke="#293950" stroke-width="1"/>`;
    svg+=`<text x="${left-9}" y="${y+4}" text-anchor="end" fill="#91a2b9" font-size="11">${escapeHtml(Math.round(val).toLocaleString("en-IN"))}</text>`;
  }
  svg+=`<line x1="${left}" y1="${zeroY}" x2="${W-right}" y2="${zeroY}" stroke="#64748b" stroke-width="1.2"/>`;
  svg+=`<text transform="translate(15 ${top+plotH/2}) rotate(-90)" text-anchor="middle" fill="#edf3fc" font-size="11">Amount (₹)</text>`;
  data.forEach((d,i)=>{
    const cx=left+slot*i+slot/2,gx=cx-groupW/2;
    [["gross","#2196f3","Gross Profit & Loss"],["net","#22c55e","Net Profit & Loss"]].forEach(([key,color,barType],j)=>{
      const v=Number(d[key])||0,h=Math.abs(v)*scale,y=v>=0?zeroY-h:zeroY;
      const month=String(d.label||"");
      svg+=`<rect class="graph-bar" data-month="${escapeHtml(month)}" data-bar-type="${escapeHtml(barType)}" data-value="${escapeHtml(String(v))}" x="${gx+j*(barW+gap)}" y="${y}" width="${barW}" height="${Math.max(h,1)}" rx="2" fill="${color}" tabindex="0" role="button" aria-label="${escapeHtml(`${month} ${barType} ${graphMoney(v)}`)}"/>`;
    });
    svg+=`<text x="${cx}" y="${H-45}" text-anchor="middle" fill="#edf3fc" font-size="11">${escapeHtml(d.label)}</text>`;
  });
  svg+=`</svg>`;
  return `<div class="graph-title">${escapeHtml(title)}</div>
    <div class="graph-subtitle">${escapeHtml(subtitle)}</div>
    <div class="graph-svg-wrap">${svg}</div>
    <div class="graph-bar-popup" id="graphBarPopup" role="status" aria-live="polite" hidden></div>
    <div class="graph-legend"><span><i class="gross"></i>Gross Profit &amp; Loss</span><span><i class="net"></i>Net Profit &amp; Loss</span></div>`;
}

function setupGraphBarInteractions(){
  const result=$("graphResult");
  const popup=$("graphBarPopup");
  if(!result || !popup) return;

  const closePopup=()=>{
    popup.hidden=true;
    popup.classList.remove("visible");
  };

  const showPopup=(bar)=>{
    const month=bar.dataset.month || "";
    const barType=bar.dataset.barType || "";
    const value=Number(bar.dataset.value || 0);
    popup.innerHTML=`<div class="graph-bar-popup-month">${escapeHtml(month)}</div>
      <div class="graph-bar-popup-type">${escapeHtml(barType)}</div>
      <div class="graph-bar-popup-value">${escapeHtml(graphMoney(value))}</div>`;
    popup.hidden=false;
    popup.classList.add("visible");

    // Position the tooltip from the bar's actual viewport coordinates.
    // This keeps it directly above the tapped bar instead of centering it
    // inside the chart/result panel.
    popup.style.width="max-content";
    popup.style.maxWidth="150px";
    popup.style.position="fixed";

    const barRect=bar.getBoundingClientRect();
    const popupWidth=popup.offsetWidth;
    const popupHeight=popup.offsetHeight;
    const viewportGap=7;
    const edgeGap=6;

    let left=barRect.left+(barRect.width/2)-(popupWidth/2);
    let top=barRect.top-popupHeight-viewportGap;

    // Keep the compact tooltip fully visible on narrow mobile screens.
    left=Math.max(edgeGap,Math.min(left,window.innerWidth-popupWidth-edgeGap));

    // If there is not enough room above the bar, place it immediately below.
    if(top<edgeGap) top=barRect.bottom+viewportGap;

    popup.style.left=`${Math.round(left)}px`;
    popup.style.top=`${Math.round(top)}px`;
  };

  result.querySelectorAll(".graph-bar").forEach(bar=>{
    bar.addEventListener("click",event=>{
      event.stopPropagation();
      if(!popup.hidden && popup.dataset.activeBar === bar) { closePopup(); return; }
      popup.dataset.activeBar=bar;
      popup.dataset.activeMonth=bar.dataset.month || "";
      popup.dataset.activeType=bar.dataset.barType || "";
      showPopup(bar);
    });
    bar.addEventListener("keydown",event=>{
      if(event.key==="Enter" || event.key===" "){
        event.preventDefault();
        bar.click();
      }
    });
  });

  const repositionPopup=()=>{
    if(!popup.hidden && popup.dataset.activeBar){
      const active=result.querySelector(`.graph-bar[data-month="${CSS.escape(popup.dataset.activeMonth || "")}"][data-bar-type="${CSS.escape(popup.dataset.activeType || "")}"]`);
      if(active) showPopup(active);
    }
  };

  result.addEventListener("scroll",repositionPopup,{passive:true});
  window.addEventListener("resize",repositionPopup,{passive:true});
  window.addEventListener("scroll",repositionPopup,{passive:true});

  result.addEventListener("click",event=>{
    if(!event.target.closest(".graph-bar") && !event.target.closest(".graph-bar-popup")) closePopup();
  });
}


const GRAPH_LINE_MONTHS=[["01","January"],["02","February"],["03","March"],["04","April"],["05","May"],["06","June"],["07","July"],["08","August"],["09","September"],["10","October"],["11","November"],["12","December"]];

function graphLineYearOptions(){const years=[];for(let y=2000;y<=2100;y++)years.push(y);return years;}

function graphLineNetByDay(year,month){
  const map=new Map(),ym=`${year}-${String(month).padStart(2,"0")}`;
  graphFilteredTrades().forEach(trade=>{
    const dateText=String(graphPerformanceDate(trade,graphMode)||"").slice(0,10);
    if(!dateText.startsWith(ym))return;
    const day=Number(dateText.slice(8,10));if(!day)return;
    map.set(day,(map.get(day)||0)+numberValue(trade.netPL));
  });
  const days=new Date(Number(year),Number(month),0).getDate();
  return Array.from({length:days},(_,i)=>({label:String(i+1),net:map.get(i+1)||0}));
}

function graphLineNetByMonth(year){
  const data=GRAPH_LINE_MONTHS.map(([value,label])=>({value,label:label.slice(0,3),net:0}));
  graphFilteredTrades().forEach(trade=>{
    const dateText=String(graphPerformanceDate(trade,graphMode)||"");
    if(dateText.slice(0,4)!==String(year))return;
    const month=Number(dateText.slice(5,7));
    if(month>=1&&month<=12)data[month-1].net+=numberValue(trade.netPL);
  });
  return data;
}

function renderGraphLineChart(data,title,subtitle){
  const W=900,H=390,left=70,right=24,top=34,bottom=72,plotW=W-left-right,plotH=H-top-bottom;
  const maxAbs=Math.max(...data.map(d=>Math.abs(Number(d.net)||0)),0),max=graphNiceMax(maxAbs);
  const zeroY=top+plotH/2,scale=plotH/(2*max),step=data.length>1?plotW/(data.length-1):plotW;
  const points=data.map((d,i)=>({x:left+(data.length>1?step*i:plotW/2),y:zeroY-(Number(d.net)||0)*scale}));
  let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(title)}">`;
  for(let i=0;i<=4;i++){
    const val=max-(max*2*i/4),y=top+(plotH*i/4);
    svg+=`<line x1="${left}" y1="${y}" x2="${W-right}" y2="${y}" stroke="#293950" stroke-width="1"/>`;
    svg+=`<text x="${left-9}" y="${y+4}" text-anchor="end" fill="#91a2b9" font-size="11">${escapeHtml(Math.round(val).toLocaleString("en-IN"))}</text>`;
  }
  svg+=`<line x1="${left}" y1="${zeroY}" x2="${W-right}" y2="${zeroY}" stroke="#64748b" stroke-width="1.2"/>`;
  svg+=`<text transform="translate(15 ${top+plotH/2}) rotate(-90)" text-anchor="middle" fill="#edf3fc" font-size="11">Net Profit (₹)</text>`;
  if(points.length>1){
    const path=points.map((p,i)=>`${i?"L":"M"} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ");
    svg+=`<path d="${path}" fill="none" stroke="#22c55e" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  data.forEach((d,i)=>{
    const p=points[i],value=Number(d.net)||0;
    svg+=`<circle class="graph-line-point" data-label="${escapeHtml(d.label)}" data-value="${escapeHtml(String(value))}" cx="${p.x}" cy="${p.y}" r="4.5" fill="#22c55e" stroke="#0d1727" stroke-width="2"/>`;
    svg+=`<text x="${p.x}" y="${H-45}" text-anchor="middle" fill="#edf3fc" font-size="11">${escapeHtml(d.label)}</text>`;
  });
  svg+=`</svg>`;
  return `<div class="graph-title">${escapeHtml(title)}</div><div class="graph-subtitle">${escapeHtml(subtitle)}</div><div class="graph-svg-wrap graph-line-svg-wrap">${svg}</div><div class="graph-bar-popup" id="graphLinePopup" role="status" aria-live="polite" hidden></div><div class="graph-legend"><span><i class="net"></i>Net Profit &amp; Loss</span></div>`;
}

function setupGraphLineInteractions(){
  const result=$("graphResult");
  const popup=$("graphLinePopup");
  if(!result || !popup)return;

  const closePopup=()=>{
    popup.hidden=true;
    popup.classList.remove("visible");
    delete popup.dataset.activePoint;
  };

  const showPopup=(point)=>{
    const label=point.dataset.label || "";
    const value=Number(point.dataset.value || 0);
    popup.innerHTML=`<div class="graph-bar-popup-month">${escapeHtml(label)}</div>
      <div class="graph-bar-popup-type">Net Profit &amp; Loss</div>
      <div class="graph-bar-popup-value">${escapeHtml(graphMoney(value))}</div>`;
    popup.hidden=false;
    popup.classList.add("visible");
    popup.style.width="max-content";
    popup.style.maxWidth="150px";
    popup.style.position="fixed";

    const pointRect=point.getBoundingClientRect();
    const popupWidth=popup.offsetWidth;
    const popupHeight=popup.offsetHeight;
    const viewportGap=7;
    const edgeGap=6;

    let left=pointRect.left+(pointRect.width/2)-(popupWidth/2);
    let top=pointRect.top-popupHeight-viewportGap;

    left=Math.max(edgeGap,Math.min(left,window.innerWidth-popupWidth-edgeGap));
    if(top<edgeGap) top=pointRect.bottom+viewportGap;

    popup.style.left=`${Math.round(left)}px`;
    popup.style.top=`${Math.round(top)}px`;
  };

  result.querySelectorAll(".graph-line-point").forEach(point=>{
    point.addEventListener("click",event=>{
      event.stopPropagation();
      if(!popup.hidden && popup.dataset.activePoint===point.dataset.label){
        closePopup();
        return;
      }
      popup.dataset.activePoint=point.dataset.label || "";
      showPopup(point);
    });
    point.addEventListener("keydown",event=>{
      if(event.key==="Enter" || event.key===" "){
        event.preventDefault();
        point.click();
      }
    });
  });

  const repositionPopup=()=>{
    if(!popup.hidden && popup.dataset.activePoint!==undefined){
      const active=Array.from(result.querySelectorAll(".graph-line-point"))
        .find(point=>(point.dataset.label || "")===popup.dataset.activePoint);
      if(active) showPopup(active);
    }
  };

  result.addEventListener("scroll",repositionPopup,{passive:true});
  window.addEventListener("resize",repositionPopup,{passive:true});
  window.addEventListener("scroll",repositionPopup,{passive:true});

  result.addEventListener("click",event=>{
    if(!event.target.closest(".graph-line-point") && !event.target.closest(".graph-bar-popup")) closePopup();
  });
}

function syncGraphLineControls(){
  const yearSelect=$("graphYearSelect"),monthSelect=$("graphMonthSelect");
  if(!yearSelect||!monthSelect)return;
  const years=graphLineYearOptions();
  const latestDates=graphFilteredTrades().map(t=>String(graphPerformanceDate(t,graphMode)||"").slice(0,10)).filter(Boolean).sort();
  const latestDate=latestDates[latestDates.length-1]||"";
  const currentYear=Number(yearSelect.value)||Number(latestDate.slice(0,4))||new Date().getFullYear();
  yearSelect.innerHTML=years.map(y=>`<option value="${y}">${y}</option>`).join("");
  yearSelect.value=years.includes(currentYear)?String(currentYear):String(years[years.length-1]);
  const existingMonth=monthSelect.value;
  const defaultMonth=latestDate.slice(5,7)||String(new Date().getMonth()+1).padStart(2,"0");
  monthSelect.innerHTML=GRAPH_LINE_MONTHS.map(([v,l])=>`<option value="${v}">${l}</option>`).join("");
  monthSelect.value=existingMonth||defaultMonth;
  $("graphLineMonthBlock")?.classList.toggle("hidden",graphPeriod!=="month");
}

function renderGraph(){
  const result=$("graphResult");
  if(!result) return;

  const title=graphMode==="intraday"?"Intraday Trading":graphMode==="swing"?"Swing Trading":"Long Term Trading";

  if(graphType==="line"){
    const year=Number($("graphYearSelect")?.value||new Date().getFullYear());

    if(graphPeriod==="month"){
      const month=Number($("graphMonthSelect")?.value||"01");
      const monthName=GRAPH_LINE_MONTHS.find(([value])=>Number(value)===month)?.[1]||"";
      const data=graphLineNetByDay(year,month);

      result.innerHTML=renderGraphLineChart(
        data,
        `${title} – ${monthName} ${year}`,
        "Net Profit & Loss"
      );
      setupGraphLineInteractions();
      updateGraphSummary([],data.map(d=>d.net));
    }else{
      const data=graphLineNetByMonth(year);

      result.innerHTML=renderGraphLineChart(
        data,
        `${title} – Yearly Performance (${year})`,
        "Net Profit & Loss"
      );
      setupGraphLineInteractions();
      updateGraphSummary([],data.map(d=>d.net));
    }

    $("graphGrossSummary")?.classList.add("hidden");
    return;
  }

  const data=graphPeriod==="month"?graphMonthlyData(Number(graphRange)):graphYearlyData(graphRange);
  const periodText=graphPeriod==="month"?`Monthly Performance (${graphRange})`:`Yearly Performance (${String(graphRange).replace("-", " – ")})`;
  result.innerHTML=renderGraphBarChart(data,`${title} – ${periodText}`,"Gross P/L vs Net P/L");
  setupGraphBarInteractions();
  updateGraphSummary(data.map(d=>d.gross),data.map(d=>d.net));
  $("graphGrossSummary")?.classList.remove("hidden");
}

function updateGraphSummary(grossValues,netValues){
  const gross=grossValues.reduce((a,b)=>a+(Number(b)||0),0);
  const net=netValues.reduce((a,b)=>a+(Number(b)||0),0);
  if($("graphGrossTotal")) $("graphGrossTotal").textContent=graphMoney(gross);
  if($("graphNetTotal")) $("graphNetTotal").textContent=graphMoney(net);
}

function exportGraphPdf(){
  const oldTitle=document.title;
  const modeTitle=graphMode==="intraday"?"Intraday Trading":graphMode==="swing"?"Swing Trading":"Long Term Trading";
  document.title=`TradeBook - ${modeTitle} Graph`;
  window.print();
  document.title=oldTitle;
}

function setupGraphControls(){
  document.querySelectorAll("#graphChartSection [data-graph-mode]").forEach(btn=>btn.addEventListener("click",()=>{
    graphMode=btn.dataset.graphMode;graphRange="";syncGraphControls();renderGraph();
  }));
  document.querySelectorAll("#graphChartSection [data-chart-type]").forEach(btn=>btn.addEventListener("click",()=>{
    graphType=btn.dataset.chartType;syncGraphControls();renderGraph();
  }));
  document.querySelectorAll("#graphChartSection [data-graph-period]").forEach(btn=>btn.addEventListener("click",()=>{
    graphPeriod=btn.dataset.graphPeriod;graphRange="";syncGraphControls();renderGraph();
  }));
  $("graphRangeSelect")?.addEventListener("change",()=>{graphRange=$("graphRangeSelect").value;renderGraph();});
  $("graphYearSelect")?.addEventListener("change",renderGraph);
  $("graphMonthSelect")?.addEventListener("change",renderGraph);
  $("exportGraphPdfBtn")?.addEventListener("click",exportGraphPdf);
  syncGraphControls();
}

/* ==========================================
   EVENT BINDINGS
========================================== */

function setupEventListeners() {
  if (eventsInitialized) return;

  // Bind the primary navigation first. If any optional setup below fails
  // (Graph/PWA/etc.), the app must still be navigable between workspaces.

  document.querySelectorAll(".nav-btn").forEach(button => {
    button.addEventListener("click",() => {
      // Dashboard buttons use data-mode-dashboard while the other
      // navigation buttons use data-section. Both must route through
      // showSection() so returning to Dashboard hides Add Trade, Journal,
      // Period Overview, Reports and Field Manager.
      const sectionId = button.dataset.section || button.dataset.modeDashboard;
      if (sectionId === corporateActionSectionId()) {
        corporateActionPageState = {mode:currentMode,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
      }
      if (sectionId) showSection(sectionId);
    });
  });

  setupPWAInstall();
  setupGraphControls();
  setupCorporateActionFormEvents();
  setupTradeActivityEvents();
  setupTradeHistoryEvents();
  setupAttachmentManagerEvents();

  document.querySelectorAll(".report-tab").forEach(button => {
    button.addEventListener("click",() => {
      setReportPeriod(button.dataset.reportPeriod);
    });
  });

  document.querySelectorAll("[data-open-trade]").forEach(button => {
    button.addEventListener("click",() => {
      resetForm();
      showSection("tradeFormSection");
    });
  });

  $("tradeForm")?.addEventListener("submit",saveTrade);
  $("tradeForm")?.addEventListener("input",event => {
    if (["buyQty","buyPrice","buyCharge","extraBuyCharge","sellQty","sellPrice","sellCharge","extraSellCharge"].includes(event.target.id)) calculateTrade();
  });
  $("resetTradeBtn")?.addEventListener("click",resetForm);

  [
    "buyQty","buyPrice","buyCharge","extraBuyCharge",
    "sellQty","sellPrice","sellCharge","extraSellCharge"
  ].forEach(id => {
    $(id)?.addEventListener("input",calculateTrade);
  });

  $("journalSearch")?.addEventListener("input",renderJournal);
  $("advancedFilterOpenBtn")?.addEventListener("click",openAdvancedFilterPage);
  $("advancedFilterBackBtn")?.addEventListener("click",returnFromAdvancedFilterToJournal);
  $("advancedFilterForm")?.addEventListener("submit",event => {
    event.preventDefault();
    applyAdvancedFilter();
  });
  $("advancedFilterClearBtn")?.addEventListener("click",clearAdvancedFilterForm);
  $("advancedFilterTradingType")?.addEventListener("change",populateAdvancedFilterStocks);
  $("filteredTradesBackBtn")?.addEventListener("click",() => showSection("advancedFilterSection"));
  $("filteredTradesEditBtn")?.addEventListener("click",() => showSection("advancedFilterSection"));
  $("filteredTradesClearBtn")?.addEventListener("click",() => {
    clearAdvancedFilterForm();
    advancedFilterState.criteria = null;
    returnFromAdvancedFilterToJournal();
  });
  setupExportMenu("exportJournalBtn", "exportJournalMenu", {
    "journal-csv": exportJournalCSV,
    "journal-pdf": exportJournalPDF
  });

  document.querySelectorAll(".mode-add-field-btn, #addFieldBtn").forEach(button => {
    button.addEventListener("click",() => {
      closeFieldModal();
      if ($("fieldModalTitle")) {
        $("fieldModalTitle").textContent = "Add Custom Field";
      }
      openFieldModal();
    });
  });

  $("fieldForm")?.addEventListener("submit",saveField);
  $("closeFieldManagerModal")?.addEventListener("click",closeFieldModal);
  $("cancelFieldEdit")?.addEventListener("click",closeFieldModal);

  $("closeViewBtn")?.addEventListener("click",() => {
    $("viewModal")?.classList.add("hidden");
  });

  $("chartImages")?.addEventListener("change",handleAttachmentChange);
  $("contractNote")?.addEventListener("change",handleAttachmentChange);

  $("connectDriveBtn")?.addEventListener("click", connectGoogleDrive);
  $("disconnectDriveBtn")?.addEventListener("click", disconnectGoogleDrive);
  $("driveBackupBtn")?.addEventListener("click", backupToGoogleDrive);
  $("refreshDriveBackupsBtn")?.addEventListener("click", refreshDriveBackups);
  $("restoreDriveBackupBtn")?.addEventListener("click", restoreFromGoogleDrive);
  $("driveBackupSelect")?.addEventListener("change", event => {
    driveBackupFileId = event.target.value || null;
    updateDriveStatus();
  });

  $("reportAddRowBtn")?.addEventListener("click",addReportRow);
  $("reportInsertRowBtn")?.addEventListener("click",() => {
    insertReportRowBelowSelected().catch(error => showToast("Row insert failed: " + error.message));
  });

  $("reportSaveAllBtn")?.addEventListener("click",() => {
    saveAllReportData().catch(error => {
      showToast("Report save failed: " + error.message);
    });
  });

  $("reportDeleteRowBtn")?.addEventListener("click",() => {
    deleteReportRow().catch(error => showToast("Row delete failed: " + (error?.message || error)));
  });

  setupSpreadsheetColorChoosers();
  setupReportToolbar();
  setupBrokerToolbar();
  setupTradeBookNativeSheetToolbar();
  updateHistoryButtons();
  setupPeriodOverview();
  setupPeriodCompareEvents();
  setupTradeNoteTemplateEvents();
  setupCustomReportBuilderEvents();

  // Delegated actions: remain active after dynamic HTML rendering.
  document.addEventListener("click",event => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const viewButton = target.closest("[data-view-trade]");
    if (viewButton) {
      viewTrade(viewButton.dataset.viewTrade);
      return;
    }

    const viewChoiceButton = target.closest("[data-view-choice]");
    if (viewChoiceButton) {
      const content = $("viewTradeContent");
      const tradeId = content?.dataset.viewTradeId;
      const trade = trades.find(item => String(item.id) === String(tradeId));
      if (!trade) return;

      const choice = viewChoiceButton.dataset.viewChoice;
      if (choice === "back") {
        renderViewChooser(trade);
      } else if (choice === "details") {
        renderTradeDetailsView(trade);
      } else if (choice === "contract") {
        renderAttachmentView(trade, "contract");
      } else if (choice === "chart") {
        renderAttachmentView(trade, "chart");
      }
      return;
    }

    const editButton = target.closest("[data-edit-trade]");
    if (editButton) {
      editTrade(editButton.dataset.editTrade);
      return;
    }

    const deleteButton = target.closest("[data-delete-trade]");
    if (deleteButton) {
      removeTrade(deleteButton.dataset.deleteTrade);
      return;
    }

    const modeDashboardButton = target.closest("[data-mode-dashboard]");
    if (modeDashboardButton) {
      // Use the same section router as every other navigation action.
      // This is important because simply toggling the dashboard section
      // leaves the shared Add Trade/Journal/Reports/Field Manager nodes
      // visible underneath it.
      showSection(modeDashboardButton.dataset.modeDashboard);
      renderModeDashboard(currentMode);
      return;
    }

    const standardEdit = target.closest("[data-edit-standard]");
    if (standardEdit) {
      editStandardField(standardEdit.dataset.editStandard);
      return;
    }

    const standardToggle = target.closest("[data-toggle-standard]");
    if (standardToggle) {
      toggleStandardField(standardToggle.dataset.toggleStandard);
      return;
    }

    const unifiedMove = target.closest("[data-move-unified]");
    if (unifiedMove) {
      moveUnifiedField(unifiedMove.dataset.moveUnified,unifiedMove.dataset.kind,unifiedMove.dataset.direction);
      return;
    }

    const standardDelete = target.closest("[data-delete-standard]");
    if (standardDelete) {
      deleteStandardField(standardDelete.dataset.deleteStandard);
      return;
    }

    const customEdit = target.closest("[data-edit-custom]");
    if (customEdit) {
      editCustomField(customEdit.dataset.editCustom);
      return;
    }

    const moveField = target.closest("[data-move-field]");
    if (moveField) {
      moveCustomField(moveField.dataset.moveField,moveField.dataset.direction);
      return;
    }

    const toggleField = target.closest("[data-toggle-field]");
    if (toggleField) {
      toggleCustomField(toggleField.dataset.toggleField);
      return;
    }

    const deleteField = target.closest("[data-delete-field]");
    if (deleteField) {
      deleteCustomField(deleteField.dataset.deleteField);
    }
  });

  eventsInitialized = true;
}

/* ==========================================
   PWA INSTALL
========================================== */

function isTradeBookStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    window.navigator.standalone === true;
}

function setupPWAInstall() {
  const button = $("installAppBtn");
  if (button && button.dataset.pwaInstallBound !== "1") {
    button.dataset.pwaInstallBound = "1";
    button.addEventListener("click", async event => {
      event.preventDefault();

      if (isTradeBookStandalone()) {
        showToast("TradeBook is already installed.");
        updateInstallButton();
        return;
      }

      const installEvent = deferredInstallPrompt;
      if (!installEvent) {
        // Chrome exposes no public API to open its native install UI directly
        // unless beforeinstallprompt has been emitted for this page session.
        showToast("TradeBook's direct install prompt is not available in this browser session. Reload the page in Chrome and try again.");
        return;
      }

      // A beforeinstallprompt event can be consumed only once.
      deferredInstallPrompt = null;
      window.__tradeBookBeforeInstallPrompt = null;
      updateInstallButton();
      try {
        await installEvent.prompt();
        const choice = await installEvent.userChoice;
        if (choice?.outcome === "accepted") {
          showToast("TradeBook installation started.");
        } else {
          showToast("Installation was cancelled.");
        }
      } catch (error) {
        console.warn("TradeBook PWA install prompt failed:", error);
        showToast("Could not open the TradeBook install prompt. Please reload and try again.");
      }
      updateInstallButton();
    });
  }
  updateInstallButton();
}

function updateInstallButton() {
  const button = $("installAppBtn");
  if (!button) return;
  if (isTradeBookStandalone()) {
    button.textContent = "App Installed";
    button.disabled = true;
  } else {
    button.textContent = "Install App";
    button.disabled = false;
  }
}

/* ==========================================
   RENDER EVERYTHING
========================================== */

async function renderEverything() {
  renderDashboard();
  renderJournal();
  renderPeriodOverview();
  renderFieldList();
  renderStandardFormFields();
  renderCustomFormFields();
  renderReportTable();
  renderBrokerSheet();
  updateDriveStatus();
  if (currentSection === "attachmentManagerWorkspace") renderAttachmentManager();
  if (currentSection === "tradeHistoryWorkspace") {
    renderTradeHistoryList();
    if (tradeHistoryUiState.page === "detail") renderTradeHistoryDetail();
  }
  if (currentSection === "tradingCalendarSection" && !$("tradingCalendarSection")?.classList.contains("hidden")) renderTradingCalendar();
}

/* ==========================================
   APPLICATION STARTUP
========================================== */

async function initializeDatabaseAndData() {
  await openDatabase();
  await loadDatabaseData();
  await loadReportsFromDatabase();
  databaseReady = true;
  renderBrokerSheet();
  renderReportTable();
  await ensureTradeHistoryBaselines();
  await purgeExpiredDeletedTradeHistory();
  if (currentSection === "tradeHistoryWorkspace") {
    renderTradeHistoryList();
    if (tradeHistoryUiState.page === "detail") renderTradeHistoryDetail();
  }
}

async function startApp() {
  try {
    ensureModeFieldManagerSections();
    setupEventListeners();

    setTradingMode("intraday");
    showSection("dashboardSection");
    updateDriveStatus();

    // Create the shared promise immediately so button actions can await it.
    databaseReadyPromise = initializeDatabaseAndData();

    await databaseReadyPromise;

    const driveCallbackReturned = new URLSearchParams(window.location.search).get("drive") === "connected";
    await refreshDriveConnectionStatus({ quiet: true });
    if (driveCallbackReturned) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("drive");
      window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      if (getDriveConnection()?.connected) showToast("Google Drive connected successfully.");
      else showDriveMessage("Google authorization returned, but the connection could not be confirmed. Try connecting again.", true);
    }

    if ($("tradeDate") && !$("tradeDate").value) {
      $("tradeDate").value = localDateInputValue();
    }

    updateDriveStatus();
    setTradingMode(currentMode);
    showSection(currentSection);
    calculateTrade();

    await renderEverything();
    showTradeBookHome();

    console.log("TradeBook started successfully.");
    showToast("TradeBook is ready.");
    return true;

  } catch(error) {
    databaseReady = false;
    console.error("TradeLedger startup error:",error);

    showToast("Database loading failed: " + error.message);

    alert(
      "TradeBook database could not be loaded.\n\n" +
      error.message +
      "\n\nYour existing data has not been intentionally deleted. " +
      "Do not clear browser data or IndexedDB."
    );
    return false;
  }
}

/* ==========================================
   TRADEBOOK READ-ONLY API KEY ACCESS
   Uses the current Firebase session; no extra sign-in prompt.
========================================== */
const TRADEBOOK_DATA_API_BASE = String(window.TRADEBOOK_DATA_API_BASE || "https://tradebook-data-api.tradebook2009.workers.dev").replace(/\/$/, "");
let apiAccessKeysCache = [];
let apiAccessPendingRevokeId = "";
const apiAccessSecrets = new Map();

const TRADEBOOK_SYNC_DATASETS = ["trades","reports","brokerData","fields","corporateActions","tradeActivities","tradeHistory"];
const TRADEBOOK_API_DEFAULT_SCOPES = ["trades","reports","brokerData","fields","corporateActions","tradeActivities","tradeHistory","accountSummary"];

function apiAccessShowPage(page){
  const pages={
    overview:"apiAccessOverviewPage", create:"apiAccessCreatePage",
    keys:"apiAccessKeysPage", howto:"apiAccessHowToPage", revoke:"apiAccessRevokePage"
  };
  Object.entries(pages).forEach(([name,id])=>$(id)?.classList.toggle("hidden",name!==page));
  const root=$("apiAccessWorkspace");
  if(root) root.scrollTop=0;
}

async function apiAccessRequest(path,options={}){
  const user=auth?.currentUser || tradeBookAuthUser;
  if(!user) throw new Error("Your TradeBook session is not active. Return to TradeBook and sign in again.");
  // Firebase automatically refreshes an expired ID token for an already signed-in user.
  const token=await user.getIdToken();
  const headers={"authorization":`Bearer ${token}`,"accept":"application/json",...(options.body?{"content-type":"application/json"}:{})};
  let response;
  try{
    response=await fetch(`${TRADEBOOK_DATA_API_BASE}${path}`,{
      method:options.method||"GET",headers,body:options.body?JSON.stringify(options.body):undefined,
      cache:"no-store",credentials:"omit",redirect:"error"
    });
  }catch(error){
    throw new Error("Could not connect to the TradeBook API service. Check the Cloudflare Worker and internet connection.");
  }
  let data={};
  try{data=await response.json();}catch(_){throw new Error("The API service returned an invalid response.");}
  if(!response.ok) throw new Error(data.error||`API request failed (${response.status}).`);
  return data;
}

function apiAccessFormatDate(value){
  if(!value) return "—";
  const date=new Date(value);
  if(Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined,{day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
}

function apiAccessRenderKeys(){
  const host=$("apiAccessKeyList");
  if(!host) return;
  const keys=apiAccessKeysCache;
  if(!keys.length){
    host.innerHTML='<div class="api-empty-state">No API keys yet. Create your first key to get started.</div>';
    return;
  }
  host.innerHTML=keys.map(key=>{
    const active=key.status==="active";
    const expired=key.status==="expired";
    const statusLabel=active?"Active":expired?"Expired":"Revoked";
    const prefix=String(key.prefix||"tbk_live_••••••");
    const secret=apiAccessSecrets.get(String(key.id))||"";
    const displayed=secret||prefix;
    const copyHint=secret?"Copy API key":"The full key is not stored after this session. Regenerate to get a new copyable key.";
    const scopes=(key.scopes||[]).map(scope=>({
      brokerData:"Broker Data",accountSummary:"Account Summary",trades:"Trades",reports:"Reports",
      fields:"Custom Fields",corporateActions:"Corporate Actions",tradeActivities:"Activities",tradeHistory:"Trade History"
    }[scope]||scope)).join(", ");
    return `<article class="api-key-card" data-key-id="${safeText(key.id)}">
      <div class="api-key-card-top"><strong>${safeText(key.name)}</strong><span class="api-status-pill ${active?"active":expired?"pending":"revoked"}">${statusLabel}</span></div>
      <div class="api-key-secret-line"><code title="${secret?"One-time visible API key":"Masked key prefix"}">${safeText(displayed)}</code><button class="api-copy-icon-btn" data-api-action="copy-key" data-key-id="${safeText(key.id)}" type="button" aria-label="${copyHint}" title="${copyHint}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"></path></svg></button></div>
      <div class="api-key-actions">
        <button class="api-regenerate-btn" data-api-action="regenerate" data-key-id="${safeText(key.id)}" data-key-name="${safeText(key.name)}" type="button" ${active?"":"disabled"}><span aria-hidden="true">↻</span> Regenerate</button>
        <button class="api-revoke-btn" data-api-action="revoke" data-key-id="${safeText(key.id)}" data-key-name="${safeText(key.name)}" type="button" ${active?"":"disabled"}><span aria-hidden="true">▣</span> Revoke</button>
      </div>
      <div class="api-key-dates"><small>Created: ${safeText(apiAccessFormatDate(key.createdAt))}</small><small>Expires: ${safeText(apiAccessFormatDate(key.expiresAt))}</small></div>
      ${scopes?`<small class="api-key-scopes">${safeText(scopes)}</small>`:""}
    </article>`;
  }).join("");
}

function apiSyncStripAttachmentPayload(value){
  if(Array.isArray(value)) return value.map(apiSyncStripAttachmentPayload);
  if(!value || typeof value !== "object") return value;
  const clean={};
  for(const [key,child] of Object.entries(value)){
    const normalized=key.toLowerCase().replace(/[^a-z0-9]/g,"");
    if(normalized.startsWith("attachment") ||
       ["filedata","filebytes","filecontent","dataurl","base64data","binarydata","blob"].includes(normalized) ||
       /(?:base64|dataurl|blob)$/.test(normalized)) continue;
    clean[key]=apiSyncStripAttachmentPayload(child);
  }
  return clean;
}

function apiSyncStableRecord(record, fallbackId){
  const safeRecord=apiSyncStripAttachmentPayload(record);
  if(safeRecord && typeof safeRecord === "object" && !Array.isArray(safeRecord)){
    const id = safeRecord.id ?? safeRecord.key ?? safeRecord.tradeId ?? safeRecord.reportId ?? safeRecord.activityId ?? safeRecord.historyId ?? safeRecord.fieldId ?? safeRecord._id;
    return { ...safeRecord, id: String(id ?? fallbackId) };
  }
  return { id: String(fallbackId), value: safeRecord };
}

function apiSyncRecordsForDataset(backup, dataset){
  const source = backup?.[dataset];
  if(Array.isArray(source)) return source.map((record,index)=>apiSyncStableRecord(record,`${dataset}-${index+1}`));
  if(source && typeof source === "object") return Object.entries(source).map(([key,value])=>apiSyncStableRecord(value,key));
  return [];
}

function apiAccessSetAutoSyncState(state,message){
  const pill=$("apiAccessAutoSyncState");
  const status=$("apiAccessCloudSyncStatus");
  if(pill){pill.textContent=state;pill.className=`api-auto-sync-state ${state==="Synced"?"success":state==="Syncing…"?"working":state==="Error"?"error":""}`;}
  if(status) status.textContent=message||"";
}

async function apiAccessRunCloudSync(){
  if(!(auth?.currentUser || tradeBookAuthUser)) throw new Error("Your TradeBook session is not active. Sign in again and retry.");
  let syncId="";
  apiAccessSetAutoSyncState("Syncing…","Preparing trade details for secure sync. Attachments are excluded.");
  try{
    // Build from the app's existing backup snapshot. This reads local records and does not clear IndexedDB.
    const backup=await createDriveBackupData();
    const datasets={};
    TRADEBOOK_SYNC_DATASETS.forEach(name=>datasets[name]=apiSyncRecordsForDataset(backup,name));
    const total=Object.values(datasets).reduce((sum,rows)=>sum+rows.length,0);
    if(total>20000) throw new Error("This account has more than 20,000 records. Reduce the data size before syncing.");
    for(const [name,rows] of Object.entries(datasets)){
      if(rows.length>10000) throw new Error(`${name} has more than 10,000 records, which is above the Cloud Sync limit.`);
      for(const row of rows){
        const bytes=new TextEncoder().encode(JSON.stringify(row)).byteLength;
        if(bytes>1700000) throw new Error(`A ${name} record is too large to sync safely after attachments are excluded.`);
      }
    }
    const started=await apiAccessRequest("/api/sync/start",{method:"POST",body:{counts:Object.fromEntries(Object.entries(datasets).map(([name,rows])=>[name,rows.length]))}});
    syncId=started.syncId;
    let completed=0;
    for(const [dataset,rows] of Object.entries(datasets)){
      let chunk=[],chunkBytes=120;
      const sendChunk=async()=>{
        if(!chunk.length)return;
        await apiAccessRequest("/api/sync/chunk",{method:"POST",body:{syncId,dataset,records:chunk}});
        completed+=chunk.length;
        apiAccessSetAutoSyncState("Syncing…",`Uploading trade records… ${completed}/${total}`);
        chunk=[];chunkBytes=120;
      };
      for(const row of rows){
        const rowBytes=new TextEncoder().encode(JSON.stringify(row)).byteLength+16;
        if(chunk.length>=10 || chunkBytes+rowBytes>1700000) await sendChunk();
        chunk.push(row);chunkBytes+=rowBytes;
      }
      await sendChunk();
    }
    const result=await apiAccessRequest("/api/sync/complete",{method:"POST",body:{syncId}});
    apiAccessSetAutoSyncState("Synced",`Last sync: ${apiAccessFormatDate(result.completedAt)} · ${total} records · attachments excluded`);
    return {...result,totalRecords:total};
  }catch(error){
    if(syncId){try{await apiAccessRequest("/api/sync/abort",{method:"POST",body:{syncId}});}catch(abortError){console.warn("Could not close incomplete Cloud Sync session:",abortError);}}
    apiAccessSetAutoSyncState("Error",`Auto Sync failed: ${error.message||"Unknown error"}`);
    throw error;
  }
}

async function apiAccessLoadOverview(options={}){
  const status=$("apiAccessServiceStatus");
  if(status){status.textContent="Checking…";status.className="api-status-pill pending";}
  try{
    await apiAccessRequest("/api/keys");
    if(status){status.textContent="Connected";status.className="api-status-pill active";}
    if(options.autoSync){
      try{await apiAccessRunCloudSync();}
      catch(error){console.warn("Automatic API data sync failed:",error);}
    }
  }catch(error){
    if(status){status.textContent="Not Connected";status.className="api-status-pill revoked";}
    apiAccessSetAutoSyncState("Error","Cloud data is not synced. Check the API service connection.");
    showToast(error.message||"API service is not connected.");
  }
}

async function apiAccessLoadKeys(){
  const host=$("apiAccessKeyList");
  if(host)host.innerHTML='<div class="api-empty-state">Loading API keys…</div>';
  try{
    const result=await apiAccessRequest("/api/keys");
    apiAccessKeysCache=Array.isArray(result.keys)?result.keys:[];
    apiAccessRenderKeys();
  }catch(error){
    if(host)host.innerHTML=`<div class="api-empty-state api-empty-error">${safeText(error.message)}</div>`;
    throw error;
  }
}

async function apiAccessLoadKeysSilently(){
  const result=await apiAccessRequest("/api/keys");
  apiAccessKeysCache=Array.isArray(result.keys)?result.keys:[];
  apiAccessRenderKeys();
}

function openApiAccessWorkspace(){
  if(!(auth?.currentUser || tradeBookAuthUser)){showToast("Sign in to your TradeBook account first.");return;}
  closeSettings();closeDrawer();
  $("apiAccessWorkspace")?.classList.remove("hidden");
  apiAccessShowPage("overview");
  apiAccessLoadOverview({autoSync:true});
}
function closeApiAccessWorkspace(){
  $("apiAccessWorkspace")?.classList.add("hidden");
  openSettings();
}
function apiAccessOpenCreate(){
  $("apiAccessCreateForm")?.reset();
  if($("apiCreateError")) $("apiCreateError").textContent="";
  if($("apiCreateSyncStatus")) $("apiCreateSyncStatus").textContent="";
  apiAccessShowPage("create");
  $("apiKeyName")?.focus();
}

async function apiAccessCreateKey(event){
  event.preventDefault();
  const button=$("apiCreateSubmitBtn"),errorNode=$("apiCreateError"),syncNode=$("apiCreateSyncStatus");
  const name=String($("apiKeyName")?.value||"").trim();
  const expiry=String($("apiKeyExpiry")?.value||"6m");
  if(errorNode)errorNode.textContent="";
  if(syncNode)syncNode.textContent="";
  if(!name){if(errorNode)errorNode.textContent="Enter a name for this API key.";return;}
  if(button){button.disabled=true;button.textContent="Syncing Records…";}
  try{
    if(syncNode)syncNode.textContent="Syncing trade details only. Attachments are excluded from this API.";
    const sync=await apiAccessRunCloudSync();
    if(syncNode)syncNode.textContent=`Sync completed: ${Number(sync.totalRecords||0)} records. Creating your API key…`;
    if(button)button.textContent="Creating Key…";
    const result=await apiAccessRequest("/api/keys",{method:"POST",body:{
      name,scopes:TRADEBOOK_API_DEFAULT_SCOPES,requestLimit:120,expiry
    }});
    if(!result.secret || !result.key?.id) throw new Error("The API service did not return a new key. No key was stored on this device.");
    apiAccessSecrets.set(String(result.key.id),result.secret);
    apiAccessKeysCache=[result.key,...apiAccessKeysCache.filter(key=>String(key.id)!==String(result.key.id))];
    apiAccessRenderKeys();
    apiAccessShowPage("keys");
    showToast("API key created. Copy it using the icon beside the key.");
    apiAccessLoadKeysSilently().catch(error=>console.warn("Could not refresh API keys after creation; the newly created key remains visible.",error));
  }catch(error){
    if(errorNode)errorNode.textContent=error.message||"Could not create the API key.";
    if(syncNode && !syncNode.textContent)syncNode.textContent="Automatic sync did not finish. The API key was not created.";
  }finally{
    if(button){button.disabled=false;button.textContent="Create Key";}
  }
}

const TRADEBOOK_ANALYSIS_WEBSITE_URL = "https://tradebook-collab.github.io/Trade-Book-Analysis/";

async function apiAccessCopyAnalysisLink(){
  try{
    if(navigator.clipboard?.writeText && window.isSecureContext){
      await navigator.clipboard.writeText(TRADEBOOK_ANALYSIS_WEBSITE_URL);
    }else{
      const temporary=document.createElement("textarea");
      temporary.value=TRADEBOOK_ANALYSIS_WEBSITE_URL;
      temporary.setAttribute("readonly","");
      temporary.setAttribute("aria-hidden","true");
      temporary.style.position="fixed";
      temporary.style.left="-9999px";
      temporary.style.top="0";
      document.body.appendChild(temporary);
      temporary.select();
      temporary.setSelectionRange(0,temporary.value.length);
      const copied=document.execCommand("copy");
      temporary.remove();
      if(!copied) throw new Error("Copy was blocked by this browser. Select and copy the website link instead.");
    }
    showToast("Analysis website link copied.");
  }catch(error){
    console.warn("Could not copy the TradeBook Analysis website link:",error);
    showToast(error?.message||"Could not copy the website link. Please copy it manually.");
  }
}

async function apiAccessCopyKey(id){
  const secret=apiAccessSecrets.get(String(id||""));
  if(!secret){
    showToast("For security, the full key is shown only when created or regenerated. Regenerate this key to copy a new one.");
    return;
  }
  try{
    if(navigator.clipboard?.writeText) await navigator.clipboard.writeText(secret);
    else{
      const temporary=document.createElement("textarea");
      temporary.value=secret;temporary.setAttribute("readonly","");temporary.style.position="fixed";temporary.style.opacity="0";
      document.body.appendChild(temporary);temporary.select();
      const copied=document.execCommand("copy");temporary.remove();
      if(!copied) throw new Error("Copy was blocked by this browser.");
    }
    showToast("API key copied. Store it securely.");
  }catch(error){showToast(error.message||"Could not copy the API key.");}
}

function apiAccessOpenRevoke(id,name){
  apiAccessPendingRevokeId=String(id||"");
  if($("apiRevokeKeyName")) $("apiRevokeKeyName").textContent=name||"API Key";
  if($("apiRevokeError")) $("apiRevokeError").textContent="";
  apiAccessShowPage("revoke");
}
async function apiAccessConfirmRevoke(button){
  if(!apiAccessPendingRevokeId)return;
  const errorNode=$("apiRevokeError");
  if(errorNode)errorNode.textContent="";
  button.disabled=true;button.textContent="Revoking…";
  try{
    await apiAccessRequest(`/api/keys/${encodeURIComponent(apiAccessPendingRevokeId)}/revoke`,{method:"POST",body:{}});
    const revokedId=apiAccessPendingRevokeId;
    apiAccessSecrets.delete(revokedId);
    apiAccessKeysCache=apiAccessKeysCache.map(key=>String(key.id)===revokedId?{...key,status:"revoked"}:key);
    apiAccessRenderKeys();
    apiAccessPendingRevokeId="";
    apiAccessShowPage("keys");
    showToast("API key revoked. Connected apps can no longer use it.");
    apiAccessLoadKeysSilently().catch(error=>console.warn("Could not refresh the API key list after revocation.",error));
  }catch(error){if(errorNode)errorNode.textContent=error.message||"Could not revoke this API key.";}
  finally{button.disabled=false;button.textContent="Revoke";}
}

async function apiAccessRegenerateKey(button){
  const id=String(button.dataset.keyId||"");
  const name=String(button.dataset.keyName||"API Key");
  if(!id)return;
  if(!window.confirm(`Regenerate "${name}"? The current key will stop working immediately. The new key will keep the existing expiry date.`))return;
  button.disabled=true;button.textContent="Regenerating…";
  try{
    const result=await apiAccessRequest(`/api/keys/${encodeURIComponent(id)}/regenerate`,{method:"POST",body:{}});
    if(!result.secret)throw new Error("The API service did not return the regenerated key.");
    apiAccessSecrets.set(id,result.secret);
    apiAccessKeysCache=apiAccessKeysCache.map(key=>String(key.id)===id?{...key,prefix:result.prefix||key.prefix,expiresAt:result.expiresAt||key.expiresAt,status:"active"}:key);
    apiAccessRenderKeys();
    showToast("API key regenerated. Copy the new key using the icon beside it.");
    apiAccessLoadKeysSilently().catch(error=>console.warn("Could not refresh the API key list after regeneration.",error));
  }catch(error){showToast(error.message||"Could not regenerate the API key.");}
  finally{button.disabled=false;button.innerHTML='<span aria-hidden="true">↻</span> Regenerate';}
}

function setupApiAccessInteractions(){
  if(window.__tradeBookApiAccessBound)return;
  const root=$("apiAccessWorkspace");
  if(!root)return;
  window.__tradeBookApiAccessBound=true;
  const settingsRow=document.querySelector('[data-settings-action="api-access"]');
  if(settingsRow)settingsRow.setAttribute("aria-label","API Key");
  // Scope the listener to the API workspace itself. It is registered before
  // the rest of app startup so a failure in another module cannot leave these
  // controls visible but inert.
  root.addEventListener("click",async event=>{
    const target=event.target instanceof Element?event.target:null;
    const button=target?.closest("[data-api-action]");
    if(!button||!root.contains(button))return;
    const action=button.dataset.apiAction;
    event.preventDefault();
    try{
      if(action==="back-settings"){closeApiAccessWorkspace();return;}
      if(action==="overview"){apiAccessShowPage("overview");return;}
      if(action==="open-create"){apiAccessOpenCreate();return;}
      if(action==="view-keys"){apiAccessShowPage("keys");await apiAccessLoadKeys();return;}
      if(action==="refresh-keys"){await apiAccessLoadKeys();return;}
      if(action==="how-to-use"){apiAccessShowPage("howto");return;}
      if(action==="copy-analysis-link"){await apiAccessCopyAnalysisLink();return;}
      if(action==="copy-key"){await apiAccessCopyKey(button.dataset.keyId);return;}
      if(action==="revoke"){apiAccessOpenRevoke(button.dataset.keyId,button.dataset.keyName);return;}
      if(action==="confirm-revoke"){await apiAccessConfirmRevoke(button);return;}
      if(action==="regenerate"){await apiAccessRegenerateKey(button);return;}
    }catch(error){
      console.error("TradeBook API Key navigation/action failed:",error);
      showToast(error?.message||"This API Key action could not be completed.");
    }
  });
  $("apiAccessCreateForm")?.addEventListener("submit",apiAccessCreateKey);
}

/* ==========================================
   TRADEBOOK VERSION UPDATE & CHANGE LOG CENTER
   Release metadata is served from version-info.json at the GitHub Pages root.
   This center never overwrites app files or touches user data.
========================================== */
const TRADEBOOK_APP_VERSION = "1.1.0";
const TRADEBOOK_RELEASES_URL = "https://github.com/tradebook-collab/Trade-Book/releases/latest";
const TRADEBOOK_VERSION_FALLBACK = {
  latestVersion: "1.1.0",
  updateUrl: TRADEBOOK_RELEASES_URL,
  releases: [
    {
      version: "1.1.0",
      date: "2026-12-11",
      title: "Version Update & Change Log Center",
      changes: [
        "Added the Version Update & Change Log Center.",
        "Added automatic release-version checking and GitHub update links.",
        "Added version history with release dates and individual What's New pages.",
        "Improved API Key management, expiry choices and navigation in the current TradeBook build."
      ]
    },
    {
      version: "1.0.0",
      date: "2026-11-26",
      title: "Initial public release",
      changes: ["Initial public release of the TradeBook Trading Journal."]
    }
  ]
};
let versionCenterState = {
  page: "overview",
  selectedVersion: "",
  manifest: TRADEBOOK_VERSION_FALLBACK,
  feedAvailable: false,
  checkedAt: ""
};

function versionCenterCompareVersions(left, right) {
  const parse = value => String(value || "0").trim().replace(/^v/i, "").split(/[+-]/)[0].split(".").map(part => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const a = parse(left), b = parse(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function versionCenterFormatDate(value) {
  if (!value) return "Date not available";
  const raw = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(raw + "T00:00:00Z") : new Date(raw);
  if (Number.isNaN(date.getTime())) return "Date not available";
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

function versionCenterNormalizeManifest(input) {
  if (!input || typeof input !== "object") throw new Error("The version information file is invalid.");
  const latestVersion = String(input.latestVersion || "").trim().replace(/^v/i, "");
  if (!/^\d+(?:\.\d+){1,3}$/.test(latestVersion)) throw new Error("The version information file has an invalid latestVersion.");
  const source = Array.isArray(input.releases) ? input.releases : [];
  const releases = source.filter(item => item && typeof item === "object" && /^v?\d+(?:\.\d+){1,3}$/.test(String(item.version || "")))
    .map(item => ({
      version: String(item.version).trim().replace(/^v/i, ""),
      date: String(item.date || ""),
      title: String(item.title || "TradeBook update").slice(0, 120),
      changes: Array.isArray(item.changes) ? item.changes.map(change => String(change).trim().slice(0, 240)).filter(Boolean).slice(0, 30) : []
    }))
    .sort((a, b) => versionCenterCompareVersions(b.version, a.version));
  if (!releases.some(item => item.version === latestVersion)) {
    throw new Error("The latest version is missing from the release history.");
  }
  return { latestVersion, releases, updateUrl: TRADEBOOK_RELEASES_URL };
}

async function versionCenterLoadManifest() {
  const url = new URL("./version-info.json", document.baseURI);
  url.searchParams.set("_", String(Date.now()));
  const response = await fetch(url.href, { method: "GET", cache: "no-store", credentials: "same-origin" });
  if (!response.ok) throw new Error(`Version information could not be loaded (${response.status}).`);
  const data = await response.json();
  versionCenterState.manifest = versionCenterNormalizeManifest(data);
  versionCenterState.feedAvailable = true;
  versionCenterState.checkedAt = new Date().toISOString();
  return versionCenterState.manifest;
}

function versionCenterShowPage(page) {
  versionCenterState.page = page;
  const pages = {
    overview: "versionCenterOverviewPage",
    history: "versionCenterHistoryPage",
    details: "versionCenterDetailsPage"
  };
  Object.entries(pages).forEach(([name, id]) => $(id)?.classList.toggle("hidden", name !== page));
  const root = $("versionUpdateWorkspace");
  if (root) root.scrollTop = 0;
}

function versionCenterRenderOverview() {
  const current = $("versionCenterCurrentVersion");
  if (current) current.textContent = "v" + TRADEBOOK_APP_VERSION;
  const notice = $("versionCenterUpdateNotice");
  const updateButton = $("versionCenterUpdateNowBtn");
  const feedStatus = $("versionCenterFeedStatus");
  const compare = versionCenterCompareVersions(versionCenterState.manifest.latestVersion, TRADEBOOK_APP_VERSION);
  if (updateButton) updateButton.classList.toggle("hidden", !(versionCenterState.feedAvailable && compare > 0));
  if (notice) {
    if (!versionCenterState.feedAvailable) {
      notice.className = "version-update-notice unavailable";
      notice.innerHTML = '<span class="version-notice-icon" aria-hidden="true">!</span><div><strong>Could not check for updates</strong><p>Current version information is shown, but the online release feed could not be reached. Check your internet connection and try again.</p></div>';
    } else if (compare > 0) {
      notice.className = "version-update-notice available";
      notice.innerHTML = `<span class="version-notice-icon" aria-hidden="true">↑</span><div><strong>Update Available</strong><p>TradeBook v${safeText(versionCenterState.manifest.latestVersion)} is available. Open the update details to review what's new before downloading it from GitHub.</p></div>`;
    } else if (compare === 0) {
      notice.className = "version-update-notice current";
      notice.innerHTML = '<span class="version-notice-icon" aria-hidden="true">✓</span><div><strong>You are up to date</strong><p>This device is using the latest version listed for TradeBook.</p></div>';
    } else {
      notice.className = "version-update-notice current";
      notice.innerHTML = '<span class="version-notice-icon" aria-hidden="true">✓</span><div><strong>Current build is newer than the release feed</strong><p>The online version information needs to be updated by the repository owner.</p></div>';
    }
  }
  if (feedStatus) feedStatus.textContent = versionCenterState.feedAvailable
    ? `Release information checked ${versionCenterFormatDate(versionCenterState.checkedAt)}.`
    : "Release history is using the bundled information until the online feed can be reached.";
}

function versionCenterRenderHistory() {
  const host = $("versionCenterHistoryList");
  if (!host) return;
  const releases = versionCenterState.manifest.releases || [];
  if (!releases.length) {
    host.innerHTML = '<div class="version-empty-state">No version history is available yet.</div>';
    return;
  }
  host.innerHTML = releases.map(release => `<button class="version-history-item" data-version-action="open-details" data-version="${safeText(release.version)}" type="button">
    <span class="version-history-copy"><strong>v${safeText(release.version)}</strong><small>${safeText(versionCenterFormatDate(release.date))}</small></span>
    <span class="version-history-arrow" aria-hidden="true">›</span>
  </button>`).join("");
}

function versionCenterRenderDetails(version) {
  const host = $("versionCenterDetailsHost");
  if (!host) return;
  const release = (versionCenterState.manifest.releases || []).find(item => item.version === version);
  if (!release) {
    host.innerHTML = '<div class="version-empty-state">This version could not be found in the release history.</div>';
    return;
  }
  const isNewer = versionCenterCompareVersions(release.version, TRADEBOOK_APP_VERSION) > 0;
  const changes = release.changes.length
    ? release.changes.map(item => `<li><span aria-hidden="true">✓</span><p>${safeText(item)}</p></li>`).join("")
    : '<li><span aria-hidden="true">•</span><p>No change details were added for this release.</p></li>';
  host.innerHTML = `<div class="version-subpage-heading">
      <button class="icon-btn" data-version-action="history" type="button" aria-label="Back to Version History">‹</button>
      <div><h2>Version Details</h2><p>Release information and changes.</p></div>
    </div>
    <div class="version-detail-title"><div><strong>v${safeText(release.version)}</strong><small>${safeText(versionCenterFormatDate(release.date))}</small></div>
      <span class="version-detail-pill ${isNewer ? "available" : release.version === versionCenterState.manifest.latestVersion ? "latest" : "previous"}">${isNewer ? "Update Available" : release.version === versionCenterState.manifest.latestVersion ? "Current" : "Previous"}</span>
    </div>
    <section class="version-whats-new-card"><h3><span aria-hidden="true">✦</span> What's New in v${safeText(release.version)}</h3><ul>${changes}</ul></section>
    ${isNewer ? '<button class="version-primary-btn" data-version-action="get-update" type="button">Get Update (GitHub) <span aria-hidden="true">↗</span></button>' : ''}`;
}

async function openVersionUpdateWorkspace() {
  closeSettings();
  closeDrawer();
  $("versionUpdateWorkspace")?.classList.remove("hidden");
  versionCenterShowPage("overview");
  versionCenterRenderOverview();
  try {
    await versionCenterLoadManifest();
  } catch (error) {
    console.warn("TradeBook version feed check failed:", error);
    versionCenterState.feedAvailable = false;
  }
  versionCenterRenderOverview();
}

function closeVersionUpdateWorkspace() {
  $("versionUpdateWorkspace")?.classList.add("hidden");
  versionCenterShowPage("overview");
  openSettings();
}

function versionCenterBack() {
  if (versionCenterState.page === "details") {
    versionCenterShowPage("history");
    versionCenterRenderHistory();
  } else if (versionCenterState.page === "history") {
    versionCenterShowPage("overview");
    versionCenterRenderOverview();
  } else {
    closeVersionUpdateWorkspace();
  }
}

function versionCenterOpenDetails(version) {
  versionCenterState.selectedVersion = String(version || "");
  versionCenterRenderDetails(versionCenterState.selectedVersion);
  versionCenterShowPage("details");
}

function versionCenterGetUpdate() {
  // GitHub Pages is static hosting: the button opens the official releases page.
  // It never overwrites app files or modifies the user's local IndexedDB data.
  window.location.assign(TRADEBOOK_RELEASES_URL);
}

function setupVersionCenterInteractions() {
  if (window.__tradeBookVersionCenterBound) return;
  window.__tradeBookVersionCenterBound = true;
  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const openButton = target.closest("[data-version-center-open]");
    if (openButton) {
      event.preventDefault();
      event.stopPropagation();
      openVersionUpdateWorkspace();
      return;
    }
    const root = $("versionUpdateWorkspace");
    const button = target.closest("[data-version-action]");
    if (!root || !button || !root.contains(button)) return;
    event.preventDefault();
    const action = button.dataset.versionAction;
    if (action === "back") versionCenterBack();
    else if (action === "history") {
      versionCenterRenderHistory();
      versionCenterShowPage("history");
    } else if (action === "open-details") versionCenterOpenDetails(button.dataset.version);
    else if (action === "update-details") versionCenterOpenDetails(versionCenterState.manifest.latestVersion);
    else if (action === "get-update") versionCenterGetUpdate();
  }, true);
}

/* ==========================================
   TRADEBOOK ACCOUNT + APPLICATION BOOT
========================================== */
let tradeBookAuthUser = null;
let auth = null;
let tradeBookAppStarted = false;
const PROFILE_PHOTO_KEY = 'TradeBookProfilePhoto';
const LOGIN_SESSION_STORAGE_PREFIX = 'TradeBookLoginSession:';
let lastKnownAuthUid = '';

function clearLoginSessionToken(uid){
  if(!uid) return;
  try{localStorage.removeItem(LOGIN_SESSION_STORAGE_PREFIX + uid);}catch(e){}
}

function authConfigReady(){
  const c = window.TRADEBOOK_FIREBASE_CONFIG || {};
  return Boolean(c.apiKey && c.authDomain && c.projectId && c.appId);
}
function showAuthView(id){
  window.TradeBookLoading?.finishInitial();
  document.querySelectorAll('#authGate .auth-view').forEach(v=>v.classList.add('hidden'));
  $(id)?.classList.remove('hidden');
  ['authLoginError','authSignupError','authOtpError','authResetMessage'].forEach(k=>{if($(k)) $(k).textContent='';});
}
function closeAuthForgotView(event){
  event?.preventDefault?.();
  event?.stopPropagation?.();
  // Close the view first. A cleanup error must never leave the user trapped
  // on the Forgot Password screen.
  $('authForgotView')?.classList.add('hidden');
  $('authLoginView')?.classList.remove('hidden');
  clearAuthForgotTimer();
  authForgotOtpExpiresAt=0;
  authForgotResetToken='';
  authForgotResetEmail='';
  window.__tradeBookForgotResetToken='';
  window.__tradeBookForgotResetEmail='';
  document.querySelectorAll('[data-auth-otp-index]').forEach(input=>input.value='');
  ['authForgotOtpStep','authForgotPasswordStep','authForgotSuccessStep'].forEach(id=>$(id)?.classList.add('hidden'));
  $('authForgotEmailStep')?.classList.remove('hidden');
  ['authResetEmail','authForgotNewPassword','authForgotConfirmPassword'].forEach(id=>{if($(id)) $(id).value='';});
  ['authResetMessage','authForgotOtpMessage','authForgotPasswordMessage'].forEach(id=>{if($(id)) $(id).textContent='';});
  const match=$('authForgotPasswordMatch'); if(match){match.textContent='';match.classList.remove('match','mismatch');}
}
function setupAuthGateNavigation(){
  const bind = (id, action) => {
    const button = $(id);
    if (!button || button.dataset.authNavigationBound === '1') return;
    button.dataset.authNavigationBound = '1';
    button.addEventListener('click', event => { event.preventDefault(); action(); });
  };
  bind('showSignupBtn', () => showAuthView('authSignupView'));
  bind('showLoginBtn', () => showAuthView('authLoginView'));
  bind('authForgotBtn', () => showAuthView('authForgotView'));
}
function setupForgotPasswordCloseControls(){
  const root = document.documentElement;
  if (root.dataset.tbForgotPasswordCloseControlsBound === '1') return;
  root.dataset.tbForgotPasswordCloseControlsBound = '1';
  // Capture-phase delegation makes the two Forgot Password close buttons
  // work even when Firebase setup returns early or an inner control stops bubbling.
  document.addEventListener('click', event => {
    const target = event.target?.closest?.('#authForgotCloseBtn, #backToLoginBtn, #closeForgotFlowBtn');
    if (target?.id === 'authForgotCloseBtn' || target?.id === 'backToLoginBtn') {
      closeAuthForgotView(event);
      return;
    }
    if (target?.id === 'closeForgotFlowBtn' || event.target === $('forgotPasswordFlowModal')) {
      closeForgotPasswordFlow(event);
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!$('forgotPasswordFlowModal')?.classList.contains('hidden')) {
      closeForgotPasswordFlow(event);
    } else if (!$('authForgotView')?.classList.contains('hidden')) {
      closeAuthForgotView(event);
    }
  }, true);
}

function authError(id,msg){ if($(id)) $(id).textContent=msg || ''; }
function authName(user){ return user?.displayName || (user?.email||'User').split('@')[0]; }
function getProfilePhoto(){
  try{return getAccountStorageValue(PROFILE_PHOTO_KEY)||'';}catch(e){return '';}
}
function setProfilePhoto(photo){
  try{ const key=accountStorageKey(PROFILE_PHOTO_KEY); if(photo) localStorage.setItem(key,photo); else localStorage.removeItem(key); }catch(e){ console.warn('Could not save profile photo locally.',e); }
}
function applyAvatarElement(el, name, photo){
  if(!el) return;
  if(photo){
    el.textContent='';
    el.style.backgroundImage=`url(\"${photo}\")`;
    el.style.backgroundSize='cover';
    el.style.backgroundPosition='center';
    el.classList.add('has-photo');
  }else{
    el.style.backgroundImage='';
    el.classList.remove('has-photo');
    el.textContent=(name||'U').slice(0,1).toUpperCase();
  }
}
function syncAccountUI(user){
  if(!user) return;
  const name=authName(user), email=user.email||'', photo=getProfilePhoto() || user.photoURL || '';
  ['drawerName','settingsName'].forEach(id=>{if($(id)) $(id).textContent=name;});
  ['drawerEmail','settingsEmail','settingsUsername'].forEach(id=>{if($(id)) $(id).textContent=email;});
  ['drawerAvatar','settingsAvatar'].forEach(id=>applyAvatarElement($(id),name,photo));
  if($('profileEditAvatar')) applyAvatarElement($('profileEditAvatar'),name,photo);
  if($('homeUserName')) $('homeUserName').textContent=name;
}
function openProfileEdit(){
  const user=tradeBookAuthUser; if(!user) return;
  $('profileNameInput').value=authName(user);
  $('profileEditError').textContent='';
  applyAvatarElement($('profileEditAvatar'),authName(user),getProfilePhoto()||user.photoURL||'');
  $('profileEditPage')?.classList.remove('hidden');
}
function closeProfileEdit(){ $('profileEditPage')?.classList.add('hidden'); }
function resizeProfileImage(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>{
      const img=new Image();
      img.onload=()=>{
        const size=256, canvas=document.createElement('canvas'); canvas.width=size; canvas.height=size;
        const ctx=canvas.getContext('2d');
        const scale=Math.max(size/img.width,size/img.height), w=img.width*scale, h=img.height*scale;
        ctx.drawImage(img,(size-w)/2,(size-h)/2,w,h);
        resolve(canvas.toDataURL('image/jpeg',0.82));
      };
      img.onerror=reject; img.src=reader.result;
    };
    reader.onerror=reject; reader.readAsDataURL(file);
  });
}
function setupTradeBookThemeNavigation(){
  if(window.__tradeBookThemeNavigationBound) return;
  window.__tradeBookThemeNavigationBound = true;
  // Keep the Theme page responsive even if an optional startup module fails.
  document.addEventListener("click", event => {
    const themeAction = event.target.closest('[data-settings-action="theme"]');
    if(themeAction){
      event.preventDefault();
      event.stopImmediatePropagation();
      $("settingsMainCard")?.classList.add("hidden");
      $("passwordSettingsCard")?.classList.add("hidden");
      $("themeSettingsCard")?.classList.remove("hidden");
      const toggle = $("darkThemeToggle");
      if(toggle) toggle.setAttribute("aria-checked", getTradeBookThemePreference() === "dark" ? "true" : "false");
      return;
    }
    const backButton = event.target.closest("#themeSettingsBackBtn");
    if(backButton){
      event.preventDefault();
      event.stopImmediatePropagation();
      $("themeSettingsCard")?.classList.add("hidden");
      $("settingsMainCard")?.classList.remove("hidden");
      return;
    }
    const toggleButton = event.target.closest("#darkThemeToggle");
    if(toggleButton){
      event.preventDefault();
      event.stopImmediatePropagation();
      const isDark = toggleButton.getAttribute("aria-checked") === "true";
      applyTradeBookTheme(isDark ? "light" : "dark", true);
    }
  }, true);
}

function openAuthGate(view='authLoginView'){ $('authGate')?.classList.remove('hidden'); showAuthView(view); }
function closeAuthGate(){ $('authGate')?.classList.add('hidden'); window.TradeBookLoading?.finishInitial(); }
function openDrawer(){ syncAccountUI(tradeBookAuthUser); $('sideDrawer')?.classList.remove('hidden'); $('drawerBackdrop')?.classList.remove('hidden'); }
function closeDrawer(){ $('sideDrawer')?.classList.add('hidden'); $('drawerBackdrop')?.classList.add('hidden'); }
window.openSettings = openSettings;
function openSettings(){
  closeDrawer();
  syncAccountUI(tradeBookAuthUser);
  $("settingsMainCard")?.classList.remove("hidden");
  $("passwordSettingsCard")?.classList.add("hidden");
  $("themeSettingsCard")?.classList.add("hidden");
  const themeSwitch = $("darkThemeToggle");
  if (themeSwitch) themeSwitch.setAttribute("aria-checked", getTradeBookThemePreference() === "dark" ? "true" : "false");
  $("accountSettingsModal")?.classList.remove("hidden");
}
function closeSettings(){
  $("accountSettingsModal")?.classList.add("hidden");
  $("settingsMainCard")?.classList.remove("hidden");
  $("passwordSettingsCard")?.classList.add("hidden");
  $("themeSettingsCard")?.classList.add("hidden");
}

/* ==========================================
   LOCAL ACCOUNT DATA EXPORT / IMPORT
   Uses the same validated JSON backup structure as Google Drive.
========================================== */
let exportImportSelectedBackup = null;
let exportImportSelectedFile = null;
let exportImportLastDownload = null;
let exportImportCurrentPage = "home";

const EXPORT_IMPORT_PAGE_IDS = {
  home:"exportImportHomePage",
  export:"exportDataPage",
  exportComplete:"exportCompletePage",
  import:"importDataPage",
  importReview:"importReviewPage",
  importComplete:"importCompletePage"
};

function setExportImportPage(page){
  exportImportCurrentPage = page;
  Object.entries(EXPORT_IMPORT_PAGE_IDS).forEach(([key,id])=>$(id)?.classList.toggle("hidden",key!==page));
  const root=$("exportImportWorkspace");
  if(root) root.scrollTop=0;
}

function openExportImportWorkspace(){
  closeSettings();
  closeDrawer();
  if(!$('exportImportWorkspace')) return showToast("Export & Import page is not available.");
  $('exportImportWorkspace').classList.remove('hidden');
  setExportImportPage("home");
}

function closeExportImportWorkspace(){
  $('exportImportWorkspace')?.classList.add('hidden');
  openSettings();
}

function formatBackupFileSize(bytes){
  const value=Number(bytes)||0;
  if(value<1024) return `${value} B`;
  if(value<1024*1024) return `${(value/1024).toFixed(1)} KB`;
  return `${(value/(1024*1024)).toFixed(2)} MB`;
}

async function createLocalTradeBookExport(prefix="TradeBook-Export"){
  const backup=await createDriveBackupData();
  validateBackup(backup);
  const jsonText=JSON.stringify(backup);
  const bytes=new TextEncoder().encode(jsonText).byteLength;
  if(!jsonText || bytes>DRIVE_BACKUP_MAX_BYTES){
    throw new Error("The backup file exceeds the 40 MB limit. Reduce attachment sizes and try again.");
  }
  const blob=new Blob([jsonText],{type:"application/json;charset=utf-8"});
  const date=new Date().toISOString().slice(0,10);
  const fileName=`${prefix}-${date}.json`;
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=fileName;
  link.style.display="none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),2000);
  return {fileName,size:bytes,blob};
}

function exportImportCounts(data){
  return {
    trades:Array.isArray(data?.trades)?data.trades.length:0,
    journalNotes:Array.isArray(data?.tradeActivities)?data.tradeActivities.length:0,
    reports:Object.values(data?.reports||{}).reduce((n,value)=>n+(Array.isArray(value)?value.length:0),0)+Object.values(data?.reports?.customReports||{}).reduce((n,value)=>n+(Array.isArray(value)?value.length:0),0),
    customFields:Array.isArray(data?.fields)?data.fields.length:0,
    noteTemplates:Array.isArray(data?.noteTemplates)?data.noteTemplates.length:0
  };
}

function renderImportPreview(data){
  const counts=exportImportCounts(data);
  const list=$("importPreviewList");
  if(!list) return;
  list.innerHTML=[
    `${counts.trades.toLocaleString()} Trades`,
    `${counts.journalNotes.toLocaleString()} Trading Activities`,
    `${counts.reports.toLocaleString()} Report records`,
    `${counts.customFields.toLocaleString()} Custom Fields`,
    `${counts.noteTemplates.toLocaleString()} Custom Note Templates`,
    `${(Array.isArray(data?.corporateActions)?data.corporateActions.length:0).toLocaleString()} Corporate Actions`,
    `${(Array.isArray(data?.tradeHistory)?data.tradeHistory.length:0).toLocaleString()} Trade History entries`
  ].map(text=>`<li>${safeText(text)}</li>`).join("");
}

async function handleLocalImportFile(file){
  $("importDataError").textContent="";
  if(!file) return;
  if(file.size>DRIVE_BACKUP_MAX_BYTES){
    $("importDataError").textContent="This file exceeds the 40 MB import limit.";
    return;
  }
  if(!/\.json$/i.test(file.name||"") && file.type!=="application/json"){
    $("importDataError").textContent="Choose a TradeBook JSON backup file.";
    return;
  }
  try{
    const text=typeof file.text==="function"?await file.text():await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||""));reader.onerror=()=>reject(new Error("Could not read the selected file."));reader.readAsText(file);
    });
    let data;
    try{data=JSON.parse(text);}catch(_){throw new Error("The selected file is not valid JSON.");}
    validateBackup(data);
    exportImportSelectedBackup=data;
    exportImportSelectedFile=file;
    $("importSelectedFileName").textContent=file.name||"TradeBook-Backup.json";
    $("importSelectedFileSize").textContent=formatBackupFileSize(file.size);
    renderImportPreview(data);
    setExportImportPage("importReview");
  }catch(error){
    exportImportSelectedBackup=null;
    exportImportSelectedFile=null;
    $("importDataError").textContent=error.message||"Could not read this TradeBook backup.";
  }
}

function mergeUniqueRecords(current,incoming){
  const result=Array.isArray(current)?current.map(item=>deepClone(item)):[];
  const keys=new Set(result.map(item=>item&&item.id!=null?`id:${String(item.id)}`:`json:${JSON.stringify(item)}`));
  (Array.isArray(incoming)?incoming:[]).forEach(item=>{
    const key=item&&item.id!=null?`id:${String(item.id)}`:`json:${JSON.stringify(item)}`;
    if(!keys.has(key)){result.push(deepClone(item));keys.add(key);}
  });
  return result;
}

function mergeNestedBackupValue(current,incoming){
  if(Array.isArray(current)&&Array.isArray(incoming)) return mergeUniqueRecords(current,incoming);
  if(current&&incoming&&typeof current==="object"&&typeof incoming==="object"&&!Array.isArray(current)&&!Array.isArray(incoming)){
    const result=deepClone(current);
    Object.entries(incoming).forEach(([key,value])=>{
      if(result[key]===undefined) result[key]=deepClone(value);
      else result[key]=mergeNestedBackupValue(result[key],value);
    });
    return result;
  }
  return current===undefined||current===null?deepClone(incoming):deepClone(current);
}

function mergeBrokerBackupData(current,incoming){
  const existing=current&&typeof current==="object"?deepClone(current):null;
  const added=incoming&&typeof incoming==="object"?deepClone(incoming):null;
  if(!added) return existing||defaultBrokerData();
  if(!existing || !Array.isArray(existing.headings) || !Array.isArray(existing.rows) || existing.rows.length===0&&Object.keys(existing.cells||{}).length===0){
    return added;
  }
  if(!Array.isArray(added.headings)||JSON.stringify(existing.headings)!==JSON.stringify(added.headings)){
    // Never reinterpret cell coordinates against different column headings.
    return existing;
  }
  const rows=existing.rows.map(row=>Array.isArray(row)?row.slice():[]);
  const rowMap={};
  const existingRowIndex=new Map(rows.map((row,index)=>[JSON.stringify(row),index]));
  (added.rows||[]).forEach((row,index)=>{
    const copy=Array.isArray(row)?row.slice():[];
    const signature=JSON.stringify(copy);
    if(existingRowIndex.has(signature)) rowMap[index]=existingRowIndex.get(signature);
    else {rowMap[index]=rows.length;existingRowIndex.set(signature,rows.length);rows.push(copy);}
  });
  const cells={...(existing.cells||{})};
  Object.entries(added.cells||{}).forEach(([key,value])=>{
    const [row,col]=key.split(":").map(Number);
    const targetRow=rowMap[row];
    if(Number.isInteger(targetRow)&&Number.isInteger(col)){
      const targetKey=`${targetRow}:${col}`;
      if(cells[targetKey]===undefined) cells[targetKey]=deepClone(value);
    }
  });
  const rowHeights={...(existing.rowHeights||{})};
  Object.entries(added.rowHeights||{}).forEach(([row,height])=>{
    const targetRow=rowMap[Number(row)];
    if(Number.isInteger(targetRow)&&rowHeights[targetRow]===undefined) rowHeights[targetRow]=height;
  });
  const merges=[...(existing.merges||[])];
  (added.merges||[]).forEach(merge=>{
    const mapped=[];
    for(let row=Number(merge.r1);row<=Number(merge.r2);row++) mapped.push(rowMap[row]);
    if(mapped.length&&mapped.every(Number.isInteger)){
      const sorted=[...mapped].sort((a,b)=>a-b);
      const contiguous=sorted.every((row,index)=>index===0||row===sorted[index-1]+1);
      if(contiguous){
        const shifted={...merge,r1:sorted[0],r2:sorted[sorted.length-1]};
        const overlaps=merges.some(item=>!(shifted.r2<item.r1||shifted.r1>item.r2||shifted.c2<item.c1||shifted.c1>item.c2));
        if(!overlaps) merges.push(shifted);
      }
    }
  });
  return {...existing,rows,cells,rowHeights,merges};
}

function buildMergedLocalBackup(incoming){
  const current={
    trades,fields,corporateActions,tradeActivities,tradeHistory,
    reports:reportData,reportSettings,
    columnSettings:getFieldSettings(),
    modeFieldSettings:readJSON(MODE_SETTINGS_KEY,{}),
    legacyFieldSettings:readJSON(SETTINGS_KEY,{}),
    noteTemplates:sanitizeNoteTemplates(noteTemplates),
    brokerData
  };
  const merged={...incoming};
  merged.trades=mergeUniqueRecords(current.trades,incoming.trades);
  merged.fields=mergeUniqueRecords(current.fields,incoming.fields);
  merged.corporateActions=mergeUniqueRecords(current.corporateActions,incoming.corporateActions||[]);
  merged.tradeActivities=mergeUniqueRecords(current.tradeActivities,incoming.tradeActivities||[]);
  merged.tradeHistory=mergeUniqueRecords(current.tradeHistory,incoming.tradeHistory||[]);
  merged.reports=mergeNestedBackupValue(current.reports,incoming.reports||{});
  merged.reportSettings=mergeNestedBackupValue(current.reportSettings,incoming.reportSettings||{});
  merged.columnSettings=mergeNestedBackupValue(current.columnSettings,incoming.columnSettings||{});
  merged.modeFieldSettings=mergeNestedBackupValue(current.modeFieldSettings,incoming.modeFieldSettings||{});
  merged.legacyFieldSettings=mergeNestedBackupValue(current.legacyFieldSettings,incoming.legacyFieldSettings||{});
  merged.noteTemplates=mergeUniqueRecords(current.noteTemplates,incoming.noteTemplates||[]);
  merged.brokerData=mergeBrokerBackupData(current.brokerData,incoming.brokerData);
  return merged;
}

async function runLocalTradeBookImport(){
  const errorEl=$("importReviewError");
  if(errorEl) errorEl.textContent="";
  if(!exportImportSelectedBackup) return errorEl&&(errorEl.textContent="Choose a valid TradeBook backup file first.");
  const strategy=document.querySelector('input[name="tradeBookImportStrategy"]:checked')?.value||"merge";
  if(strategy==="replace"&&!confirm("Replace all current TradeBook data with the selected backup? This cannot be undone unless you have another backup.")) return;
  const btn=$("importNowBtn");
  if(btn){btn.disabled=true;btn.textContent="Importing...";}
  try{
    let data=exportImportSelectedBackup;
    if(strategy==="merge") {
      data=buildMergedLocalBackup(data);
      if(window.TradeBookOpenCalc) {
        const localOpenCalc=await window.TradeBookOpenCalc.exportBackup();
        const incomingOpenCalc=data.openCalcWorkbooks || {format:"opencalc-workbooks-v1",workbooks:{}};
        data.openCalcWorkbooks=window.TradeBookOpenCalc.mergeBackup(localOpenCalc,incomingOpenCalc);
      }
    }
    validateBackup(data);
    await applyFullBackupToDatabase(data);
    const counts=exportImportCounts(exportImportSelectedBackup);
    const list=$("importCompleteSummary");
    if(list){
      const currentCounts={trades:trades.length,notes:tradeActivities.length,reports:Object.values(reportData||{}).reduce((n,value)=>n+(Array.isArray(value)?value.length:0),0)+Object.values(reportData?.customReports||{}).reduce((n,value)=>n+(Array.isArray(value)?value.length:0),0),fields:fields.length};
      list.innerHTML=[
        `Trades in your data: ${currentCounts.trades.toLocaleString()}`,
        `Trading Activities: ${currentCounts.notes.toLocaleString()}`,
        `Reports: ${currentCounts.reports.toLocaleString()}`,
        `Custom Fields: ${currentCounts.fields.toLocaleString()}`,
        `Custom Note Templates: ${noteTemplates.length.toLocaleString()}`,
        `Import mode: ${strategy==="merge"?"Merge":"Replace"}`
      ].map(text=>`<li>${safeText(text)}</li>`).join("");
    }
    exportImportSelectedBackup=null;exportImportSelectedFile=null;
    if($("tradeBookImportFileInput")) $("tradeBookImportFileInput").value="";
    setExportImportPage("importComplete");
    showToast(strategy==="merge"?"TradeBook data merged successfully.":"TradeBook data imported successfully.");
  }catch(error){
    console.error("Local TradeBook import failed:",error);
    if(errorEl) errorEl.textContent=error.message||"Could not import this backup file.";
  }finally{
    if(btn){btn.disabled=false;btn.innerHTML='<span class="import-arrow-down" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14m0 0 5.5-5.5M12 19l-5.5-5.5"/></svg></span>Import Now';}
  }
}

function setupExportImportNavigation(){
  if(window.__tradeBookExportImportBound) return;
  window.__tradeBookExportImportBound=true;
  $("exportImportBackSettingsBtn")?.addEventListener("click",closeExportImportWorkspace);
  $("openExportDataBtn")?.addEventListener("click",()=>{ $("exportDataError").textContent="";setExportImportPage("export"); });
  $("openImportDataBtn")?.addEventListener("click",()=>{ $("importDataError").textContent="";exportImportSelectedBackup=null;exportImportSelectedFile=null;if($("tradeBookImportFileInput"))$("tradeBookImportFileInput").value="";setExportImportPage("import"); });
  document.querySelectorAll("[data-export-import-back]").forEach(button=>button.addEventListener("click",()=>{
    const target=button.dataset.exportImportBack;
    if(target==="import"&&!exportImportSelectedBackup) setExportImportPage("import");
    else setExportImportPage(target||"home");
  }));
  $("exportNowBtn")?.addEventListener("click",async()=>{
    const errorEl=$("exportDataError");if(errorEl)errorEl.textContent="";
    const btn=$("exportNowBtn");if(btn){btn.disabled=true;btn.textContent="Preparing Export...";}
    try{
      exportImportLastDownload=await createLocalTradeBookExport("TradeBook-Export");
      $("exportedFileName").textContent=exportImportLastDownload.fileName;
      $("exportedFileSize").textContent=formatBackupFileSize(exportImportLastDownload.size);
      setExportImportPage("exportComplete");
      showToast("TradeBook data exported successfully.");
    }catch(error){console.error("TradeBook export failed:",error);if(errorEl)errorEl.textContent=error.message||"Could not export TradeBook data.";}
    finally{if(btn){btn.disabled=false;btn.innerHTML='<span class="export-arrow-up" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 19V5m0 0L6.5 10.5M12 5l5.5 5.5"/></svg></span>Export Now';}}
  });
  $("shareExportFileBtn")?.addEventListener("click",async()=>{
    if(!exportImportLastDownload?.blob) return showToast("Export a file first.");
    try{
      const file=new File([exportImportLastDownload.blob],exportImportLastDownload.fileName,{type:"application/json"});
      if(navigator.share&&(!navigator.canShare||navigator.canShare({files:[file]}))) await navigator.share({files:[file],title:"TradeBook Account Data"});
      else showToast("Your JSON file is downloaded. Use your device's Share option to share it.");
    }catch(error){if(error?.name!=="AbortError")showToast(error.message||"Could not share the exported file.");}
  });
  $("exportCompleteOkBtn")?.addEventListener("click",()=>setExportImportPage("home"));
  $("chooseImportFileBtn")?.addEventListener("click",()=>$("tradeBookImportFileInput")?.click());
  $("tradeBookImportFileInput")?.addEventListener("change",event=>handleLocalImportFile(event.target.files?.[0]));
  $("removeImportFileBtn")?.addEventListener("click",()=>{exportImportSelectedBackup=null;exportImportSelectedFile=null;if($("tradeBookImportFileInput"))$("tradeBookImportFileInput").value="";setExportImportPage("import");});
  $("importNowBtn")?.addEventListener("click",runLocalTradeBookImport);
  $("importCompleteOkBtn")?.addEventListener("click",()=>setExportImportPage("home"));
}
function passwordRulesState(p){ return { length:p.length>=8, upper:/[A-Z]/.test(p), lower:/[a-z]/.test(p), number:/\d/.test(p), special:/[^A-Za-z0-9]/.test(p) }; }
function passwordRuleValid(p){ const r=passwordRulesState(p); return Object.values(r).every(Boolean); }
function updatePasswordRules(inputId){
  const input=$(inputId); const wrap=document.querySelector(`[data-rules-for="${inputId}"]`); if(!input||!wrap) return;
  const r=passwordRulesState(input.value);
  wrap.querySelectorAll('[data-rule]').forEach(el=>{
    const key=el.dataset.rule; const ok=Boolean(r[key]);
    el.classList.toggle('rule-valid',ok); el.classList.toggle('rule-invalid',!ok);
    el.textContent=(ok?'✓ ':'○ ')+(key==='length'?'Minimum 8 characters':key==='upper'?'1 uppercase letter':key==='lower'?'1 lowercase letter':key==='number'?'1 number':'1 special character');
  });
}
function updateAuthSignupState(){
  updatePasswordRules("authSignupPassword");
  const name=($("authSignupName")?.value||"").trim();
  const email=($("authSignupEmail")?.value||"").trim();
  const password=$("authSignupPassword")?.value||"";
  const confirm=$("authSignupConfirm")?.value||"";
  const matchEl=$("authSignupPasswordMatch");
  const matches=Boolean(confirm && password===confirm);
  if(matchEl){
    matchEl.textContent=confirm ? (matches ? "✓ Passwords match" : "Passwords do not match") : "";
    matchEl.classList.toggle("match",matches);
    matchEl.classList.toggle("mismatch",Boolean(confirm && !matches));
  }
  const emailValid=typeof isValidEmailForTradeBook==="function"
    ? isValidEmailForTradeBook(email)
    : /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email);
  const button=$("authSignupBtn");
  if(button) button.disabled=!(name.length>=2 && emailValid && passwordRuleValid(password) && matches);
}

let pendingPasswordChange = null;
let pendingDeleteAfterEmailVerification = false;

let tradeBookActiveDataUid = null;
let tradeBookStartPromise = null;

async function ensureTradeBookStarted(user=auth?.currentUser){
  if(!user?.uid) throw new Error('A verified TradeBook account is required.');
  const nextUid=String(user.uid);
  if(tradeBookActiveDataUid===nextUid && databaseReady && db) return;
  if(tradeBookStartPromise){
    try{ await tradeBookStartPromise; }
    catch(error){
      // A previous account may have been switched away from while its IndexedDB
      // open was pending. Continue for the new UID only if it is still current.
      if(auth?.currentUser?.uid !== nextUid) throw error;
    }
    if(tradeBookActiveDataUid===nextUid && databaseReady && db) return;
  }

  tradeBookStartPromise=(async()=>{
    if(auth?.currentUser?.uid !== nextUid) throw new Error('Your signed-in account changed. Please log in again.');
    if(db){ try{db.close();}catch(e){} db=null; }
    databaseReady=false;
    databaseReadyPromise=null;
    trades=[]; fields=[]; corporateActions=[]; tradeActivities=[]; tradeHistory=[];
    noteTemplates=[]; selectedNoteTemplateId=""; selectedNoteTemplateAnswers={}; selectedNoteTemplateSnapshot=null;
    noteTemplateEditorDraft=null; noteTemplateModalPage="chooser"; noteTemplatePreviewId=""; noteTemplateCatalogTab="builtin"; noteTemplateAnswerError="";
    $("tradeNoteTemplateModal")?.classList.add("hidden");
    tradeHistoryUiState={tab:"all",page:"list",selectedId:null,search:""};
    tradingActivityUiState={mode:null,screen:"list",view:"all",listFilter:"all",tradeId:null,formType:"buy",editId:null};
    tradeActivityDetailTradeId=null;
    corporateActionPageState={mode:null,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
    reportData={}; reportSettings={};
    brokerData={headings:['Date','Amount Received','Amount Paid'],rows:[],widths:[120,120,120],rowHeights:{},cells:{},columnStyles:{},defaultStyle:{}};
    setAccountDataContext(nextUid);
    tradeBookActiveDataUid=nextUid;

    if(!tradeBookAppStarted){
      const started=await startApp();
      tradeBookAppStarted=Boolean(started && databaseReady && db);
      if(!tradeBookAppStarted) throw new Error("TradeBook could not initialize this account's local data.");
    }else{
      databaseReadyPromise=initializeDatabaseAndData();
      await databaseReadyPromise;
      currentMode='intraday';
      currentSection='dashboardSection';
      setTradingMode('intraday');
      showSection('dashboardSection');
      calculateTrade();
      await renderEverything();
      showTradeBookHome();
    }

    // A logout/account switch can occur while IndexedDB is opening. Never
    // leave the previous account's database active after that async boundary.
    if(auth?.currentUser?.uid !== nextUid){
      lockTradeBookDataContext();
      throw new Error('Your signed-in account changed while opening data. Please log in again.');
    }
  })();
  try{ await tradeBookStartPromise; }
  finally{ tradeBookStartPromise=null; }
}

function lockTradeBookDataContext(){
  if(db){try{db.close();}catch(e){} db=null;}
  // Never carry another account's visible Drive state into the next account.
  driveBackupFileId=null;
  driveBackupFiles=[];
  driveRequestInProgress=false;
  // Gmail OAuth state is currently unused, but clear it here as a guard
  // against future mail features accidentally reusing another account token.
  gmailAccessToken=null;
  gmailTokenClient=null;
  databaseReady=false;
  databaseReadyPromise=null;
  tradeBookActiveDataUid=null;
  window.__tradeBookActiveUid = "";
  window.TradeBookOpenCalc?.setUser("").catch(error => console.warn("OpenCalc account lock failed:", error));
  activeStorageUid=null;
  legacyDataOwnerUid=null;
  activeDatabaseName=DB_NAME;
  trades=[]; fields=[]; corporateActions=[]; tradeActivities=[]; tradeHistory=[];
  noteTemplates=[]; selectedNoteTemplateId=""; selectedNoteTemplateAnswers={}; selectedNoteTemplateSnapshot=null;
  noteTemplateEditorDraft=null; noteTemplateModalPage="chooser"; noteTemplatePreviewId=""; noteTemplateCatalogTab="builtin"; noteTemplateAnswerError="";
  $("tradeNoteTemplateModal")?.classList.add("hidden");
  tradeHistoryUiState={tab:"all",page:"list",selectedId:null,search:""};
  tradingActivityUiState={mode:null,screen:"list",view:"all",listFilter:"all",tradeId:null,formType:"buy",editId:null};
  tradeActivityDetailTradeId=null;
  corporateActionPageState={mode:null,screen:"home",type:"Stock Split",tradeId:null,actionId:null,origin:"type",beforeAfter:"before"};
  reportData={}; reportSettings={};
}

async function refreshVerifiedUser(){
  const user=auth.currentUser;
  if(!user) return null;
  await user.reload();
  tradeBookAuthUser=auth.currentUser;
  return auth.currentUser;
}

/* ==========================================
   SETTINGS FORGOT PASSWORD - WORKER OTP
   OTP generation, storage and validation are server-side only.
========================================== */
function clearForgotOtpTimer(){ if(forgotOtpTimerHandle){clearInterval(forgotOtpTimerHandle);forgotOtpTimerHandle=null;} }
function startForgotOtpTimer(){
  clearForgotOtpTimer();
  const tick=()=>{
    const remaining=Math.max(0,forgotOtpExpiresAt-Date.now());
    const seconds=Math.ceil(remaining/1000);
    const min=String(Math.floor(seconds/60)).padStart(2,'0');
    const sec=String(seconds%60).padStart(2,'0');
    if($('forgotOtpTimer')) $('forgotOtpTimer').textContent=`Code expires in ${min}:${sec}`;
    if(remaining<=0){
      clearForgotOtpTimer(); forgotOtpExpiresAt=0;
      if($('forgotOtpTimer')) $('forgotOtpTimer').textContent='Code expired. Please resend a new code.';
      const verifyBtn=$('forgotFlowVerifyOtpBtn'); if(verifyBtn) verifyBtn.disabled=true;
    } else {
      const verifyBtn=$('forgotFlowVerifyOtpBtn'); if(verifyBtn) verifyBtn.disabled=false;
    }
  };
  tick(); forgotOtpTimerHandle=setInterval(tick,250);
}
function clearForgotOtpInputs(){ document.querySelectorAll('.forgot-otp-box').forEach(el=>el.value=''); }
function getForgotOtpInputValue(){ return [...document.querySelectorAll('.forgot-otp-box')].map(el=>el.value).join(''); }
function showForgotFlowView(id){ document.querySelectorAll('#forgotPasswordFlowModal .forgot-flow-view').forEach(v=>v.classList.add('hidden')); $(id)?.classList.remove('hidden'); }
function closeForgotPasswordFlow(event){
  event?.preventDefault?.();
  event?.stopPropagation?.();

  // Hide first so the close action remains reliable even if optional cleanup
  // below encounters a browser-specific error.
  $('forgotPasswordFlowModal')?.classList.add('hidden');
  clearForgotOtpTimer();
  forgotOtpExpiresAt=0;
  clearForgotOtpInputs();
  window.__tradeBookForgotResetToken='';
  window.__tradeBookForgotResetEmail='';

  ['forgotFlowEmailError','forgotFlowOtpError','forgotFlowPasswordError'].forEach(id=>{
    const el=$(id); if(el) el.textContent='';
  });
  const match=$('forgotFlowPasswordMatch');
  if(match){match.textContent='';match.classList.remove('match');}
  if($('forgotNewPassword')) $('forgotNewPassword').value='';
  if($('forgotConfirmPassword')) $('forgotConfirmPassword').value='';
  try{updateForgotPasswordStrength();}catch(error){console.warn('Forgot Password form cleanup failed:',error);}
}
function openForgotPasswordFlow(){
  const email=auth?.currentUser?.email || tradeBookAuthUser?.email || '';
  if(!email) return showToast('Please log in again to reset your password.');
  $('forgotFlowEmail').value=email;
  $('forgotPasswordFlowModal')?.classList.remove('hidden');
  showForgotFlowView('forgotFlowEmailView');
}
async function sendForgotOtp(){
  const email=($('forgotFlowEmail')?.value||'').trim().toLowerCase();
  $('forgotFlowEmailError').textContent='';
  if(!email) return authError('forgotFlowEmailError','Registered email address is missing.');
  forgotOtpExpiresAt=0; clearForgotOtpTimer();
  const btn=$('forgotFlowSendOtpBtn');
  if(btn){btn.disabled=true;btn.textContent='Sending OTP...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/send-otp`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({to:email,type:'reset'})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok||!data.success) throw new Error(data.message||'Could not send OTP.');
    forgotOtpExpiresAt=Date.now()+120000; clearForgotOtpInputs();
    showForgotFlowView('forgotFlowOtpView'); $('forgotFlowOtpError').textContent='';
    if($('forgotFlowVerifyOtpBtn')) $('forgotFlowVerifyOtpBtn').disabled=false; startForgotOtpTimer();
    document.querySelector('.forgot-otp-box')?.focus();
  }catch(error){ authError('forgotFlowEmailError',error.message||'Could not send OTP.'); }
  finally{if(btn){btn.disabled=false;btn.textContent='Send OTP';}}
}

async function verifyForgotOtp(){
  const email=($('forgotFlowEmail')?.value||'').trim().toLowerCase();
  const entered=getForgotOtpInputValue();
  $('forgotFlowOtpError').textContent='';
  if(!entered || entered.length!==6) return authError('forgotFlowOtpError','Enter the 6-digit OTP.');
  if(Date.now()>=forgotOtpExpiresAt) return authError('forgotFlowOtpError','OTP expired. Please tap Resend Code.');
  const btn=$('forgotFlowVerifyOtpBtn'); if(btn){btn.disabled=true;btn.textContent='Verifying...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/verify-otp`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,otp:entered,type:'reset'})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok||!data.success) throw new Error(data.message||'Incorrect or expired OTP.');
    window.__tradeBookForgotResetToken=data.resetToken||'';
    window.__tradeBookForgotResetEmail=email;
    clearForgotOtpTimer(); forgotOtpExpiresAt=0;
    showForgotFlowView('forgotFlowPasswordView'); updateForgotPasswordStrength(); $('forgotNewPassword')?.focus();
  }catch(error){authError('forgotFlowOtpError',error.message||'Could not verify OTP.');}
  finally{if(btn){btn.disabled=false;btn.textContent='Verify OTP';}}
}

function updateForgotPasswordStrength(){
  const p=$('forgotNewPassword')?.value||''; const r=passwordRulesState(p); const valid=Object.values(r).every(Boolean);
  const wrap=document.querySelector('[data-rules-for="forgotNewPassword"]');
  wrap?.querySelectorAll('[data-rule]').forEach(el=>{
    const ok=Boolean(r[el.dataset.rule]); el.classList.toggle('rule-valid',ok); el.classList.toggle('rule-invalid',!ok);
    const label=el.dataset.rule==='length'?'Minimum 8 characters':el.dataset.rule==='upper'?'1 uppercase letter':el.dataset.rule==='lower'?'1 lowercase letter':el.dataset.rule==='number'?'1 number':'1 special character';
    el.textContent=(ok?'✓ ':'○ ')+label;
  });
  $('forgotStrengthBars')?.classList.toggle('all-valid',valid);
  const st=$('forgotStrengthText'); if(st){st.textContent=valid?'Password strength: Good':'Password strength: Bad';st.classList.toggle('good',valid);st.classList.toggle('bad',!valid);}
  const cp=$('forgotConfirmPassword')?.value||''; const match=valid && cp && p===cp;
  const matchEl=$('forgotFlowPasswordMatch');
  if(matchEl){matchEl.textContent=cp?(p===cp?'Passwords match.':'Passwords do not match.'):' ';matchEl.classList.toggle('match',Boolean(p===cp&&cp));}
  const btn=$('forgotFlowChangePasswordBtn'); if(btn) btn.disabled=!(valid && cp && p===cp);
}
async function changeForgotPassword(){
  $('forgotFlowPasswordError').textContent='';
  const p=$('forgotNewPassword')?.value||'', cp=$('forgotConfirmPassword')?.value||'';
  if(!passwordRuleValid(p)) return authError('forgotFlowPasswordError','Password does not meet all the required conditions.');
  if(p!==cp) return authError('forgotFlowPasswordError','Passwords do not match.');
  const resetToken=window.__tradeBookForgotResetToken||'', email=window.__tradeBookForgotResetEmail||($('forgotFlowEmail')?.value||'').trim().toLowerCase();
  if(!resetToken||!email) return authError('forgotFlowPasswordError','Reset session expired. Please start Forgot Password again.');
  const btn=$('forgotFlowChangePasswordBtn'); if(btn){btn.disabled=true;btn.textContent='Changing Password...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/reset-password`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resetToken,email,newPassword:p})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok||!data.success) throw new Error(data.message||'Could not update the password.');
    window.__tradeBookForgotResetToken=''; window.__tradeBookForgotResetEmail='';
    showForgotFlowView('forgotFlowSuccessView');
  }catch(error){authError('forgotFlowPasswordError',error.message||'Could not update the password.'); updateForgotPasswordStrength();}
  finally{if(btn && !$('forgotFlowSuccessView')?.classList.contains('hidden')) btn.textContent='Change Password';}
}

function showAuthForgotStep(id){
  ['authForgotEmailStep','authForgotOtpStep','authForgotPasswordStep','authForgotSuccessStep'].forEach(x=>$(x)?.classList.add('hidden'));
  $(id)?.classList.remove('hidden');
}

let authForgotOtpExpiresAt=0, authForgotTimerHandle=null, authForgotResetToken='', authForgotResetEmail='';
function clearAuthForgotTimer(){if(authForgotTimerHandle){clearInterval(authForgotTimerHandle);authForgotTimerHandle=null;}}
function startAuthForgotTimer(){clearAuthForgotTimer(); const tick=()=>{const rem=Math.max(0,authForgotOtpExpiresAt-Date.now()), sec=Math.ceil(rem/1000); if($('authForgotOtpTimer')) $('authForgotOtpTimer').textContent=rem>0?`Code expires in ${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`:'Code expired. Please resend OTP.'; if(rem<=0) clearAuthForgotTimer();}; tick(); authForgotTimerHandle=setInterval(tick,250);}
function clearAuthForgotBoxes(){document.querySelectorAll('[data-auth-otp-index]').forEach(x=>x.value='');}
function getAuthForgotOtp(){return [...document.querySelectorAll('[data-auth-otp-index]')].map(x=>x.value).join('');}
async function sendAuthForgotOtp(){
  const email=($('authResetEmail')?.value||'').trim().toLowerCase(); $('authResetMessage').textContent='';
  if(!isValidEmailForTradeBook(email)) return authError('authResetMessage','Enter a valid registered email address.');
  const btn=$('authResetBtn'); if(btn){btn.disabled=true;btn.textContent='Sending OTP...';}
  try{const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/send-otp`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({to:email,type:'reset'})}); const d=await r.json().catch(()=>({})); if(!r.ok||!d.success) throw new Error(d.message||'Could not send OTP.'); authForgotResetEmail=email; authForgotOtpExpiresAt=Date.now()+120000; clearAuthForgotBoxes(); showAuthForgotStep('authForgotOtpStep'); startAuthForgotTimer(); document.querySelector('[data-auth-otp-index="0"]')?.focus();}
  catch(e){authError('authResetMessage',e.message||'Could not send OTP.');}
  finally{if(btn){btn.disabled=false;btn.textContent='Send OTP';}}
}
async function verifyAuthForgotOtp(){
  const otp=getAuthForgotOtp(), email=authForgotResetEmail||($('authResetEmail')?.value||'').trim().toLowerCase(); $('authForgotOtpMessage').textContent='';
  if(otp.length!==6) return authError('authForgotOtpMessage','Enter the 6-digit OTP.'); if(Date.now()>=authForgotOtpExpiresAt) return authError('authForgotOtpMessage','OTP expired. Please resend OTP.');
  const btn=$('authForgotVerifyBtn'); if(btn){btn.disabled=true;btn.textContent='Verifying...';}
  try{const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/verify-otp`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,otp,type:'reset'})}); const d=await r.json().catch(()=>({})); if(!r.ok||!d.success) throw new Error(d.message||'Incorrect or expired OTP.'); authForgotResetToken=d.resetToken||''; window.__tradeBookForgotResetToken=authForgotResetToken; window.__tradeBookForgotResetEmail=email; clearAuthForgotTimer(); showAuthForgotStep('authForgotPasswordStep'); updateAuthForgotPasswordState();}
  catch(e){authError('authForgotOtpMessage',e.message||'Could not verify OTP.');}
  finally{if(btn){btn.disabled=false;btn.textContent='Verify OTP';}}
}
function updateAuthForgotPasswordState(){const p=$('authForgotNewPassword')?.value||'',cp=$('authForgotConfirmPassword')?.value||'',r=passwordRulesState(p),valid=Object.values(r).every(Boolean); document.querySelector('[data-rules-for="authForgotNewPassword"]')?.querySelectorAll('[data-rule]').forEach(el=>{const ok=Boolean(r[el.dataset.rule]);el.classList.toggle('rule-valid',ok);el.classList.toggle('rule-invalid',!ok);}); const m=$('authForgotPasswordMatch'); if(m){m.textContent=cp?(p===cp?'Passwords match.':'Passwords do not match.'):'';m.classList.toggle('match',Boolean(cp&&p===cp));} const b=$('authForgotChangeBtn'); if(b)b.disabled=!(valid&&cp&&p===cp);}
async function changeAuthForgotPassword(){const p=$('authForgotNewPassword')?.value||'',cp=$('authForgotConfirmPassword')?.value||''; $('authForgotPasswordMessage').textContent=''; if(!passwordRuleValid(p))return authError('authForgotPasswordMessage','Password does not meet all the required conditions.'); if(p!==cp)return authError('authForgotPasswordMessage','Passwords do not match.'); if(!authForgotResetToken)return authError('authForgotPasswordMessage','Reset session expired. Please start again.'); const b=$('authForgotChangeBtn');if(b){b.disabled=true;b.textContent='Changing Password...'} try{const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/reset-password`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({resetToken:authForgotResetToken,email:authForgotResetEmail,newPassword:p})});const d=await r.json().catch(()=>({}));if(!r.ok||!d.success)throw new Error(d.message||'Could not update the password.');authForgotResetToken='';window.__tradeBookForgotResetToken='';showAuthForgotStep('authForgotSuccessStep');$('authForgotBackRow')?.classList.add('hidden');}catch(e){authError('authForgotPasswordMessage',e.message||'Could not update the password.');updateAuthForgotPasswordState();}finally{if(b&&!$('authForgotSuccessStep')?.classList.contains('hidden'))b.textContent='Change Password';}}
function isValidEmailForTradeBook(v){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'').trim());}
/* ==========================================
   LOGIN OTP - BREVO / CLOUDFLARE WORKER
   Password is checked by Firebase first.
   Dashboard access is allowed only after OTP verification.
========================================== */
let authLoginOtpEmail = '';
let authLoginOtpPassword = '';
let authLoginOtpIdToken = '';
let authLoginOtpUid = '';
let authLoginOtpExpiresAt = 0;
let authLoginOtpTimerHandle = null;
let authLoginOtpInProgress = false;
let changePasswordOtpEmail = '';
let changePasswordOtpExpiresAt = 0;
let changePasswordOtpTimerHandle = null;
let pendingChangePassword = null;
let changePasswordOtpIdToken = '';
let deleteAccountOtpIdToken = '';

function clearAuthLoginOtpTimer(){
  if(authLoginOtpTimerHandle){clearInterval(authLoginOtpTimerHandle);authLoginOtpTimerHandle=null;}
}
function clearAuthLoginOtpBoxes(){
  document.querySelectorAll('[data-login-otp-index]').forEach(x=>x.value='');
}
function getAuthLoginOtp(){
  return [...document.querySelectorAll('[data-login-otp-index]')].map(x=>x.value).join('');
}
function startAuthLoginOtpTimer(){
  clearAuthLoginOtpTimer();
  const tick=()=>{
    const rem=Math.max(0,authLoginOtpExpiresAt-Date.now());
    const sec=Math.ceil(rem/1000);
    if($('authLoginOtpTimer')) $('authLoginOtpTimer').textContent=rem>0
      ? `Code expires in ${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`
      : 'Code expired. Please resend OTP.';
    if(rem<=0) clearAuthLoginOtpTimer();
  };
  tick();
  authLoginOtpTimerHandle=setInterval(tick,250);
}
function setupAuthLoginOtpInputs(){
  document.querySelectorAll('[data-login-otp-index]').forEach((input,index)=>{
    input.addEventListener('input',()=>{
      input.value=input.value.replace(/\D/g,'').slice(0,1);
      if(input.value && index<5) document.querySelector(`[data-login-otp-index="${index+1}"]`)?.focus();
    });
    input.addEventListener('keydown',e=>{
      if(e.key==='Backspace'&&!input.value&&index>0) document.querySelector(`[data-login-otp-index="${index-1}"]`)?.focus();
    });
    input.addEventListener('paste',e=>{
      e.preventDefault();
      const t=(e.clipboardData?.getData('text')||'').replace(/\D/g,'').slice(0,6);
      document.querySelectorAll('[data-login-otp-index]').forEach((el,i)=>el.value=t[i]||'');
      document.querySelector(`[data-login-otp-index="${Math.min(t.length,5)}"]`)?.focus();
    });
  });
}
function openLoginOtpView(){
  showAuthView('authLoginOtpView');
  clearAuthLoginOtpBoxes();
  $('authLoginOtpError').textContent='';
  startAuthLoginOtpTimer();
  document.querySelector('[data-login-otp-index="0"]')?.focus();
}
async function sendAuthLoginOtp(){
  const email=authLoginOtpEmail.trim().toLowerCase();
  if(!isValidEmailForTradeBook(email)){ authError('authLoginOtpError','Invalid registered email address.'); return false; }
  const btn=$('authLoginOtpResendBtn');
  if(btn){btn.disabled=true;btn.textContent='Sending...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/send-login-otp`,{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':`Bearer ${authLoginOtpIdToken}`},
      body:JSON.stringify({to:email})
    });
    const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.success) throw new Error(d.message||'Could not send Login OTP.');
    authLoginOtpExpiresAt=Date.now()+120000;
    clearAuthLoginOtpBoxes();
    $('authLoginOtpError').textContent='Login OTP sent to your registered email.';
    startAuthLoginOtpTimer();
    document.querySelector('[data-login-otp-index="0"]')?.focus();
    return true;
  }catch(e){authError('authLoginOtpError',e.message||'Could not send Login OTP.'); return false;}
  finally{if(btn){btn.disabled=false;btn.textContent='Resend OTP';}}
}
async function verifyAuthLoginOtp(){
  const otp=getAuthLoginOtp();
  $('authLoginOtpError').textContent='';
  if(otp.length!==6) return authError('authLoginOtpError','Enter the 6-digit OTP.');
  if(Date.now()>=authLoginOtpExpiresAt) return authError('authLoginOtpError','OTP expired. Please resend OTP.');
  const btn=$('authLoginOtpVerifyBtn');
  if(btn){btn.disabled=true;btn.textContent='Verifying...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/verify-login-otp`,{
      method:'POST',
      headers:{'Content-Type':'application/json','Authorization':`Bearer ${authLoginOtpIdToken}`},
      body:JSON.stringify({email:authLoginOtpEmail,otp})
    });
    const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.success) throw new Error(d.message||'Incorrect or expired OTP.');
    if(!authLoginOtpUid) throw new Error('The verified account session could not be identified. Please try again.');
    // OTP has now been verified by the Worker. Firebase LOCAL persistence is
    // what keeps this device signed in across reloads; do not attach a 12-hour
    // OTP token lifetime to the lifetime of the Firebase login.
    clearAuthLoginOtpTimer();
    authLoginOtpInProgress = false;
    const email=authLoginOtpEmail, password=authLoginOtpPassword;
    authLoginOtpPassword='';
    authLoginOtpIdToken='';
    try{
      // Always persist the completed OTP-verified login on this device.
      await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
      await auth.signInWithEmailAndPassword(email,password);
      authLoginOtpUid='';
    }catch(e){
      clearLoginSessionToken(authLoginOtpUid);
      authLoginOtpUid='';
      authLoginOtpInProgress = false;
      showAuthView('authLoginView');
      throw e;
    }
  }catch(e){authError('authLoginOtpError',friendlyAuthError(e));}
  finally{if(btn){btn.disabled=false;btn.textContent='Verify OTP';}}
}
function cancelAuthLoginOtp(){
  clearAuthLoginOtpTimer();
  authLoginOtpEmail='';
  authLoginOtpPassword='';
  authLoginOtpIdToken='';
  authLoginOtpUid='';
  authLoginOtpInProgress = false;
  showAuthView('authLoginView');
}

function clearChangePasswordOtpTimer(){
  if(changePasswordOtpTimerHandle){clearInterval(changePasswordOtpTimerHandle);changePasswordOtpTimerHandle=null;}
}
function clearChangePasswordOtpBoxes(){
  document.querySelectorAll('[data-change-otp-index]').forEach(x=>x.value='');
}
function getChangePasswordOtp(){
  return [...document.querySelectorAll('[data-change-otp-index]')].map(x=>x.value).join('');
}
function startChangePasswordOtpTimer(){
  clearChangePasswordOtpTimer();
  const tick=()=>{
    const rem=Math.max(0,changePasswordOtpExpiresAt-Date.now());
    const sec=Math.ceil(rem/1000);
    if($('changePasswordOtpTimer')) $('changePasswordOtpTimer').textContent=rem>0
      ? `Code expires in ${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`
      : 'Code expired. Please resend OTP.';
    if(rem<=0) clearChangePasswordOtpTimer();
  };
  tick();
  changePasswordOtpTimerHandle=setInterval(tick,250);
}
function setupChangePasswordOtpInputs(){
  document.querySelectorAll('[data-change-otp-index]').forEach((input,index)=>{
    input.addEventListener('input',()=>{
      input.value=input.value.replace(/\D/g,'').slice(0,1);
      if(input.value&&index<5) document.querySelector(`[data-change-otp-index="${index+1}"]`)?.focus();
    });
    input.addEventListener('keydown',e=>{
      if(e.key==='Backspace'&&!input.value&&index>0) document.querySelector(`[data-change-otp-index="${index-1}"]`)?.focus();
    });
    input.addEventListener('paste',e=>{
      e.preventDefault();
      const t=(e.clipboardData?.getData('text')||'').replace(/\D/g,'').slice(0,6);
      document.querySelectorAll('[data-change-otp-index]').forEach((el,i)=>el.value=t[i]||'');
      document.querySelector(`[data-change-otp-index="${Math.min(t.length,5)}"]`)?.focus();
    });
  });
}
function openChangePasswordOtpView(){
  $('changePasswordForm')?.classList.add('hidden');
  $('changePasswordOtpView')?.classList.remove('hidden');
  clearChangePasswordOtpBoxes();
  $('changePasswordOtpError').textContent='';
  startChangePasswordOtpTimer();
  document.querySelector('[data-change-otp-index="0"]')?.focus();
}
function closeChangePasswordOtpView(){
  clearChangePasswordOtpTimer();
  $('changePasswordOtpView')?.classList.add('hidden');
  $('changePasswordForm')?.classList.remove('hidden');
  clearChangePasswordOtpBoxes();
}
async function sendChangePasswordOtp(){
  const email=(auth?.currentUser?.email||changePasswordOtpEmail||'').trim().toLowerCase();
  if(!isValidEmailForTradeBook(email)) return authError('changePasswordOtpError','Your registered email address is not available. Please log in again.');
  const user=auth?.currentUser;
  if(!user) return authError('changePasswordOtpError','Your login session expired. Please log in again.');
  const btn=$('changePasswordOtpResendBtn');
  if(btn){btn.disabled=true;btn.textContent='Sending...';}
  try{
    changePasswordOtpIdToken=await user.getIdToken(true);
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/send-otp`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${changePasswordOtpIdToken}`},body:JSON.stringify({to:email,type:'change'})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.success) throw new Error(d.message||'Could not send password change OTP.');
    changePasswordOtpEmail=email;
    changePasswordOtpExpiresAt=Date.now()+120000;
    clearChangePasswordOtpBoxes();
    openChangePasswordOtpView();
    $('changePasswordOtpError').textContent='Password change OTP sent to your registered email.';
    return true;
  }catch(e){authError('changePasswordOtpError',e.message||'Could not send password change OTP.');return false;}
  finally{if(btn){btn.disabled=false;btn.textContent='Resend OTP';}}
}
async function verifyChangePasswordOtp(){
  const otp=getChangePasswordOtp();
  $('changePasswordOtpError').textContent='';
  if(otp.length!==6) return authError('changePasswordOtpError','Enter the 6-digit OTP.');
  if(Date.now()>=changePasswordOtpExpiresAt) return authError('changePasswordOtpError','OTP expired. Please resend OTP.');
  if(!pendingChangePassword) return authError('changePasswordOtpError','Password change session expired. Please start again.');
  const btn=$('changePasswordOtpVerifyBtn');
  if(btn){btn.disabled=true;btn.textContent='Verifying...';}
  try{
    const r=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/verify-otp`,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${changePasswordOtpIdToken}`},body:JSON.stringify({email:changePasswordOtpEmail,otp,type:'change'})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok||!d.success) throw new Error(d.message||'Incorrect or expired OTP.');
    const user=auth?.currentUser;
    if(!user) throw new Error('Your login session expired. Please log in again.');
    await user.updatePassword(pendingChangePassword.newPassword);
    clearChangePasswordOtpTimer();
    pendingChangePassword=null;
    changePasswordOtpEmail='';
    changePasswordOtpIdToken='';
    $('changePasswordOtpView')?.classList.add('hidden');
    closePasswordModal();
    showToast('Password updated successfully.');
  }catch(e){authError('changePasswordOtpError',friendlyAuthError(e));}
  finally{if(btn){btn.disabled=false;btn.textContent='Verify OTP';}}
}
function setupAuthForgotOtpInputs(){document.querySelectorAll('[data-auth-otp-index]').forEach((input,index)=>{input.addEventListener('input',()=>{input.value=input.value.replace(/\D/g,'').slice(0,1);if(input.value&&index<5)document.querySelector(`[data-auth-otp-index="${index+1}"]`)?.focus();});input.addEventListener('keydown',e=>{if(e.key==='Backspace'&&!input.value&&index>0)document.querySelector(`[data-auth-otp-index="${index-1}"]`)?.focus();});input.addEventListener('paste',e=>{e.preventDefault();const t=(e.clipboardData?.getData('text')||'').replace(/\D/g,'').slice(0,6);document.querySelectorAll('[data-auth-otp-index]').forEach((el,i)=>el.value=t[i]||'');});});}

function setupForgotPasswordFlow(){
  $('forgotFlowSendOtpBtn')?.addEventListener('click',sendForgotOtp);
  $('forgotFlowVerifyOtpBtn')?.addEventListener('click',verifyForgotOtp);
  $('forgotFlowResendBtn')?.addEventListener('click',resendForgotOtp);
  $('forgotFlowChangePasswordBtn')?.addEventListener('click',changeForgotPassword);
  $('forgotFlowDoneBtn')?.addEventListener('click',closeForgotPasswordFlow);
  ['forgotNewPassword','forgotConfirmPassword'].forEach(id=>$(id)?.addEventListener('input',updateForgotPasswordStrength));
  document.querySelectorAll('.forgot-otp-box').forEach((input,index)=>{
    input.addEventListener('input',()=>{input.value=input.value.replace(/\D/g,'').slice(0,1); if(input.value && index<5) document.querySelector(`[data-otp-index="${index+1}"]`)?.focus();});
    input.addEventListener('keydown',e=>{if(e.key==='Backspace'&&!input.value&&index>0) document.querySelector(`[data-otp-index="${index-1}"]`)?.focus();});
    input.addEventListener('paste',e=>{e.preventDefault(); const text=(e.clipboardData?.getData('text')||'').replace(/\D/g,'').slice(0,6); [...document.querySelectorAll('.forgot-otp-box')].forEach((el,i)=>el.value=text[i]||''); document.querySelector(`[data-otp-index="${Math.min(text.length,5)}"]`)?.focus();});
  });
  updateForgotPasswordStrength();
}

/* ==========================================
   FIREBASE EMAIL ACTION FLOWS
   No Cloud Functions / billing required.
========================================== */
const TRADEBOOK_OTP_WORKER_URL = "https://tradebook-otp.tradebook2009.workers.dev";
const TRADEBOOK_APP_URL = "https://tradebook-collab.github.io/Trade-Book/";
const TRADEBOOK_ACTION_URL = TRADEBOOK_APP_URL + "verify.html";

function firebaseActionSettings(){
  return {
    url: TRADEBOOK_APP_URL,
    handleCodeInApp: false
  };
}

function sendFirebaseVerificationEmail(user){
  return user.sendEmailVerification(firebaseActionSettings());
}

function sendFirebasePasswordResetEmail(email){
  return auth.sendPasswordResetEmail(email, firebaseActionSettings());
}

function showFirebaseResetSent(email){
  $('authResetMessage').textContent = `Password reset email sent to ${email}. Open it and follow the TradeBook reset page.`;
}


/* ==========================================
   TRADEBOOK PUSH NOTIFICATIONS + IN-APP INBOX
   Inbox is isolated in a separate IndexedDB database; TradeBookDB is untouched.
========================================== */
const TRADEBOOK_FCM_VAPID_PUBLIC_KEY = String(window.TRADEBOOK_FCM_CONFIG?.vapidPublicKey || '').trim();
const TRADEBOOK_FCM_API_BASE = String(window.TRADEBOOK_FCM_CONFIG?.apiBaseUrl || '').trim().replace(/\/$/, '');
const TRADEBOOK_NOTIFICATION_DB = 'TradeBookNotificationInboxDB';
const TRADEBOOK_NOTIFICATION_STORE = 'notifications';
let tradeBookNotificationFilter = 'all';
let tradeBookNotificationRows = [];
let tradeBookSelectedNotificationId = '';
let tradeBookNotificationSyncInFlight = null;

function openTradeBookNotificationDb(){
  return new Promise((resolve,reject)=>{
    if(!('indexedDB' in window)){ reject(new Error('This browser does not support the notification inbox storage.')); return; }
    const request=indexedDB.open(TRADEBOOK_NOTIFICATION_DB,1);
    request.onupgradeneeded=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains(TRADEBOOK_NOTIFICATION_STORE)) db.createObjectStore(TRADEBOOK_NOTIFICATION_STORE,{keyPath:'id'});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error||new Error('Could not open notification inbox storage.'));
  });
}

async function saveTradeBookNotification(item={}){
  try{
    const currentUid=auth?.currentUser?.uid || tradeBookAuthUser?.uid || '';
    const targetUid=String(item.targetUid || item.uid || currentUid || '*');
    const id=String(item.notificationId || item.id || `${targetUid}-${Date.now()}-${Math.random().toString(36).slice(2,9)}`);
    const record={
      id,
      targetUid,
      title:String(item.title || 'TradeBook Notification').slice(0,100),
      body:String(item.body || item.message || '').slice(0,1000),
      url:String(item.url || item.link || '').slice(0,500),
      receivedAt:item.receivedAt || new Date().toISOString(),
      read:item.read===true,
      source:String(item.source || 'push')
    };
    const db=await openTradeBookNotificationDb();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(TRADEBOOK_NOTIFICATION_STORE,'readwrite');
      const store=tx.objectStore(TRADEBOOK_NOTIFICATION_STORE);
      const get=store.get(id);
      get.onsuccess=()=>{
        const existing=get.result;
        store.put({...record,read:item.read===true || existing?.read===true,receivedAt:item.receivedAt||existing?.receivedAt||record.receivedAt});
      };
      get.onerror=()=>reject(get.error||new Error('Could not check existing notification.'));
      tx.oncomplete=resolve; tx.onerror=()=>reject(tx.error||new Error('Could not save notification.'));
    });
    db.close();
    if(!['legacy','server'].includes(record.source) && (auth?.currentUser?.uid || tradeBookAuthUser?.uid) && $('notificationsPage') && !$('notificationsPage').classList.contains('hidden')) await renderTradeBookNotificationHistory();
    return record;
  }catch(error){ console.warn('Could not save TradeBook notification:',error); return null; }
}

async function getTradeBookNotificationById(id){
  const db=await openTradeBookNotificationDb();
  const row=await new Promise((resolve,reject)=>{
    const tx=db.transaction(TRADEBOOK_NOTIFICATION_STORE,'readonly');
    const req=tx.objectStore(TRADEBOOK_NOTIFICATION_STORE).get(id);
    req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error||new Error('Could not read notification detail.'));
  });
  db.close();
  return row;
}

async function getTradeBookNotificationRows(){
  const uid=auth?.currentUser?.uid || tradeBookAuthUser?.uid || '';
  if(!uid) return [];
  const db=await openTradeBookNotificationDb();
  const rows=await new Promise((resolve,reject)=>{
    const tx=db.transaction(TRADEBOOK_NOTIFICATION_STORE,'readonly');
    const req=tx.objectStore(TRADEBOOK_NOTIFICATION_STORE).getAll();
    req.onsuccess=()=>resolve(req.result||[]); req.onerror=()=>reject(req.error||new Error('Could not read notifications.'));
  });
  db.close();
  return rows.filter(row=>row.targetUid===uid || row.targetUid==='*').sort((a,b)=>new Date(b.receivedAt).getTime()-new Date(a.receivedAt).getTime());
}

async function migrateLegacyTradeBookNotificationHistory(){
  const uid=auth?.currentUser?.uid || tradeBookAuthUser?.uid || '';
  if(!uid) return;
  const migrationKey=`TradeBookNotificationHistoryMigrated:${uid}`;
  if(localStorage.getItem(migrationKey)==='1') return;
  try{
    const old=JSON.parse(localStorage.getItem('TradeBookNotificationHistory')||'[]');
    if(Array.isArray(old) && old.length){
      for(const item of old.slice(0,100)) await saveTradeBookNotification({...item,targetUid:uid,source:'legacy'});
    }
    localStorage.setItem(migrationKey,'1');
  }catch(error){ console.warn('Could not migrate older notification history:',error); }
}

async function syncTradeBookNotificationHistoryFromServer(){
  const user=auth?.currentUser;
  if(!user||!TRADEBOOK_FCM_API_BASE) return;
  if(tradeBookNotificationSyncInFlight) return tradeBookNotificationSyncInFlight;
  tradeBookNotificationSyncInFlight=(async()=>{
    try{
      const idToken=await user.getIdToken();
      const response=await fetch(`${TRADEBOOK_FCM_API_BASE}/notifications`,{method:'GET',headers:{Authorization:`Bearer ${idToken}`}});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.success!==true) throw new Error(result.message||result.error||`Could not sync notification history (${response.status}).`);
      for(const item of (Array.isArray(result.notifications)?result.notifications:[])){
        await saveTradeBookNotification({
          id:item.id,
          notificationId:item.id,
          targetUid:item.targetUid,
          title:item.title,
          body:item.body,
          url:item.url,
          receivedAt:item.receivedAt,
          read:false,
          source:'server'
        });
      }
    }catch(error){console.warn('Could not sync TradeBook notification history:',error);}
    finally{tradeBookNotificationSyncInFlight=null;}
  })();
  return tradeBookNotificationSyncInFlight;
}

function notificationDateText(value){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'':date.toLocaleString();
}

function safeTradeBookNotificationUrl(value){
  if(!value) return '';
  try{ const url=new URL(String(value),window.location.href); return url.protocol==='https:'?url.href:''; }
  catch(_){ return ''; }
}

async function markTradeBookNotificationRead(id,read=true){
  const db=await openTradeBookNotificationDb();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction(TRADEBOOK_NOTIFICATION_STORE,'readwrite');
    const store=tx.objectStore(TRADEBOOK_NOTIFICATION_STORE);
    const get=store.get(id);
    get.onsuccess=()=>{ if(get.result){get.result.read=read;store.put(get.result);} };
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('Could not update notification.'));
  });
  db.close();
}

async function renderTradeBookNotificationHistory(){
  const host=$('notificationHistoryList');
  if(!host) return;
  try{
    await migrateLegacyTradeBookNotificationHistory();
    tradeBookNotificationRows=await getTradeBookNotificationRows();
  }catch(error){
    console.warn('Notification inbox read failed:',error);
    host.innerHTML='<div class="notification-empty">Could not load notifications. Please reload TradeBook.</div>';
    return;
  }
  const all=tradeBookNotificationRows.length;
  const unread=tradeBookNotificationRows.filter(item=>!item.read).length;
  const read=all-unread;
  if($('notificationAllCount')) $('notificationAllCount').textContent=`(${all})`;
  if($('notificationUnreadCount')) $('notificationUnreadCount').textContent=`(${unread})`;
  if($('notificationReadCount')) $('notificationReadCount').textContent=`(${read})`;
  document.querySelectorAll('[data-notification-filter]').forEach(button=>button.classList.toggle('active',button.dataset.notificationFilter===tradeBookNotificationFilter));
  const filtered=tradeBookNotificationRows.filter(item=>tradeBookNotificationFilter==='all' || (tradeBookNotificationFilter==='unread'?!item.read:item.read));
  if(!filtered.length){ host.innerHTML='<div class="notification-empty">No notifications in this view.</div>'; return; }
  host.innerHTML=filtered.map(item=>{
    const title=escapeHtml(item.title||'TradeBook Notification');
    const body=escapeHtml(item.body||'');
    const date=escapeHtml(notificationDateText(item.receivedAt));
    const icon=item.source==='update'?'🚀':(item.source==='system'?'ℹ️':'🔔');
    return `<button type="button" class="notification-history-item ${item.read?'':'unread'}" data-open-notification="${escapeHtml(item.id)}" aria-label="Open notification: ${title}"><span class="notification-unread-dot" aria-hidden="true"></span><span class="notification-item-icon" aria-hidden="true">${icon}</span><span class="notification-item-copy"><span class="notification-item-top"><strong>${title}</strong><time>${date}</time></span><p>${body}</p></span><span class="notification-item-arrow" aria-hidden="true">›</span></button>`;
  }).join('');
  host.querySelectorAll('[data-open-notification]').forEach(button=>button.addEventListener('click',()=>openTradeBookNotificationDetail(button.dataset.openNotification)));
}

async function openTradeBookNotificationDetail(id,allowDeviceReceivedPush=false){
  const item=tradeBookNotificationRows.find(row=>row.id===id) || (allowDeviceReceivedPush ? await getTradeBookNotificationById(id) : (await getTradeBookNotificationRows()).find(row=>row.id===id));
  if(!item) return;
  tradeBookSelectedNotificationId=item.id;
  await markTradeBookNotificationRead(item.id,true);
  tradeBookNotificationRows=await getTradeBookNotificationRows();
  $('notificationListView')?.classList.add('hidden');
  $('notificationDetailView')?.classList.remove('hidden');
  $('notificationDetailTitle').textContent=item.title||'TradeBook Notification';
  $('notificationDetailTime').textContent=notificationDateText(item.receivedAt);
  $('notificationDetailBody').textContent=item.body||'';
  const safeUrl=safeTradeBookNotificationUrl(item.url);
  const linkBox=$('notificationDetailLinkBox');
  const link=$('notificationDetailLink');
  const openButton=$('notificationOpenLinkBtn');
  if(safeUrl){ linkBox?.classList.remove('hidden'); link.href=safeUrl; link.textContent=item.url; openButton.onclick=()=>window.location.assign(safeUrl); }
  else { linkBox?.classList.add('hidden'); link.removeAttribute('href'); link.textContent=''; openButton.onclick=null; }
  const currentIndex=tradeBookNotificationRows.findIndex(row=>row.id===item.id);
  $('notificationDetailPosition').textContent=`${currentIndex+1} of ${tradeBookNotificationRows.length}`;
  $('notificationPreviousBtn').disabled=currentIndex<=0;
  $('notificationNextBtn').disabled=currentIndex<0||currentIndex>=tradeBookNotificationRows.length-1;
  renderTradeBookNotificationHistory();
}

async function moveTradeBookNotificationDetail(direction){
  const index=tradeBookNotificationRows.findIndex(row=>row.id===tradeBookSelectedNotificationId);
  const next=tradeBookNotificationRows[index+direction];
  if(next) await openTradeBookNotificationDetail(next.id);
}

function showTradeBookNotificationList(){
  $('notificationDetailView')?.classList.add('hidden');
  $('notificationListView')?.classList.remove('hidden');
  renderTradeBookNotificationHistory();
}

function setTradeBookNotificationSwitch(enabled){
  const toggle=$('notificationsToggle');
  if(toggle){toggle.setAttribute('aria-checked',enabled?'true':'false');toggle.classList.toggle('is-on',enabled);}
}

function setTradeBookFcmStatus(message,isError=false){
  const element=$('fcmPermissionStatus');
  if(element){element.textContent=message;element.classList.toggle('fcm-status-error',Boolean(isError));}
}

function bindTradeBookForegroundMessaging(){
  const user=auth?.currentUser;
  if(!user || !window.firebase?.messaging || window.__tradeBookFcmForegroundBound) return;
  if(typeof Notification==='undefined'||Notification.permission!=='granted') return;
  if(!localStorage.getItem(`TradeBookFCMToken:${user.uid}`)) return;
  try{
    const messaging=firebase.messaging();
    window.__tradeBookFcmForegroundBound=true;
    window.__tradeBookFcmBoundUid=user.uid;
    window.__tradeBookFcmUnsubscribe=messaging.onMessage(async payload=>{
      const notification=payload?.notification||{};const data=payload?.data||{};
      const title=notification.title||data.title||'TradeBook Notification';
      const body=notification.body||data.body||'You have a new TradeBook update.';
      const targetUrl=data.url||data.link||'';
      const notificationId=data.notificationId||`${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
      const targetUid=data.targetUid||user.uid;
      await saveTradeBookNotification({notificationId,targetUid,title,body,url:targetUrl});
      try{
        const registration=await navigator.serviceWorker.ready;
        await registration.showNotification(title,{body,icon:'./icon-192.png',badge:'./favicon-64.png',tag:`tradebook-${notificationId}`,data:{tradeBookLocal:true,notificationId,targetUid}});
      }catch(error){console.warn('Could not display foreground push notification:',error);}
    });
  }catch(error){window.__tradeBookFcmForegroundBound=false;console.warn('Could not attach FCM foreground listener:',error);}
}

async function enableTradeBookPushNotifications(){
  const user=auth?.currentUser;
  if(!user){setTradeBookFcmStatus('Please sign in to TradeBook first.',true);return;}
  if(user.emailVerified!==true){setTradeBookFcmStatus('Verify your TradeBook email before enabling notifications.',true);return;}
  if(!('Notification'in window)||!('serviceWorker'in navigator)||!('PushManager'in window)){setTradeBookFcmStatus('Push notifications are not supported by this browser.',true);return;}
  if(!window.firebase?.messaging){setTradeBookFcmStatus('Firebase Messaging did not load. Check your connection and reload.',true);return;}
  if(!TRADEBOOK_FCM_VAPID_PUBLIC_KEY||TRADEBOOK_FCM_VAPID_PUBLIC_KEY.includes('PASTE_')){setTradeBookFcmStatus('Setup required: add the Firebase Web Push public VAPID key in fcm-config.js.',true);return;}
  if(!TRADEBOOK_FCM_API_BASE||!/^https:\/\//i.test(TRADEBOOK_FCM_API_BASE)){setTradeBookFcmStatus('The notification Worker URL is missing or invalid in fcm-config.js.',true);return;}
  const toggle=$('notificationsToggle');if(toggle)toggle.disabled=true;
  try{
    const permission=await Notification.requestPermission();
    if(permission!=='granted')throw new Error('Notification permission was not granted. Enable it in browser settings.');
    const supported=typeof firebase.messaging.isSupported==='function'?await firebase.messaging.isSupported():true;
    if(!supported)throw new Error('Firebase Cloud Messaging is not supported by this browser.');
    const registration=await navigator.serviceWorker.ready;
    const messaging=firebase.messaging();
    const token=await messaging.getToken({vapidKey:TRADEBOOK_FCM_VAPID_PUBLIC_KEY,serviceWorkerRegistration:registration});
    if(!token)throw new Error('Firebase did not return an FCM device token.');
    const idToken=await user.getIdToken(true);
    const response=await fetch(`${TRADEBOOK_FCM_API_BASE}/register`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken,fcmToken:token,platform:/android/i.test(navigator.userAgent)?'android-pwa-or-web':'web'})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||result.success!==true)throw new Error(result.message||result.error||`Notification registration failed (${response.status}).`);
    localStorage.setItem(`TradeBookFCMToken:${user.uid}`,token);
    bindTradeBookForegroundMessaging();setTradeBookNotificationSwitch(true);
    setTradeBookFcmStatus('Notifications are ON for this device.');
  }catch(error){console.error('TradeBook notification enable failed:',error);setTradeBookNotificationSwitch(false);setTradeBookFcmStatus(error.message||'Could not enable notifications.',true);}
  finally{if(toggle)toggle.disabled=false;}
}

async function disableTradeBookPushNotifications(){
  const user=auth?.currentUser;
  if(!user){setTradeBookFcmStatus('Please sign in to TradeBook first.',true);return;}
  const key=`TradeBookFCMToken:${user.uid}`;const existingToken=localStorage.getItem(key)||'';
  const toggle=$('notificationsToggle');if(toggle)toggle.disabled=true;
  try{
    if(existingToken&&TRADEBOOK_FCM_API_BASE){
      const idToken=await user.getIdToken(true);
      const response=await fetch(`${TRADEBOOK_FCM_API_BASE}/unregister`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken,fcmToken:existingToken})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.success!==true)throw new Error(result.message||result.error||`Could not unregister this device (${response.status}).`);
    }
    if(window.__tradeBookFcmUnsubscribe){try{window.__tradeBookFcmUnsubscribe();}catch(error){console.warn(error);}window.__tradeBookFcmUnsubscribe=null;}
    localStorage.removeItem(key);
    // Keep the browser's FCM token/subscription. The same physical device may
    // also be registered to another TradeBook account; deleteToken() would
    // invalidate that account's registration too. Server-side unregister is
    // scoped to the signed-in UID + token.
    window.__tradeBookFcmForegroundBound=false;window.__tradeBookFcmBoundUid='';setTradeBookNotificationSwitch(false);
    setTradeBookFcmStatus('Notifications are OFF on this device.');
  }catch(error){console.error('TradeBook notification disable failed:',error);setTradeBookNotificationSwitch(Boolean(existingToken));setTradeBookFcmStatus(error.message||'Could not turn off notifications. Please retry.',true);}
  finally{if(toggle)toggle.disabled=false;}
}

function initializeTradeBookNotificationPage(){
  $('notificationDetailView')?.classList.add('hidden');
  $('notificationListView')?.classList.remove('hidden');
  tradeBookSelectedNotificationId='';
  const user=auth?.currentUser;
  const enabled=Boolean(user&&localStorage.getItem(`TradeBookFCMToken:${user.uid}`));
  setTradeBookNotificationSwitch(enabled);
  if(typeof Notification!=='undefined'&&Notification.permission==='denied')setTradeBookFcmStatus('Notifications are blocked in browser settings. Allow them in site settings to continue.',true);
  else if(enabled){setTradeBookFcmStatus('Notifications are ON for this device.');bindTradeBookForegroundMessaging();}
  else setTradeBookFcmStatus('Notifications are OFF on this device.');
  renderTradeBookNotificationHistory();
  syncTradeBookNotificationHistoryFromServer().then(()=>renderTradeBookNotificationHistory());
}

async function openPendingTradeBookPushNotification(){
  const params=new URLSearchParams(window.location.search);
  const id=params.get('notificationId');
  if(!id) return;
  setTradingMode('notifications');
  await renderTradeBookNotificationHistory();
  // A push targeted at another TradeBook account can still be opened from
  // this device's Android notification panel; it remains hidden from the
  // normal account-filtered inbox list.
  await openTradeBookNotificationDetail(id,true);
  params.delete('notificationId');
  const query=params.toString();
  history.replaceState({},document.title,window.location.pathname+(query?'?'+query:'')+window.location.hash);
}


/* ==========================================
   APP HEALTH MONITOR
   Read-only diagnostics. Never writes trade data,
   changes manual Trade Result values, sends OTP/push,
   or creates/restores a Google Drive backup.
========================================== */
let appHealthResults = [];
let appHealthCurrentPage = "home";
let appHealthDetailReturnPage = "errors";
let appHealthRunning = false;
let appHealthLastCheckedAt = null;
let appHealthRuntimeErrorCount = 0;

function setupAppHealthRuntimeListeners(){
  if(window.__tradeBookHealthRuntimeListenersBound) return;
  window.__tradeBookHealthRuntimeListenersBound = true;
  window.addEventListener("error", () => {
    appHealthRuntimeErrorCount = Math.min(99, appHealthRuntimeErrorCount + 1);
  });
  window.addEventListener("unhandledrejection", () => {
    appHealthRuntimeErrorCount = Math.min(99, appHealthRuntimeErrorCount + 1);
  });
}

function openAppHealthMonitor(){
  closeSettings();
  closeDrawer();
  const workspace = $("appHealthMonitorWorkspace");
  if(!workspace) return showToast("App Health Monitor page is not available.");
  setupAppHealthRuntimeListeners();
  workspace.classList.remove("hidden");
  showAppHealthPage("home");
}

function closeAppHealthMonitor(){
  if(appHealthRunning) return showToast("Please wait until the health check is complete.");
  $("appHealthMonitorWorkspace")?.classList.add("hidden");
  openSettings();
}

function showAppHealthPage(page){
  const pageIds = {
    home:"healthPageHome",
    checking:"healthPageChecking",
    result:"healthPageResult",
    allChecks:"healthPageAllChecks",
    errors:"healthPageErrors",
    detail:"healthPageDetail"
  };
  if(!pageIds[page]) return;
  appHealthCurrentPage = page;
  Object.entries(pageIds).forEach(([key,id]) => $(id)?.classList.toggle("hidden",key !== page));
  const workspace = $("appHealthMonitorWorkspace");
  if(workspace) workspace.scrollTop = 0;
  window.scrollTo({top:0,behavior:"auto"});
}

function appHealthStatusLabel(status){
  return ({
    pass:"OK",
    error:"Error",
    warning:"Warning",
    "not-tested":"Not Tested",
    pending:"Pending"
  })[status] || "Not Tested";
}

function appHealthStatusIcon(status){
  return ({
    pass:"✓",
    error:"×",
    warning:"!",
    "not-tested":"○",
    pending:"…"
  })[status] || "○";
}

function appHealthRenderList(containerId, items, emptyMessage, allowOpen=true){
  const container = $(containerId);
  if(!container) return;
  if(!items.length){
    container.innerHTML = `<div class="health-empty-state">${safeText(emptyMessage || "No items to show.")}</div>`;
    return;
  }
  container.innerHTML = items.map(item => {
    const status = ["pass","error","warning","not-tested","pending"].includes(item.status) ? item.status : "not-tested";
    const open = allowOpen && item.status !== "pending";
    const tag = open ? "button" : "div";
    const openAttrs = open ? `type="button" data-health-open-result="${safeText(item.id)}"` : "";
    return `<${tag} class="health-check-item health-status-${status}" ${openAttrs}>
      <span class="health-check-item-icon">${appHealthStatusIcon(status)}</span>
      <span class="health-check-item-copy"><strong>${safeText(item.label)}</strong><small>${safeText(item.message || item.description || "")}</small></span>
      <span class="health-status-pill">${appHealthStatusLabel(status)}</span>
      ${open ? '<i aria-hidden="true">›</i>' : ""}
    </${tag}>`;
  }).join("");
}

function appHealthMakeResult(id,label,status,message,options={}){
  return {
    id,label,status,message,
    description:options.description || message,
    cause:options.cause || "",
    fixSteps:Array.isArray(options.fixSteps) ? options.fixSteps : [],
    note:options.note || "",
    extraDetails:Array.isArray(options.extraDetails) ? options.extraDetails : []
  };
}

function appHealthShowDetail(id, returnPage){
  const item = appHealthResults.find(result => result.id === id);
  if(!item) return;
  appHealthDetailReturnPage = returnPage || (appHealthCurrentPage === "allChecks" ? "allChecks" : "errors");
  $("healthDetailTitle").textContent = item.label;
  $("healthDetailStatus").textContent = appHealthStatusLabel(item.status);
  const detailIcon = $("healthDetailIcon");
  if(detailIcon){
    detailIcon.classList.toggle("health-error-heading-icon",item.status==="error");
    detailIcon.classList.toggle("health-warning-heading-icon",item.status==="warning");
    detailIcon.textContent = appHealthStatusIcon(item.status);
  }
  $("healthDetailMessage").textContent = item.description || item.message || "No additional detail is available.";
  const extraItems = Array.isArray(item.extraDetails) ? item.extraDetails : [];
  $("healthDetailItemsSection")?.classList.toggle("hidden",extraItems.length===0);
  if($("healthDetailItems")) $("healthDetailItems").innerHTML = extraItems.map(detail=>`<li>${safeText(detail)}</li>`).join("");
  $("healthDetailCause").textContent = item.cause || (item.status === "pass" ? "No issue was detected by this check." : "The current diagnostic could not identify a single cause. Review the steps below.");
  const steps = Array.isArray(item.fixSteps) && item.fixSteps.length
    ? item.fixSteps
    : item.status === "pass" ? ["No action is required."] : ["Review the related service or feature, then run the health check again."];
  $("healthDetailSteps").innerHTML = steps.map(step => `<li>${safeText(step)}</li>`).join("");
  $("healthDetailNote").textContent = item.note || "The health check did not edit or delete your TradeBook records.";
  showAppHealthPage("detail");
}

function appHealthUpdateProgress(done,total,currentLabel){
  const pct = total ? Math.round(done / total * 100) : 0;
  const ring = $("healthProgressRing");
  if(ring) ring.style.setProperty("--health-progress",`${pct * 3.6}deg`);
  if($("healthProgressPercent")) $("healthProgressPercent").textContent = `${pct}%`;
  if($("healthProgressLabel")) $("healthProgressLabel").textContent = currentLabel || "Checking…";
  if($("healthProgressCount")) $("healthProgressCount").textContent = `${done} of ${total} checks completed`;
}

function appHealthCalculateSavedTradeMismatches(){
  const keys = [
    "buyStockValue","totalBuyCharges","totalBuyValue","sellStockValue",
    "totalSellCharges","totalSellValue","priceMovement","grossPL",
    "totalCharges","netPL"
  ];
  const mismatches = [];
  (Array.isArray(trades) ? trades : []).forEach((trade,index) => {
    if(!trade || typeof trade !== "object") return;
    const buyQty = numberValue(trade.buyQty);
    const buyPrice = numberValue(trade.buyPrice);
    const sellQty = numberValue(trade.sellQty);
    const sellPrice = numberValue(trade.sellPrice);
    const buyCharges = numberValue(trade.buyCharge) + numberValue(trade.extraBuyCharge);
    const sellCharges = numberValue(trade.sellCharge) + numberValue(trade.extraSellCharge);
    const expected = {
      buyStockValue:buyQty * buyPrice,
      totalBuyCharges:buyCharges,
      totalBuyValue:(buyQty * buyPrice) + buyCharges,
      sellStockValue:sellQty * sellPrice,
      totalSellCharges:sellCharges,
      totalSellValue:(sellQty * sellPrice) - sellCharges,
      priceMovement:sellPrice - buyPrice,
      grossPL:Math.min(buyQty,sellQty) * (sellPrice - buyPrice),
      totalCharges:buyCharges + sellCharges,
      netPL:(Math.min(buyQty,sellQty) * (sellPrice - buyPrice)) - (buyCharges + sellCharges)
    };
    const mismatchKeys = [];
    keys.forEach(key => {
      const stored = trade[key];
      if(stored === null || stored === undefined || String(stored).trim() === "") return;
      const value = Number(stored);
      if(!Number.isFinite(value)) return;
      if(Math.abs(value - expected[key]) > 0.011) mismatchKeys.push(key);
    });
    if(mismatchKeys.length) mismatches.push({recordNumber:index + 1,fields:mismatchKeys});
  });
  return mismatches;
}

function appHealthTestCalculator(){
  if(typeof calculateTrade !== "function" || typeof numberValue !== "function"){
    throw new Error("The TradeBook trade calculator is not available.");
  }
  const testValues = {
    buyQty:"10",buyPrice:"100",buyCharge:"5",extraBuyCharge:"1",
    sellQty:"10",sellPrice:"110",sellCharge:"5",extraSellCharge:"1"
  };
  const requiredIds = [
    "buyQty","buyPrice","buyCharge","extraBuyCharge","sellQty","sellPrice","sellCharge","extraSellCharge",
    "buyStockValue","totalBuyCharges","totalBuyValue","sellStockValue","totalSellCharges","totalSellValue",
    "priceMovement","grossPLInput","totalChargesInput","netPLInput"
  ];
  const sandbox = document.createElement("div");
  sandbox.id = "tradeBookHealthCalcSandbox";
  sandbox.setAttribute("aria-hidden","true");
  sandbox.style.cssText = "position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;overflow:hidden;visibility:hidden;";
  requiredIds.forEach(id => {
    const input = document.createElement("input");
    input.type = "text";
    input.id = id;
    input.value = Object.prototype.hasOwnProperty.call(testValues,id) ? testValues[id] : "";
    sandbox.appendChild(input);
  });
  document.body.insertBefore(sandbox,document.body.firstChild);
  try{
    const result = calculateTrade();
    const expected = {grossPL:100,totalCharges:12,netPL:88,totalBuyValue:1006,totalSellValue:1094};
    const failures = Object.entries(expected).filter(([key,value]) => Math.abs(Number(result?.[key]) - value) > 0.001);
    if(failures.length){
      throw new Error(`The sample calculation returned an unexpected ${failures.map(([key])=>key).join(", ")} value.`);
    }
  }finally{
    sandbox.remove();
  }
}

async function appHealthFetchJson(url,timeoutMs=8000){
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(),timeoutMs);
  try{
    const response = await fetch(url,{
      method:"GET",
      cache:"no-store",
      credentials:"omit",
      headers:{Accept:"application/json"},
      signal:controller.signal
    });
    const data = await response.json().catch(()=>({}));
    return {response,data};
  }finally{
    window.clearTimeout(timer);
  }
}

function appHealthIsHttpsUrl(value){
  try{
    const url = new URL(String(value || ""));
    return url.protocol === "https:";
  }catch(_){
    return false;
  }
}

async function appHealthCheckDatabase(){
  await waitForDatabase();
  if(!db) throw new Error("TradeBook IndexedDB database is not open.");
  const stores = ["trades","fields","reports","corporateActions","tradeActivities","tradeHistory"];
  const missing = stores.filter(name => !db.objectStoreNames.contains(name));
  if(missing.length) throw new Error(`Required database store missing: ${missing.join(", ")}.`);
  const tx = db.transaction(stores,"readonly");
  const done = transactionComplete(tx);
  const counts = {};
  await Promise.all(stores.map(name => new Promise((resolve,reject) => {
    const request = tx.objectStore(name).count();
    request.onsuccess = () => { counts[name] = request.result; resolve(); };
    request.onerror = () => reject(request.error || new Error(`Could not read ${name} store.`));
  })));
  await done;
  return Object.values(counts).reduce((sum,value)=>sum + value,0);
}

async function appHealthCheckFirebase(){
  const config = window.TRADEBOOK_FIREBASE_CONFIG;
  if(!config?.apiKey || !config?.projectId || !window.firebase?.apps?.length || !auth){
    throw new Error("Firebase configuration or Authentication initialization is missing.");
  }
  const user = auth.currentUser || tradeBookAuthUser;
  if(!user || typeof user.getIdToken !== "function"){
    return {status:"warning",message:"Firebase is initialized, but no signed-in session is available for an authenticated connection check.",cause:"The current browser session is signed out or Firebase authentication has not finished loading.",fixSteps:["Return to TradeBook Login and sign in again.","Reload the app after signing in.","Run App Health Monitor again."]};
  }
  const token = await user.getIdToken(false);
  if(!token) throw new Error("Firebase did not return an authentication token.");
  return {status:"pass",message:"Firebase Authentication is initialized and the signed-in session returned a valid token.",note:"The token is used only for this check and is not stored in the health report."};
}

async function appHealthCheckDriveConnection(){
  const user = auth?.currentUser || tradeBookAuthUser;
  if(!user || typeof user.getIdToken !== "function"){
    return {status:"not-tested",message:"Google Drive account status was not checked because there is no signed-in Firebase session.",cause:"The Drive status API requires the current user's Firebase ID token.",fixSteps:["Sign in to TradeBook.","Run the health check again."]};
  }
  const token = await user.getIdToken(false);
  const controller = new AbortController();
  const timer = window.setTimeout(()=>controller.abort(),8000);
  let response, data;
  try{
    response = await fetch(`${DRIVE_WORKER_URL}/api/drive/status`,{
      method:"GET",cache:"no-store",credentials:"omit",
      headers:{Authorization:`Bearer ${token}`,Accept:"application/json"},
      signal:controller.signal
    });
    data = await response.json().catch(()=>({}));
  }finally{
    window.clearTimeout(timer);
  }
  if(!response.ok || data.ok !== true){
    throw new Error(data.error || `Google Drive status request failed (HTTP ${response.status}).`);
  }
  if(data.connected){
    return {status:"pass",message:"Google Drive Worker confirmed that this TradeBook account is connected to Google Drive."};
  }
  return {status:"warning",message:"Google Drive Worker is reachable, but this TradeBook account is not connected to Google Drive.",cause:"Google Drive OAuth has not been completed for this account, or its connection was disconnected.",fixSteps:["Open TradeBook Backup settings.","Choose Connect Drive and complete Google sign-in and consent.","Return here and run the health check again."]};
}

function appHealthBuildDefinitions(){
  return [
    {
      id:"trading-calculations",label:"Trading Calculations",
      run:async()=>{
        appHealthTestCalculator();
        const mismatches = appHealthCalculateSavedTradeMismatches();
        if(mismatches.length){
          return {status:"error",message:`The sample calculator passed, but ${mismatches.length} saved trade record(s) have stored calculated values that do not match the current calculator.`,cause:"One or more saved derived values (for example Gross P&L, Charges or Net P&L) differ from the current TradeBook formula.",fixSteps:["Open Trade Journal and review the affected trade records.","Compare Buy/Sell Quantity, Price and Charges with the saved P&L fields.","Do not change Manual Trade Result (Win/Loss) as part of this review.","If the entered values are correct but calculations still differ, keep a backup and request a code review before editing records."],extraDetails:mismatches.slice(0,8).map(item=>`Saved record ${item.recordNumber}: ${item.fields.join(", ")}`)};
        }
        return {status:"pass",message:`The live TradeBook calculator passed its sample test. ${Array.isArray(trades)?trades.length:0} saved trade record(s) were checked for stored calculation consistency.`,note:"A temporary sample was used in hidden test fields and removed immediately. No trade was saved and Manual Win/Loss values were not changed."};
      }
    },
    {
      id:"saved-trade-quality",label:"Saved Trade Data",
      run:async()=>{
        if(typeof runDataQualityCheck !== "function"){
          return {status:"not-tested",message:"The saved-trade data quality checker is not available in this build.",fixSteps:["Check that the Data Quality & Error Detection feature is present in the app build."]};
        }
        const previousIssues = dataQualityIssues;
        const previousCheckedAt = dataQualityLastCheckedAt;
        let result;
        try{ result = runDataQualityCheck(); }
        finally{ dataQualityIssues = previousIssues; dataQualityLastCheckedAt = previousCheckedAt; }
        const errors = result.errors || [];
        const warnings = [...(result.warnings||[]),...(result.duplicates||[]),...(result.missing||[])];
        if(errors.length){
          return {status:"error",message:`${errors.length} data-quality error(s) were found in saved trades.`,cause:"Some saved trade records contain invalid dates, quantities, prices or inconsistent trade fields.",fixSteps:["Open TradeBook → Data Quality & Error Detection → Errors.","Review each flagged trade and correct only the field identified by the data-quality message.","Do not let this monitor automatically rewrite or delete trades.","Run App Health Monitor again after reviewing the records."],extraDetails:errors.slice(0,12).map(item=>`${item.title}: ${item.description}`),note:`${warnings.length} additional warning, duplicate or missing-data item(s) were not classified as errors.`};
        }
        if(warnings.length){
          return {status:"warning",message:`No critical data errors were found, but ${warnings.length} warning, duplicate or missing-data item(s) need review.`,cause:"Some trades may be incomplete or may have details that need manual review.",fixSteps:["Open Data Quality & Error Detection and review Warnings, Duplicates and Missing Data.","Confirm the trade details before making any edits.","Run the health check again after review."]};
        }
        return {status:"pass",message:`The existing Data Quality checker found no saved-trade errors. ${Array.isArray(trades)?trades.length:0} trade record(s) were reviewed.`,note:"The data-quality scan was run in memory only; its temporary UI state was restored and no records were changed."};
      }
    },
    {
      id:"app-functions",label:"App Functions",
      run:async()=>{
        const requiredFunctions = ["showSection","setTradingMode","renderDashboard","renderPeriodCompare","calculateTrade","openSettings","openExportImportWorkspace"];
        const requiredElements = ["intradayWorkspace","swingWorkspace","longtermWorkspace","dashboardSection","tradeJournalSection","periodCompareSection","exportImportWorkspace","accountSettingsModal"];
        const missingFunctions = requiredFunctions.filter(name=>!evalHealthFunction(name));
        const missingElements = requiredElements.filter(id=>!$(id));
        if(missingFunctions.length || missingElements.length){
          throw new Error(`Missing app component(s): ${[...missingFunctions,...missingElements].join(", ")}.`);
        }
        return {status:"pass",message:"Core TradeBook navigation, dashboard, Journal, Period Compare and Settings components are present."};
      }
    },
    {
      id:"javascript-runtime",label:"JavaScript Runtime",
      run:async()=>{
        if(appHealthRuntimeErrorCount>0){
          return {status:"error",message:`The browser reported ${appHealthRuntimeErrorCount} JavaScript runtime error(s) since this monitor was initialized.`,cause:"A script error or an unhandled asynchronous rejection occurred during this app session.",fixSteps:["Reload TradeBook and run the check again.","Repeat the action that caused the problem and note the page and button used.","If the error returns, capture the browser console message and review the related JavaScript file."]};
        }
        return {status:"pass",message:"No JavaScript runtime errors have been recorded by the monitor during this app session.",note:"This checks runtime errors observed since the health monitor listener started; it is not a static lint of every source file."};
      }
    },
    {
      id:"indexeddb",label:"IndexedDB Database",
      run:async()=>{
        const count = await appHealthCheckDatabase();
        return {status:"pass",message:`TradeLedgerDB is open. All required stores are readable in read-only mode (${count} records across the checked stores).`,note:"This check does not write, upgrade, delete or migrate the database."};
      }
    },
    {
      id:"firebase-auth",label:"Firebase Authentication",
      run:appHealthCheckFirebase
    },
    {
      id:"api-config",label:"API Configuration",
      run:async()=>{
        const configured = [
          ["OTP Worker",TRADEBOOK_OTP_WORKER_URL],
          ["Google Drive Worker",DRIVE_WORKER_URL],
          ["Notification Worker",TRADEBOOK_FCM_API_BASE]
        ];
        const invalid = configured.filter(([,url])=>!appHealthIsHttpsUrl(url)).map(([name])=>name);
        const firebaseConfig = window.TRADEBOOK_FIREBASE_CONFIG;
        if(!firebaseConfig?.apiKey || !firebaseConfig?.authDomain || !firebaseConfig?.projectId) invalid.push("Firebase Web Config");
        if(invalid.length){
          return {status:"error",message:`Missing or invalid HTTPS configuration: ${invalid.join(", ")}.`,cause:"A service URL or public Firebase web configuration value is missing or malformed.",fixSteps:["Open the relevant config file (firebase-config.js or fcm-config.js).","Confirm service URLs use HTTPS and point to the intended TradeBook Worker.","Do not put private API keys or secrets in frontend config files.","Deploy the updated configuration and run the health check again."]};
        }
        return {status:"pass",message:"Firebase, OTP, Drive and Notification service configuration values are present and use HTTPS.",note:"This verifies public configuration only; it does not expose or validate server-side secrets."};
      }
    },
    {
      id:"otp-worker",label:"OTP / Cloudflare Worker",
      run:async()=>{
        const {response,data} = await appHealthFetchJson(`${TRADEBOOK_OTP_WORKER_URL}/health`);
        if(!response.ok || data.success !== true){
          throw new Error(data.message || `OTP Worker health request failed (HTTP ${response.status}).`);
        }
        return {status:"pass",message:"TradeBook OTP Worker /health endpoint is responding.",cause:"",fixSteps:[],note:"This confirms that the Cloudflare OTP Worker is online. It does not send a real OTP or verify Brevo email delivery, so no email is sent during this check."};
      }
    },
    {
      id:"drive-worker",label:"Google Drive / Cloudflare Worker",
      run:async()=>{
        const {response,data} = await appHealthFetchJson(`${DRIVE_WORKER_URL}/health`);
        if(!response.ok || data.ok !== true){
          throw new Error(data.error || `Drive Worker health request failed (HTTP ${response.status}).`);
        }
        return {status:"pass",message:"TradeBook Google Drive Worker /health endpoint is responding.",note:"This verifies the Worker endpoint. The separate Google Drive account connection is checked independently."};
      }
    },
    {
      id:"drive-connection",label:"Google Drive Connection",
      run:appHealthCheckDriveConnection
    },
    {
      id:"notification-worker",label:"Notification / Cloudflare Worker",
      run:async()=>{
        const url = `${TRADEBOOK_FCM_API_BASE}/health`;
        try{
          const {response,data} = await appHealthFetchJson(url,7000);
          if(response.ok && (data.ok === true || data.success === true)){
            return {status:"pass",message:"The Notification Worker /health endpoint is responding.",note:"No push notification was sent during this check."};
          }
          if(response.status === 404 || response.status === 405){
            return {status:"not-tested",message:"The Notification Worker is configured, but this build does not expose a GET /health check endpoint.",cause:"A read-only health endpoint is not available at the configured Worker URL.",fixSteps:["The notification Worker can continue to handle its normal notification routes.","For full monitoring, add a non-mutating GET /health endpoint to the Worker.","Do not test by sending a real push notification to users."]};
          }
          throw new Error(data.message || data.error || `Notification Worker health request failed (HTTP ${response.status}).`);
        }catch(error){
          if(error?.name === "AbortError") return {status:"not-tested",message:"The Notification Worker did not provide a response to the read-only health check before timeout.",cause:"The Worker may be slow or may not expose a health endpoint.",fixSteps:["Check the Notification Worker deployment and Cloudflare logs.","If the Worker has no GET /health route, add a safe read-only health route.","Run the health check again."]};
          if(/404|405/.test(String(error?.message||""))) return {status:"not-tested",message:"No read-only health route is available for the Notification Worker.",fixSteps:["Add a GET /health route if full monitoring is required."]};
          throw error;
        }
      }
    },
  ];
}

function evalHealthFunction(name){
  // Resolve only a fixed allowlist of app function names; never evaluate user input.
  const functions = {
    showSection:typeof showSection === "function" ? showSection : null,
    setTradingMode:typeof setTradingMode === "function" ? setTradingMode : null,
    renderDashboard:typeof renderDashboard === "function" ? renderDashboard : null,
    renderPeriodCompare:typeof renderPeriodCompare === "function" ? renderPeriodCompare : null,
    calculateTrade:typeof calculateTrade === "function" ? calculateTrade : null,
    openSettings:typeof openSettings === "function" ? openSettings : null,
    openExportImportWorkspace:typeof openExportImportWorkspace === "function" ? openExportImportWorkspace : null
  };
  return functions[name] || null;
}

function appHealthRenderResults(){
  const results = appHealthResults;
  const passed = results.filter(item=>item.status==="pass").length;
  const errors = results.filter(item=>item.status==="error").length;
  const warnings = results.filter(item=>item.status==="warning").length;
  const tested = results.filter(item=>["pass","error","warning"].includes(item.status)).length;
  const score = tested ? Math.round(passed / tested * 100) : 0;
  const complete = tested > 0 && errors === 0 && warnings === 0;

  $("healthResultHero")?.classList.toggle("health-result-error",!complete);
  if($("healthResultSymbol")) $("healthResultSymbol").textContent = complete ? "✓" : errors ? "!" : "i";
  if($("healthResultTitle")) $("healthResultTitle").textContent = complete ? "All Checks Passed" : errors ? "Issues Found" : "Check Completed";
  if($("healthResultMessage")) $("healthResultMessage").textContent = complete
    ? "Your TradeBook app passed all available health checks."
    : errors
      ? `${errors} error(s) found. Open Errors to review the issue and how to fix it.`
      : "Some checks need attention or could not be fully verified. Open All Checks for details.";
  const ring = $("healthScoreRing");
  if(ring){
    ring.style.setProperty("--health-score",`${score * 3.6}deg`);
    ring.classList.toggle("health-score-incomplete",!complete);
  }
  if($("healthScoreValue")) $("healthScoreValue").textContent = `${score}%`;
  if($("healthCheckedAt")) $("healthCheckedAt").textContent = appHealthLastCheckedAt ? appHealthLastCheckedAt.toLocaleString() : "Not run yet";
  if($("healthAllChecksCount")) $("healthAllChecksCount").textContent = `(${tested})`;
  if($("healthErrorsCount")) $("healthErrorsCount").textContent = `(${errors})`;
  $("healthErrorsCount")?.closest("button")?.classList.toggle("health-no-errors",errors===0);
  $("healthErrorsCount")?.closest("button")?.setAttribute("aria-label",`View ${errors} errors`);
  $("healthResultHero")?.classList.toggle("health-result-success",complete);
  $("healthResultHero")?.classList.toggle("health-result-review",!complete && errors===0);
}

async function runAppHealthFullCheck(){
  if(appHealthRunning) return;
  const definitions = appHealthBuildDefinitions();
  appHealthRunning = true;
  appHealthResults = definitions.map(def=>appHealthMakeResult(def.id,def.label,"pending","Waiting…"));
  showAppHealthPage("checking");
  appHealthUpdateProgress(0,definitions.length,"Preparing checks…");
  appHealthRenderList("healthCheckingList",appHealthResults,"Preparing…",false);
  const results = [];
  for(let i=0;i<definitions.length;i++){
    const definition = definitions[i];
    appHealthUpdateProgress(i,definitions.length,`Checking ${definition.label}…`);
    const pending = appHealthResults.map(item=>item.id===definition.id ? {...item,message:"Checking…"} : item);
    appHealthRenderList("healthCheckingList",pending,"Preparing…",false);
    try{
      const outcome = await definition.run();
      const status = outcome?.status || "pass";
      results.push(appHealthMakeResult(definition.id,definition.label,status,outcome?.message || appHealthStatusLabel(status),outcome || {}));
    }catch(error){
      const cause = String(error?.message || error || "The check failed.").slice(0,500);
      const isTimeout = error?.name === "AbortError";
      results.push(appHealthMakeResult(definition.id,definition.label,"error",cause,{
        description:cause,
        cause:isTimeout ? "The service did not respond before the health-check timeout." : "The requested check returned an error or could not complete.",
        fixSteps:definition.id==="trading-calculations"
          ? ["Review the Buy/Sell quantities, prices and charges used by the TradeBook calculator.","If saved values differ from the current formula, do not bulk-edit or overwrite the trades.","Back up the app data before requesting a calculation code review."]
          : definition.id==="indexeddb"
            ? ["Keep the current data; do not clear browser storage.","Reload TradeBook and check browser storage permissions and available space.","If the database remains unavailable, make a verified export before further repair."]
            : definition.id==="firebase-auth"
              ? ["Check firebase-config.js and Firebase Authentication service availability.","Sign out and sign in again only if you know your account credentials.","Run the health check again."]
              : definition.id==="otp-worker"
                ? ["Open Cloudflare and check the TradeBook OTP Worker deployment and logs.","Verify the BREVO_API_KEY and Firebase-related secrets are configured in Worker settings.","Confirm the allowed origin includes the TradeBook GitHub Pages URL.","Redeploy the Worker and test with a controlled QA email outside this health check."]
                : definition.id==="drive-worker" || definition.id==="drive-connection"
                  ? ["Check the tradebook-drive Worker deployment and Cloudflare logs.","Verify DRIVE_KV binding and required Google OAuth settings/secrets.","For an account connection issue, open Backup settings and complete Connect Drive.","Run the health check again."]
                  : definition.id==="notification-worker"
                    ? ["Check the Notification Worker URL in fcm-config.js.","Check Cloudflare deployment, allowed origin and Worker logs.","Do not verify it by sending a live push notification to users."]
                    : definition.id==="api-config"
                      ? ["Review firebase-config.js and fcm-config.js values.","Use HTTPS Worker URLs and do not place private secrets in frontend JavaScript.","Deploy the corrected config and reload TradeBook."]
                      : ["Reload TradeBook and repeat the action that caused the issue.","Check the related service or feature settings.","If it continues, review the relevant browser console or Cloudflare logs."]
      }));
    }
    appHealthResults = [...results,...definitions.slice(i+1).map(def=>appHealthMakeResult(def.id,def.label,"pending","Waiting…"))];
    appHealthUpdateProgress(i+1,definitions.length,`Completed ${definition.label}`);
    appHealthRenderList("healthCheckingList",appHealthResults,"Preparing…",false);
  }
  // Checks that cannot be verified safely in this browser (for example, Brevo
  // delivery without sending a real email) are excluded from the score and lists.
  appHealthResults = results.filter(item=>item.status!=="not-tested");
  appHealthLastCheckedAt = new Date();
  appHealthRunning = false;
  appHealthRenderResults();
  appHealthRenderList("healthAllChecksList",appHealthResults,"No testable checks were completed.");
  appHealthRenderList("healthErrorsList",appHealthResults.filter(item=>item.status==="error"),"No errors were detected in this run.");
  appHealthUpdateProgress(definitions.length,definitions.length,"Health check complete");
  showAppHealthPage("result");
}

function appHealthDownloadReport(){
  if(!appHealthResults.length) return showToast("Run a health check before downloading a report.");
  const lines = [
    "TradeBook App Health Report",
    `Checked: ${appHealthLastCheckedAt ? appHealthLastCheckedAt.toISOString() : "Unknown"}`,
    `Health Score: ${$("healthScoreValue")?.textContent || "N/A"}`,
    `Result: ${$("healthResultTitle")?.textContent || "Health Check"}`,
    "",
    "CHECK RESULTS",
    ...appHealthResults.map((item,index)=>`${index+1}. ${item.label}: ${appHealthStatusLabel(item.status)}\n   ${item.message}\n   Cause: ${item.cause || "Not applicable"}\n   Fix: ${(item.fixSteps||[]).join(" | ") || "No action required."}`),
    "",
    "Safety: This report contains health-check results only. It does not include trade records, account identifiers, authentication tokens, API keys or passwords."
  ];
  const blob = new Blob([lines.join("\n")],{type:"text/plain;charset=utf-8"});
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `TradeBook-Health-Report-${new Date().toISOString().slice(0,10)}.txt`;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),2500);
}

function setupAppHealthMonitorNavigation(){
  if(window.__tradeBookHealthMonitorBound) return;
  window.__tradeBookHealthMonitorBound = true;
  setupAppHealthRuntimeListeners();

  document.addEventListener("click",event=>{
    const openResult = event.target.closest("[data-health-open-result]");
    if(openResult){
      event.preventDefault();
      appHealthShowDetail(openResult.dataset.healthOpenResult,appHealthCurrentPage);
      return;
    }
    const actionButton = event.target.closest("[data-health-action]");
    if(!actionButton) return;
    event.preventDefault();
    const action = actionButton.dataset.healthAction;
    if(action==="back-settings") closeAppHealthMonitor();
    else if(action==="back-disabled") return;
    else if(action==="back-home") showAppHealthPage("home");
    else if(action==="back-result") showAppHealthPage("result");
    else if(action==="back-detail") showAppHealthPage(appHealthDetailReturnPage);
    else if(action==="all-checks"){
      appHealthRenderList("healthAllChecksList",appHealthResults,"No checks were completed.");
      showAppHealthPage("allChecks");
    }else if(action==="errors"){
      appHealthRenderList("healthErrorsList",appHealthResults.filter(item=>item.status==="error"),"No errors were detected in this run.");
      showAppHealthPage("errors");
    }else if(action==="close") closeAppHealthMonitor();
  });

  $("healthRunFullCheckBtn")?.addEventListener("click",runAppHealthFullCheck);
  $("healthDownloadReportBtn")?.addEventListener("click",appHealthDownloadReport);
  $("healthRerunCheckBtn")?.addEventListener("click",runAppHealthFullCheck);
}


function setupTopbarAndAccountNavigation(){
  setupExportImportNavigation();
  setupAppHealthMonitorNavigation();
  setupCustomDashboardBuilderNavigation();
  if(window.__tradeBookTopbarAccountBound) return;
  window.__tradeBookTopbarAccountBound = true;

  $("notificationBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    setTradingMode("notifications");
  });

  $("notificationsBackBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    showTradeBookHome();
  });
  $("notificationsToggle")?.addEventListener("click", () => {
    const enabled=$("notificationsToggle").getAttribute("aria-checked")==="true";
    if(enabled) disableTradeBookPushNotifications(); else enableTradeBookPushNotifications();
  });
  $("notificationDetailBackBtn")?.addEventListener("click", showTradeBookNotificationList);
  $("notificationPreviousBtn")?.addEventListener("click", () => moveTradeBookNotificationDetail(-1));
  $("notificationNextBtn")?.addEventListener("click", () => moveTradeBookNotificationDetail(1));
  $("markAllNotificationsReadBtn")?.addEventListener("click", async () => {
    const db=await openTradeBookNotificationDb();
    await new Promise((resolve,reject)=>{
      const tx=db.transaction(TRADEBOOK_NOTIFICATION_STORE,'readwrite');
      const store=tx.objectStore(TRADEBOOK_NOTIFICATION_STORE);
      const req=store.getAll();
      req.onsuccess=()=>{const uid=auth?.currentUser?.uid||tradeBookAuthUser?.uid||'';(req.result||[]).forEach(item=>{if(item.targetUid===uid||item.targetUid==='*'){item.read=true;store.put(item);}});};
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    db.close();await renderTradeBookNotificationHistory();
  });
  document.querySelectorAll('[data-notification-filter]').forEach(button=>button.addEventListener('click',()=>{tradeBookNotificationFilter=button.dataset.notificationFilter;renderTradeBookNotificationHistory();}));

  $("newTradeBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    if(!$("customDashboardWorkspace")?.classList.contains("hidden")){
      customDashboardTopbarBack();
      return;
    }
    showTradeBookHome();
  });

  $("closeSettingsBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    closeSettings();
  });

  $("editProfileBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    openProfileEdit();
  });

  $("closeProfileEditBtn")?.addEventListener("click", (event) => {
    event.preventDefault();
    closeProfileEdit();
  });

  document.addEventListener("click", async (event) => {
    const passwordSettingsBack = event.target.closest("#passwordSettingsBackBtn");
    if(passwordSettingsBack){
      event.preventDefault();
      $("passwordSettingsCard")?.classList.add("hidden");
      $("settingsMainCard")?.classList.remove("hidden");
      return;
    }

    const settingsAction = event.target.closest("[data-settings-action]");
    if(settingsAction){
      event.preventDefault();
      event.stopPropagation();
      const action = settingsAction.dataset.settingsAction;
      if(action === "username") {
        const user = auth?.currentUser || tradeBookAuthUser;
        const username = user?.email || $("settingsUsername")?.textContent || "Not available";
        showToast(`Username: ${username}`);
      } else if(action === "password") {
        $("settingsMainCard")?.classList.add("hidden");
        $("themeSettingsCard")?.classList.add("hidden");
        $("passwordSettingsCard")?.classList.remove("hidden");
      } else if(action === "change-password") {
        if(!auth?.currentUser) {
          showToast("Please log in again to change your password.");
          return;
        }
        openPasswordModal(true);
      } else if(action === "forgot-password") {
        // Keep Settings open behind the Forgot Password modal. Closing the
        // modal should return the user to the same Settings screen.
        openForgotPasswordFlow();
      } else if(action === "export-import") {
        openExportImportWorkspace();
      } else if(action === "app-health-monitor") {
        openAppHealthMonitor();
      } else if(action === "custom-dashboard-builder") {
        customDashboardOpen();
      } else if(action === "api-access") {
        openApiAccessWorkspace();
      }
      return;
    }

    const logout = event.target.closest("#logoutBtn");
    if(logout){
      event.preventDefault();
      event.stopPropagation();
      const logoutUid=auth?.currentUser?.uid || lastKnownAuthUid;
      clearLoginSessionToken(logoutUid);
      try { await auth?.signOut(); } catch(error) { console.error("TradeBook logout error:", error); }
      closeSettings();
      return;
    }

    const deleteBtn = event.target.closest("#deleteAccountBtn");
    if(deleteBtn){
      event.preventDefault();
      event.stopPropagation();
      if(!auth?.currentUser){
        showToast("Please log in again before deleting your account.");
        return;
      }
      resetDeleteAccountFlow();
      $("deleteAccountModal")?.classList.remove("hidden");
      return;
    }
  }, true);
}

function setupTradeBookNavigation(){
  setupTradingCalendarInteractions();
  setupDataQualityInteractions();
  // Bind navigation independently from Firebase/auth initialization. This keeps
  // the app navigable even if an optional startup service fails.
  const bind = (selector, handler) => {
    document.querySelectorAll(selector).forEach(el => {
      if (el.dataset.tbNavBound === "1") return;
      el.dataset.tbNavBound = "1";
      el.addEventListener("click", handler);
    });
  };

  bind("[data-home-mode]", e => {
    e.preventDefault();
    const mode = e.currentTarget.dataset.homeMode;
    if (mode) setTradingMode(mode);
  });

  bind(".nav-btn", e => {
    e.preventDefault();
    const button = e.currentTarget;
    const sectionId = button.dataset.section || button.dataset.modeDashboard;
    if (sectionId) showSection(sectionId);
  });

  bind(".mode-btn", e => {
    e.preventDefault();
    const mode = e.currentTarget.dataset.mode;
    if (mode) setTradingMode(mode);
  });

  const menu = $("openDrawerBtn");
  if (menu && menu.dataset.tbNavBound !== "1") {
    menu.dataset.tbNavBound = "1";
    menu.addEventListener("click", e => { e.preventDefault(); openDrawer(); });
  }
  const close = $("closeDrawerBtn");
  if (close && close.dataset.tbNavBound !== "1") {
    close.dataset.tbNavBound = "1";
    close.addEventListener("click", e => { e.preventDefault(); closeDrawer(); });
  }
  const backdrop = $("drawerBackdrop");
  if (backdrop && backdrop.dataset.tbNavBound !== "1") {
    backdrop.dataset.tbNavBound = "1";
    backdrop.addEventListener("click", e => { e.preventDefault(); closeDrawer(); });
  }
  bind("[data-drawer-action]", e => {
    const action = e.currentTarget.dataset.drawerAction;
    if (action === "settings") openSettings();
    else { closeDrawer(); showTradeBookHome(); }
  });

  // If the user is on the landing page, hide all application navigation below
  // it. It is restored automatically when a trading section is opened.
  if (!$('tradeBookHome')?.classList.contains('hidden')) {
    document.body.classList.add('tradebook-home-active');
  }
}

async function setupTradeBookAuth(){
  // Bind the hamburger and home navigation through delegation so they remain
  // clickable even if other optional startup code fails or DOM sections are
  // remounted later. These controls are static and exist from initial HTML.
  if (!window.__tradeBookPrimaryNavBound) {
    window.__tradeBookPrimaryNavBound = true;
    document.addEventListener('click', event => {
      const menuButton = event.target.closest('#openDrawerBtn');
      if (menuButton) { openDrawer(); return; }
      const drawerClose = event.target.closest('#closeDrawerBtn');
      if (drawerClose) { closeDrawer(); return; }
      const backdrop = event.target.closest('#drawerBackdrop');
      if (backdrop) { closeDrawer(); return; }
      const homeMode = event.target.closest('[data-home-mode]');
      if (homeMode) { setTradingMode(homeMode.dataset.homeMode); return; }
      const modeButton = event.target.closest('.mode-btn');
      if (modeButton) { setTradingMode(modeButton.dataset.mode); return; }
      const drawerAction = event.target.closest('[data-drawer-action]');
      if (drawerAction) {
        if (drawerAction.dataset.drawerAction === 'settings') openSettings();
        else { closeDrawer(); showTradeBookHome(); }
        return;
      }
    }, {passive:true});
  }
  if(!authConfigReady()){
    openAuthGate();
    authError('authLoginError','Firebase configuration is missing.');
    return;
  }
  if(!window.firebase || !firebase.auth){
    openAuthGate();
    authError('authLoginError','Firebase Authentication could not be loaded. Check your internet connection and reload.');
    return;
  }
  try{
    if(!firebase.apps.length) firebase.initializeApp(window.TRADEBOOK_FIREBASE_CONFIG);
    auth=firebase.auth();
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);

    auth.onAuthStateChanged(async user=>{
      const previousFcmUid=window.__tradeBookFcmBoundUid||'';
      if(previousFcmUid && previousFcmUid!==(user?.uid||'')){
        if(window.__tradeBookFcmUnsubscribe){try{window.__tradeBookFcmUnsubscribe();}catch(error){console.warn('Could not detach previous account FCM listener:',error);}}
        window.__tradeBookFcmUnsubscribe=null;
        window.__tradeBookFcmForegroundBound=false;
        window.__tradeBookFcmBoundUid='';
      }
      tradeBookAuthUser=user||null;
      if(user?.uid && tradeBookActiveDataUid && user.uid !== tradeBookActiveDataUid){
        lockTradeBookDataContext();
        openAuthGate('authLoginView');
      }
      // Ignore delayed auth-state callbacks if Firebase has already moved to
      // a different account. Temporary login challenge callbacks stay hidden.
      if(authLoginOtpInProgress) return;
      if(!user && auth?.currentUser) return;
      if(user && auth?.currentUser?.uid !== user.uid) return;
      if(!user){
        clearLoginSessionToken(lastKnownAuthUid);
        lastKnownAuthUid='';
        lockTradeBookDataContext();
        openAuthGate('authLoginView');
        return;
      }
      lastKnownAuthUid=user.uid;
      if(!user.emailVerified){
        showSignupVerificationView(user.email || getPendingSignupEmail(),
          "Your email address is not verified yet. Open the verification link, then return here.");
        return;
      }

      // Firebase LOCAL persistence is the durable device login. The password +
      // OTP flow signs the user in only after OTP verification. Do not force a
      // logout during refresh/back navigation because the short-lived OTP
      // confirmation token expired or the validation Worker is temporarily
      // unavailable. The local Firebase session remains active until the user
      // explicitly logs out (or Firebase/account security revokes the session).
      if(auth?.currentUser?.uid !== user.uid) return;
      clearPendingSignupEmail();
      try{
        // Establish the per-account IndexedDB/localStorage namespace before
        // reading profile preferences or rendering account-specific UI.
        await ensureTradeBookStarted(user);
        if(auth?.currentUser?.uid !== user.uid) return;
        syncAccountUI(user);
        closeAuthGate();
        bindTradeBookForegroundMessaging();
        await openPendingTradeBookPushNotification();
      }catch(error){
        console.error('Account data initialization failed:',error);
        if(auth?.currentUser?.uid === user.uid){
          // Keep the Firebase LOCAL session. A database/startup error is not a
          // logout action; let the user retry by refreshing the app.
          openAuthGate('authLoginView');
          authError('authLoginError',`${error.message||'Could not open account data.'} Your login is still active. Refresh the app to retry.`);
          window.TradeBookLoading?.finishInitial();
        }
      }
    });

    $('authLoginOtpVerifyBtn')?.addEventListener('click',verifyAuthLoginOtp);
    $('authLoginOtpResendBtn')?.addEventListener('click',sendAuthLoginOtp);
    $('authLoginOtpBackBtn')?.addEventListener('click',cancelAuthLoginOtp);
    setupAuthLoginOtpInputs();

    $('authLoginBtn')?.addEventListener('click',async()=>{
      authError('authLoginError','');
      const email=$('authLoginEmail').value.trim().toLowerCase(), password=$('authLoginPassword').value;
      if(!email) return authError('authLoginError','Enter your email address.');
      if(!password) return authError('authLoginError','Enter your password.');
      authLoginOtpEmail=email;
      authLoginOtpPassword=password;
      authLoginOtpInProgress=true;
      try{
        // Step 1: Firebase validates the password.
        // Step 2: immediately sign out the temporary Firebase session.
        // Step 3: keep the OTP screen visible while the email is being sent.
        // The auth-state listener is blocked while this OTP challenge is active.
        const credential=await auth.signInWithEmailAndPassword(email,password);
        if(!credential.user.emailVerified){
          authLoginOtpPassword='';
          authLoginOtpIdToken='';
          authLoginOtpUid='';
          authLoginOtpInProgress=false;
          showSignupVerificationView(email,'Verify your email before completing login. Open the verification link, then return here.');
          return;
        }
        authLoginOtpUid=credential.user.uid;
        authLoginOtpIdToken=await credential.user.getIdToken(true);
        await auth.signOut();
        openLoginOtpView();
        const sent=await sendAuthLoginOtp();
        if(!sent){
          // Do NOT jump back to the login screen. Keep the OTP screen visible
          // so the user can see the actual send error or use Resend OTP.
          return;
        }
      }catch(e){
        authLoginOtpInProgress=false;
        authLoginOtpPassword='';
        authLoginOtpIdToken='';
        authLoginOtpUid='';
        authLoginOtpEmail='';
        showAuthView('authLoginView');
        authError('authLoginError',friendlyAuthError(e));
      }
    });

    $('authSignupBtn')?.addEventListener('click',async()=>{
      const name=($('authSignupName')?.value||'').trim();
      const email=($('authSignupEmail')?.value||'').trim().toLowerCase();
      const p=$('authSignupPassword')?.value||'';
      const cp=$('authSignupConfirm')?.value||'';
      authError('authSignupError','');
      updateAuthSignupState();
      if(name.length<2) return authError('authSignupError','Enter your full name.');
      if(!isValidEmailForTradeBook(email)) return authError('authSignupError','Enter a valid email address.');
      if(!passwordRuleValid(p)) return authError('authSignupError','Password does not meet all the required conditions.');
      if(p!==cp) return authError('authSignupError','Passwords do not match.');

      const button=$('authSignupBtn');
      if(button){button.disabled=true;button.textContent='Creating Account...';}
      setPendingSignupEmail(email);
      signupVerificationEmail=email;
      try{
        const cred=await auth.createUserWithEmailAndPassword(email,p);
        try{ await cred.user.updateProfile({displayName:name}); }
        catch(profileError){ console.warn('Could not save the sign-up display name.',profileError); }

        showSignupVerificationView(email,'Your account has been created. Verify your email before using TradeBook.');
        try{
          await sendSignupVerificationEmail();
        }catch(sendError){
          setSignupVerificationStatus(sendError.message || 'Account created, but the verification email could not be sent. Use Resend Verification Email.',true);
        }
      }catch(e){
        clearPendingSignupEmail();
        showAuthView('authSignupView');
        authError('authSignupError',friendlyAuthError(e));
      }finally{
        if(button){button.textContent='Create Account';button.disabled=false;}
        updateAuthSignupState();
      }
    });

    $('authResetBtn')?.addEventListener('click',sendAuthForgotOtp);
    $('authForgotVerifyBtn')?.addEventListener('click',verifyAuthForgotOtp);
    $('authForgotResendBtn')?.addEventListener('click',sendAuthForgotOtp);
    $('authForgotChangeBtn')?.addEventListener('click',changeAuthForgotPassword);
    $('authForgotDoneBtn')?.addEventListener('click',()=>{clearAuthForgotTimer();showAuthView('authLoginView');});
    ['authForgotNewPassword','authForgotConfirmPassword'].forEach(id=>$(id)?.addEventListener('input',updateAuthForgotPasswordState));
    setupAuthForgotOtpInputs();

    $('authOtpOpenEmailBtn')?.addEventListener('click',()=>{
      // Open the mailbox directly from this user gesture (no popup from an async callback).
      window.open('https://mail.google.com/mail/u/0/#all','_blank','noopener,noreferrer');
    });

    $('authOtpResendBtn')?.addEventListener('click',async()=>{
      const button=$('authOtpResendBtn');
      if(button && button.disabled) return;
      setSignupVerificationStatus('');
      try{
        if(button){button.disabled=true;button.textContent='Sending...';}
        await sendSignupVerificationEmail();
      }catch(e){
        setSignupVerificationStatus(e.message || friendlyAuthError(e),true);
      }finally{
        if(button && !signupVerificationTimer){
          button.disabled=false;
          button.textContent='Resend Verification Email';
        }
      }
    });

    $('authOtpBtn')?.addEventListener('click',async()=>{
      const button=$('authOtpBtn');
      if(button){button.disabled=true;button.textContent='Checking...';}
      try{
        const user=await refreshVerifiedUser();
        if(!user) return showAuthView('authLoginView');
        if(user.emailVerified){
          clearPendingSignupEmail();
          // Email verification is not a completed app login. Return to the
          // password + server-verified OTP flow; never open data directly.
          await auth.signOut();
          openAuthGate('authLoginView');
          showToast('Email verified. Please log in with your password and OTP.');
        }else{
          setSignupVerificationStatus('Email is not verified yet. Open the link in your email, then tap this button again.',true);
        }
      }catch(e){ setSignupVerificationStatus(friendlyAuthError(e),true); }
      finally{if(button){button.disabled=false;button.textContent='I Verified My Email';}}
    });

    document.querySelectorAll('[data-eye-for]').forEach(btn=>btn.addEventListener('click',()=>{
      const el=$(btn.dataset.eyeFor); if(!el) return;
      el.type=el.type==='password'?'text':'password';
      btn.innerHTML = el.type==='password'
        ? '<svg class="eye-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"></path><circle cx="12" cy="12" r="2.8"></circle><path d="M4 4 20 20"></path></svg>'
        : '<svg class="eye-icon eye-open-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"></path><circle cx="12" cy="12" r="2.8"></circle></svg>';
      btn.classList.toggle('eye-open',el.type==='text');
    }));
    ['authSignupName','authSignupEmail','authSignupPassword','authSignupConfirm'].forEach(id=>{
      $(id)?.addEventListener('input',updateAuthSignupState);
    });
    ['changeNewPassword'].forEach(id=>$(id)?.addEventListener('input',()=>updatePasswordRules(id)));
    updatePasswordRules('authSignupPassword');
    updatePasswordRules('changeNewPassword');
    updateAuthSignupState();

    $('profilePhotoInput')?.addEventListener('change',async e=>{
      const file=e.target.files?.[0]; if(!file) return;
      if(!/^image\/(png|jpeg|webp)$/.test(file.type)) return authError('profileEditError','Please choose a PNG, JPG or WebP image.');
      try{
        const photo=await resizeProfileImage(file);
        setProfilePhoto(photo);
        applyAvatarElement($('profileEditAvatar'),$('profileNameInput').value.trim()||authName(tradeBookAuthUser),photo);
        syncAccountUI(tradeBookAuthUser);
      }catch(err){ authError('profileEditError','Could not load that image. Please try another photo.'); }
    });
    $('saveProfileBtn')?.addEventListener('click',async()=>{
      const user=auth.currentUser; const name=$('profileNameInput').value.trim();
      authError('profileEditError','');
      if(!user) return authError('profileEditError','You are not signed in.');
      if(name.length<2) return authError('profileEditError','Enter a name with at least 2 characters.');
      try{
        await user.updateProfile({displayName:name});
        tradeBookAuthUser=auth.currentUser;
        syncAccountUI(tradeBookAuthUser);
        closeProfileEdit();
        showToast('Profile updated successfully.');
      }catch(e){ authError('profileEditError',friendlyAuthError(e)); }
    });
    $('changePasswordForm')?.addEventListener('submit',async e=>{
      e.preventDefault();
      const current=$('changeCurrentPassword').value, np=$('changeNewPassword').value, cp=$('changeConfirmPassword').value;
      authError('changePasswordError','');
      if(!current) return authError('changePasswordError','Enter your current password.');
      if(!passwordRuleValid(np)) return authError('changePasswordError','New password does not meet all the required conditions.');
      if(np!==cp) return authError('changePasswordError','New passwords do not match.');
      if(np===current) return authError('changePasswordError','New password must be different from the current password.');
      try{
        const user=auth?.currentUser;
        if(!user) return authError('changePasswordError','Please log in again to change your password.');
        const credential=firebase.auth.EmailAuthProvider.credential(user.email,current);
        await user.reauthenticateWithCredential(credential);
        pendingChangePassword={newPassword:np};
        changePasswordOtpEmail=user.email||'';
        const sent=await sendChangePasswordOtp();
        if(!sent) pendingChangePassword=null;
      }catch(e){ authError('changePasswordError',friendlyAuthError(e)); }
    });
    $('changePasswordOtpVerifyBtn')?.addEventListener('click',verifyChangePasswordOtp);
    $('changePasswordOtpResendBtn')?.addEventListener('click',sendChangePasswordOtp);
    $('changePasswordOtpBackBtn')?.addEventListener('click',()=>{pendingChangePassword=null;closeChangePasswordOtpView();});
    setupChangePasswordOtpInputs();

$("closeDeleteAccountModal")?.addEventListener("click",()=>{
  resetDeleteAccountFlow();
  $("deleteAccountModal")?.classList.add("hidden");
});

$("deleteWarningContinueBtn")?.addEventListener("click",()=>{
  $("deleteWarningError").textContent="";
  $("deleteDataExportError").textContent="";
  $("deleteWarningStep")?.classList.add("hidden");
  $("deleteDataExportStep")?.classList.remove("hidden");
});

function continueDeleteAccountToPasswordStep(){
  $("deleteWarningStep")?.classList.add("hidden");
  $("deleteDataExportStep")?.classList.add("hidden");
  $("deletePasswordStep")?.classList.remove("hidden");
  $("deleteAccountError").textContent="";
  $("deleteAccountPassword")?.focus();
}

$("deleteSkipContinueBtn")?.addEventListener("click",continueDeleteAccountToPasswordStep);
$("deleteExportCancelBtn")?.addEventListener("click",()=>{
  resetDeleteAccountFlow();
  $("deleteAccountModal")?.classList.add("hidden");
});
$("deleteDownloadContinueBtn")?.addEventListener("click",async()=>{
  const btn=$("deleteDownloadContinueBtn");
  $("deleteDataExportError").textContent="";
  if(btn){btn.disabled=true;btn.textContent="Preparing Download...";}
  try{
    await createLocalTradeBookExport("TradeBook-Account-Export");
    continueDeleteAccountToPasswordStep();
    showToast("Account data downloaded. Continue with password and OTP verification.");
  }catch(error){
    console.error("Pre-deletion account export failed:",error);
    $("deleteDataExportError").textContent=error.message||"Could not download account data. Try again or choose Skip & Continue.";
  }finally{if(btn){btn.disabled=false;btn.innerHTML='<span class="export-arrow-up" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 19V5m0 0L6.5 10.5M12 5l5.5 5.5"/></svg></span>Download &amp; Continue';}}
});

$("confirmDeleteAccountBtn")?.addEventListener("click",async()=>{
  $("deleteAccountError").textContent="";
  const user=auth?.currentUser;
  if(!user) return authError("deleteAccountError","Please log in again before deleting your account.");
  const current=$("deleteAccountPassword")?.value||"";
  if(!current) return authError("deleteAccountError","Enter your current password.");

  const btn=$("confirmDeleteAccountBtn");
  if(btn){btn.disabled=true;btn.textContent="Verifying Password...";}

  try{
    const credential=firebase.auth.EmailAuthProvider.credential(user.email,current);
    await user.reauthenticateWithCredential(credential);

    deleteAccountOtpEmail=(user.email||"").trim().toLowerCase();
    const sent=await sendDeleteAccountOtp();
    if(!sent) return;
  }catch(e){
    $("deleteAccountError").textContent=friendlyAuthError(e);
  }finally{
    if(btn){btn.disabled=false;btn.textContent="Continue";}
  }
});

$("deleteOtpResendBtn")?.addEventListener("click",sendDeleteAccountOtp);
$("confirmDeleteAfterOtpBtn")?.addEventListener("click",verifyDeleteAccountOtpAndDelete);
setupDeleteAccountOtpInputs();
  }catch(e){ openAuthGate(); authError('authLoginError','Authentication initialization failed: '+(e?.message||e)); }
}


function clearDeleteAccountOtpTimer(){
  if(deleteAccountOtpTimer){
    clearInterval(deleteAccountOtpTimer);
    deleteAccountOtpTimer=null;
  }
}

function startDeleteAccountOtpTimer(){
  clearDeleteAccountOtpTimer();
  const timer=$("deleteOtpTimer");
  const tick=()=>{
    const remaining=Math.max(0,deleteAccountOtpExpiresAt-Date.now());
    const seconds=Math.ceil(remaining/1000);
    const min=String(Math.floor(seconds/60)).padStart(2,"0");
    const sec=String(seconds%60).padStart(2,"0");
    if(timer) timer.textContent=`Code expires in ${min}:${sec}`;
    if(remaining<=0){
      clearDeleteAccountOtpTimer();
      if(timer) timer.textContent="Code expired. Please resend OTP.";
    }
  };
  tick();
  deleteAccountOtpTimer=setInterval(tick,1000);
}

function clearDeleteAccountOtpBoxes(){
  document.querySelectorAll("[data-delete-otp-index]").forEach(el=>{el.value="";});
}

function getDeleteAccountOtp(){
  return Array.from(document.querySelectorAll("[data-delete-otp-index]"))
    .map(el=>el.value||"").join("");
}

function openDeleteAccountOtpView(){
  $("deleteWarningStep")?.classList.add("hidden");
  $("deleteDataExportStep")?.classList.add("hidden");
  $("deletePasswordStep")?.classList.add("hidden");
  $("deleteOtpStep")?.classList.remove("hidden");
  $("deleteOtpError").textContent="";
  clearDeleteAccountOtpBoxes();
  startDeleteAccountOtpTimer();
  document.querySelector('[data-delete-otp-index="0"]')?.focus();
}

function resetDeleteAccountFlow(){
  clearDeleteAccountOtpTimer();
  deleteAccountOtpEmail="";
  deleteAccountOtpExpiresAt=0;
  deleteAccountOtpIdToken='';
  clearDeleteAccountOtpBoxes();
  $("deleteWarningStep")?.classList.remove("hidden");
  $("deleteDataExportStep")?.classList.add("hidden");
  $("deletePasswordStep")?.classList.add("hidden");
  $("deleteOtpStep")?.classList.add("hidden");
  $("deleteWarningError").textContent="";
  if($("deleteDataExportError")) $("deleteDataExportError").textContent="";
  $("deleteAccountError").textContent="";
  $("deleteOtpError").textContent="";
  if($("deleteAccountPassword")) $("deleteAccountPassword").value="";
}

function setupDeleteAccountOtpInputs(){
  document.querySelectorAll("[data-delete-otp-index]").forEach((input,index)=>{
    input.addEventListener("input",()=>{
      input.value=input.value.replace(/\D/g,"").slice(0,1);
      if(input.value && index<5){
        document.querySelector(`[data-delete-otp-index="${index+1}"]`)?.focus();
      }
    });
    input.addEventListener("keydown",e=>{
      if(e.key==="Backspace" && !input.value && index>0){
        document.querySelector(`[data-delete-otp-index="${index-1}"]`)?.focus();
      }
    });
    input.addEventListener("paste",e=>{
      e.preventDefault();
      const text=(e.clipboardData?.getData("text")||"").replace(/\D/g,"").slice(0,6);
      document.querySelectorAll("[data-delete-otp-index]").forEach((el,i)=>el.value=text[i]||"");
      const target=Math.min(text.length,5);
      document.querySelector(`[data-delete-otp-index="${target}"]`)?.focus();
    });
  });
}

async function sendDeleteAccountOtp(){
  const email=(deleteAccountOtpEmail||auth?.currentUser?.email||"").trim().toLowerCase();
  if(!isValidEmailForTradeBook(email)){
    $("deleteOtpError").textContent="Your registered email address is not available. Please log in again.";
    return false;
  }

  const user=auth?.currentUser;
  if(!user) return authError("deleteOtpError","Your login session expired. Please log in again.");
  const btn=$("deleteOtpResendBtn");
  if(btn){btn.disabled=true;btn.textContent="Sending...";}

  try{
    deleteAccountOtpIdToken=await user.getIdToken(true);
    const response=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/send-otp`,{
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":`Bearer ${deleteAccountOtpIdToken}`},
      body:JSON.stringify({to:email,type:"delete"})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok || !data?.success){
      throw new Error(data?.message||"Could not send account deletion OTP.");
    }

    deleteAccountOtpEmail=email;
    deleteAccountOtpExpiresAt=Date.now()+120000;
    clearDeleteAccountOtpBoxes();
    openDeleteAccountOtpView();
    $("deleteOtpError").textContent="Deletion OTP sent to your registered email.";
    return true;
  }catch(e){
    $("deleteOtpError").textContent=e?.message||"Could not send account deletion OTP.";
    return false;
  }finally{
    if(btn){btn.disabled=false;btn.textContent="Resend OTP";}
  }
}

async function verifyDeleteAccountOtpAndDelete(){
  const otp=getDeleteAccountOtp();
  $("deleteOtpError").textContent="";

  if(otp.length!==6) return authError("deleteOtpError","Enter the 6-digit OTP.");
  if(Date.now()>=deleteAccountOtpExpiresAt) return authError("deleteOtpError","OTP expired. Please resend OTP.");

  const btn=$("confirmDeleteAfterOtpBtn");
  if(btn){btn.disabled=true;btn.textContent="Verifying...";}

  try{
    const response=await fetch(`${TRADEBOOK_OTP_WORKER_URL}/verify-otp`,{
      method:"POST",
      headers:{"Content-Type":"application/json","Authorization":`Bearer ${deleteAccountOtpIdToken}`},
      body:JSON.stringify({email:deleteAccountOtpEmail,otp,type:"delete"})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok || !data?.success){
      throw new Error(data?.message||"Incorrect or expired OTP.");
    }

    const user=auth?.currentUser;
    if(!user) throw new Error("Your login session expired. Please log in again.");

    clearDeleteAccountOtpTimer();
    deleteAccountOtpIdToken='';
    // Remove the encrypted Google refresh-token record before deleting Firebase.
    // If this call fails, stop account deletion so a live Drive token is not orphaned.
    await clearDriveLinkBeforeAccountDeletion(user);
    await user.delete();
    await window.TradeBookOpenCalc?.deleteAccountData(user.uid).catch(error => console.warn("OpenCalc account data cleanup failed:", error));

    resetDeleteAccountFlow();
    $("deleteAccountModal")?.classList.add("hidden");
    closeSettings();
    tradeBookAuthUser=null;
    await auth?.signOut().catch(()=>{});
    alert("Your TradeBook account has been permanently deleted.");
    openAuthGate("authLoginView");
  }catch(e){
    $("deleteOtpError").textContent=friendlyAuthError(e);
  }finally{
    if(btn){btn.disabled=false;btn.textContent="Confirm Delete Account";}
  }
}

async function permanentlyDeleteTradeBookAccount(){
  const user=auth.currentUser;
  if(!user) return;
  await clearDriveLinkBeforeAccountDeletion(user);
  await user.delete();
  await window.TradeBookOpenCalc?.deleteAccountData(user.uid).catch(error => console.warn("OpenCalc account data cleanup failed:", error));
  $('emailActionModal')?.classList.add('hidden');
  $('deleteAccountModal')?.classList.add('hidden');
  closeSettings();
  tradeBookAuthUser=null;
  alert('Your TradeBook account has been permanently deleted.');
  openAuthGate('authLoginView');
}

function friendlyAuthError(e){
  const c=e?.code||'';
  if(c.includes('invalid-credential')||c.includes('wrong-password')) return 'Incorrect email or password.';
  if(c.includes('user-not-found')) return 'Account not found.';
  if(c.includes('email-already-in-use')) return 'An account already exists for this email.';
  if(c.includes('weak-password')) return 'Password is too weak.';
  if(c.includes('invalid-email')) return 'Enter a valid email address.';
  if(c.includes('operation-not-allowed')) return 'Email/Password sign-in is not enabled in Firebase Authentication.';
  if(c.includes('unauthorized-domain')) return 'This website domain is not authorized in Firebase Authentication.';
  if(c.includes('too-many-requests')) return 'Too many attempts. Please try again later.';
  if(c.includes('requires-recent-login')) return 'For security, please log in again and repeat this action.';
  if(c.includes('user-disabled')) return 'This account has been disabled.';
  return e?.message||'Authentication failed.';
}
function openPasswordModal(change){
  $('passwordModal')?.classList.remove('hidden');
  $('currentPasswordView')?.classList.toggle('hidden',change);
  $('changePasswordForm')?.classList.toggle('hidden',!change);
  if($('passwordModalTitle')) $('passwordModalTitle').textContent=change?'Change Password':'Current Password';
  if(change) updatePasswordRules('changeNewPassword');
}
function closePasswordModal(){ clearChangePasswordOtpTimer(); pendingChangePassword=null; changePasswordOtpEmail=''; changePasswordOtpIdToken=''; $('changePasswordOtpView')?.classList.add('hidden'); $('changePasswordForm')?.classList.remove('hidden'); $('passwordModal')?.classList.add('hidden'); $('changePasswordForm')?.reset(); clearChangePasswordOtpBoxes(); updatePasswordRules('changeNewPassword'); }
$('closePasswordModal')?.addEventListener('click',closePasswordModal);

// Bind the in-page install button independently of authentication and database startup.
setupPWAInstall();

// Start authentication once. Login requires password + email OTP; first-time sign-up
// continues to use its existing email-verification step.
function startTradeBookInterface(){
  // These navigation/close controls must work independently of Firebase.
  setupAuthGateNavigation();
  setupForgotPasswordCloseControls();
  initializeTradeBookTheme();
  // Bind the Theme page, back navigation and single ON/OFF switch independently.
  try{setupTradeBookThemeNavigation();}catch(error){console.error("Could not initialize TradeBook Theme controls:",error);}
  // Bind standalone update-center navigation before optional startup modules.
  try{setupVersionCenterInteractions();}catch(error){console.error("Could not initialize Version Update Center controls:",error);}
  // Bind API Key controls first and independently from optional startup tasks.
  // A later auth/navigation initialization error must not disable page buttons.
  try{setupApiAccessInteractions();}catch(error){console.error("Could not initialize API Key controls:",error);}
  const startupTasks=[
    ["Topbar and account navigation",setupTopbarAndAccountNavigation],
    ["TradeBook navigation",setupTradeBookNavigation],
    ["TradeBook authentication",setupTradeBookAuth],
    ["Forgot Password flow",setupForgotPasswordFlow]
  ];
  startupTasks.forEach(([name,task])=>{
    try{task();}catch(error){console.error(name+" initialization failed:",error);}
  });
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',startTradeBookInterface,{once:true});
else startTradeBookInterface();


/* ==========================================
   ATTACHMENT & SCREENSHOT MANAGER
   Reads and updates the existing trade.attachments arrays only.
   No new IndexedDB stores or schema changes are introduced.
========================================== */
let attachmentManagerState = {
  page:"home", fileType:"image", sourceMode:"all", modeDetailType:"image",
  selectedTradeId:null, selectedAttachmentIndex:-1, returnPage:"images",
  search:"", filters:{mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""},
  filterDraft:{mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""},
  filterApplied:false, cleanupType:"both", compressType:"both", compressQuality:"ebook", confirmAction:""
};

// PDF.js viewer is loaded only when a PDF preview is opened. This keeps the
// main TradeBook startup lightweight and uses the same-origin local assets.
let attachmentPdfJsPromise = null;
let attachmentPdfViewer = {
  key:"", loadingTask:null, document:null, renderTask:null,
  page:1, zoom:1, requestId:0
};

function ensureAttachmentPdfJsCompatibility(){
  if(typeof Promise.withResolvers !== "function"){
    Object.defineProperty(Promise,"withResolvers",{configurable:true,writable:true,value:function(){let resolve,reject;const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});return {promise,resolve,reject};}});
  }
  if(typeof Math.sumPrecise !== "function"){
    Object.defineProperty(Math,"sumPrecise",{configurable:true,writable:true,value:function(values){let sum=0,correction=0;for(const value of values){const next=sum+value;if(Math.abs(sum)>=Math.abs(value))correction+=(sum-next)+value;else correction+=(value-next)+sum;sum=next;}return sum+correction;}});
  }
  if(typeof Promise.try !== "function"){
    Object.defineProperty(Promise,"try",{configurable:true,writable:true,value:(callback,...args)=>new Promise((resolve,reject)=>{try{resolve(callback(...args));}catch(error){reject(error);}})});
  }
  if(typeof Uint8Array.prototype.toHex !== "function"){
    Object.defineProperty(Uint8Array.prototype,"toHex",{configurable:true,writable:true,value:function(){return Array.from(this,byte=>byte.toString(16).padStart(2,"0")).join("");}});
  }
  if(typeof Uint8Array.prototype.toBase64 !== "function"){
    Object.defineProperty(Uint8Array.prototype,"toBase64",{configurable:true,writable:true,value:function(){let binary="";for(let i=0;i<this.length;i+=32768)binary+=String.fromCharCode(...this.subarray(i,i+32768));return btoa(binary);}});
  }
  if(typeof Uint8Array.fromBase64 !== "function"){
    Object.defineProperty(Uint8Array,"fromBase64",{configurable:true,writable:true,value:function(value){const binary=atob(String(value).replace(/\s/g,""));const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return bytes;}});
  }
  if(typeof Map.prototype.getOrInsertComputed !== "function"){
    Object.defineProperty(Map.prototype,"getOrInsertComputed",{configurable:true,writable:true,value:function(key,callback){if(this.has(key))return this.get(key);const value=callback(key);this.set(key,value);return value;}});
  }
  if(typeof Map.prototype.getOrInsert !== "function"){
    Object.defineProperty(Map.prototype,"getOrInsert",{configurable:true,writable:true,value:function(key,value){if(this.has(key))return this.get(key);this.set(key,value);return value;}});
  }
  if(typeof Response !== "undefined" && typeof Response.prototype.bytes !== "function"){
    Object.defineProperty(Response.prototype,"bytes",{configurable:true,writable:true,value:async function(){return new Uint8Array(await this.arrayBuffer());}});
  }
}

function loadAttachmentPdfJs(){
  if(!attachmentPdfJsPromise){
    ensureAttachmentPdfJsCompatibility();
    attachmentPdfJsPromise = import("./pdf.mjs").then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("./pdf.worker-compat.mjs", document.baseURI).href;
      return pdfjs;
    }).catch(error => {
      attachmentPdfJsPromise = null;
      throw error;
    });
  }
  return attachmentPdfJsPromise;
}

function clearAttachmentPdfViewer(){
  attachmentPdfViewer.requestId++;
  try{ attachmentPdfViewer.renderTask?.cancel(); }catch(e){}
  try{ attachmentPdfViewer.loadingTask?.destroy(); }catch(e){}
  try{ attachmentPdfViewer.document?.destroy(); }catch(e){}
  attachmentPdfViewer = {key:"",loadingTask:null,document:null,renderTask:null,page:1,zoom:1,requestId:attachmentPdfViewer.requestId};
}

async function renderAttachmentPdfViewer(){
  const record = getSelectedAttachmentRecord();
  const canvas = $("amPdfCanvas");
  const status = $("amPdfStatus");
  const container = $("amPdfCanvasContainer");
  if(!record || record.type !== "pdf" || !canvas || !container) return;
  const key = `${record.tradeId}:${record.attachmentIndex}`;
  const requestId = ++attachmentPdfViewer.requestId;
  try{ attachmentPdfViewer.renderTask?.cancel(); }catch(e){}
  attachmentPdfViewer.renderTask = null;
  const setStatus = message => { if(status && requestId === attachmentPdfViewer.requestId) status.textContent = message; };
  try{
    if(attachmentPdfViewer.key !== key){
      try{ attachmentPdfViewer.renderTask?.cancel(); }catch(e){}
      try{ attachmentPdfViewer.loadingTask?.destroy(); }catch(e){}
      try{ attachmentPdfViewer.document?.destroy(); }catch(e){}
      attachmentPdfViewer = {key,loadingTask:null,document:null,renderTask:null,page:1,zoom:1,requestId};
    }
    if(!attachmentPdfViewer.document){
      setStatus("Loading PDF viewer…");
      const pdfjs = await loadAttachmentPdfJs();
      if(requestId !== attachmentPdfViewer.requestId) return;
      const blob = attachmentDataUrlToBlob(record.item.data);
      if(!blob) throw new Error("The PDF attachment data is not readable.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if(requestId !== attachmentPdfViewer.requestId) return;
      const base = new URL("./", document.baseURI).href;
      attachmentPdfViewer.loadingTask = pdfjs.getDocument({
        data: bytes,
        cMapUrl: base,
        cMapPacked: true,
        standardFontDataUrl: base,
        wasmUrl: base,
        iccUrl: base,
        useSystemFonts: true,
        isEvalSupported: false
      });
      const loaded = await attachmentPdfViewer.loadingTask.promise;
      if(requestId !== attachmentPdfViewer.requestId) return;
      attachmentPdfViewer.document = loaded;
      attachmentPdfViewer.page = Math.max(1, Math.min(attachmentPdfViewer.page, loaded.numPages));
    }
    const pdfDoc = attachmentPdfViewer.document;
    if(!pdfDoc) throw new Error("The PDF could not be opened.");
    const pageNumber = Math.max(1, Math.min(attachmentPdfViewer.page, pdfDoc.numPages));
    const page = await pdfDoc.getPage(pageNumber);
    if(requestId !== attachmentPdfViewer.requestId) return;
    const baseViewport = page.getViewport({scale:1});
    const availableWidth = Math.max(250, container.clientWidth - 20);
    const fitScale = Math.min(1.5, availableWidth / baseViewport.width);
    const scale = Math.max(0.5, Math.min(3, fitScale * attachmentPdfViewer.zoom));
    const viewport = page.getViewport({scale});
    const outputScale = Math.min(2, window.devicePixelRatio || 1);
    const context = canvas.getContext("2d", {alpha:false});
    if(!context) throw new Error("Canvas is not supported in this browser.");
    canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
    canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    context.setTransform(1,0,0,1,0,0);
    context.fillStyle = "#ffffff";
    context.fillRect(0,0,canvas.width,canvas.height);
    setStatus(`Rendering page ${pageNumber} of ${pdfDoc.numPages}…`);
    const renderTask = page.render({
      canvasContext: context,
      viewport,
      transform: outputScale === 1 ? null : [outputScale,0,0,outputScale,0,0],
      background: "#ffffff"
    });
    attachmentPdfViewer.renderTask = renderTask;
    await renderTask.promise;
    if(requestId !== attachmentPdfViewer.requestId) return;
    setStatus(`Page ${pageNumber} of ${pdfDoc.numPages}`);
    const pageLabel = $("amPdfPageLabel");
    const zoomLabel = $("amPdfZoomLabel");
    const previous = $("amPdfPreviousBtn");
    const next = $("amPdfNextBtn");
    if(pageLabel) pageLabel.textContent = `${pageNumber} / ${pdfDoc.numPages}`;
    if(zoomLabel) zoomLabel.textContent = `${Math.round(attachmentPdfViewer.zoom*100)}%`;
    if(previous) previous.disabled = pageNumber <= 1;
    if(next) next.disabled = pageNumber >= pdfDoc.numPages;
  }catch(error){
    if(requestId !== attachmentPdfViewer.requestId) return;
    console.error("PDF.js preview failed:", error);
    setStatus(error?.message || "Could not preview this PDF. Use Download to open it.");
  }
}

function attachmentManagerRecords(){
  const records=[];
  (Array.isArray(trades)?trades:[]).forEach(trade=>{
    const list=Array.isArray(trade?.attachments)?trade.attachments:[];
    list.forEach((item,index)=>{
      if(!item || typeof item!="object") return;
      const name=String(item.name||`Attachment-${index+1}`);
      const type=String(item.type||"").toLowerCase();
      const isPdf=type.includes("pdf") || /\.pdf$/i.test(name);
      const isImage=type.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name);
      if(!isPdf && !isImage) return;
      records.push({tradeId:String(trade.id),attachmentIndex:index,trade,item,name,type:isPdf?"pdf":"image",mode:String(trade.mode||"intraday").toLowerCase(),date:String(trade.date||trade.createdAt||""),stock:String(trade.stockName||""),voucher:String(trade.voucherNumber||"")});
    });
  });
  return records;
}
function attachmentDataSize(item){
  const explicit=Number(item?.size||item?.fileSize||0);
  if(explicit>0) return explicit;
  const data=String(item?.data||"");
  if(data.startsWith("data:")){
    const payload=data.split(",",2)[1]||"";
    return Math.max(0,Math.floor(payload.length*3/4)-(payload.match(/=*$/)?.[0].length||0));
  }
  return data.length;
}
function attachmentFormatBytes(bytes){
  const value=Math.max(0,Number(bytes)||0);
  if(value<1024) return `${value} B`;
  if(value<1024*1024) return `${(value/1024).toFixed(1)} KB`;
  return `${(value/(1024*1024)).toFixed(2)} MB`;
}
function attachmentDateLabel(value){
  if(!value) return "Date not available";
  const date=new Date(value);
  return Number.isNaN(date.getTime())?String(value):date.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
}
function attachmentModeLabel(mode){return ({intraday:"Intraday",swing:"Swing",longterm:"Long Term"})[mode]||"Intraday";}
function attachmentFilteredRecords(fileType="all",modeOverride=null){
  const state=attachmentManagerState;
  const filters=state.filterApplied?state.filters:{mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""};
  const mode=modeOverride||state.sourceMode;
  const query=String(state.search||"").trim().toLowerCase();
  return attachmentManagerRecords().filter(record=>{
    if(fileType!=="all" && record.type!==fileType) return false;
    if(mode!=="all" && record.mode!==mode) return false;
    if(filters.mode!=="all" && record.mode!==filters.mode) return false;
    if(filters.fileType!=="all" && record.type!==filters.fileType) return false;
    const date=String(record.date||"").slice(0,10);
    if(filters.dateFrom && (!date || date<filters.dateFrom)) return false;
    if(filters.dateTo && (!date || date>filters.dateTo)) return false;
    if(filters.stock && !record.stock.toLowerCase().includes(filters.stock.toLowerCase())) return false;
    if(query && ![record.name,record.stock,record.voucher,record.trade.notes].join(" ").toLowerCase().includes(query)) return false;
    return true;
  });
}
function attachmentManagerStats(){
  const rows=attachmentManagerRecords();
  const images=rows.filter(row=>row.type==="image"),pdfs=rows.filter(row=>row.type==="pdf");
  const size=items=>items.reduce((sum,row)=>sum+attachmentDataSize(row.item),0);
  return {rows,images,pdfs,imageBytes:size(images),pdfBytes:size(pdfs),totalBytes:size(rows)};
}
function attachmentManagerSetPage(page){
  attachmentManagerState.page=page;
  renderAttachmentManager();
  const root=$("attachmentManagerContent");
  if(root) root.scrollTop=0;
  try{window.scrollTo({top:0,behavior:"instant"});}catch(e){window.scrollTo(0,0);}
}
function attachmentManagerHeader(title,back="home",subtitle=""){
  const headingText = String(title || "").trim();
  // Attachment Manager is the root page. Every page beneath it (including
  // Images and PDF lists) must show a contextual Back arrow to its parent.
  const isAttachmentRoot = headingText === "Attachment Manager";
  const backButton = isAttachmentRoot
    ? ""
    : `<button class="am-back-btn" type="button" data-am-back="${safeText(back)}" aria-label="Back to previous page">‹</button>`;
  return `<div class="am-page-heading">${backButton}<div><h2>${safeText(title)}</h2>${subtitle?`<p>${safeText(subtitle)}</p>`:""}</div></div>`;
}
function attachmentManagerRecordCard(record,index){
  const image=record.type==="image";
  const data=String(record.item.data||"");
  const thumb=image&&data?`<img src="${safeText(data)}" alt="${safeText(record.name)}" loading="lazy">`:`<div class="am-pdf-card-icon">PDF</div>`;
  const searchText=[record.name,record.stock,record.voucher,record.date].join(" ").toLowerCase();
  return `<button class="am-file-card" type="button" data-am-open-file="1" data-am-trade-id="${safeText(record.tradeId)}" data-am-file-index="${record.attachmentIndex}" data-am-search="${safeText(searchText)}"><span class="am-file-thumb">${thumb}</span><span class="am-file-caption"><strong>${safeText(record.stock||record.name)}</strong><small>${safeText(record.name)}</small><small>${safeText(attachmentDateLabel(record.date))} · ${attachmentFormatBytes(attachmentDataSize(record.item))}</small></span></button>`;
}
function attachmentFilterSummary(){
  const f=attachmentManagerState.filters;
  const parts=[];
  if(f.mode!=="all") parts.push(attachmentModeLabel(f.mode));
  if(f.fileType!=="all") parts.push(f.fileType.toUpperCase());
  if(f.stock) parts.push(f.stock);
  if(f.dateFrom||f.dateTo) parts.push(`${f.dateFrom||"Any"} – ${f.dateTo||"Any"}`);
  return parts.length?parts.join(" · "):"No filters applied";
}
function renderAttachmentManagerHome(){
  const stats=attachmentManagerStats();
  return `${attachmentManagerHeader("Attachment Manager","home","View and manage your trade attachments")}
    <div class="am-hero"><div class="am-hero-icon">▧</div><h3>Attachment Manager</h3><p>Manage all trade attachments in one place.</p></div>
    <div class="am-type-grid">
      <button class="am-type-card" type="button" data-am-page="images"><span class="am-image-icon">▧</span><strong>Images</strong><small>${stats.images.length} files</small></button>
      <button class="am-type-card" type="button" data-am-page="pdfs"><span class="am-pdf-icon">PDF</span><strong>PDF</strong><small>${stats.pdfs.length} files</small></button>
    </div>
    <button class="am-menu-row" type="button" data-am-page="byType"><span class="am-menu-icon">▱</span><span>By Trading Type</span><b>›</b></button>
    <button class="am-menu-row" type="button" data-am-page="storage"><span class="am-menu-icon">▤</span><span>Storage &amp; Cleanup</span><b>›</b></button>`;
}
function renderAttachmentList(type, modeOverride=null){
  const label=type==="pdf"?"PDF":"Images";
  const records=attachmentFilteredRecords(type,modeOverride);
  const count=records.length;
  const back=modeOverride?"modeDetail":"home";
  const summary=attachmentManagerState.filterApplied?`<div class="am-filter-summary"><span>Filtered: ${safeText(attachmentFilterSummary())}</span><button type="button" class="am-edit-filter-btn" data-am-edit-filter="1">✎ Edit Filter</button><button type="button" data-am-clear-filter="1" aria-label="Clear filter">×</button></div>`:"";
  const cards=records.length?records.map(attachmentManagerRecordCard).join(""):`<div class="am-empty">No ${label.toLowerCase()} found.</div>`;
  return `${attachmentManagerHeader(`${label} (${count})`,back)}
    <div class="am-search-row"><input id="amSearchInput" type="search" value="${safeText(attachmentManagerState.search)}" placeholder="Search by Stock, Voucher or file name…"><button type="button" class="am-filter-btn" data-am-page="filter" aria-label="Filter attachments" title="Filter attachments"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3.5 5.5h17L14 13v5.2l-4 2.3V13L3.5 5.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg></button></div>
    ${summary}<div class="am-file-grid">${cards}</div>`;
}
function renderAttachmentFilterPage(){
  const f=attachmentManagerState.filterDraft;
  const opt=(value,label,selected)=>`<option value="${value}" ${selected===value?"selected":""}>${label}</option>`;
  return `${attachmentManagerHeader("Filter Attachments",attachmentManagerState.returnPage)}
    <form id="amFilterForm" class="am-filter-panel">
      <label>Trading Type<select name="mode">${opt("all","All",f.mode)}${opt("intraday","Intraday",f.mode)}${opt("swing","Swing",f.mode)}${opt("longterm","Long Term",f.mode)}</select></label>
      <label>File Type<select name="fileType">${opt("all","All",f.fileType)}${opt("image","Images",f.fileType)}${opt("pdf","PDF",f.fileType)}</select></label>
      <div class="am-filter-dates"><label>From Date<input name="dateFrom" type="date" value="${safeText(f.dateFrom)}"></label><label>To Date<input name="dateTo" type="date" value="${safeText(f.dateTo)}"></label></div>
      <label>Stock / Symbol<input name="stock" type="search" value="${safeText(f.stock)}" placeholder="Enter stock or symbol"></label>
      <div class="am-action-row"><button type="button" class="secondary-btn" data-am-reset-filter="1">Reset</button><button type="submit" class="primary-btn">Apply</button></div>
    </form>`;
}
function renderAttachmentPreview(){
  const record=attachmentManagerRecords().find(row=>row.tradeId===String(attachmentManagerState.selectedTradeId)&&row.attachmentIndex===Number(attachmentManagerState.selectedAttachmentIndex));
  if(!record) return `${attachmentManagerHeader("Attachment Preview",attachmentManagerState.returnPage)}<div class="am-empty">This attachment is no longer available.</div>`;
  const pdf=record.type==="pdf", data=String(record.item.data||"");
  const viewer=pdf?`<div class="am-pdf-viewer" role="region" aria-label="PDF preview">
      <div class="am-pdf-toolbar">
        <button type="button" id="amPdfPreviousBtn" data-am-pdf-page="-1" disabled aria-label="Previous page">‹</button>
        <span id="amPdfPageLabel">— / —</span>
        <button type="button" id="amPdfNextBtn" data-am-pdf-page="1" disabled aria-label="Next page">›</button>
        <span class="am-pdf-toolbar-spacer"></span>
        <button type="button" data-am-pdf-zoom="-1" aria-label="Zoom out">−</button>
        <span id="amPdfZoomLabel">100%</span>
        <button type="button" data-am-pdf-zoom="1" aria-label="Zoom in">+</button>
      </div>
      <div id="amPdfCanvasContainer" class="am-pdf-canvas-container"><canvas id="amPdfCanvas"></canvas></div>
      <p id="amPdfStatus" class="am-pdf-status" aria-live="polite">Loading PDF preview…</p>
    </div>`:`<div class="am-image-viewer"><img src="${safeText(data)}" alt="${safeText(record.name)}"></div>`;
  return `${attachmentManagerHeader(pdf?"PDF Preview":"Attachment Preview",attachmentManagerState.returnPage,record.name)}
    ${viewer}
    <div class="am-detail-card"><strong>${safeText(record.stock||"Trade Attachment")} <span class="am-mode-pill">${safeText(attachmentModeLabel(record.mode))}</span></strong><p>${safeText(record.name)}</p><p>${safeText(attachmentDateLabel(record.date))} · ${attachmentFormatBytes(attachmentDataSize(record.item))}</p><p>Voucher: ${safeText(record.voucher||"—")}</p><p>Trade ID: ${safeText(record.tradeId)}</p><p>Note: ${safeText(record.trade.notes||"—")}</p></div>
    <div class="am-preview-actions"><button type="button" data-am-preview-action="view">View</button><button type="button" data-am-preview-action="download">Download</button><button type="button" data-am-preview-action="share">Share</button><button type="button" class="danger-btn" data-am-preview-action="delete">Delete</button></div>`;
}
function renderAttachmentByType(){
  const stats=attachmentManagerStats();
  const list=[{mode:"intraday",label:"Intraday Trading"},{mode:"swing",label:"Swing Trading"},{mode:"longterm",label:"Long Term Trading"}];
  return `${attachmentManagerHeader("By Trading Type","home")}${list.map(row=>{
    const matches=stats.rows.filter(item=>item.mode===row.mode),images=matches.filter(item=>item.type==="image").length,pdfs=matches.filter(item=>item.type==="pdf").length;
    return `<button class="am-mode-row" type="button" data-am-mode="${row.mode}"><span>${safeText(row.label)}</span><small>Images: ${images} · PDF: ${pdfs}</small><b>›</b></button>`;
  }).join("")}`;
}
function renderAttachmentModeDetail(){
  const mode=attachmentManagerState.sourceMode;
  const rows=attachmentManagerRecords().filter(item=>item.mode===mode);
  const images=rows.filter(item=>item.type==="image"),pdfs=rows.filter(item=>item.type==="pdf");
  const selected=attachmentManagerState.modeDetailType;
  const records=attachmentFilteredRecords(selected,mode);
  const cards=records.length?records.map(attachmentManagerRecordCard).join(""):`<div class="am-empty">No ${selected.toUpperCase()} attachments for this trading type.</div>`;
  return `${attachmentManagerHeader(attachmentModeLabel(mode)+" Trading","byType")}
    <div class="am-type-grid compact"><button type="button" class="am-type-card ${selected==="image"?"active":""}" data-am-mode-file="image"><span class="am-image-icon">▧</span><strong>Images</strong><small>${images.length}</small></button><button type="button" class="am-type-card ${selected==="pdf"?"active":""}" data-am-mode-file="pdf"><span class="am-pdf-icon">PDF</span><strong>PDF</strong><small>${pdfs.length}</small></button></div>
    <div class="am-search-row"><input id="amSearchInput" type="search" value="${safeText(attachmentManagerState.search)}" placeholder="Search by Stock, Voucher or file name…"><button type="button" class="am-filter-btn" data-am-page="filter">☷</button></div>
    <div class="am-file-grid">${cards}</div>`;
}
function renderAttachmentStorage(){
  const stats=attachmentManagerStats();
  const percent=Math.min(100,stats.totalBytes/(500*1024*1024)*100);
  return `${attachmentManagerHeader("Storage & Cleanup","home")}
    <div class="am-storage-card"><h3>Storage Usage</h3><div class="am-storage-row"><span>▧ Images · ${stats.images.length} files</span><strong>${attachmentFormatBytes(stats.imageBytes)}</strong></div><div class="am-storage-row"><span>▣ PDF · ${stats.pdfs.length} files</span><strong>${attachmentFormatBytes(stats.pdfBytes)}</strong></div><div class="am-storage-row total"><span>Total · ${stats.rows.length} files</span><strong>${attachmentFormatBytes(stats.totalBytes)}</strong></div><div class="am-storage-track"><span style="width:${percent.toFixed(2)}%"></span></div><small>Browser storage estimate for attachments only.</small></div>
    <button type="button" class="am-menu-row danger-outline" data-am-page="removeChoice"><span class="am-menu-icon">▤</span><span>Remove All Attachments</span><b>›</b></button>
    <button type="button" class="am-menu-row" data-am-page="compressChoice"><span class="am-menu-icon">⇩</span><span>Compress Attachments</span><b>›</b></button>`;
}
function renderAttachmentRemoveChoice(){
  const stats=attachmentManagerStats();
  return `${attachmentManagerHeader("Remove All Attachments","storage")}<p class="am-support-copy">Choose which attachment files you want to remove. Trade records will remain in your Journal.</p>
    <button class="am-menu-row danger-outline" type="button" data-am-remove-type="image"><span class="am-menu-icon">▧</span><span>Remove Images <small>${stats.images.length} files · ${attachmentFormatBytes(stats.imageBytes)}</small></span><b>›</b></button>
    <button class="am-menu-row danger-outline" type="button" data-am-remove-type="pdf"><span class="am-menu-icon">PDF</span><span>Remove PDF <small>${stats.pdfs.length} files · ${attachmentFormatBytes(stats.pdfBytes)}</small></span><b>›</b></button>
    <button class="am-menu-row danger-outline" type="button" data-am-remove-type="both"><span class="am-menu-icon">▤</span><span>Remove Images &amp; PDF (Both) <small>${stats.rows.length} files · ${attachmentFormatBytes(stats.totalBytes)}</small></span><b>›</b></button>`;
}
function renderAttachmentRemoveConfirm(){
  const stats=attachmentManagerStats();
  const list=attachmentManagerState.cleanupType==="both"?stats.rows:stats.rows.filter(row=>row.type===attachmentManagerState.cleanupType);
  const label=attachmentManagerState.cleanupType==="image"?"all Images":attachmentManagerState.cleanupType==="pdf"?"all PDF files":"all Images and PDF files";
  return `${attachmentManagerHeader("Confirm Removal","removeChoice")}<div class="am-confirm-card"><div class="am-warning-icon">!</div><h3>Remove ${safeText(label)}?</h3><p>${list.length} attachment(s) · ${attachmentFormatBytes(list.reduce((sum,row)=>sum+attachmentDataSize(row.item),0))}</p><p>This removes attachment files only. Your trade records will not be deleted. This action cannot be undone.</p><div class="am-action-row"><button type="button" class="secondary-btn" data-am-page="removeChoice">Cancel</button><button type="button" class="danger-btn" data-am-confirm-remove="1">Remove It</button></div></div>`;
}
function renderAttachmentCompressChoice(){
  const stats=attachmentManagerStats();
  return `${attachmentManagerHeader("Compress Attachments","storage")}<p class="am-support-copy">Choose which files to optimize. Image compression may change file format and can slightly reduce image quality.</p>
    <button class="am-menu-row" type="button" data-am-compress-type="image"><span class="am-menu-icon">▧</span><span>Compress Images <small>${stats.images.length} files · ${attachmentFormatBytes(stats.imageBytes)}</small></span><b>›</b></button>
    <button class="am-menu-row" type="button" data-am-compress-type="pdf"><span class="am-menu-icon">PDF</span><span>Compress PDF <small>${stats.pdfs.length} files · ${attachmentFormatBytes(stats.pdfBytes)}</small></span><b>›</b></button>
    <button class="am-menu-row" type="button" data-am-compress-type="both"><span class="am-menu-icon">▤</span><span>Compress Both <small>${stats.rows.length} files · ${attachmentFormatBytes(stats.totalBytes)}</small></span><b>›</b></button>
    <div class="am-info-note">PDF compression runs locally on your device using Ghostscript. Original PDFs are kept if the compressed copy is not smaller.</div>`;
}
function renderAttachmentCompressConfirm(){
  const stats=attachmentManagerStats();
  const type=attachmentManagerState.compressType;
  const images=type==="both"||type==="image"?stats.images.length:0;
  const pdfs=type==="both"||type==="pdf"?stats.pdfs.length:0;
  return `${attachmentManagerHeader("Confirm Compression","compressChoice")}<div class="am-confirm-card"><h3>Compress ${type==="image"?"Images":type==="pdf"?"PDF":"Images & PDF"}?</h3><p>${images} image(s), ${pdfs} PDF file(s) selected.</p><p>Images and PDFs are updated only when the new copy is smaller. PDF compression uses the balanced quality preset. Your original trade records and other fields are preserved.</p><div class="am-action-row"><button type="button" class="secondary-btn" data-am-page="compressChoice">Cancel</button><button type="button" class="primary-btn" data-am-confirm-compress="1">Compress</button></div></div>`;
}
function renderAttachmentManager(){
  const root=$("attachmentManagerContent");if(!root)return;
  const page=attachmentManagerState.page;
  let markup="";
  switch(page){
    case "home":markup=renderAttachmentManagerHome();break;
    case "images":markup=renderAttachmentList("image");break;
    case "pdfs":markup=renderAttachmentList("pdf");break;
    case "filter":markup=renderAttachmentFilterPage();break;
    case "preview":markup=renderAttachmentPreview();break;
    case "byType":markup=renderAttachmentByType();break;
    case "modeDetail":markup=renderAttachmentModeDetail();break;
    case "storage":markup=renderAttachmentStorage();break;
    case "removeChoice":markup=renderAttachmentRemoveChoice();break;
    case "removeConfirm":markup=renderAttachmentRemoveConfirm();break;
    case "compressChoice":markup=renderAttachmentCompressChoice();break;
    case "compressConfirm":markup=renderAttachmentCompressConfirm();break;
    default:markup=renderAttachmentManagerHome();
  }
  root.innerHTML=markup;
  if(page === "preview" && getSelectedAttachmentRecord()?.type === "pdf"){
    renderAttachmentPdfViewer();
  }else if(attachmentPdfViewer.key){
    clearAttachmentPdfViewer();
  }
}
function openAttachmentFilter(edit=false){
  const state=attachmentManagerState;
  state.returnPage=state.page;
  state.filterDraft=edit?{...state.filters}:{mode:state.sourceMode||"all",fileType:state.fileType||"all",dateFrom:"",dateTo:"",stock:""};
  if(state.page==="images") state.filterDraft.fileType="image";
  if(state.page==="pdfs") state.filterDraft.fileType="pdf";
  if(state.page==="modeDetail"){state.filterDraft.mode=state.sourceMode;state.filterDraft.fileType=state.modeDetailType;}
  attachmentManagerSetPage("filter");
}
async function persistAttachmentTradeUpdates(updates){
  await waitForDatabase();
  const tx=db.transaction("trades","readwrite"),done=transactionComplete(tx),store=tx.objectStore("trades");
  updates.forEach(trade=>store.put(trade));
  await done;
  const map=new Map(updates.map(trade=>[String(trade.id),trade]));
  trades=trades.map(trade=>map.get(String(trade.id))||trade);
}
function getSelectedAttachmentRecord(){
  return attachmentManagerRecords().find(row=>row.tradeId===String(attachmentManagerState.selectedTradeId)&&row.attachmentIndex===Number(attachmentManagerState.selectedAttachmentIndex))||null;
}
async function attachmentManagerDeleteSelected(){
  const record=getSelectedAttachmentRecord();if(!record)throw new Error("Attachment not found.");
  const updated={...record.trade,attachments:[...(record.trade.attachments||[])]};
  updated.attachments.splice(record.attachmentIndex,1);
  await persistAttachmentTradeUpdates([updated]);
  showToast("Attachment deleted. Trade record was kept.");
  attachmentManagerSetPage(record.type==="pdf"?"pdfs":"images");
}
async function attachmentManagerRemoveAll(){
  const type=attachmentManagerState.cleanupType;
  const updates=[];
  trades.forEach(trade=>{
    const list=Array.isArray(trade.attachments)?trade.attachments:[];
    const filtered=list.filter(item=>{
      const name=String(item?.name||""),mime=String(item?.type||"").toLowerCase();
      const isPdf=mime.includes("pdf")||/\.pdf$/i.test(name);
      const isImage=mime.startsWith("image/")||/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(name);
      return type==="both"?(!isImage&&!isPdf):type==="image"?!isImage:!isPdf;
    });
    if(filtered.length!==list.length) updates.push({...trade,attachments:filtered});
  });
  if(!updates.length){showToast("No matching attachments to remove.");attachmentManagerSetPage("storage");return;}
  await persistAttachmentTradeUpdates(updates);
  showToast(`Removed attachment files from ${updates.length} trade record(s).`);
  attachmentManagerSetPage("storage");
}
function attachmentDataUrlToBlob(dataUrl){
  if(typeof dataUrl!=="string"||!dataUrl.startsWith("data:"))return null;
  const [meta,raw]=dataUrl.split(",",2);if(!raw)return null;
  const mime=(meta.match(/^data:([^;]+)/i)||[])[1]||"application/octet-stream";
  const binary=atob(raw),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return new Blob([bytes],{type:mime});
}
function compressImageDataUrl(dataUrl){
  return new Promise((resolve,reject)=>{
    const img=new Image();img.onload=()=>{
      try{
        const max=2400,scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
        const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
        const context=canvas.getContext("2d");if(!context)throw new Error("Image canvas is unavailable.");
        context.drawImage(img,0,0,canvas.width,canvas.height);
        const result=canvas.toDataURL("image/webp",0.82);
        resolve(result&&result.startsWith("data:image/webp")?result:dataUrl);
      }catch(error){reject(error);}
    };img.onerror=()=>reject(new Error("Could not decode an image attachment."));img.src=dataUrl;
  });
}

let attachmentGhostscriptPromise = null;
async function loadAttachmentGhostscript(){
  if(!window.WasmZooGhostscript) throw new Error("Ghostscript runtime is not loaded. Refresh TradeBook and try again.");
  if(!attachmentGhostscriptPromise){
    const baseUrl=new URL("./",document.baseURI).href;
    const runner=window.WasmZooGhostscript.loadHosted({baseUrl,coreJsUrl:"gs-core.js",wasmUrl:"gs-core.wasm"});
    attachmentGhostscriptPromise=runner.load().then(()=>runner).catch(error=>{attachmentGhostscriptPromise=null;runner.dispose();throw error;});
  }
  return attachmentGhostscriptPromise;
}
function attachmentBytesToDataUrl(bytes,mime="application/pdf"){
  let binary="";
  for(let offset=0;offset<bytes.length;offset+=0x8000) binary+=String.fromCharCode(...bytes.subarray(offset,offset+0x8000));
  return `data:${mime};base64,${btoa(binary)}`;
}
async function compressAttachmentPdf(blob,runner){
  const inputBytes=new Uint8Array(await blob.arrayBuffer());
  const result=await runner.exec([
    "-dSAFER","-dBATCH","-dNOPAUSE","-dNOPROMPT",
    "-sDEVICE=pdfwrite","-dCompatibilityLevel=1.7",
    "-dPDFSETTINGS=/ebook","-dDetectDuplicateImages=true",
    "-dCompressFonts=true","-dSubsetFonts=true",
    "-sOutputFile=/tradebook-output.pdf","/tradebook-input.pdf"
  ],{
    files:[{name:"/tradebook-input.pdf",data:inputBytes}],
    outputs:["/tradebook-output.pdf"],timeoutMs:120000
  });
  const output=result.files.find(file=>file.name==="/tradebook-output.pdf");
  if(!output?.data?.length) throw new Error("Ghostscript did not create a PDF output.");
  return new Blob([output.data],{type:"application/pdf"});
}

async function attachmentManagerCompress(){
  const type=attachmentManagerState.compressType;
  const rows=attachmentManagerRecords();
  const imageRows=type==="pdf"?[]:rows.filter(row=>row.type==="image");
  const pdfRows=type==="image"?[]:rows.filter(row=>row.type==="pdf");
  let saved=0,imageChanged=0,pdfChanged=0,pdfSkipped=0;
  const byTrade=new Map();
  const getTradeCopy=row=>{
    const key=row.tradeId;
    if(!byTrade.has(key))byTrade.set(key,{trade:{...row.trade,attachments:[...(row.trade.attachments||[])]},changed:false});
    return byTrade.get(key);
  };
  for(const row of imageRows){
    const data=String(row.item.data||"");if(!data.startsWith("data:image/"))continue;
    const oldBlob=attachmentDataUrlToBlob(data);if(!oldBlob)continue;
    try{
      const compressed=await compressImageDataUrl(data);if(compressed===data)continue;
      const newBlob=attachmentDataUrlToBlob(compressed);if(!newBlob||newBlob.size>=oldBlob.size)continue;
      const list=getTradeCopy(row),previous=list.trade.attachments[row.attachmentIndex];
      const oldName=String(previous.name||"Image").replace(/\.[^.]+$/,"");
      list.trade.attachments[row.attachmentIndex]={...previous,name:oldName+".webp",type:"image/webp",data:compressed,size:newBlob.size,compressedAt:new Date().toISOString()};
      list.changed=true;saved+=(oldBlob.size-newBlob.size);imageChanged++;
    }catch(error){console.warn("Image compression skipped:",row.name,error);}
  }
  let runner=null;
  if(pdfRows.length){
    try{
      runner=await loadAttachmentGhostscript();
      for(const row of pdfRows){
        const data=String(row.item.data||"");
        const oldBlob=attachmentDataUrlToBlob(data);
        if(!oldBlob){pdfSkipped++;continue;}
        if(oldBlob.size>40*1024*1024){pdfSkipped++;console.warn("PDF skipped: exceeds 40 MB safety limit.",row.name);continue;}
        try{
          const compressed=await compressAttachmentPdf(oldBlob,runner);
          if(compressed.size>=oldBlob.size){pdfSkipped++;continue;}
          const list=getTradeCopy(row),previous=list.trade.attachments[row.attachmentIndex];
          list.trade.attachments[row.attachmentIndex]={...previous,data:attachmentBytesToDataUrl(new Uint8Array(await compressed.arrayBuffer())),type:"application/pdf",size:compressed.size,compressedAt:new Date().toISOString()};
          list.changed=true;saved+=(oldBlob.size-compressed.size);pdfChanged++;
        }catch(error){pdfSkipped++;console.warn("PDF compression skipped:",row.name,error);}
      }
    }catch(error){
      pdfSkipped+=pdfRows.length;
      console.error("Ghostscript initialization failed:",error);
    }finally{
      if(runner){runner.dispose();attachmentGhostscriptPromise=null;}
    }
  }
  const updates=Array.from(byTrade.values()).filter(row=>row.changed).map(row=>row.trade);
  if(updates.length) await persistAttachmentTradeUpdates(updates);
  const messages=[`${imageChanged} image(s) optimized; ${pdfChanged} PDF(s) compressed; saved ${attachmentFormatBytes(saved)}.`];
  if(pdfSkipped)messages.push(`${pdfSkipped} PDF(s) were left unchanged (no smaller output, unsupported file, or processing limit).`);
  if(!imageChanged&&!pdfChanged)messages.push("No files were reduced in size.");
  showToast(messages.join(" "));
  attachmentManagerSetPage("storage");
}
async function attachmentManagerShare(record){
  const blob=attachmentDataUrlToBlob(record.item.data);
  if(!blob){downloadAttachment(record.item);return;}
  const file=new File([blob],record.name,{type:blob.type||record.item.type||"application/octet-stream"});
  try{
    if(navigator.share&&(!navigator.canShare||navigator.canShare({files:[file]})))await navigator.share({files:[file],title:record.name});
    else{downloadAttachment(record.item);showToast("File downloaded. Use your device Share menu to share it.");}
  }catch(error){if(error?.name!=="AbortError")showToast(error.message||"Could not share this attachment.");}
}
function setupAttachmentManagerEvents(){
  if(window.__tradeBookAttachmentManagerBound)return;
  window.__tradeBookAttachmentManagerBound=true;
  const root=$("attachmentManagerContent");if(!root)return;
  root.addEventListener("click",async event=>{
    const button=event.target.closest("button");if(!button)return;
    try{
      if(button.dataset.amPdfPage){
        const direction=Number(button.dataset.amPdfPage)||0;
        const total=attachmentPdfViewer.document?.numPages||1;
        attachmentPdfViewer.page=Math.max(1,Math.min(total,attachmentPdfViewer.page+direction));
        renderAttachmentManager();return;
      }
      if(button.dataset.amPdfZoom){
        const direction=Number(button.dataset.amPdfZoom)||0;
        attachmentPdfViewer.zoom=Math.max(0.5,Math.min(2.5,Math.round((attachmentPdfViewer.zoom+direction*0.25)*100)/100));
        renderAttachmentManager();return;
      }
      if(button.dataset.amPage){
        const page=button.dataset.amPage;
        if(page==="filter") openAttachmentFilter(false);
        else {
          if(page==="images" || page==="pdfs" || page==="byType"){
            attachmentManagerState.sourceMode="all";
            attachmentManagerState.search="";
            attachmentManagerState.filterApplied=false;
            attachmentManagerState.filters={mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""};
          }
          attachmentManagerSetPage(page);
        }
        return;
      }
      if(button.dataset.amBack){
        if(button.dataset.amBack==="appHome"){clearAttachmentPdfViewer();showTradeBookHome();}
        else attachmentManagerSetPage(button.dataset.amBack);
        return;
      }
      if(button.hasAttribute("data-am-edit-filter")){openAttachmentFilter(true);return;}
      if(button.hasAttribute("data-am-clear-filter")){attachmentManagerState.filterApplied=false;attachmentManagerState.filters={mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""};attachmentManagerState.search="";attachmentManagerSetPage(attachmentManagerState.fileType==="pdf"?"pdfs":"images");return;}
      if(button.dataset.amMode){attachmentManagerState.sourceMode=button.dataset.amMode;attachmentManagerState.modeDetailType="image";attachmentManagerState.search="";attachmentManagerSetPage("modeDetail");return;}
      if(button.dataset.amModeFile){attachmentManagerState.modeDetailType=button.dataset.amModeFile;attachmentManagerSetPage("modeDetail");return;}
      if(button.hasAttribute("data-am-reset-filter")){attachmentManagerState.filterDraft={mode:"all",fileType:"all",dateFrom:"",dateTo:"",stock:""};renderAttachmentManager();return;}
      if(button.hasAttribute("data-am-open-file")){
        attachmentManagerState.selectedTradeId=button.dataset.amTradeId;attachmentManagerState.selectedAttachmentIndex=Number(button.dataset.amFileIndex);attachmentManagerState.returnPage=attachmentManagerState.page;attachmentManagerSetPage("preview");return;
      }
      if(button.dataset.amPreviewAction){
        const record=getSelectedAttachmentRecord();if(!record)return;
        if(button.dataset.amPreviewAction==="download")downloadAttachment(record.item);
        else if(button.dataset.amPreviewAction==="share")await attachmentManagerShare(record);
        else if(button.dataset.amPreviewAction==="view"){
          if(record.type==="image")openImageFullScreen(record.item);
          else {const url=URL.createObjectURL(attachmentDataUrlToBlob(record.item.data));window.open(url,"_blank","noopener");setTimeout(()=>URL.revokeObjectURL(url),60000);}
        }else if(button.dataset.amPreviewAction==="delete"){
          if(window.confirm(`Delete ${record.name}? The trade itself will remain in your Journal.`))await attachmentManagerDeleteSelected();
        }
        return;
      }
      if(button.dataset.amRemoveType){attachmentManagerState.cleanupType=button.dataset.amRemoveType;attachmentManagerSetPage("removeConfirm");return;}
      if(button.hasAttribute("data-am-confirm-remove")){
        button.disabled=true;await attachmentManagerRemoveAll();return;
      }
      if(button.dataset.amCompressType){attachmentManagerState.compressType=button.dataset.amCompressType;attachmentManagerSetPage("compressConfirm");return;}
      if(button.hasAttribute("data-am-confirm-compress")){
        button.disabled=true;await attachmentManagerCompress();return;
      }
    }catch(error){console.error("Attachment Manager action failed:",error);showToast(error.message||"Attachment action failed.");}
  });
  root.addEventListener("submit",event=>{
    if(event.target.id!=="amFilterForm")return;
    event.preventDefault();
    const form=new FormData(event.target);
    const from=String(form.get("dateFrom")||""),to=String(form.get("dateTo")||"");
    if(from&&to&&from>to){showToast("From Date cannot be after To Date.");return;}
    attachmentManagerState.filters={mode:String(form.get("mode")||"all"),fileType:String(form.get("fileType")||"all"),dateFrom:from,dateTo:to,stock:String(form.get("stock")||"").trim()};
    attachmentManagerState.filterApplied=true;
    attachmentManagerState.search="";
    const type=attachmentManagerState.filters.fileType;
    const returnPage=attachmentManagerState.returnPage;
    if(returnPage==="modeDetail"){
      if(attachmentManagerState.filters.mode!=="all")attachmentManagerState.sourceMode=attachmentManagerState.filters.mode;
      if(type==="image"||type==="pdf")attachmentManagerState.modeDetailType=type;
      attachmentManagerSetPage("modeDetail");
    }else{
      attachmentManagerState.fileType=type==="all"?(returnPage==="pdfs"?"pdf":"image"):type;
      attachmentManagerSetPage(attachmentManagerState.fileType==="pdf"?"pdfs":"images");
    }
  });
  root.addEventListener("input",event=>{
    if(event.target.id!=="amSearchInput")return;
    attachmentManagerState.search=event.target.value;
    const query=attachmentManagerState.search.trim().toLowerCase();
    root.querySelectorAll(".am-file-card").forEach(card=>{card.classList.toggle("hidden",Boolean(query)&&!String(card.dataset.amSearch||"").includes(query));});
  });
}

window.renderAttachmentManager = renderAttachmentManager;
