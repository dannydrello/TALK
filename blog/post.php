<?php
/*
  TALK blog: one post page, rendered on the server so WhatsApp, X, LinkedIn,
  Facebook and Google see the title, description and image (they don't run
  JavaScript).

  /blog/<slug>  →  /blog/post.php?slug=<slug>   (see /.htaccess)

  It reads the public Supabase URL and anon key from /js/supabase-config.js,
  asks Supabase's REST API for the published post, and prints the page.
  No database of its own, nothing secret in here.
*/

declare(strict_types=1);

const SITE_URL = 'https://web.talk-wide.com';
const DEFAULT_IMAGE = SITE_URL . '/Resources/newpeoplepage.jpeg';

function h(?string $s): string {
    return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function supabase_config(): array {
    $file = __DIR__ . '/../js/supabase-config.js';
    $js = is_readable($file) ? (string)file_get_contents($file) : '';
    preg_match('/SUPABASE_URL:\s*"([^"]+)"/', $js, $u);
    preg_match('/SUPABASE_ANON_KEY:\s*"([^"]+)"/', $js, $k);
    return [rtrim($u[1] ?? '', '/'), $k[1] ?? ''];
}

/** GET from Supabase REST. Returns decoded JSON, or null on any error. */
function supabase_get(string $pathAndQuery) {
    [$url, $key] = supabase_config();
    if ($url === '' || $key === '' || strpos($url, 'https://') !== 0) return null;
    $headers = ["apikey: $key", "Authorization: Bearer $key", 'Accept: application/json'];
    $full = $url . '/rest/v1/' . $pathAndQuery;

    if (function_exists('curl_init')) {
        $ch = curl_init($full);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => 8,
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => ['header' => implode("\r\n", $headers), 'timeout' => 8, 'ignore_errors' => true]]);
        $body = @file_get_contents($full, false, $ctx);
        $code = 0;
        foreach ($http_response_header ?? [] as $line) {
            if (preg_match('#^HTTP/\S+\s+(\d+)#', $line, $m)) $code = (int)$m[1];
        }
    }
    if ($body === false || $code < 200 || $code >= 300) return null;
    $data = json_decode((string)$body, true);
    return is_array($data) ? $data : null;
}

/**
 * Allowlist HTML sanitizer for the post body (the admin page already cleans it
 * with DOMPurify before saving; this cleans it again before it is shown).
 */
function clean_html(string $html): string {
    if ($html === '') return '';
    if (!class_exists('DOMDocument')) {
        return '<p>' . nl2br(h(trim(strip_tags($html)))) . '</p>';
    }
    $allowed = [
        'p' => [], 'br' => [], 'h2' => [], 'h3' => [], 'h4' => [], 'strong' => [], 'b' => [], 'em' => [], 'i' => [],
        'u' => [], 's' => [], 'ul' => [], 'ol' => [], 'li' => [], 'blockquote' => [], 'hr' => [], 'code' => [], 'pre' => [],
        'a' => ['href', 'title'], 'img' => ['src', 'alt', 'width', 'height'], 'figure' => [], 'figcaption' => [], 'span' => [],
    ];
    $drop = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'svg', 'math', 'template', 'noscript', 'link', 'meta', 'base'];

    $doc = new DOMDocument();
    libxml_use_internal_errors(true);
    $doc->loadHTML('<?xml encoding="UTF-8"><div id="__root">' . $html . '</div>', LIBXML_HTML_NOIMPLIED | LIBXML_HTML_NODEFDTD | LIBXML_NONET);
    libxml_clear_errors();
    $root = $doc->getElementsByTagName('div')->item(0); // our wrapper
    if (!$root) return '';

    $walk = function (DOMNode $node) use (&$walk, $allowed, $drop, $doc) {
        for ($child = $node->firstChild; $child !== null; $child = $next) {
            $next = $child->nextSibling;
            if ($child instanceof DOMComment || $child instanceof DOMProcessingInstruction) { $node->removeChild($child); continue; }
            if (!($child instanceof DOMElement)) continue;
            $tag = strtolower($child->tagName);
            if (in_array($tag, $drop, true)) { $node->removeChild($child); continue; }
            $walk($child);
            if ($tag === 'h1') { // posts already have an h1 (the title)
                $h2 = $doc->createElement('h2');
                while ($child->firstChild) $h2->appendChild($child->firstChild);
                $node->replaceChild($h2, $child);
                continue;
            }
            if (!isset($allowed[$tag])) { // unknown tag: keep its text, drop the tag
                while ($child->firstChild) $node->insertBefore($child->firstChild, $child);
                $node->removeChild($child);
                continue;
            }
            foreach (iterator_to_array($child->attributes) as $attr) {
                $name = strtolower($attr->name);
                if (!in_array($name, $allowed[$tag], true)) { $child->removeAttribute($attr->name); continue; }
                if ($name === 'href' || $name === 'src') {
                    $v = trim($attr->value);
                    $ok = $name === 'href' ? preg_match('#^(https?://|mailto:|/|\#)#i', $v) : preg_match('#^https://#i', $v);
                    if (!$ok) $child->removeAttribute($attr->name);
                }
            }
            if ($tag === 'a' && $child->hasAttribute('href') && preg_match('#^https?://#i', $child->getAttribute('href'))
                && stripos($child->getAttribute('href'), SITE_URL) !== 0) {
                $child->setAttribute('target', '_blank');
                $child->setAttribute('rel', 'noopener noreferrer');
            }
            if ($tag === 'img') {
                $child->setAttribute('loading', 'lazy');
                $child->setAttribute('decoding', 'async');
                if (!$child->hasAttribute('alt')) $child->setAttribute('alt', '');
            }
        }
    };
    $walk($root);

    $out = '';
    foreach ($root->childNodes as $c) $out .= $doc->saveHTML($c);
    return $out;
}

