<?php
/*
  TALK smart download link:  https://web.talk-wide.com/get

  • iPhone / iPad / iPod  → 302 to the App Store
  • Android               → 302 to Google Play
  • Everything else       → a small page with both store badges and a QR code
    (iPads that pretend to be a Mac are sent on by a tiny script on that page)

  Short links for printed QR codes: /b1, /b2, /f1 … (.htaccess sends them here as
  ?code=b1). The list is in /get/placements.js. An unknown code goes to plain /get.

  Campaign tags: /get?ref=poster-unec  (also utm_source, utm_medium, utm_campaign,
  utm_term, utm_content) are passed on to the stores and counted.

  The store links are NOT set here: they are read from /site.js
  (APP_STORE_URL, PLAY_STORE_URL, APP_STORE_PROVIDER_TOKEN).

  Every visit is counted in Supabase (table link_visits, insert only) using the
  public anon key from /js/supabase-config.js. The visitor's IP address is never
  stored: only a scrambled daily code (visitor_hash), made with a secret salt that
  this file creates by itself, once, in /get/salt.php on the server.
*/

declare(strict_types=1);

const SITE_URL = 'https://web.talk-wide.com';
const GET_URL = SITE_URL . '/get';
const QR_CAMPAIGN = 'unec_launch'; // campaign name sent to Google Play for the printed QR codes
const FALLBACK_IOS = 'https://apps.apple.com/ng/app/talk-wide/id6820069884';
const FALLBACK_ANDROID = 'https://play.google.com/store/apps/details?id=com.talk_wide.talk';

function h(?string $s): string {
    return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Read one  var NAME = "value";  (or  NAME: "value") from a JS file, ignoring comments. */
function js_var(string $js, string $name): string {
    $code = preg_replace('#/\*.*?\*/#s', '', $js) ?? $js;           // block comments
    $code = preg_replace('#^\s*//.*$#m', '', $code) ?? $code;        // whole-line // comments
    return preg_match('/\b' . $name . '\s*[=:]\s*"([^"]*)"/', $code, $m) ? trim($m[1]) : '';
}

function store_config(): array {
    $js = (string)@file_get_contents(__DIR__ . '/../site.js');
    $ios = js_var($js, 'APP_STORE_URL');
    $android = js_var($js, 'PLAY_STORE_URL');
    $pt = js_var($js, 'APP_STORE_PROVIDER_TOKEN');
    if (strpos($ios, 'https://') !== 0) $ios = FALLBACK_IOS;
    if (strpos($android, 'https://') !== 0) $android = FALLBACK_ANDROID;
    return [$ios, $android, preg_match('/^\d{1,20}$/', $pt) ? $pt : ''];
}

function supabase_config(): array {
    $js = (string)@file_get_contents(__DIR__ . '/../js/supabase-config.js');
    return [rtrim(js_var($js, 'SUPABASE_URL'), '/'), js_var($js, 'SUPABASE_ANON_KEY')];
}

/** code → ref, from /get/placements.js. */
function placements(): array {
    // The printed codes keep working even if placements.js is missing or broken.
    $list = ['b1' => 'unec-banner1', 'b2' => 'unec-banner2', 'f1' => 'flyers'];
    $js = (string)@file_get_contents(__DIR__ . '/placements.js');
    $js = preg_replace(['#/\*.*?\*/#s', '#^\s*//.*$#m'], '', $js) ?? '';
    preg_match_all('/\{[^{}]*\}/', $js, $m);
    foreach ($m[0] as $line) {
        $code = strtolower(js_var($line, 'code'));
        $ref = js_var($line, 'ref');
        if (preg_match('/^[a-z]{1,2}[0-9]{1,3}$/', $code) && preg_match('/^[A-Za-z0-9._-]{1,64}$/', $ref)) $list[$code] = $ref;
    }
    return $list;
}

/** ?ref= and utm_* tags, cleaned. Only these are ever passed on or stored. */
function tracking(): array {
    $t = [];
    $ref = (string)($_GET['ref'] ?? '');
    if (preg_match('/^[A-Za-z0-9._-]{1,64}$/', $ref)) $t['ref'] = $ref;
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as $k) {
        $v = trim(preg_replace('/[\x00-\x1F\x7F<>"\'`]/u', '', (string)($_GET[$k] ?? '')) ?? '');
        if ($v !== '') $t[$k] = cut($v, 100);
    }
    return $t;
}

