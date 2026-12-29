# TALK website: setup guide

This guide gets the new website (with the blog and blog emails) running on Hostinger.
Do the steps in order. You don't need to write any code.

**Words used in this guide**

- **Supabase**: the online service that stores the blog posts, images, admin logins and the email list.
- **Brevo**: the service that actually sends the blog emails.
- **Hostinger**: where the website files live.
- **hPanel**: Hostinger's control panel.
- **DNS**: the settings that tell the internet which server `web.talk-wide.com` lives on.

---

## Already done for you

These were set up with the Supabase access token you gave me. You don't need to repeat them:

| What | Status |
|---|---|
| Supabase project keys written into `js/supabase-config.js` | ✅ Done |
| Database tables, security rules and the `blog-images` storage bucket (`supabase/setup.sql`) | ✅ Done |
| Edge Functions `send-daily-batch` and `unsubscribe` deployed | ✅ Done |
| Secrets `CRON_SECRET`, `SITE_URL`, `SENDER_EMAIL` (stories@talk-wide.com) and `SENDER_NAME` (TALK) set | ✅ Done |
| Hourly email job scheduled (`supabase/cron.sql`) | ✅ Done |
| Public sign-ups turned off, so nobody can make their own admin account | ✅ Done |
| Login redirect address set to `https://web.talk-wide.com/admin/` | ✅ Done |
| **`BREVO_API_KEY` secret** | ❌ **You need to add it (step 4)** |
| **Your admin login** | ❌ **You need to create it (step 3)** |

> **Security:** when everything works, revoke the Supabase access token you shared in our chat.
> Go to supabase.com → click your avatar → **Account preferences** → **Access Tokens** → delete it.
> It gives full control of your Supabase account.

---

## Step 1: Supabase keys (already done)

The website only needs two public values. They are already in `js/supabase-config.js`:

- `SUPABASE_URL`: `https://isnbvvfvwmfdtgcguihj.supabase.co`
- `SUPABASE_ANON_KEY`: the **anon / public** key

To find them again: Supabase dashboard → your project → **Project Settings** → **API Keys** (the "Legacy API keys" tab has the `anon` key).

⚠️ **Never** put the `service_role` key, or any key called "secret", into any website file. The website does not need it.

## Step 2: Database setup (already done)

This is in `supabase/setup.sql`. You only need it again if you make a new Supabase project.
If so: Supabase → **SQL Editor** → **New query** → paste the whole file → **Run**. Then do the same with `supabase/links.sql` (visit counting). Both are safe to run more than once.

## Step 3: Create your admin login

1. Supabase → **Authentication** → **Users** → **Add user** → **Create new user**.
2. Enter your email and a strong password. Tick **Auto Confirm User**. Click **Create user**.
3. Click the new user in the list and copy its **User UID** (a long code like `3f2a…`).
4. Supabase → **SQL Editor** → **New query**, paste this with your UID in place of the capitals, then click **Run**:

   ```sql
   insert into public.admins (user_id) values ('PASTE-YOUR-USER-UID-HERE');
   ```

5. To add another admin later, repeat steps 1–4 with their email.
   To remove one: `delete from public.admins where user_id = 'THEIR-UID';`

Only people in the `admins` list can get into `/admin/`. Anyone else who logs in is signed out straight away.

## Step 4: Brevo (sends the blog emails)

### 4a. Make the account and verify your domain

1. Sign up at **brevo.com** (the free plan sends up to 300 emails a day).
2. Go to **Senders, Domains & Dedicated IPs** → **Domains** → **Add a domain** → enter `talk-wide.com`.
3. Brevo shows you a few DNS records. Add **each one, exactly as shown**, in the DNS settings for `talk-wide.com`. That is wherever your domain's DNS is managed: Hostinger hPanel → **Domains** → `talk-wide.com` → **DNS / Nameservers**, or your domain registrar.
   - **Brevo code**: a `TXT` record that proves you own the domain.
   - **DKIM**: one or two records with `_domainkey` in the name. They let inboxes check the email really came from you.
   - **SPF**: a `TXT` record on `@` containing `include:spf.brevo.com`.
     If an SPF record (`v=spf1 …`) **already exists**, don't add a second one. Add `include:spf.brevo.com` inside the existing one, before the `~all` or `-all` at the end.
   - **DMARC**: if Brevo doesn't give you one, add this yourself:
     - Type: `TXT`
     - Name: `_dmarc`
     - Value: `v=DMARC1; p=none; rua=mailto:YOUR-EMAIL@talk-wide.com`
