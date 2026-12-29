/* TALK blog admin (/admin/). Uses Supabase Auth: only users listed in the
   "admins" table get past the login screen, and the database rules in
   supabase/setup.sql enforce the same thing on the server. */
(function () {
  "use strict";

  var cfg = window.TALK_SUPABASE || {};
  var sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });
  var SITE = (cfg.SITE_URL || "https://web.talk-wide.com").replace(/\/+$/, "");
  var BUCKET = "blog-images";
  var MAX_BYTES = 5 * 1024 * 1024;
  var TYPES = ["image/jpeg", "image/png", "image/webp"];

  var $ = function (id) { return document.getElementById(id); };
  var me = { email: "" };

  /* ── Small helpers ─────────────────────────────────────── */
  var toastTimer;
  function toast(msg, isError) {
    var t = $("toast");
    t.textContent = msg;
    t.classList.toggle("is-error", !!isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, isError ? 7000 : 4000);
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(label, cls, onClick) {
    var b = el("button", "btn btn--sm " + (cls || "btn--ghost"), label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }
  function fmtDate(iso) {
    if (!iso) return "–";
    return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
  }
  function errMsg(e) { return (e && (e.message || e.error_description || e.error)) || String(e); }
  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label || "Working…"; btn.disabled = true; }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
  }
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function saveCsv(filename, lines) {
    var blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ── Login ─────────────────────────────────────────────── */
  function showLogin(msg) {
    $("appView").hidden = true;
    $("loginView").hidden = false;
    var e = $("loginError");
    e.textContent = msg || "";
    e.hidden = !msg;
  }

  async function enter() {
    var res = await sb.auth.getUser();
    if (res.error || !res.data.user) return showLogin();
    var check = await sb.rpc("is_admin");
    if (check.error || check.data !== true) {
      await sb.auth.signOut();
      return showLogin("This account isn't a TALK blog admin.");
    }
    me.email = res.data.user.email || "";
    $("meEmail").textContent = me.email;
    $("loginView").hidden = true;
    $("appView").hidden = false;
    showTab("Posts");
  }

  $("loginForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    var email = $("loginEmail").value.trim();
    var password = $("loginPassword").value;
    if (!email || !password) return showLogin("Enter your email and password.");
    var btn = $("loginBtn");
    busy(btn, true, "Signing in…");
    var res = await sb.auth.signInWithPassword({ email: email, password: password });
    busy(btn, false);
    if (res.error) {
      var m = /invalid login/i.test(res.error.message) ? "Wrong email or password. Please try again." : res.error.message;
      return showLogin(m);
    }
    $("loginPassword").value = "";
    enter();
  });

  $("signOut").addEventListener("click", async function () {
    await sb.auth.signOut();
    showLogin();
  });

  /* ── Tabs ──────────────────────────────────────────────── */
  var loaders = { Posts: loadPosts, Emails: loadEmails, Subscribers: loadSubscribers, Downloads: loadDownloads, Links: loadLinks };
  function showTab(name) {
    ["Posts", "Emails", "Subscribers", "Downloads", "Links"].forEach(function (t) {
      var on = t === name;
      $("tab" + t).hidden = !on;
      var b = $("tabBtn" + t);
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
    });
    if (name === "Posts") showList();
    loaders[name]();
  }
  document.querySelectorAll(".tab").forEach(function (b) {
    b.addEventListener("click", function () { showTab(b.dataset.tab); });
  });

  /* ════════════════════════════════════════════════════════
     POSTS
     ════════════════════════════════════════════════════════ */
  function showList() { $("postsList").hidden = false; $("editorView").hidden = true; }

  async function loadPosts() {
    var body = $("postsBody");
    var res = await sb.from("posts")
      .select("id, slug, title, status, published_at, updated_at, emailed_at")
      .order("updated_at", { ascending: false });
    body.innerHTML = "";
    if (res.error) { body.appendChild(rowMsg(4, "Couldn't load posts: " + errMsg(res.error))); return; }
    if (!res.data.length) { body.appendChild(rowMsg(4, "No posts yet. Click “New post” to write the first one.")); return; }

    res.data.forEach(function (p) {
      var tr = el("tr");
      var td1 = el("td");
      td1.appendChild(el("div", "post-title", p.title));
      td1.appendChild(el("div", "post-slug", "/blog/" + p.slug));
      tr.appendChild(td1);
      var td2 = el("td");
      td2.appendChild(el("span", "badge badge--" + p.status, p.status === "published" ? "Published" : "Draft"));
      if (p.emailed_at) td2.appendChild(el("div", "post-slug", "Emailed"));
      tr.appendChild(td2);
      tr.appendChild(el("td", null, p.status === "published" ? fmtDate(p.published_at) : "Edited " + fmtDate(p.updated_at)));
      var td4 = el("td", "right");
      if (p.status === "published") {
        var view = el("a", "btn btn--sm btn--ghost", "View");
        view.href = "/blog/" + p.slug;
        view.target = "_blank";
        view.rel = "noopener";
        td4.appendChild(view);
      }
      td4.appendChild(button("Edit", "btn--ghost", function () { openEditor(p.id); }));
      if (p.status === "published") td4.appendChild(button("Unpublish", "btn--ghost", function (e) { unpublish(p, e.currentTarget); }));
      td4.appendChild(button("Delete", "btn--danger", function (e) { removePost(p, e.currentTarget); }));
      tr.appendChild(td4);
      body.appendChild(tr);
    });
  }
  function rowMsg(cols, msg) {
    var tr = el("tr");
    var td = el("td", "muted", msg);
    td.colSpan = cols;
    tr.appendChild(td);
    return tr;
  }

  async function unpublish(p, btn) {
    if (!confirm("Unpublish “" + p.title + "”? It will disappear from the blog until you publish it again.")) return;
    busy(btn, true, "…");
    var res = await sb.from("posts").update({ status: "draft" }).eq("id", p.id);
    busy(btn, false);
    if (res.error) return toast("Couldn't unpublish: " + errMsg(res.error), true);
    toast("Unpublished.");
    loadPosts();
  }

  async function removePost(p, btn) {
    if (!confirm("Delete “" + p.title + "” for good?\n\nThis can't be undone.")) return;
    busy(btn, true, "…");
    var res = await sb.from("posts").delete().eq("id", p.id);
    busy(btn, false);
    if (res.error) return toast("Couldn't delete: " + errMsg(res.error), true);
    toast("Post deleted.");
    loadPosts();
  }

  /* ── Editor ────────────────────────────────────────────── */
  var quill = new window.Quill("#fBody", {
    theme: "snow",
    placeholder: "Write your post…",
    modules: {
      toolbar: {
        container: [
          [{ header: [2, 3, false] }],
          ["bold", "italic"],
          ["link", "blockquote"],
          [{ list: "bullet" }, { list: "ordered" }],
          ["image"],
          ["clean"]
        ],
        handlers: { image: pickInlineImage }
      }
    }
  });

  var PURIFY = {
    ALLOWED_TAGS: ["p", "br", "h2", "h3", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "blockquote", "img", "hr", "code", "pre"],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "target", "rel"],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|\/|#)/i
  };
  window.DOMPurify.addHook("afterSanitizeAttributes", function (node) {
    if (node.tagName === "A" && node.getAttribute("href")) {
      var href = node.getAttribute("href");
      if (/^https?:/i.test(href) && href.indexOf(SITE) !== 0) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      } else {
        node.removeAttribute("target");
        node.removeAttribute("rel");
      }
    }
    if (node.tagName === "IMG" && !/^https:\/\//i.test(node.getAttribute("src") || "")) node.remove();
  });
  function clean(html) { return window.DOMPurify.sanitize(html || "", PURIFY); }

  var state = { id: null, status: "draft", cover: null, slugTouched: false };

  function slugify(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
      .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");
  }
  function updateSlugPreview() { $("slugPreview").textContent = $("fSlug").value || "…"; }

  $("fTitle").addEventListener("input", function () {
    if (!state.slugTouched) { $("fSlug").value = slugify($("fTitle").value); updateSlugPreview(); }
  });
  $("fSlug").addEventListener("input", function () {
    state.slugTouched = true;
    var pos = this.selectionStart;
    this.value = this.value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
    this.setSelectionRange(pos, pos);
    updateSlugPreview();
  });
  $("fSlug").addEventListener("blur", function () { this.value = slugify(this.value); updateSlugPreview(); });

  function setCover(url) {
    state.cover = url || null;
    $("coverPreview").hidden = !url;
    if (url) $("coverPreview").src = url; else $("coverPreview").removeAttribute("src");
    $("coverEmpty").hidden = !!url;
    $("removeCover").hidden = !url;
  }
  $("removeCover").addEventListener("click", function () { setCover(null); });

  function setStatusBadge() {
    var b = $("editorStatus");
    b.textContent = state.status === "published" ? "Published" : "Draft";
    b.className = "badge badge--" + state.status;
    $("publishBtn").textContent = state.status === "published" ? "Update post" : "Publish";
    $("saveDraft").textContent = state.status === "published" ? "Save as draft (unpublish)" : "Save draft";
  }

  function editorError(msg) { var e = $("editorError"); e.textContent = msg || ""; e.hidden = !msg; }

  async function openEditor(id) {
    editorError("");
    state = { id: null, status: "draft", cover: null, slugTouched: false };
    $("fTitle").value = "";
    $("fSlug").value = "";
    $("fExcerpt").value = "";
    $("fAuthor").value = "TALK Team";
    $("fCoverAlt").value = "";
    $("fEmail").checked = false;
    $("fEmail").disabled = false;
    $("emailNote").textContent = "Sent in daily batches when you publish. Each person gets it only once.";
    setCover(null);
    quill.setContents([]);

    if (id) {
      var res = await sb.from("posts").select("*").eq("id", id).single();
      if (res.error) return toast("Couldn't open the post: " + errMsg(res.error), true);
      var p = res.data;
      state = { id: p.id, status: p.status, cover: p.cover_image_url, slugTouched: true };
      $("fTitle").value = p.title;
      $("fSlug").value = p.slug;
      $("fExcerpt").value = p.excerpt || "";
      $("fAuthor").value = p.author || "TALK Team";
      $("fCoverAlt").value = p.cover_alt || "";
      setCover(p.cover_image_url);
      quill.clipboard.dangerouslyPasteHTML(clean(p.body_html), "silent");
      if (p.emailed_at) {
        $("fEmail").disabled = true;
        $("emailNote").textContent = "This post has already been emailed.";
      }
    }
    updateSlugPreview();
    setStatusBadge();
    $("postsList").hidden = true;
    $("editorView").hidden = false;
    window.scrollTo(0, 0);
    $("fTitle").focus();
  }
  $("newPost").addEventListener("click", function () { openEditor(null); });
  $("backToList").addEventListener("click", function () { showList(); loadPosts(); });

  function bodyHtml() {
    var html = typeof quill.getSemanticHTML === "function" ? quill.getSemanticHTML() : quill.root.innerHTML;
    html = html.replace(/&nbsp;/g, " ").replace(/ /g, " ");
    if (/^(<p>(<br>)?\s*<\/p>)*$/.test(html.trim())) return "";
    return clean(html);
  }

  function collect(status) {
    return {
      title: $("fTitle").value.trim(),
      slug: slugify($("fSlug").value),
      excerpt: $("fExcerpt").value.trim(),
      author: $("fAuthor").value.trim() || "TALK Team",
      cover_image_url: state.cover,
      cover_alt: $("fCoverAlt").value.trim(),
      body_html: bodyHtml(),
      status: status
    };
  }

  function validate(p) {
    if (!p.title) return "Add a title.";
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) return "Add a slug (lowercase letters, numbers and dashes).";
    if (p.status === "published") {
      if (!p.body_html) return "The post is empty. Write something before publishing.";
      if (!p.excerpt) return "Add a short excerpt before publishing (it's used in previews and emails).";
      if (p.cover_image_url && !p.cover_alt) return "Add alt text for the cover image.";
    }
    return "";
  }

  async function save(status) {
    var p = collect(status);
    var problem = validate(p);
    if (problem) { editorError(problem); return null; }
    editorError("");
    $("fSlug").value = p.slug;
    var q = state.id
      ? sb.from("posts").update(p).eq("id", state.id).select().single()
      : sb.from("posts").insert(p).select().single();
    var res = await q;
    if (res.error) {
      editorError(res.error.code === "23505"
        ? "Another post already uses this slug. Change the slug and try again."
        : "Couldn't save: " + errMsg(res.error));
      return null;
    }
    state.id = res.data.id;
    state.status = res.data.status;
    setStatusBadge();
    return res.data;
  }

  $("saveDraft").addEventListener("click", async function () {
    var btn = this;
    busy(btn, true, "Saving…");
    var saved = await save("draft");
    busy(btn, false);
    if (saved) { setStatusBadge(); toast("Draft saved."); }
  });

  $("publishBtn").addEventListener("click", async function () {
    var btn = this;
    var wantEmail = $("fEmail").checked && !$("fEmail").disabled;
    if (wantEmail && !confirm("Publish and email this post to all subscribed TALK users?\n\nIt goes out in daily batches and nobody gets it twice.")) return;
    busy(btn, true, "Publishing…");
    var saved = await save("published");
    if (!saved) { busy(btn, false); return; }
    if (!wantEmail) { busy(btn, false); setStatusBadge(); toast("Published. It's live at /blog/" + saved.slug); return; }

    var q = await sb.rpc("admin_queue_campaign", { p_post_id: saved.id });
    if (q.error) { busy(btn, false); setStatusBadge(); return toast("Published, but the email couldn't be queued: " + errMsg(q.error), true); }
    $("fEmail").checked = false;
    $("fEmail").disabled = true;
    $("emailNote").textContent = "Queued for email.";
    var run = await sb.functions.invoke("send-daily-batch", { body: { mode: "run" } });
    busy(btn, false);
    setStatusBadge();
    if (run.error) {
      toast("Published and queued for email. The first batch will go out at the next daily send (" + errMsg(run.error) + ").", true);
    } else {
      var d = run.data || {};
      toast("Published and queued. " + (d.sent || 0) + " emails sent now; the rest go out daily.");
    }
  });

  $("testEmail").addEventListener("click", async function () {
    var btn = this;
    busy(btn, true, "Sending…");
    var saved = state.id ? await save(state.status) : await save("draft");
    if (!saved) { busy(btn, false); return; }
    var res = await sb.functions.invoke("send-daily-batch", { body: { mode: "test", post_id: saved.id } });
    busy(btn, false);
    if (res.error) {
      var msg = errMsg(res.error);
      try { var j = await res.error.context.json(); if (j && j.error) msg = j.error; } catch (e) { /* keep msg */ }
      return toast("Test email failed: " + msg, true);
    }
    toast("Test email sent to " + (res.data && res.data.to ? res.data.to : me.email) + ".");
  });

  $("previewBtn").addEventListener("click", function () {
    $("pvTitle").textContent = $("fTitle").value || "Untitled";
    $("pvExcerpt").textContent = $("fExcerpt").value;
    var c = $("pvCover");
    c.hidden = !state.cover;
    if (state.cover) { c.src = state.cover; c.alt = $("fCoverAlt").value; }
    $("pvBody").innerHTML = bodyHtml(); // already cleaned by DOMPurify
    $("previewDialog").showModal();
  });
  $("closePreview").addEventListener("click", function () { $("previewDialog").close(); });

  /* ── Images: resize in the browser, then upload ────────── */
  function newId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  async function shrink(file, maxWidth, type, quality) {
    if (TYPES.indexOf(file.type) < 0) throw new Error("Use a JPG, PNG or WebP image.");
    if (file.size > MAX_BYTES) throw new Error("That image is bigger than 5 MB.");
    var bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () { return createImageBitmap(file); });
    var scale = Math.min(1, maxWidth / bitmap.width);
    var w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d");
    if (type === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); }
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, w, h);
    if (bitmap.close) bitmap.close();
    var blob = await new Promise(function (r) { canvas.toBlob(r, type, quality); });
    if (!blob || blob.type !== type) blob = await new Promise(function (r) { canvas.toBlob(r, "image/jpeg", 0.84); });
    if (!blob) throw new Error("Couldn't process that image.");
    return blob;
  }

  async function upload(blob, folder) {
    var ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
    var path = folder + "/" + new Date().toISOString().slice(0, 7) + "/" + newId() + "." + ext;
    var res = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, cacheControl: "31536000", upsert: false });
    if (res.error) throw res.error;
    return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  }

  $("fCover").addEventListener("change", async function () {
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    try {
      toast("Uploading cover…");
      // JPEG for covers: WhatsApp and other link previews handle it everywhere
      var blob = await shrink(file, 1600, "image/jpeg", 0.82);
      setCover(await upload(blob, "covers"));
      toast("Cover uploaded (" + Math.round(blob.size / 1024) + " KB).");
      if (!$("fCoverAlt").value) $("fCoverAlt").focus();
    } catch (e) { toast("Cover upload failed: " + errMsg(e), true); }
  });

  function pickInlineImage() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = TYPES.join(",");
    input.addEventListener("change", async function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var range = quill.getSelection(true);
      try {
        toast("Uploading image…");
        var blob = await shrink(file, 1600, "image/webp", 0.82);
        var url = await upload(blob, "inline");
        quill.insertEmbed(range ? range.index : quill.getLength(), "image", url, "user");
        toast("Image added.");
      } catch (e) { toast("Image upload failed: " + errMsg(e), true); }
    });
    input.click();
  }

  /* ════════════════════════════════════════════════════════
     EMAILS
     ════════════════════════════════════════════════════════ */
  (function fillHours() {
    var s = $("sHour");
    for (var h = 0; h < 24; h++) {
      var o = el("option", null, (h < 10 ? "0" : "") + h + ":00");
      o.value = String(h);
      s.appendChild(o);
    }
  })();

  function stat(value, label) {
    var d = el("div", "stat");
    d.appendChild(el("b", null, String(value)));
    d.appendChild(el("span", null, label));
    return d;
  }

  function addDays(ymd, n) {
    var d = new Date(ymd + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d;
  }

  async function loadEmails() {
    var res = await sb.rpc("admin_email_overview");
    var body = $("campaignsBody");
    if (res.error) { body.innerHTML = ""; body.appendChild(rowMsg(7, "Couldn't load: " + errMsg(res.error))); return; }
    var o = res.data;
    var s = o.settings;
    $("sLimit").value = s.daily_limit;
    $("sHour").value = String(s.send_hour);

    var stats = $("emailStats");
    stats.innerHTML = "";
    stats.appendChild(stat(o.sent_today + " / " + s.daily_limit, "Sent today (Lagos time)"));
    stats.appendChild(stat(o.subscribed, "Subscribed"));
    stats.appendChild(stat(s.last_run_at ? fmtDate(s.last_run_at) : "–", "Last batch" + (s.last_run_note ? ": " + s.last_run_note : "")));

    $("emailWarn").hidden = !(o.subscribed / s.daily_limit > 6);

    // estimated finish: active campaigns are sent oldest first, daily_limit a day
    var nowLagos = o.lagos_now; // "YYYY-MM-DDTHH:MM:SS"
    var today = nowLagos.slice(0, 10);
    var hour = Number(nowLagos.slice(11, 13));
    var dayIndex = hour < s.send_hour ? 0 : 1;
    var capLeft = dayIndex === 0 ? Math.max(0, s.daily_limit - o.sent_today) : s.daily_limit;

    body.innerHTML = "";
    if (!o.campaigns.length) { body.appendChild(rowMsg(7, "No emails yet. Tick “Email this post to TALK users” when you publish.")); return; }

    o.campaigns.forEach(function (c) {
      var est = "–";
      if (c.status === "done") est = "Finished " + fmtDate(c.finished_at);
      else if (c.status === "paused") est = "Paused";
      else {
        var need = c.remaining;
        if (need === 0) {
          est = "Retrying failed sends";
        } else {
          while (need > capLeft) { need -= capLeft; dayIndex++; capLeft = s.daily_limit; }
          capLeft -= need;
          est = addDays(today, dayIndex).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
        }
      }

      var tr = el("tr");
      var t = el("td");
      t.appendChild(el("div", "post-title", c.title));
      t.appendChild(el("div", "post-slug", "Queued " + fmtDate(c.created_at)));
      tr.appendChild(t);
      var st = el("td");
      st.appendChild(el("span", "badge badge--" + c.status, c.status[0].toUpperCase() + c.status.slice(1)));
      tr.appendChild(st);
      tr.appendChild(el("td", "num", String(c.sent)));
      tr.appendChild(el("td", "num", String(c.remaining)));
      tr.appendChild(el("td", "num", String(c.failed)));
      tr.appendChild(el("td", null, est));
      var act = el("td", "right");
      if (c.status === "queued" || c.status === "sending") act.appendChild(button("Pause", "btn--ghost", function () { setPaused(c.id, true); }));
      if (c.status === "paused") act.appendChild(button("Resume", "btn--primary", function () { setPaused(c.id, false); }));
      tr.appendChild(act);
      body.appendChild(tr);
    });
  }

  async function setPaused(id, paused) {
    var res = await sb.rpc("admin_set_campaign_paused", { p_campaign_id: id, p_paused: paused });
    if (res.error) return toast(errMsg(res.error), true);
    toast(paused ? "Paused." : "Resumed. It continues at the next daily send.");
    loadEmails();
  }

  $("refreshEmails").addEventListener("click", loadEmails);
  $("settingsForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    var limit = parseInt($("sLimit").value, 10);
    var hour = parseInt($("sHour").value, 10);
    if (!(limit >= 1)) return toast("Daily limit must be 1 or more.", true);
    var res = await sb.rpc("admin_update_email_settings", { p_daily_limit: limit, p_send_hour: hour });
    if (res.error) return toast(errMsg(res.error), true);
    toast("Settings saved.");
    loadEmails();
  });

  /* ════════════════════════════════════════════════════════
     SUBSCRIBERS (totals only; the list itself is never shown)
     ════════════════════════════════════════════════════════ */
  async function loadSubscribers() {
    var res = await sb.rpc("admin_subscriber_counts");
    var box = $("subStats");
    box.innerHTML = "";
    if (res.error) { box.appendChild(el("p", "form-error", "Couldn't load: " + errMsg(res.error))); return; }
    box.appendChild(stat(res.data.subscribed, "Subscribed"));
    box.appendChild(stat(res.data.unsubscribed, "Unsubscribed"));
  }

  // Small CSV reader: quotes, commas, semicolons, CRLF.
  function parseCsv(text) {
    text = text.replace(/^﻿/, "");
    var firstLine = text.split(/\r?\n/, 1)[0] || "";
    var sep = (firstLine.split(";").length > firstLine.split(",").length) ? ";" : ",";
    var rows = [], row = [], field = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === sep) { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row); row = []; field = "";
      } else field += ch;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim(); }); });
  }

  function emailsFromCsv(text) {
    var rows = parseCsv(text);
    if (!rows.length) return [];
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var ei = head.findIndex(function (h) { return h === "email" || h === "e-mail" || h === "email address"; });
    var ni = head.findIndex(function (h) { return h === "name" || h === "full name" || h === "first name"; });
    var start = 1;
    if (ei < 0) { // no header row: email in the first column that looks like one
      start = 0;
      ei = rows[0].findIndex(function (c) { return /@/.test(c); });
      if (ei < 0) ei = 0;
      ni = ei === 0 && rows[0].length > 1 ? 1 : -1;
    }
    return rows.slice(start).map(function (r) {
      return { email: (r[ei] || "").trim().toLowerCase(), name: ni >= 0 ? (r[ni] || "").trim() : "" };
    }).filter(function (r) { return r.email; });
  }

  function readFile(input) {
    var f = input.files && input.files[0];
    if (!f) return Promise.resolve(null);
    return f.text();
  }

  $("importFile").addEventListener("change", function () {
    $("importName").textContent = this.files[0] ? this.files[0].name : "";
    $("importBtn").disabled = !this.files[0];
  });
  $("removeFile").addEventListener("change", function () {
    $("removeName").textContent = this.files[0] ? this.files[0].name : "";
    $("removeBtn").disabled = !this.files[0];
  });

  $("importBtn").addEventListener("click", async function () {
    var btn = this;
    var text = await readFile($("importFile"));
    if (!text) return;
    var rows = emailsFromCsv(text);
    if (!rows.length) return toast("No emails found in that file.", true);
    busy(btn, true, "Importing…");
    var total = { added: 0, already_there: 0, invalid: 0 };
    for (var i = 0; i < rows.length; i += 1000) {
      var res = await sb.rpc("admin_import_subscribers", { p_rows: rows.slice(i, i + 1000) });
      if (res.error) { busy(btn, false); return toast("Import stopped: " + errMsg(res.error), true); }
      total.added += res.data.added; total.already_there += res.data.already_there; total.invalid += res.data.invalid;
    }
    busy(btn, false);
    $("subResult").textContent = "Import done: " + total.added + " added, " + total.already_there +
      " already on the list (skipped), " + total.invalid + " invalid.";
    $("importFile").value = ""; $("importName").textContent = ""; btn.disabled = true;
    loadSubscribers();
  });

  $("removeBtn").addEventListener("click", async function () {
    var btn = this;
    var text = await readFile($("removeFile"));
    if (!text) return;
    var emails = emailsFromCsv(text).map(function (r) { return r.email; });
    if (!emails.length) return toast("No emails found in that file.", true);
    if (!confirm("Remove " + emails.length + " email(s) from the subscriber list for good?")) return;
    busy(btn, true, "Removing…");
    var removed = 0;
    for (var i = 0; i < emails.length; i += 1000) {
      var res = await sb.rpc("admin_remove_subscribers", { p_emails: emails.slice(i, i + 1000) });
      if (res.error) { busy(btn, false); return toast("Stopped: " + errMsg(res.error), true); }
      removed += res.data;
    }
    busy(btn, false);
    $("subResult").textContent = "Removed " + removed + " subscriber(s).";
    $("removeFile").value = ""; $("removeName").textContent = ""; btn.disabled = true;
    loadSubscribers();
  });

  $("exportBtn").addEventListener("click", async function () {
    var btn = this;
    busy(btn, true, "Preparing…");
    var all = [], from = 0, size = 1000;
    for (;;) {
      var res = await sb.rpc("admin_export_subscribers").range(from, from + size - 1);
      if (res.error) { busy(btn, false); return toast("Export failed: " + errMsg(res.error), true); }
      all = all.concat(res.data);
      if (res.data.length < size) break;
      from += size;
    }
    busy(btn, false);
    var lines = ["email,name,unsubscribed,unsubscribed_at,created_at"].concat(all.map(function (r) {
      return [r.email, r.name, r.unsubscribed, r.unsubscribed_at, r.created_at].map(csvCell).join(",");
    }));
    saveCsv("talk-subscribers-" + new Date().toISOString().slice(0, 10) + ".csv", lines);
    $("subResult").textContent = "Downloaded " + all.length + " subscribers.";
  });

  /* ── Start ─────────────────────────────────────────────── */
  sb.auth.onAuthStateChange(function (event) {
    if (event === "SIGNED_OUT") showLogin();
  });
  sb.auth.getSession().then(function (r) {
    if (r.data && r.data.session) enter(); else showLogin();
  });

  /* ════════════════════════════════════════════════════════
     DOWNLOADS (/get smart link visits)
     ════════════════════════════════════════════════════════ */
  async function loadDownloads() {
    var body = $("dlBody");
    var stats = $("dlStats");
    var res = await sb.rpc("admin_download_stats", { days: 30 });
    if (res.error) { body.innerHTML = ""; body.appendChild(rowMsg(5, "Couldn't load: " + errMsg(res.error))); return; }
    var o = res.data;
    var by = { ios: 0, android: 0, desktop: 0 };
    o.by_device.forEach(function (d) { by[d.device] = d.visits; });
    var days = o.by_day || [];
    var sumLast = function (n) { return days.slice(-n).reduce(function (s, d) { return s + d.visits; }, 0); };
    stats.innerHTML = "";
    stats.appendChild(stat(days.length ? days[days.length - 1].visits : 0, "Today"));
    stats.appendChild(stat(days.length > 1 ? days[days.length - 2].visits : 0, "Yesterday"));
    stats.appendChild(stat(sumLast(7), "Last 7 days"));
    stats.appendChild(stat(o.total, "Last 30 days"));
    stats.appendChild(stat(by.ios, "iPhone / iPad → App Store (30 days)"));
    stats.appendChild(stat(by.android, "Android → Google Play (30 days)"));
    stats.appendChild(stat(by.desktop, "Computer, saw the QR page (30 days)"));
    drawDays(days);
    body.innerHTML = "";
    if (!o.by_ref.length) { body.appendChild(rowMsg(5, "No visits yet.")); return; }
    o.by_ref.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", null, r.ref));
      [r.visits, r.ios, r.android, r.desktop].forEach(function (n) { tr.appendChild(el("td", "num", String(n))); });
      body.appendChild(tr);
    });
  }
  function dayLabel(ymd, long) {
    var d = new Date(String(ymd).slice(0, 10) + "T12:00:00Z");
    return d.toLocaleDateString("en-GB", long ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" });
  }
  function dayText(d) {
    return dayLabel(d.day, true) + ": " + d.visits + (d.visits === 1 ? " visit" : " visits") +
      " (iPhone " + d.ios + ", Android " + d.android + ", computer " + d.desktop + ")";
  }
  function drawDays(days) {
    var bars = $("dlBars"), rows = $("dlDays");
    bars.innerHTML = ""; rows.innerHTML = "";
    var max = Math.max.apply(null, days.map(function (d) { return d.visits; }).concat([1]));
    $("dlFirst").textContent = days.length ? dayLabel(days[0].day) : "";
    days.forEach(function (d) {
      var b = el("button", "daychart__bar");
      b.type = "button";
      b.title = dayText(d);
      b.setAttribute("aria-label", dayText(d));
      var fill = el("span");
      fill.style.height = (d.visits ? Math.max(4, Math.round(100 * d.visits / max)) : 0) + "%";
      b.appendChild(fill);
      var show = function () { $("dlPick").textContent = dayText(d); };
      b.addEventListener("mouseenter", show);
      b.addEventListener("focus", show);
      b.addEventListener("click", show);
      bars.appendChild(b);
    });
    days.slice().reverse().forEach(function (d) {
      var tr = el("tr");
      tr.appendChild(el("td", null, dayLabel(d.day, true)));
      [d.visits, d.ios, d.android, d.desktop].forEach(function (n) { tr.appendChild(el("td", "num", String(n))); });
      rows.appendChild(tr);
    });
  }
  $("refreshDownloads").addEventListener("click", loadDownloads);

  /* ════════════════════════════════════════════════════════
     LINKS (QR code placements, listed in /get/placements.js)
     ════════════════════════════════════════════════════════ */
  // Fixed order, chosen to stay distinguishable for color-blind readers. Plain /get is
  // always the first; placements follow in the order they are listed.
  var LINE_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  var OTHER_COLOR = "#8A8A8A";
  var links = { rows: [], from: "", to: "", request: 0 };

  function lagosToday() { return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" }); }
  function shiftDay(ymd, n) {
    var d = new Date(ymd + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5) + 1; }
  function setRange(n) {
    $("lkTo").value = lagosToday();
    $("lkFrom").value = shiftDay(lagosToday(), 1 - n);
  }
  function markPreset() {
    document.querySelectorAll("[data-days]").forEach(function (b) {
      var on = $("lkTo").value === lagosToday() && $("lkFrom").value === shiftDay(lagosToday(), 1 - Number(b.dataset.days));
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }

  // Always the newest list, never a copy the browser saved earlier.
  function loadPlacements() {
    return new Promise(function (resolve, reject) {
      window.TALK_PLACEMENTS = null;
      var sc = document.createElement("script");
      sc.src = "/get/placements.js?t=" + Date.now();
      sc.onload = function () {
        sc.remove();
        if (Array.isArray(window.TALK_PLACEMENTS)) resolve(window.TALK_PLACEMENTS.filter(function (p) { return p && p.ref; }));
        else reject(new Error("get/placements.js has a typing mistake. Check the quotes and commas."));
      };
      sc.onerror = function () { sc.remove(); reject(new Error("get/placements.js is missing.")); };
      document.head.appendChild(sc);
    });
  }

  async function loadLinks() {
    if (!$("lkFrom").value || !$("lkTo").value) setRange(30);
    var from = $("lkFrom").value, to = $("lkTo").value;
    if (from > to) return toast("“From” must be before “To”.", true);
    if (daysBetween(from, to) > 731) return toast("Pick two years or less.", true);
    markPreset();
    var request = ++links.request;
    $("lkResults").classList.add("is-loading");
    var list, res;
    try {
      list = await loadPlacements();
      res = await sb.rpc("admin_link_stats", { p_from: from, p_to: to });
      if (res.error) throw res.error;
    } catch (e) {
      if (request !== links.request) return;
      $("lkResults").classList.remove("is-loading");
      $("lkExport").disabled = true;
      $("lkBody").innerHTML = "";
      $("lkBody").appendChild(rowMsg(9, "Couldn't load: " + errMsg(e)));
      ["lkLegend", "lkChart", "lkDaysHead", "lkDays"].forEach(function (id) { $(id).innerHTML = ""; });
      return;
    }
    if (request !== links.request) return; // a newer date range was picked meanwhile
    $("lkResults").classList.remove("is-loading");
    links.from = from;
    links.to = to;
    links.rows = summarise(list, res.data, from, to);
    $("lkExport").disabled = false;
    drawLinkTable();
    drawLinkChart();
  }

  function summarise(list, data, from, to) {
    var byRef = {};
    var make = function (label, path, ref, start, color) {
      var set = /^\d{4}-\d{2}-\d{2}$/.test(start || "") ? start : "";
      return { label: label, path: path, ref: ref, start: set || data.first_seen[ref] || "", startIsSet: !!set, color: color,
               scans: 0, people: 0, ios: 0, android: 0, desktop: 0, other: 0, peopleLive: 0, days: {} };
    };
    var out = [];
    list.forEach(function (p, i) {
      if (byRef[p.ref]) return;
      out.push(byRef[p.ref] = make(p.label || p.ref, "/" + p.code, p.ref, p.start, LINE_COLORS[i + 1] || OTHER_COLOR));
    });
    out.push(byRef[""] = make("Plain /get", "/get", "", "", LINE_COLORS[0]));
    var rest = make("Other links (?ref=…)", "see the Downloads tab", "(other)", "", OTHER_COLOR);
    data.rows.forEach(function (d) {
      var row = byRef[d.ref];
      if (!row) {
        row = rest;
        var first = data.first_seen[d.ref];
        if (first && (!rest.start || first < rest.start)) rest.start = first;
      }
      ["scans", "people", "ios", "android", "desktop", "other"].forEach(function (k) { row[k] += d[k]; });
      row.days[d.day] = (row.days[d.day] || 0) + d.scans;
      if (row.start && d.day >= row.start) row.peopleLive += d.people;
    });
    if (rest.scans) out.push(rest);
    out.forEach(function (row) {
      var a = row.start > from ? row.start : from;
      var b = to < data.today ? to : data.today;
      row.live = row.start && a <= b ? daysBetween(a, b) : 0;
      row.perDay = row.live ? row.peopleLive / row.live : null;
    });
    return out;
  }

  function swatch(color) {
    var i = el("i", "lk-key");
    i.style.background = color;
    return i;
  }
  function drawLinkTable() {
    var body = $("lkBody");
    body.innerHTML = "";
    links.rows.forEach(function (row) {
      var tr = el("tr");
      var td = el("td");
      var name = el("div", "post-title");
      name.appendChild(swatch(row.color));
      name.appendChild(document.createTextNode(row.label));
      td.appendChild(name);
      var since = !row.start ? "no scans yet" : (row.startIsSet ? "live since " : "first scan ") + fmtDate(row.start + "T12:00:00Z");
      td.appendChild(el("div", "post-slug", row.path + " · " + since));
      tr.appendChild(td);
      [row.scans, row.people, row.ios, row.android, row.desktop, row.other, row.live].forEach(function (n) {
        tr.appendChild(el("td", "num", n.toLocaleString("en-GB")));
      });
      tr.appendChild(el("td", "num lk-strong", row.perDay == null ? "–" : row.perDay.toFixed(1)));
      body.appendChild(tr);
    });
  }

  function svgEl(tag, attrs, text) {
    var n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function niceStep(max) {
    var raw = Math.max(1, max / 4), p = Math.pow(10, Math.floor(Math.log10(raw)));
    return [1, 2, 5, 10].map(function (m) { return m * p; }).find(function (v) { return v >= raw; });
  }

  function drawLinkChart() {
    var days = [];
    var last = links.to < lagosToday() ? links.to : lagosToday();
    for (var d = links.from; d <= last; d = shiftDay(d, 1)) days.push(d);
    var rows = links.rows;
    var val = function (row, day) { return row.days[day] || 0; };

    var legend = $("lkLegend");
    legend.innerHTML = "";
    rows.forEach(function (row) {
      var item = el("span");
      item.appendChild(swatch(row.color));
      item.appendChild(document.createTextNode(row.label));
      legend.appendChild(item);
    });

    // Table view of the same numbers
    var head = $("lkDaysHead"), body = $("lkDays");
    head.innerHTML = ""; body.innerHTML = "";
    var htr = el("tr");
    htr.appendChild(el("th", null, "Day"));
    rows.forEach(function (row) { htr.appendChild(el("th", "num", row.label)); });
    head.appendChild(htr);
    days.slice().reverse().forEach(function (day) {
      var tr = el("tr");
      tr.appendChild(el("td", null, dayLabel(day, true)));
      rows.forEach(function (row) { tr.appendChild(el("td", "num", String(val(row, day)))); });
      body.appendChild(tr);
    });

    var box = $("lkChart");
    box.innerHTML = "";
    if (!days.length) { box.appendChild(el("p", "muted", "These dates are in the future.")); return; }

    var W = Math.max(280, box.clientWidth), H = 280, L = 44, R = 14, T = 12, B = 30;
    var max = Math.max.apply(null, rows.map(function (row) { return Math.max.apply(null, days.map(function (day) { return val(row, day); })); }).concat([1]));
    var step = niceStep(max), top = Math.ceil(max / step) * step;
    var x = function (i) { return days.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (days.length - 1); };
    var y = function (v) { return H - B - v * (H - T - B) / top; };
    var svg = svgEl("svg", { width: W, height: H, viewBox: "0 0 " + W + " " + H, role: "img", tabindex: "0",
      "aria-label": "Scans per day, one line per placement. Use the left and right arrow keys to read each day, or open the table below." });

    for (var v = 0; v <= top; v += step) {
      svg.appendChild(svgEl("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v ? "lk-grid" : "lk-base" }));
      svg.appendChild(svgEl("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, v.toLocaleString("en-GB")));
    }
    var ticks = Math.min(days.length, Math.max(2, Math.floor((W - L - R) / 90)));
    for (var t = 0; t < ticks; t++) {
      var i = ticks === 1 ? 0 : Math.round(t * (days.length - 1) / (ticks - 1));
      var anchor = days.length === 1 ? "middle" : t === 0 ? "start" : t === ticks - 1 ? "end" : "middle";
      svg.appendChild(svgEl("text", { x: x(i), y: H - 8, "text-anchor": anchor }, dayLabel(days[i])));
    }
    rows.forEach(function (row) {
      svg.appendChild(svgEl("polyline", { class: "lk-line", stroke: row.color, points: days.map(function (day, n) { return x(n) + "," + y(val(row, day)); }).join(" ") }));
      var end = days.length - 1;
      svg.appendChild(svgEl("circle", { class: "lk-dot", cx: x(end), cy: y(val(row, days[end])), r: 4, fill: row.color }));
    });

    // Hover / arrow keys: a line on the nearest day, and every placement's number
    var cross = svgEl("line", { class: "lk-cross", y1: T, y2: H - B, visibility: "hidden" });
    svg.appendChild(cross);
    var tip = el("div", "lk-tip");
    tip.setAttribute("role", "status");
    tip.hidden = true;
    var at = days.length - 1;
    var show = function (n) {
      at = Math.max(0, Math.min(days.length - 1, n));
      cross.setAttribute("x1", x(at)); cross.setAttribute("x2", x(at));
      cross.setAttribute("visibility", "visible");
      tip.innerHTML = "";
      tip.appendChild(el("div", "lk-tip__day", dayLabel(days[at], true)));
      rows.forEach(function (row) {
        var line = el("div", "lk-tip__row");
        line.appendChild(swatch(row.color));
        line.appendChild(el("b", null, String(val(row, days[at]))));
        line.appendChild(el("span", null, row.label));
        tip.appendChild(line);
      });
      tip.hidden = false;
      var left = x(at) + 12;
      if (left + tip.offsetWidth > W) left = x(at) - 12 - tip.offsetWidth;
      tip.style.left = Math.max(0, left) + "px";
    };
    var hide = function () { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
    var move = function (e) {
      var px = e.clientX - svg.getBoundingClientRect().left;
      show(days.length === 1 ? 0 : Math.round((px - L) / (W - L - R) * (days.length - 1)));
    };
    svg.addEventListener("pointermove", move);
    svg.addEventListener("pointerdown", move);
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("focus", function () { if (tip.hidden) show(at); });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      show(at + (e.key === "ArrowLeft" ? -1 : 1));
    });
    box.appendChild(svg);
    box.appendChild(tip);
  }

  $("lkForm").addEventListener("submit", function (e) { e.preventDefault(); loadLinks(); });
  document.querySelectorAll("[data-days]").forEach(function (b) {
    b.addEventListener("click", function () { setRange(Number(b.dataset.days)); loadLinks(); });
  });
  $("lkExport").addEventListener("click", function () {
    var lines = [["placement", "link", "ref", "from", "to", "total_scans", "unique_people", "iphone", "android", "desktop", "other", "live_since", "days_live", "unique_people_per_day_live"].join(",")];
    links.rows.forEach(function (r) {
      lines.push([r.label, r.path, r.ref, links.from, links.to, r.scans, r.people, r.ios, r.android, r.desktop, r.other, r.start, r.live,
                  r.perDay == null ? "" : r.perDay.toFixed(2)].map(csvCell).join(","));
    });
    saveCsv("talk-links-" + links.from + "-to-" + links.to + ".csv", lines);
  });
  var linksResize;
  window.addEventListener("resize", function () {
    clearTimeout(linksResize);
    linksResize = setTimeout(function () { if (!$("tabLinks").hidden && links.rows.length) drawLinkChart(); }, 150);
  });
})();
