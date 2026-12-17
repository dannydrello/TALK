/* TALK homepage interactions. */
(function () {
  "use strict";

  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /* ── Mobile menu (same behaviour as the previous homepage) ─ */
  var menuBtn = document.getElementById("menuBtn");
  var mobileMenu = document.getElementById("mobileMenu");

  if (menuBtn && mobileMenu) {
    var setOpen = function (open) {
      menuBtn.classList.toggle("active", open);
      mobileMenu.classList.toggle("open", open);
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    };

    menuBtn.addEventListener("click", function () {
      setOpen(!mobileMenu.classList.contains("open"));
    });
    mobileMenu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () { setOpen(false); });
    });
    document.addEventListener("click", function (e) {
      if (!e.target.closest(".menu-btn") && !e.target.closest(".mobile-menu")) setOpen(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && mobileMenu.classList.contains("open")) { setOpen(false); menuBtn.focus(); }
    });
  }

  /* ── Hero phone: People / Profile switcher ─────────────── */
  var stage = document.getElementById("phoneStage");
  if (stage) {
    var imgs = stage.querySelectorAll(".phone__img");
    var tabs = stage.querySelectorAll(".phone-tab");
    var order = ["people", "profile"];
    var current = 0;
    var timer = null;
    var hovering = false;

    var show = function (i) {
      current = i;
      var name = order[i];
      imgs.forEach(function (img) {
        var on = img.dataset.screen === name;
        img.classList.toggle("is-active", on);
        if (on) img.removeAttribute("aria-hidden"); else img.setAttribute("aria-hidden", "true");
      });
      tabs.forEach(function (tab) {
        var on = tab.dataset.target === name;
        tab.classList.toggle("is-active", on);
        tab.setAttribute("aria-pressed", String(on));
      });
    };

    var stop = function () { if (timer) { clearInterval(timer); timer = null; } };
    var start = function () {
      stop();
      if (reduceMotion.matches || hovering || document.hidden) return;
      timer = setInterval(function () { show((current + 1) % order.length); }, 4000);
    };

    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        show(order.indexOf(tab.dataset.target));
        start();
      });
    });

    if (window.matchMedia("(hover: hover)").matches) {
      stage.addEventListener("mouseenter", function () { hovering = true; stop(); });
      stage.addEventListener("mouseleave", function () { hovering = false; start(); });
    }
    document.addEventListener("visibilitychange", start);
    reduceMotion.addEventListener("change", start);
    start();
  }

  /* ── Campus photo reel: slow auto-scroll, swipeable ────── */
  var reel = document.getElementById("campusReel");
  if (reel) {
    var track = reel.querySelector(".reel__track");
    var items = track.children;
    var half = items.length / 2;          // second half is a copy, for a seamless loop
    var pos = 0;
    var last = 0;
    var paused = false;
    var userHold = null;
    var visible = false;
    var SPEED = 28;                        // px per second

    // distance from the first item to its copy; measured once, then on resize
    var width = 0;
    var measure = function () { width = items[half].offsetLeft - items[0].offsetLeft; };
    var loopWidth = function () { return width; };
    if ("ResizeObserver" in window) new ResizeObserver(measure).observe(track);
    window.addEventListener("resize", measure, { passive: true });

    // the loop only runs while the reel is on screen and not paused
    var frame = 0;
    var shouldRun = function () { return visible && !paused && !reduceMotion.matches && !document.hidden; };
    var tick = function (t) {
      frame = 0;
      if (!shouldRun()) return;
      if (!last) last = t;
      var dt = Math.min(64, t - last);
      last = t;
      pos += SPEED * dt / 1000;
      if (width > 0 && pos >= width) pos -= width;
      reel.scrollLeft = pos;
      frame = requestAnimationFrame(tick);
    };
    var run = function () {
      if (frame || !shouldRun()) return;
      if (!width) measure();
      last = 0;
      frame = requestAnimationFrame(tick);
    };

    var hold = function () {
      paused = true;
      clearTimeout(userHold);
    };
    var release = function (delay) {
      clearTimeout(userHold);
      userHold = setTimeout(function () {
        pos = reel.scrollLeft;
        var w = loopWidth();
        if (w > 0 && pos >= w) { pos -= w; reel.scrollLeft = pos; }
        paused = false;
        run();
      }, delay);
    };

    reel.addEventListener("mouseenter", hold);
    reel.addEventListener("mouseleave", function () { release(0); });
    reel.addEventListener("touchstart", hold, { passive: true });
    reel.addEventListener("touchend", function () { release(2500); }, { passive: true });
    reel.addEventListener("wheel", function () { hold(); release(2500); }, { passive: true });
    reel.addEventListener("focusin", hold);
    reel.addEventListener("focusout", function () { release(0); });

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        run();
      }).observe(reel);
    } else {
      visible = true;
      run();
    }
    document.addEventListener("visibilitychange", run);
    reduceMotion.addEventListener("change", run);
  }

  /* ── FAQ accordion (one open at a time) ────────────────── */
  var faqButtons = document.querySelectorAll(".faq-q");
  faqButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var item = btn.closest(".faq-item");
      var willOpen = btn.getAttribute("aria-expanded") !== "true";
      faqButtons.forEach(function (other) {
        other.setAttribute("aria-expanded", "false");
        other.closest(".faq-item").classList.remove("is-open");
      });
      if (willOpen) {
        btn.setAttribute("aria-expanded", "true");
        item.classList.add("is-open");
      }
    });
  });

  /* ── Reveal on scroll ──────────────────────────────────── */
  var revealEls = document.querySelectorAll("[data-reveal]");
  revealEls.forEach(function (el) {
    var siblings = Array.prototype.filter.call(el.parentElement.children, function (c) { return c.hasAttribute("data-reveal"); });
    var idx = siblings.indexOf(el);
    if (siblings.length > 1 && idx > 0) el.style.setProperty("--delay", (idx % 3) * 80 + "ms");
  });

  if (!("IntersectionObserver" in window) || reduceMotion.matches) {
    revealEls.forEach(function (el) { el.classList.add("is-in"); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* ── Background sound: off by default, never autoplays ─── */
  var audio = document.getElementById("backgroundAudio");
  var soundBtn = document.getElementById("soundToggle");
  var status = document.getElementById("soundStatus");
  if (audio && soundBtn) {
    var KEY = "talk-sound";
    var read = function () { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
    var save = function (v) { try { localStorage.setItem(KEY, v); } catch (e) { /* private mode */ } };
    var say = function (msg) { if (status) status.textContent = msg; };

    audio.volume = 0.35;
    soundBtn.hidden = false;

    var render = function () {
      var on = !audio.paused;
      soundBtn.setAttribute("aria-pressed", String(on));
      soundBtn.title = on ? "Turn sound off" : "Turn sound on";
    };

    var play = function () {
      var p = audio.play();
      if (p && p.then) {
        p.then(function () { say("Background sound on."); })
         .catch(function () { say("Background audio could not be played."); render(); });
      }
    };

    soundBtn.addEventListener("click", function () {
      if (audio.paused) { save("on"); play(); }
      else { save("off"); audio.pause(); say("Background sound off."); }
    });
    ["play", "pause", "error"].forEach(function (ev) { audio.addEventListener(ev, render); });
    render();

    // If sound was turned on during an earlier visit, start it again only once
    // the visitor interacts with the page. Nothing plays on load.
    if (read() === "on") {
      var cleanup = function () {
        document.removeEventListener("pointerdown", resume, true);
        document.removeEventListener("keydown", resume, true);
      };
      var resume = function (e) {
        cleanup();
        if (!soundBtn.contains(e.target)) play();
      };
      document.addEventListener("pointerdown", resume, true);
      document.addEventListener("keydown", resume, true);
    }
  }
})();