4. Wait 15 minutes to a few hours, then click **Verify** / **Authenticate** in Brevo until every record shows green.

### 4b. Add the sender

**Senders** → **Add a sender**:

- Name: `TALK`
- Email: `stories@talk-wide.com`

This address must be able to receive Brevo's confirmation email. Hostinger email or a forwarder is fine.

(To use a different address, change the `SENDER_EMAIL` secret in step 5 to match.)

### 4c. Get the API key and give it to Supabase

1. Brevo → click your name (top right) → **SMTP & API** → **API Keys** → **Generate a new API key**. Name it "TALK blog". Copy it now; Brevo only shows it once.
2. Supabase → **Edge Functions** → **Secrets** (or Project Settings → Edge Functions) → **Add new secret**:
   - Name: `BREVO_API_KEY`
   - Value: the key you just copied
3. Click **Save**.

The Brevo key lives **only** there. Never put it in a website file.

## Step 5: Edge Functions, secrets and the daily job (already done)

You only need this section if something has to be changed or redone.

**The secrets.** See them in Supabase → **Edge Functions** → **Secrets**.

| Secret | What it is |
|---|---|
| `BREVO_API_KEY` | From step 4c |
| `CRON_SECRET` | A random password that lets the hourly job start the email function |
| `SITE_URL` | `https://web.talk-wide.com` |
| `SENDER_EMAIL` | `stories@talk-wide.com` |
| `SENDER_NAME` | `TALK` |
| `COMPANY_NAME` | *(optional)* Footer of every email. Default: "TALK Wide Technologies Ltd." |
| `COMPANY_ADDRESS` | *(optional)* Footer of every email. Default: "103A Thinkers Corner, Enugu, Nigeria". The law requires a postal address in marketing emails. |

**If you ever change `CRON_SECRET`**, open `supabase/cron.sql` and replace `PASTE-YOUR-CRON-SECRET` with the new value. Then, in the SQL Editor:

1. Delete the old copy first:

   ```sql
   delete from vault.secrets where name = 'blog_cron_secret';
   ```

2. Run the whole `cron.sql` file.

Don't save the real value in the file afterwards.

**To redeploy the functions** after editing them (needs Node.js installed), run these in a terminal in this folder:

```
npx supabase login
npx supabase functions deploy send-daily-batch --project-ref isnbvvfvwmfdtgcguihj --no-verify-jwt
npx supabase functions deploy unsubscribe --project-ref isnbvvfvwmfdtgcguihj --no-verify-jwt
```

**How sending works.** The job checks every hour. Emails only go out at the **send hour** (Lagos time) you choose on the admin **Emails** tab:

- The daily limit (default 290) is shared by every post waiting to go out, and includes test emails.
- If one send fails, it is retried once on a later day.
- You can pause or resume each post's emails from the admin page.

## Step 6: Upload the website to Hostinger

> ⚠️ **Don't overwrite what is on site.talk-wide.com without backing it up first.**
> In hPanel → **File Manager**, open the folder that site.talk-wide.com uses. Select everything, click **Compress** (zip), and **download** that zip to your computer. Keep it.

1. **Build the files.** In this project folder, double-click **`build-dist.bat`** (Windows), or run `./build-dist.sh` (Mac). It needs Node.js from nodejs.org.
   It creates a **`dist`** folder with exactly the files the website needs.
2. In hPanel → **File Manager**, open the folder for **site.talk-wide.com**. It is usually `public_html`, or a folder like `domains/site.talk-wide.com/public_html`. Check under **Websites** → **Dashboard**.
3. Open the `dist` folder on your computer and select **everything inside it**, not the `dist` folder itself. Drag it all into the File Manager window, or use **Upload** for files and folders.
   - `index.html` must end up directly in the site folder, not inside a `dist` folder.
   - The folders (`admin`, `blog`, `css`, `fonts`, `Images`, `js`, `Resources`, `unsubscribe`) must keep their names and contents.
   - If asked, overwrite **only** after you have taken the backup above.
4. **Check the hidden files arrived.** In File Manager settings, turn on **Show hidden files**. You should see `.htaccess` in the main folder and another `.htaccess` inside `admin/`. They are needed for:
   - blog post links (`/blog/your-post`);
   - `/sitemap.xml`;
   - `/unsubscribe`;
   - keeping private files private.

   If they are missing, upload them by hand from the `dist` folder.