function cut(string $s, int $n): string {
    return function_exists('mb_substr') ? mb_substr($s, 0, $n) : substr($s, 0, $n);
}

function add_query(string $url, array $params): string {
    $params = array_filter($params, fn($v) => $v !== '' && $v !== null);
    if (!$params) return $url;
    return $url . (strpos($url, '?') === false ? '?' : '&') . http_build_query($params, '', '&', PHP_QUERY_RFC3986);
}

/** Google Play: campaign tags go inside one "referrer" value. */
function play_url(string $base, array $t): string {
    // Printed placements: source = the placement, medium = qr.
    if (isset($t['ref']) && in_array($t['ref'], placements(), true)) {
        $t = ['utm_source' => $t['ref'], 'utm_medium' => 'qr', 'utm_campaign' => QR_CAMPAIGN];
    }
    $utm = [];
    foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as $k) {
        if (isset($t[$k])) $utm[$k] = $t[$k];
    }
    if (isset($t['ref']) && !isset($utm['utm_campaign'])) $utm['utm_campaign'] = $t['ref'];
    if ($utm && !isset($utm['utm_source'])) $utm['utm_source'] = 'talk-get';
    return $utm ? add_query($base, ['referrer' => http_build_query($utm, '', '&', PHP_QUERY_RFC3986)]) : $base;
}

/** App Store: campaign name is "ct" (max 40 characters; needs the provider token "pt"). */
function app_store_url(string $base, array $t, string $pt): string {
    $ct = $t['ref'] ?? $t['utm_campaign'] ?? $t['utm_source'] ?? '';
    if ($ct === '') return $base;
    return add_query($base, ['pt' => $pt, 'ct' => cut($ct, 40), 'mt' => '8']);
}

/** The secret salt: created once on the server, never in git and never sent to anyone. */
function salt(): string {
    $file = __DIR__ . '/salt.php';
    $read = function () use ($file): string {
        $s = is_file($file) ? @include $file : '';
        return is_string($s) && strlen($s) >= 32 ? $s : '';
    };
    $salt = $read();
    if ($salt !== '') return $salt;
    $tmp = $file . '.' . bin2hex(random_bytes(6)) . '.php';
    $code = "<?php\n// Secret salt for visitor_hash. Made automatically. Don't share or change it.\nreturn '" . bin2hex(random_bytes(32)) . "';\n";
    if (@file_put_contents($tmp, $code) !== strlen($code)) { @unlink($tmp); return ''; }
    @chmod($tmp, 0600);
    if (!is_file($file)) @rename($tmp, $file);
    if (is_file($tmp)) @unlink($tmp);
    return $read();
}

/** Same phone + same day (Lagos) = same code. Can't be turned back into an IP address. */
function visitor_hash(): ?string {
    $salt = salt();
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? '');
    if ($salt === '' || $ip === '') return null;
    $day = (new DateTime('now', new DateTimeZone('Africa/Lagos')))->format('Y-m-d');
    return hash('sha256', $ip . '|' . ($_SERVER['HTTP_USER_AGENT'] ?? '') . '|' . $day . '|' . $salt);
}

/** Count the visit in Supabase. Never blocks or breaks the redirect. */
function log_visit(string $device, array $t, bool $wentToStore): void {
    try {
        send_visit($device, $t, $wentToStore);
    } catch (Throwable $e) {
        error_log('TALK /get: visit not counted: ' . $e->getMessage());
    }
}

function send_visit(string $device, array $t, bool $wentToStore): void {
    [$url, $key] = supabase_config();
    if ($url === '' || $key === '' || strpos($url, 'https://') !== 0) return;
    $row = [
        'device' => $device,
        'visitor_hash' => visitor_hash(),
        'went_to_store' => $wentToStore,
        'ref' => $t['ref'] ?? null,
        'utm_source' => $t['utm_source'] ?? null,
        'utm_medium' => $t['utm_medium'] ?? null,
        'utm_campaign' => $t['utm_campaign'] ?? null,
    ];
    $body = json_encode($row, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $headers = ["apikey: $key", "Authorization: Bearer $key", 'Content-Type: application/json', 'Prefer: return=minimal'];
    $endpoint = $url . '/rest/v1/link_visits';
    if (function_exists('curl_init')) {
        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_TIMEOUT => 4,
        ]);
        curl_exec($ch);
    } else {
        $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => implode("\r\n", $headers), 'content' => $body, 'timeout' => 4, 'ignore_errors' => true]]);
        @file_get_contents($endpoint, false, $ctx);
    }
}

