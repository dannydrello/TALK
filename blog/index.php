<?php
/*
  /blog/ with the post list already in the page, so Google and other search engines
  can read it without running JavaScript. (.htaccess sends /blog/ here.)

  The page itself is blog/index.html: edit that file, not this one. This file only
  fills in the list and adds the search data (schema.org). If Supabase doesn't
  answer, visitors get the normal page and js/blog.js loads the posts.
  Keep the cards here the same as the ones in js/blog.js.
*/
declare(strict_types=1);

const SITE_URL = 'https://web.talk-wide.com';

function h(?string $s): string {
    return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function latest_posts(): array {
    $js = (string)@file_get_contents(__DIR__ . '/../js/supabase-config.js');
    preg_match('/SUPABASE_URL:\s*"([^"]+)"/', $js, $u);
    preg_match('/SUPABASE_ANON_KEY:\s*"([^"]+)"/', $js, $k);
    if (empty($u[1]) || empty($k[1]) || !function_exists('curl_init')) return [];
    $ch = curl_init(rtrim($u[1], '/') . '/rest/v1/posts?select=slug,title,excerpt,cover_image_url,cover_alt,author,published_at,reading_minutes'
        . '&status=eq.published&order=published_at.desc&limit=10');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => ['apikey: ' . $k[1], 'Authorization: Bearer ' . $k[1]],
        CURLOPT_CONNECTTIMEOUT => 2,
        CURLOPT_TIMEOUT => 3,
    ]);
    $body = curl_exec($ch);
    if (curl_getinfo($ch, CURLINFO_HTTP_CODE) !== 200) return [];
    $data = json_decode((string)$body, true);
    if (!is_array($data)) return [];
    return array_values(array_filter($data, fn($p) => is_array($p) && !empty($p['title']) && preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/', (string)($p['slug'] ?? ''))));
}

function meta(array $p): string {
    $date = '';
    try {
        $date = (new DateTime((string)$p['published_at']))->setTimezone(new DateTimeZone('Africa/Lagos'))->format('j M Y');
    } catch (Throwable $e) {}
    return '<p class="meta"><time datetime="' . h($p['published_at']) . '">' . h($date) . '</time><span class="meta__dot"></span><span>'
        . (int)($p['reading_minutes'] ?: 1) . ' min read</span></p>';
}

function cover(array $p, string $sizes, bool $eager = false): string {
    if (empty($p['cover_image_url'])) return '<div class="cover cover--empty"></div>';
    return '<div class="cover"><img src="' . h($p['cover_image_url']) . '" alt="' . h($p['cover_alt']) . '" decoding="async"'
        . ($eager ? '' : ' loading="lazy"') . ' sizes="' . h($sizes) . '"></div>';
}

function excerpt(array $p): string {
    return empty($p['excerpt']) ? '' : '<p class="excerpt">' . h($p['excerpt']) . '</p>';
}

function featured_card(array $p): string {
    return '<a class="card card-link featured" href="/blog/' . h($p['slug']) . '">' . cover($p, '(min-width: 900px) 640px, 100vw', true)
        . '<div class="featured__body"><span class="featured__tag">Latest</span>' . meta($p) . '<h2>' . h($p['title']) . '</h2>' . excerpt($p)
        . '<span class="read-link">Read the post <span>→</span></span></div></a>';
}

function card(array $p): string {
    return '<a class="card card-link post-card" href="/blog/' . h($p['slug']) . '">' . cover($p, '(min-width: 1000px) 400px, (min-width: 640px) 50vw, 100vw')
        . '<div class="post-card__body">' . meta($p) . '<h3>' . h($p['title']) . '</h3>' . excerpt($p) . '</div></a>';
}

function json_ld(array $posts): string {
    $data = [
        '@context' => 'https://schema.org',
        '@type' => 'Blog',
        'name' => 'The TALK blog',
        'url' => SITE_URL . '/blog/',
        'publisher' => ['@type' => 'Organization', 'name' => 'TALK Wide Technologies Ltd.', 'logo' => SITE_URL . '/logo.png'],
        'blogPost' => array_map(fn($p) => array_filter([
            '@type' => 'BlogPosting',
            'headline' => $p['title'],
            'url' => SITE_URL . '/blog/' . $p['slug'],
            'datePublished' => $p['published_at'],
            'description' => $p['excerpt'],
            'image' => $p['cover_image_url'],
            'author' => ['@type' => 'Organization', 'name' => $p['author'] ?: 'TALK Team'],
        ]), $posts),
    ];
    return '<script type="application/ld+json">' . json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_INVALID_UTF8_SUBSTITUTE) . '</script>';
}

$html = (string)file_get_contents(__DIR__ . '/index.html');
try {
    $posts = latest_posts();
    if ($posts) {
        $list = '<div id="featured">' . featured_card($posts[0]) . "</div>\n"
            . '        <div class="post-grid" id="postGrid" aria-live="polite">' . implode('', array_map('card', array_slice($posts, 1))) . "</div>\n        ";
        $filled = preg_replace_callback('#<div id="featured">.*?(?=<p class="list-note")#s', fn() => $list, $html, 1, $count);
        if ($count === 1) $html = str_replace('</head>', '  ' . json_ld($posts) . "\n</head>", $filled);
    }
} catch (Throwable $e) {
    error_log('TALK blog list: ' . $e->getMessage()); // visitors still get the normal page
}
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: public, max-age=300');
echo $html;