## Step 7: Make both addresses show the same site

You want `web.talk-wide.com` and `site.talk-wide.com` to show the same files.

1. hPanel → **Domains** → **Subdomains** (inside the talk-wide.com website).
2. Create the subdomain **`web`**. Tick **Custom folder** and enter the **same folder** site.talk-wide.com uses (from step 6, item 2).
3. If hPanel won't let you pick the same folder, contact Hostinger chat and ask: *"Please make web.talk-wide.com use the same document root as site.talk-wide.com."*

Every page already tells Google the main address is `web.talk-wide.com` (the "canonical" tag), so having two addresses won't hurt search results.

## Step 8: Move web.talk-wide.com from GitHub Pages to Hostinger

Right now `web.talk-wide.com` points to GitHub Pages (the old site).

1. **First, test the new site on `https://site.talk-wide.com`** (step 10). Only continue when it works.
2. Open the DNS settings for talk-wide.com (where you added the Brevo records). Find the record named **`web`**. It is probably a `CNAME` pointing to `dannydrello.github.io`. **Delete it.**
3. Add the record Hostinger tells you to use for the `web` subdomain. Usually that is either:
   - an `A` record, Name `web`, pointing to your Hostinger server IP (hPanel → **Websites** → **Dashboard** → shows the IP); or
   - a `CNAME` to the address Hostinger gives you.
4. Wait up to a few hours. You can check progress at dnschecker.org by searching `web.talk-wide.com`.
5. When `web.talk-wide.com` shows the new site:
   - **GitHub:** turn off GitHub Pages. Open the repo **Settings** → **Pages** → set Source to **None**, and remove the custom domain.
   - **Merge:** on GitHub, open a pull request from **`hostinger-redesign`** into **`main`** and merge it.

## Step 9: HTTPS (the padlock)

1. hPanel → **Security** → **SSL**. Install the free SSL certificate for **web.talk-wide.com** and for **site.talk-wide.com**. It can take up to an hour after the DNS change.
2. On the same page, turn on **Force HTTPS** for both, so `http://` always becomes `https://`.

## Step 10: Test everything

Use your phone and a computer.

**Website**

- [ ] `https://site.talk-wide.com` (later also `https://web.talk-wide.com`) shows the new homepage.
- [ ] All the menu links work, including **Blog**.

**Admin and posting**

- [ ] `/admin/` shows a login box. Log in with the account from step 3.
- [ ] **Posts** → **New post**: add a cover image, title and some text → **Save draft**.
- [ ] Open `/blog/` in a private/incognito window. The draft must **not** appear there.
- [ ] Click **Preview**, then **Publish**. The post now appears on `/blog/` and opens at `/blog/your-slug`.

**Sharing previews**

- [ ] Paste the post link into WhatsApp. You should see the cover image, title and summary in the preview.

**Emails**

- [ ] **Subscribers** tab: import a small CSV with your own email to check it works (columns: `email`, and optionally `name`).
- [ ] Open a post in the editor and click **Send test email to me**. Check the email looks right and the **Read the post** button works.
- [ ] Click the **Unsubscribe** link in that email. You should see "You've been unsubscribed…". Then click **Resubscribe**.

**Search engines**

- [ ] `/sitemap.xml` lists the pages and your post.
- [ ] `/robots.txt` blocks `/admin/`.

## Step 11: Updating the site later

- **New blog posts:** just use `/admin/`. You don't upload anything.
- **Changing pages, text or images:**
  1. Edit the files in this folder.
  2. Commit and push to GitHub.
  3. In Hostinger, redeploy from GitHub. Don't edit files directly on Hostinger: a redeploy can overwrite them.
- **The header or footer:** edit `_partials/footer.html` or `_partials/header-sub.html`, then run `node _tools/sync-footer.mjs` before building. That copies the change into every page.
- **Saving your work:** commit your changes to git and push them, so GitHub keeps a copy.

## Smart download link and QR codes

**The link:** `https://web.talk-wide.com/get`. Every **Download** and **Join TALK** button on the site uses it.

- iPhones and iPads go straight to the App Store.
- Android phones go straight to Google Play.
- Computers see a page with both store badges and a QR code.

**Changing the store links:** edit the top of **`site.js`**:

- `APP_STORE_URL`
- `PLAY_STORE_URL`
- optionally `APP_STORE_PROVIDER_TOKEN`

That one file is used by both the website and `/get`.

