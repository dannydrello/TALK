/*
  TALK blog: Supabase connection (public values only).

  Where to find these: Supabase dashboard → your project → Project Settings → API
    • SUPABASE_URL       = "Project URL"
    • SUPABASE_ANON_KEY  = "Project API keys" → the "anon" "public" key

  The anon key is meant to be public: what it can do is limited by the
  Row Level Security rules in supabase/setup.sql.
  NEVER put the service_role key (or any other secret) in this file or anywhere in the website.

  blog/post.php and sitemap.php read these two values from this file too,
  so this is the only place they need to be pasted.
*/
window.TALK_SUPABASE = {
  SUPABASE_URL: "https://isnbvvfvwmfdtgcguihj.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlzbmJ2dmZ2d21mZHRnY2d1aWhqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0OTI2NjUsImV4cCI6MjExMzA2ODY2NX0.vDyvC-VPeO4I1NsgezZIuHNTE77g-DZaNUPKv1rH2xk",
  SITE_URL: "https://web.talk-wide.com"
};