/** Send the response to the visitor now; keep running to log the visit. */
function finish_response(): void {
    ignore_user_abort(true);
    if (function_exists('litespeed_finish_request')) { litespeed_finish_request(); return; }
    if (function_exists('fastcgi_finish_request')) { fastcgi_finish_request(); return; }
    @ob_end_flush();
    flush();
}

[$IOS, $ANDROID, $PT] = store_config();
$track = tracking();

// Short link (/b1 …): use its ref. A code that isn't in the list goes to plain /get.
if (isset($_GET['code']) && is_string($_GET['code'])) {
    $ref = placements()[strtolower($_GET['code'])] ?? '';
    if ($ref === '') {
        header('Cache-Control: no-store, max-age=0');
        header('Location: /get', true, 302);
        exit;
    }
    $track = ['ref' => $ref];
}
$iosUrl = app_store_url($IOS, $track, $PT);
$playUrl = play_url($ANDROID, $track);

header('Cache-Control: no-store, max-age=0');
header('Vary: User-Agent');
header('X-Robots-Tag: noindex, follow');

$ua = (string)($_SERVER['HTTP_USER_AGENT'] ?? '');

// The landing page reports desktop visits with a tiny POST (bots don't run scripts,
// so they aren't counted).
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
    if (($_GET['log'] ?? '') === 'desktop') {
        http_response_code(204);
        finish_response();
        $isDesktop = preg_match('/Windows NT|Macintosh|CrOS|X11/i', $ua) && !preg_match('/Mobile|TV/i', $ua);
        log_visit($isDesktop ? 'desktop' : 'other', $track, false);
    } else {
        http_response_code(405);
    }
    exit;
}

// Link-preview fetchers and crawlers get the page (with its preview tags), not a redirect.
$isBot = $ua === '' || (bool)preg_match('/bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|facebot|embedly|vkshare|preview|lighthouse|headless|curl|wget|python|httpclient|okhttp|go-http/i', $ua);
// These names are also in the browsers inside those apps, on real phones: only a bot if it isn't a phone browser.
if (!$isBot && preg_match('/whatsapp|telegram|twitter|slack|discord|linkedin|skype|pinterest/i', $ua)) {
    $isBot = !preg_match('/Mozilla.*(iPhone|iPad|iPod|Android).*AppleWebKit/i', $ua);
}

$device = '';
if (!$isBot) {
    if (($_GET['d'] ?? '') === 'ios' || preg_match('/iPhone|iPad|iPod/i', $ua)) $device = 'ios';
    elseif (preg_match('/Android/i', $ua)) $device = 'android';
}

if ($device !== '') {
    header('Location: ' . ($device === 'ios' ? $iosUrl : $playUrl), true, 302);
    header('Content-Length: 0');
    finish_response();
    // Count real visits only, not link checks (HEAD) or pages loaded ahead of time.
    $purpose = ($_SERVER['HTTP_SEC_PURPOSE'] ?? '') . ($_SERVER['HTTP_PURPOSE'] ?? '');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' && stripos($purpose, 'prefetch') === false) log_visit($device, $track, true);
    exit;
}

