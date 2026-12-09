/*
 * TradeBook Web Push configuration.
 * The VAPID value is a PUBLIC key (not a private key).
 * Replace the placeholder with the Web Push certificate public key from
 * Firebase Console > Project Settings > Cloud Messaging > Web Push certificates.
 */
window.TRADEBOOK_FCM_CONFIG = {
  vapidPublicKey: "BDpSLn6qgzw4qjQOH_LN7ORn92htJrPlBefcBkBQX6cn8PVeW2MkJumh5YN2_UTBPYfMmA7RWIVXErCcXomtB7U",
  apiBaseUrl: "https://tradebook-notification-worker.tradebook2009.workers.dev"
};
