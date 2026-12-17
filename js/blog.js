/* TALK blog list (/blog/): newest first, featured latest post, "Load more" after 9. */
(function () {
  "use strict";

  var cfg = window.TALK_SUPABASE || {};
  var featuredEl = document.getElementById("featured");
  var grid = document.getElementById("postGrid");
  var note = document.getElementById("listNote");
  var moreBtn = document.getElementById("loadMore");
  if (!featuredEl || !grid) return;

  var PAGE = 9;
  var FIELDS = "slug,title,excerpt,cover_image_url,cover_alt,author,published_at,reading_minutes";
  var loaded = 0;

  function api(offset, limit) {
    var url = cfg.SUPABASE_URL + "/rest/v1/posts?select=" + FIELDS +
      "&status=eq.published&order=published_at.desc&offset=" + offset + "&limit=" + limit;
    return fetch(url, { headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY } })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
    } catch (e) { return ""; }
  }

  function meta(p) {
    var m = el("p", "meta");
    var t = el("time", null, fmtDate(p.published_at));
    t.dateTime = p.published_at;
    m.appendChild(t);
    m.appendChild(el("span", "meta__dot"));
    m.appendChild(el("span", null, (p.reading_minutes || 1) + " min read"));
    return m;
  }

  function cover(p, sizes, eager) {
    var c = el("div", "cover");
    if (p.cover_image_url) {
      var img = document.createElement("img");
      img.src = p.cover_image_url;
      img.alt = p.cover_alt || "";
      img.decoding = "async";
      if (!eager) img.loading = "lazy";
      img.sizes = sizes;
      c.appendChild(img);
    } else {
      c.classList.add("cover--empty");
    }
    return c;
  }

  function href(p) { return "/blog/" + encodeURIComponent(p.slug); }

  function featuredCard(p) {
    var a = el("a", "card card-link featured");
    a.href = href(p);
    a.appendChild(cover(p, "(min-width: 900px) 640px, 100vw", true));
    var b = el("div", "featured__body");
    b.appendChild(el("span", "featured__tag", "Latest"));
    b.appendChild(meta(p));
    b.appendChild(el("h2", null, p.title));
    if (p.excerpt) b.appendChild(el("p", "excerpt", p.excerpt));
    var r = el("span", "read-link", "Read the post ");
    r.appendChild(el("span", null, "→"));
    b.appendChild(r);
    a.appendChild(b);
    return a;
  }

  function card(p) {
    var a = el("a", "card card-link post-card");
    a.href = href(p);
    a.appendChild(cover(p, "(min-width: 1000px) 400px, (min-width: 640px) 50vw, 100vw"));
    var b = el("div", "post-card__body");
    b.appendChild(meta(p));
    b.appendChild(el("h3", null, p.title));
    if (p.excerpt) b.appendChild(el("p", "excerpt", p.excerpt));
    a.appendChild(b);
    return a;
  }

  function showNote(msg) { note.textContent = msg; note.hidden = false; }

  // first load: 1 featured + 9 cards (+1 to know if there are more)
  api(0, PAGE + 2).then(function (posts) {
    featuredEl.innerHTML = "";
    grid.innerHTML = "";
    if (!posts.length) { showNote("No posts yet. Check back soon."); return; }
    featuredEl.appendChild(featuredCard(posts[0]));
    var rest = posts.slice(1, PAGE + 1);
    rest.forEach(function (p) { grid.appendChild(card(p)); });
    loaded = 1 + rest.length;
    moreBtn.hidden = posts.length <= PAGE + 1;
  }).catch(function () {
    featuredEl.innerHTML = "";
    grid.innerHTML = "";
    showNote("We couldn't load the blog right now. Please try again in a moment.");
  });

  moreBtn.addEventListener("click", function () {
    moreBtn.disabled = true;
    moreBtn.textContent = "Loading…";
    api(loaded, PAGE + 1).then(function (posts) {
      posts.slice(0, PAGE).forEach(function (p) { grid.appendChild(card(p)); });
      loaded += Math.min(posts.length, PAGE);
      moreBtn.hidden = posts.length <= PAGE;
    }).catch(function () {
      showNote("Couldn't load more posts. Please try again.");
    }).then(function () {
      moreBtn.disabled = false;
      moreBtn.textContent = "Load more";
    });
  });
})();
