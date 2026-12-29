/* TALK: shared script, loaded on every page. */
(function () {
  /* ── APP STORE LINKS ────────────────────────────────────────────
     The ONE place to change the app store URLs. The website's store
     buttons and the smart download link /get (get/index.php reads
     these lines too) all use them. Keep each value in "double quotes".
     ─────────────────────────────────────────────────────────────── */
  var APP_STORE_URL = "https://apps.apple.com/ng/app/talk-wide/id6820069884";
  var PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.talk_wide.talk";
  // Optional: your App Store Connect "provider token" (App Analytics →
  // Campaigns → Generate a campaign link, the pt= number). Without it the
  // App Store ignores the campaign (?ref=) name.
  var APP_STORE_PROVIDER_TOKEN = "129563149";

  var STORE_LINKS = { ios: APP_STORE_URL, android: PLAY_STORE_URL };
  window.TALK_STORE_LINKS = STORE_LINKS;

  var ua = navigator.userAgent || "";
  // iPhone, iPod, iPad (iPadOS reports itself as a Mac with touch) and Macs.
  var isApple = /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(ua);

  function apply() {
    var links = document.querySelectorAll("a[data-store], a[href*='play.google.com/store/apps/details?id=com.talk_wide.talk'], a[href*='apps.apple.com/']");
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      if (a.hasAttribute("data-keep-href")) continue; // e.g. /get badges that carry campaign tags
      var which = a.getAttribute("data-store");
      if (which === "ios" || which === "android") {
        a.href = STORE_LINKS[which];
      } else {
        // Generic download button: send people to the right store for their device.
        a.href = isApple ? STORE_LINKS.ios : STORE_LINKS.android;
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply);
  } else {
    apply();
  }
})();
