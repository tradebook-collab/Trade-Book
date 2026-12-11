TradeBook Android APK Build
===========================

This folder builds the existing TradeBook website into an Android app with Capacitor.
The website source files and Cloudflare Worker files on main are not modified by this build.

Build output: installable Debug APK, application ID com.tradebook.app.

Important limitations and data safety:
1. Chrome's TradeBook IndexedDB and the Android app WebView IndexedDB are separate stores. Existing trades do not automatically move into the APK. Back up the website first, then sign in to the APK and use the app's Restore/Import flow. Do not delete the old backup until the restored records are verified.
2. The APK is debug-signed. A production/Play Store release needs a persistent user-owned signing keystore. Debug builds from different runners may not be upgrade-compatible.
3. Capacitor uses the hostname tradebook-collab.github.io so the existing OTP/Drive/notification Workers see the same allowed web origin. Android WebView storage is still separate from Chrome storage.
4. Google Drive OAuth opens in an Android Custom Tab. The Worker callback, reconnect and restore flow must be tested on a real device.
5. Android file selection should use the WebView file chooser. Blob exports up to 20 MB are sent to Android's share sheet so the user can save/share them. Larger exports should be done in Chrome.
6. Firebase Web Push/FCM is not guaranteed in Android WebView. Native FCM requires registering the Android app in Firebase, adding google-services.json and completing native push setup. This build does not claim to enable native push.
7. A successful APK compile does not prove every feature works on a phone. Device testing is still required for login/OTP, Drive, attachments, exports, notifications, backup/restore and account isolation.

The main website branch is left unchanged. Review the Android branch before merging anything into main.
