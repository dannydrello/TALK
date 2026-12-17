/* TALK: shared script, loaded on every page. */
(function () {
  /* ── APP STORE LINKS ────────────────────────────────────────────
     The one place to change the app store URLs. Every footer store button
     and every "Download" / "Join TALK" button uses these.
     ─────────────────────────────────────────────────────────────── */
  var STORE_LINKS = {
    ios: "https://apps.apple.com/ng/app/talk-wide/id6820069884",
    android: "https://play.google.com/store/apps/details?id=com.talk_wide.talk"
  };
  window.TALK_STORE_LINKS = STORE_LINKS;

  var ua = navigator.userAgent || "";
  // iPhone, iPod, iPad (iPadOS reports itself as a Mac with touch) and Macs.
  var isApple = /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(ua);

  function apply() {
    var links = document.querySelectorAll("a[data-store], a[href*='play.google.com/store/apps/details?id=com.talk_wide.talk'], a[href*='apps.apple.com/']");
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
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