// ── Landing page (desktop, unknown devices, link previews) ─────────────────
$keep = $track ? '?' . http_build_query($track, '', '&', PHP_QUERY_RFC3986) : '';
$title = 'Get TALK on your phone || TALK';
$desc = 'Download TALK, the app for finding your people on campus. Free on the App Store and Google Play.';
$image = SITE_URL . '/Resources/newpeoplepage.jpeg';
?><!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#0B0B0C">
  <title><?= h($title) ?></title>
  <meta name="description" content="<?= h($desc) ?>">
  <link rel="canonical" href="<?= h(GET_URL) ?>">

  <meta property="og:type" content="website">
  <meta property="og:site_name" content="TALK">
  <meta property="og:title" content="Get TALK on your phone">
  <meta property="og:description" content="<?= h($desc) ?>">
  <meta property="og:url" content="<?= h(GET_URL) ?>">
  <meta property="og:image" content="<?= h($image) ?>">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Get TALK on your phone">
  <meta name="twitter:description" content="<?= h($desc) ?>">
  <meta name="twitter:image" content="<?= h($image) ?>">

  <script type="application/ld+json">
  <?= json_encode([
      '@context' => 'https://schema.org',
      '@type' => 'SoftwareApplication',
      'name' => 'TALK',
      'operatingSystem' => 'iOS, Android',
      'applicationCategory' => 'SocialNetworkingApplication',
      'description' => $desc,
      'url' => GET_URL,
      'downloadUrl' => $IOS,
      'installUrl' => $ANDROID,
      'offers' => ['@type' => 'Offer', 'price' => '0', 'priceCurrency' => 'USD'],
      'publisher' => ['@type' => 'Organization', 'name' => 'TALK Wide Technologies Ltd.'],
  ], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_PRETTY_PRINT) . "\n" ?>
  </script>

  <link rel="shortcut icon" href="/favicon.ico">
  <link rel="icon" type="image/png" href="/Images/web/talk-icon-96.png">
  <link rel="apple-touch-icon" href="/logo.png">
  <link rel="preload" as="font" type="font/woff2" href="/fonts/inter-latin-wght-normal.woff2" crossorigin>

  <link rel="stylesheet" href="/css/home.css">
  <link rel="stylesheet" href="/css/blog.css">
  <link rel="stylesheet" href="/css/get.css">
  <link rel="stylesheet" href="/footer.css">

  <script>
    // iPadOS reports itself as a Mac: if this "Mac" has a touch screen, it's an iPad.
    (function () {
      var isTouchMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
      var qs = <?= json_encode($keep, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?>;
      if (isTouchMac) {
        location.replace("/get/" + (qs ? qs + "&" : "?") + "d=ios");
      } else {
        try { fetch("/get/" + (qs ? qs + "&" : "?") + "log=desktop", { method: "POST", keepalive: true }); } catch (e) {}
      }
    })();
    document.documentElement.classList.add("js");
  </script>

  <!-- Google tag (gtag.js) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-CQ4H9XMT4G"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    gtag('config', 'G-CQ4H9XMT4G');
  </script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>
  <audio id="backgroundAudio" src="/Beyond_The_Gate.mp3" loop preload="none"></audio>

  <div class="sub-top get-top">
    <!-- HEADER:START -->
  <div class="container">
    <!-- HEADER (same as the homepage; root-absolute links for pages in subfolders) -->
    <header class="nav nav-home">
      <a href="/" class="logo-link" aria-label="TALK home"><img src="/Images/web/logo-192.png" alt="TALK Logo" class="logo-img" width="96" height="96"></a>
      <nav class="nav-center" aria-label="Main">
        <a href="/index.html">Home</a>
        <a href="/about.html">About</a>
        <a href="/blog/">Blog</a>
        <a href="/globe.html">Globe</a>
        <a href="/status.html">TALK Status</a>
        <a href="/help.html">Help &amp; Support</a>
        <a href="/legal.html">Legal</a>
      </nav>
      <div class="nav-controls">
        <div class="nav-actions">
          <a href="/get" class="btn">Download</a>
        </div>
        <button class="sound-toggle" id="soundToggle" type="button" aria-label="Background sound" aria-pressed="false" title="Turn sound on" hidden>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M11 5 6 9H3v6h3l5 4z" />
            <g class="sound-waves"><path d="M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14" /></g>
            <g class="sound-cross"><path d="m16 9 6 6m0-6-6 6" /></g>
          </svg>
        </button>
        <span id="soundStatus" class="sound-status" role="status"></span>
        <button class="menu-btn" id="menuBtn" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="mobileMenu">
          <span></span>
          <span></span>
          <span></span>
        </button>
      </div>
    </header>
  </div>
  <div class="mobile-menu" id="mobileMenu">
    <a href="/index.html">Home</a>
    <a href="/about.html">About</a>
    <a href="/blog/">Blog</a>
    <a href="/globe.html">Globe</a>
    <a href="/status.html">TALK Status</a>
    <a href="/help.html">Help &amp; Support</a>
    <a href="/legal.html">Legal</a>
    <a href="/get" class="btn">Download</a>
  </div>
    <!-- HEADER:END -->

    <main id="main" class="container get">
      <div class="get__text">
        <img class="get__wordmark" src="/TALKtext.png" alt="TALK" width="345" height="94">
        <h1>Get TALK on <span class="hero-glow-text">your phone.</span></h1>
        <p class="get__lede">Find your people on campus. Free for every student.</p>
        <div class="get__badges">
          <a href="<?= h($iosUrl) ?>" data-keep-href class="get__badge">
            <img src="/Images/web/badges/app-store.svg" alt="Download on the App Store" width="156" height="52">
          </a>
          <a href="<?= h($playUrl) ?>" data-keep-href class="get__badge">
            <img src="/Images/web/badges/google-play.png" alt="Get it on Google Play" width="175" height="52">
          </a>
        </div>
      </div>

      <figure class="get__qr">
        <img src="/get/qr.svg" alt="QR code that opens web.talk-wide.com/get" width="260" height="260">
        <figcaption>Scan with your phone camera</figcaption>
      </figure>
    </main>
  </div>

  <!-- FOOTER:START -->
  <!-- FOOTER (shared). Source: _partials/footer.html. Run `node _tools/sync-footer.mjs` to copy it into every page. -->
  <footer class="tw-footer">
    <div class="tw-footer__inner">
      <div class="tw-footer__top">
        <div class="tw-footer__brand">
          <a href="/index.html" class="tw-footer__logo" aria-label="TALK home">
            <img src="/Images/web/talk-icon-96.png" alt="" width="40" height="40" loading="lazy" decoding="async">
            <img class="tw-footer__wordmark" src="/TALKtext.png" alt="TALK" width="345" height="94" loading="lazy" decoding="async">
          </a>
          <p class="tw-footer__tagline">Find your people on campus.</p>
        </div>
        <div class="tw-footer__download">
          <p class="tw-footer__dl-label">Download TALK</p>
          <div class="tw-footer__stores">
            <a class="tw-store" data-store="ios" href="https://apps.apple.com/ng/app/talk-wide/id6820069884">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>
              <span><small>Download on the</small>App Store</span>
            </a>
            <a class="tw-store" data-store="android" href="https://play.google.com/store/apps/details?id=com.talk_wide.talk">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594zM1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924zm12.207 10.065l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973zm0 2.067l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z"/></svg>
              <span><small>Get it on</small>Google Play</span>
            </a>
          </div>
          <p class="tw-footer__note">On an older Android version? <a href="/contact.html">Contact support</a>.</p>
        </div>
      </div>

      <nav class="tw-footer__cols" aria-label="Footer">
        <div class="tw-footer__col">
          <h2 class="tw-footer__h">Company</h2>
          <ul>
            <li><a href="/about.html">About</a></li>
            <li><a href="/blog/">Blog</a></li>
            <li><a href="/founding.html">Founding Members</a></li>
            <li><a href="/careers.html">Careers</a></li>
            <li><a href="/press.html">Press</a></li>
          </ul>
        </div>
        <div class="tw-footer__col">
          <h2 class="tw-footer__h">Support</h2>
          <ul>
            <li><a href="/help.html">Help Center</a></li>
            <li><a href="/contact.html">Contact</a></li>
            <li><a href="/safety.html">Safety</a></li>
          </ul>
        </div>
        <div class="tw-footer__col">
          <h2 class="tw-footer__h">Legal</h2>
          <ul>
            <li><a href="/legal.html">Privacy</a></li>
            <li><a href="/legal.html">Terms</a></li>
            <li><a href="/account-deletion.html">Account Deletion</a></li>
            <li><a href="https://web.talk-wide.com/child-safety.html">Child Safety</a></li>
          </ul>
        </div>
        <div class="tw-footer__col">
          <h2 class="tw-footer__h">Social</h2>
          <ul class="tw-footer__social">
            <li><a href="https://www.instagram.com/info_talkwide/" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>Instagram</a></li>
            <li><a href="https://www.linkedin.com/company/talk-wide-technology-ltd/" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg>LinkedIn</a></li>
            <li><a href="https://x.com/TALKSUPP0101" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"/></svg>X (Twitter)</a></li>
            <li><a href="https://www.tiktok.com/@talk_main1" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"/></svg>TikTok</a></li>
            <li><a href="https://www.youtube.com/@TALKSUPPORT01" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>YouTube</a></li>
            <li><a href="https://www.talk-wide.com/profile/30b1681e-5e1f-41e0-bce6-720848f919eb"><img src="/Shadowed%20Talk.svg" alt="" width="16" height="16" loading="lazy">TALK on TALK</a></li>
          </ul>
        </div>
      </nav>

      <div class="tw-footer__bottom">
        <p>&copy; 2026 TALK Wide Technologies Ltd. All rights reserved.</p>
      </div>
    </div>
  </footer>
  <!-- FOOTER:END -->

  <script src="/js/home.js" defer></script>
  <script src="/site.js" defer></script>
</body>
</html>
