<?php
/*
  /sitemap.xml  →  /sitemap.php  (see /.htaccess)
  Lists the main pages plus every published blog post (read from Supabase
  with the public anon key in /js/supabase-config.js).
*/
declare(strict_types=1);

const SITE_URL = 'https://web.talk-wide.com';

$pages = [
    ['/', '1.0', 'weekly'],
    ['/about.html', '0.8', 'monthly'],
    ['/blog/', '0.9', 'daily'],
    ['/founding.html', '0.7', 'monthly'],
    ['/globe.html', '0.6', 'weekly'],
    ['/status.html', '0.6', 'monthly'],
    ['/help.html', '0.6', 'monthly'],
    ['/safety.html', '0.5', 'monthly'],
    ['/contact.html', '0.5', 'monthly'],
    ['/careers.html', '0.5', 'monthly'],
    ['/press.html', '0.5', 'monthly'],
    ['/legal.html', '0.4', 'yearly'],
    ['/child-safety.html', '0.4', 'yearly'],
    ['/account-deletion.html', '0.4', 'yearly'],
];

function supabase_posts(): array {
    $js = (string)@file_get_contents(__DIR__ . '/js/supabase-config.js');
    preg_match('/SUPABASE_URL:\s*"([^"]+)"/', $js, $u);
    preg_match('/SUPABASE_ANON_KEY:\s*"([^"]+)"/', $js, $k);
    if (empty($u[1]) || empty($k[1])) return [];
    $url = rtrim($u[1], '/') . '/rest/v1/posts?select=slug,updated_at&status=eq.published&order=published_at.desc&limit=5000';
    $headers = ['apikey: ' . $k[1], 'Authorization: Bearer ' . $k[1]];
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers, CURLOPT_TIMEOUT => 8]);
        $body = curl_exec($ch);
        $ok = curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200;
        curl_close($ch);
    } else {
        $body = @file_get_contents($url, false, stream_context_create(['http' => ['header' => implode("\r\n", $headers), 'timeout' => 8]]));
        $ok = $body !== false;
    }
    $data = $ok ? json_decode((string)$body, true) : null;
    return is_array($data) ? $data : [];
}

header('Content-Type: application/xml; charset=utf-8');
header('Cache-Control: public, max-age=3600');

echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";
foreach ($pages as [$path, $priority, $freq]) {
    echo "  <url><loc>" . htmlspecialchars(SITE_URL . $path, ENT_XML1) . "</loc><changefreq>$freq</changefreq><priority>$priority</priority></url>\n";
}
foreach (supabase_posts() as $p) {
    if (empty($p['slug']) || !preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/', $p['slug'])) continue;
    $lastmod = !empty($p['updated_at']) ? substr((string)$p['updated_at'], 0, 10) : '';
    echo '  <url><loc>' . htmlspecialchars(SITE_URL . '/blog/' . $p['slug'], ENT_XML1) . '</loc>'
        . ($lastmod ? "<lastmod>$lastmod</lastmod>" : '') . "<changefreq>monthly</changefreq><priority>0.7</priority></url>\n";
}
echo "</urlset>\n";