function nice_date(?string $iso): string {
    if (!$iso) return '';
    try {
        $d = new DateTime($iso);
        $d->setTimezone(new DateTimeZone('Africa/Lagos'));
        return $d->format('j M Y');
    } catch (Exception $e) { return ''; }
}

/* ── Load the post ──────────────────────────────────────────── */
$slug = isset($_GET['slug']) ? strtolower(trim((string)$_GET['slug'])) : '';
$valid = strlen($slug) <= 120 && preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/', $slug);

$fields = 'id,slug,title,excerpt,body_html,cover_image_url,cover_alt,author,published_at,updated_at,reading_minutes';
$post = null;
$failed = false;
if ($valid) {
    $rows = supabase_get('posts?select=' . $fields . '&status=eq.published&slug=eq.' . rawurlencode($slug) . '&limit=1');
    if ($rows === null) $failed = true;
    elseif (!empty($rows[0])) $post = $rows[0];
}

$more = [];
if ($post) {
    $more = supabase_get('posts?select=slug,title,excerpt,cover_image_url,cover_alt,published_at,reading_minutes&status=eq.published&slug=neq.'
        . rawurlencode($slug) . '&order=published_at.desc&limit=3') ?? [];
}

if ($post) {
    http_response_code(200);
    header('Cache-Control: public, max-age=300');
    $url = SITE_URL . '/blog/' . $post['slug'];
    $title = (string)$post['title'];
    $post['excerpt'] = (string)($post['excerpt'] ?? '');
    $post['author'] = (string)($post['author'] ?? 'TALK Team');
    $post['cover_alt'] = (string)($post['cover_alt'] ?? '');
    $desc = trim((string)$post['excerpt']) !== '' ? (string)$post['excerpt']
        : mb_substr(trim((string)preg_replace('/\s+/', ' ', strip_tags((string)$post['body_html']))), 0, 160);
    $image = !empty($post['cover_image_url']) ? (string)$post['cover_image_url'] : DEFAULT_IMAGE;
    $imageAlt = !empty($post['cover_alt']) ? (string)$post['cover_alt'] : $title;
    $pageTitle = $title . ' || TALK Blog';
    $body = clean_html((string)$post['body_html']);
} else {
    http_response_code($failed ? 503 : 404);
    header('Cache-Control: no-store');
    if ($failed) header('Retry-After: 60');
    $url = SITE_URL . '/blog/';
    $pageTitle = ($failed ? 'Blog unavailable' : 'Post not found') . ' || TALK';
    $desc = 'Stories, guides and news from TALK.';
}

$shareText = $post ? $post['title'] : '';
$enc = rawurlencode($url);
$share = [
    'whatsapp' => 'https://wa.me/?text=' . rawurlencode($shareText . ' ' . $url),
    'x' => 'https://twitter.com/intent/tweet?url=' . $enc . '&text=' . rawurlencode($shareText),
    'linkedin' => 'https://www.linkedin.com/sharing/share-offsite/?url=' . $enc,
    'facebook' => 'https://www.facebook.com/sharer/sharer.php?u=' . $enc,
];
?><!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title><?= h($pageTitle) ?></title>
  <meta name="description" content="<?= h($desc) ?>">
  <meta name="theme-color" content="#0B0B0C">