**Tracking where people come from:** add `?ref=` to the link, for example `web.talk-wide.com/get?ref=poster-unec`. Use letters, numbers, `-`, `_` and `.` only. `utm_source`, `utm_medium` and `utm_campaign` also work.

- The tag is passed to Google Play (as `referrer`) and the App Store (as `ct`).
- Apple only shows `ct` campaigns if `APP_STORE_PROVIDER_TOKEN` is filled in (see "Billboard and flyer QR codes" below).
- Visit counts are in **/admin/ → Downloads**: last 30 days, by device and by `ref`.

**QR codes** are in the **`qr/`** folder. All of them point to `https://web.talk-wide.com/get`.

| File | Use it for |
|---|---|
| `talk-get-qr.svg` | Designers and any size of print (vector) |
| `talk-get-qr.png` | 2460 × 2460 px, for documents and social posts |
| `talk-get-print.pdf` | A6 card: QR + "Scan to get TALK". Print as is, or scale up for posters |
| `talk-get-print.png` / `.svg` | The same card as an image |

For a QR that tracks one poster, add a short link for it (next section) and make the QR code from that link.

## Billboard and flyer QR codes (/b1, /b2, /f1)

| Printed link | Saved as (ref) | Name in the admin |
|---|---|---|
| `web.talk-wide.com/b1` | `unec-banner1` | UNEC billboard 1 |
| `web.talk-wide.com/b2` | `unec-banner2` | UNEC billboard 2 |
| `web.talk-wide.com/f1` | `flyers` | Flyers |

Each one works like `/get` and counts the scan. A code that isn't in the list opens plain `/get`.

### Turn it on (once)

1. **Database first.** Supabase → **SQL Editor** → **New query** → paste all of `supabase/links.sql` → **Run**. Your earlier `/get` visits are copied over.
2. **Then the website.** In Hostinger, redeploy from GitHub.
3. **Check it.** Scan each printed code with a phone. Then open **/admin/ → Links**. Your scans should be there within a few seconds.

The first scan creates a file called `get/salt.php` on Hostinger. Leave it there and don't share it. It lets the site count unique people without saving anyone's IP address.

### Store links and the App Store provider token

All three are at the top of **`site.js`**, between the double quotes:

- `APP_STORE_URL` and `PLAY_STORE_URL`: already filled in.
- `APP_STORE_PROVIDER_TOKEN`: **you need to add this.** Until you do, Apple won't show installs per billboard. To find it:
  1. App Store Connect → **Analytics** → your app → **Acquisition** → **Campaigns**.
  2. Generate a campaign link, with any name.
  3. In the link it gives you, copy the number after `pt=`. It is the same for every campaign.

  If there is no button to create a campaign, the app doesn't have enough analytics data yet. Try again after more downloads.

After changing `site.js`, commit and push it to GitHub, then redeploy in Hostinger.

### Where to see scans and installs

- **Scans:** /admin/ → **Links**. Pick the dates, compare placements, export a CSV.
- **Android installs:** Google Play Console → your app → **Grow** → **Store performance** → **Store analysis**. Filter the traffic source to **Ads and referrals**, then look at the **UTM source** breakdown (`unec-banner1`, `unec-banner2`, `flyers`). The **UTM campaign** is `unec_launch`.
- **iPhone installs:** App Store Connect → **Analytics** → your app → **Acquisition** → **Campaigns**. Each placement appears under its ref. Apple shows a campaign only after at least 24 hours and 5 first-time downloads.

### Set the start dates

Open **`get/placements.js`** and put the day each one went up in `start`, for example `start: "2026-12-20"`. This makes "Unique people per day live" fair. If it is left as `""`, the day of the first scan is used.

### Add a new placement

1. In `get/placements.js`, copy a line and change it:

   ```
   { code: "b3", ref: "unec-banner3", label: "UNEC billboard 3", start: "2027-01-15" },
   ```

   The code must be one or two letters and then a number. The ref can be up to 40 characters.
2. Commit and push the change to GitHub, then redeploy in Hostinger.
3. Open `web.talk-wide.com/b3` on your phone to test it. **Only then** print the QR code.

Never change the code or ref of something already printed.

### What the numbers mean

- **Total scans** counts every visit. Link previews and search engines are not counted.
- **Unique people** is an estimate. Phones of the same model on the same mobile network or Wi-Fi can look like one person. One phone that switches from Wi-Fi to mobile data can look like two.
- Someone who scans on two different days counts once on each day.
- Visits from before this update have no unique-person code, so they only add to the scans.