<?php if ($post): ?>
  <link rel="canonical" href="<?= h($url) ?>">
  <meta property="og:type" content="article">
  <meta property="og:url" content="<?= h($url) ?>">
  <meta property="og:title" content="<?= h($title) ?>">
  <meta property="og:description" content="<?= h($desc) ?>">
  <meta property="og:image" content="<?= h($image) ?>">
  <meta property="og:image:alt" content="<?= h($imageAlt) ?>">
  <meta property="og:site_name" content="TALK">
  <meta property="article:published_time" content="<?= h($post['published_at']) ?>">
  <meta property="article:modified_time" content="<?= h($post['updated_at']) ?>">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="<?= h($title) ?>">
  <meta name="twitter:description" content="<?= h($desc) ?>">
  <meta name="twitter:image" content="<?= h($image) ?>">
  <meta name="twitter:image:alt" content="<?= h($imageAlt) ?>">
  <script type="application/ld+json"><?= json_encode([
      '@context' => 'https://schema.org',
      '@type' => 'BlogPosting',
      'headline' => $title,
      'description' => $desc,
      'image' => $image,
      'datePublished' => $post['published_at'],
      'dateModified' => $post['updated_at'],
      'author' => ['@type' => 'Person', 'name' => $post['author']],
      'publisher' => ['@type' => 'Organization', 'name' => 'TALK Wide Technologies Ltd.', 'logo' => ['@type' => 'ImageObject', 'url' => SITE_URL . '/logo.png']],
      'mainEntityOfPage' => $url,
  ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?></script>
<?php else: ?>
  <meta name="robots" content="noindex">
<?php endif; ?>

  <link rel="shortcut icon" href="/favicon.ico">
  <link rel="icon" type="image/png" href="/Images/web/talk-icon-96.png">
  <link rel="apple-touch-icon" href="/logo.png">
  <link rel="preload" as="font" type="font/woff2" href="/fonts/inter-latin-wght-normal.woff2" crossorigin>

  <link rel="stylesheet" href="/css/home.css">
  <link rel="stylesheet" href="/css/blog.css">
  <link rel="stylesheet" href="/footer.css">

  <script>document.documentElement.classList.add("js");</script>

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

  <div class="sub-top sub-top--slim">
    <!-- HEADER:START -->
  <div class="container">
    <!-- HEADER (same as the homepage; root-absolute links for pages in subfolders) -->
    <header class="nav nav-home">
      <a href="/" class="logo-link" aria-label="TALK home"><img src="/Images/web/logo-192.png" alt="TALK Logo" class="logo-img" width="96" height="96"></a>
      <nav class="nav-center" aria-label="Main">
        <a href="/index.html">Home</a>
        <a href="/about.html">About</a>
        <a href="/blog/" class="nav-active" aria-current="page">Blog</a>
        <a href="/globe.html">Globe</a>
        <a href="/status.html">TALK Status</a>
        <a href="/help.html">Help &amp; Support</a>
        <a href="/legal.html">Legal</a>
      </nav>
      <div class="nav-controls">
        <div class="nav-actions">
          <a href="https://play.google.com/store/apps/details?id=com.talk_wide.talk" class="btn">Download</a>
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
    <a href="https://play.google.com/store/apps/details?id=com.talk_wide.talk" class="btn">Download</a>
  </div>
    <!-- HEADER:END -->
  </div>

  <main id="main">
<?php if ($post): ?>
    <article class="bg-white article">
      <div class="container">
        <header class="article__head">
          <a class="back-link" href="/blog/">← All posts</a>
          <h1><?= h($post['title']) ?></h1>
<?php if (trim((string)$post['excerpt']) !== ''): ?>
          <p class="article__excerpt"><?= h($post['excerpt']) ?></p>
<?php endif; ?>
          <div class="article__byline">
            <span class="avatar" aria-hidden="true"><?= h(mb_strtoupper(mb_substr((string)$post['author'], 0, 1))) ?></span>
            <div class="who">
              <strong><?= h($post['author']) ?></strong>
              <p class="meta"><time datetime="<?= h($post['published_at']) ?>"><?= h(nice_date($post['published_at'])) ?></time><span class="meta__dot"></span><span><?= (int)$post['reading_minutes'] ?> min read</span></p>
            </div>
          </div>
        </header>
      </div>

<?php if (!empty($post['cover_image_url'])): ?>
      <figure class="article__cover">
        <img src="<?= h($post['cover_image_url']) ?>" alt="<?= h($post['cover_alt']) ?>" fetchpriority="high">
      </figure>
<?php endif; ?>

      <div class="container">
        <div class="prose">
<?= $body ?>

        </div>

        <div class="share">
          <p class="share__label">Share this post</p>
          <div class="share__row">
            <a class="share-btn" href="<?= h($share['whatsapp']) ?>" target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" fill="#25D366" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z"/></svg>
              WhatsApp
            </a>
            <a class="share-btn" href="<?= h($share['x']) ?>" target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.2-8.3L1.8 3h6.4l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.5l11.2 14.5Z"/></svg>
              X
            </a>
            <a class="share-btn" href="<?= h($share['linkedin']) ?>" target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" fill="#0A66C2" aria-hidden="true"><path d="M20.4 2H3.6A1.6 1.6 0 0 0 2 3.6v16.8A1.6 1.6 0 0 0 3.6 22h16.8a1.6 1.6 0 0 0 1.6-1.6V3.6A1.6 1.6 0 0 0 20.4 2ZM8 19H5V9.5h3V19ZM6.5 8.2a1.7 1.7 0 1 1 0-3.5 1.7 1.7 0 0 1 0 3.5ZM19 19h-3v-4.6c0-1.1 0-2.5-1.5-2.5S12.8 13 12.8 14.3V19h-3V9.5h2.8v1.3a3.1 3.1 0 0 1 2.8-1.5c3 0 3.6 2 3.6 4.6V19Z"/></svg>
              LinkedIn
            </a>
            <a class="share-btn" href="<?= h($share['facebook']) ?>" target="_blank" rel="noopener">
              <svg viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true"><path d="M22 12a10 10 0 1 0-11.6 9.9v-7H7.9V12h2.5V9.8c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.5h-1.2c-1.2 0-1.6.8-1.6 1.6V12h2.8l-.5 2.9h-2.3v7A10 10 0 0 0 22 12Z"/></svg>
              Facebook
            </a>
            <button class="share-btn" type="button" data-copy="<?= h($url) ?>">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>
              <span>Copy link</span>
            </button>
          </div>
        </div>

        <aside class="join-box" aria-label="Join TALK">
          <img class="wordmark" src="/TALKtext.png" alt="TALK" width="345" height="94" loading="lazy">
          <h2>Find your people on campus.</h2>
          <p>See mutual friends, shared interests and who's going to what. <strong class="hi">Free for every student.</strong></p>
          <div class="join-box__ctas">
            <a href="https://play.google.com/store/apps/details?id=com.talk_wide.talk" class="btn btn--primary btn--lg">Join TALK. It’s free.</a>
            <a href="https://apps.apple.com/ng/app/talk-wide/id6820069884" data-store="ios" class="btn btn--ghost btn--lg">Get it on the App Store</a>
          </div>
        </aside>
      </div>
    </article>

<?php if ($more): ?>
    <section class="bg-cream more" aria-labelledby="more-title">
      <div class="container">
        <h2 id="more-title">More from the <span class="hl-bar">blog</span></h2>
        <div class="post-grid">
<?php foreach ($more as $m): ?>
          <a class="card card-link post-card" href="/blog/<?= h($m['slug']) ?>">
            <div class="cover<?= empty($m['cover_image_url']) ? ' cover--empty' : '' ?>">
<?php if (!empty($m['cover_image_url'])): ?>
              <img src="<?= h($m['cover_image_url']) ?>" alt="<?= h($m['cover_alt']) ?>" loading="lazy" decoding="async">
<?php endif; ?>
            </div>
            <div class="post-card__body">
              <p class="meta"><time datetime="<?= h($m['published_at']) ?>"><?= h(nice_date($m['published_at'])) ?></time><span class="meta__dot"></span><span><?= (int)$m['reading_minutes'] ?> min read</span></p>
              <h3><?= h($m['title']) ?></h3>
<?php if (trim((string)$m['excerpt']) !== ''): ?>
              <p class="excerpt"><?= h($m['excerpt']) ?></p>
<?php endif; ?>
            </div>
          </a>
<?php endforeach; ?>
        </div>
      </div>
    </section>
<?php endif; ?>

<?php else: ?>
    <section class="bg-cream">
      <div class="container notice">
        <div class="notice__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        </div>
<?php if ($failed): ?>
        <h1>The blog is taking a break.</h1>
        <p>We couldn't load this post right now. Please try again in a minute.</p>
<?php else: ?>
        <h1>We couldn't find that post.</h1>
        <p>It may have moved or been taken down. There's plenty more to read on the blog.</p>
<?php endif; ?>
        <div class="notice__actions">
          <a href="/blog/" class="btn btn--primary btn--lg">Go to the blog</a>
          <a href="/" class="btn btn--ghost btn--lg">TALK home</a>
        </div>
      </div>
    </section>
<?php endif; ?>
  </main>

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

  <script src="/js/blog-post.js" defer></script>
  <script src="/js/home.js" defer></script>
  <script src="/site.js" defer></script>
</body>
</html>
