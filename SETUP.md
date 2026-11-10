# Mu'een — Setup guide

This guide sets up every outside service Mu'een needs and fills in your `.env` file. Do the steps in order. It takes about an hour. You only need a web browser, a Google account and a text editor.

**Before you start:**

1. In the project folder, copy the template: `cp .env.example .env`. You will paste values into `.env` as you go.
2. `.env` is listed in `.gitignore`, so it is never committed. **Never paste a key into any other file, a chat, or a screenshot.**
3. Two kinds of variables exist:
   - Variables **without** `VITE_` are **server secrets**. They stay on the server only (NFR-17).
   - Variables **with** `VITE_` are built into the browser app, so anyone can read them. Only the Supabase URL, the publishable key and the API address go there. **Never put a secret behind a `VITE_` name.**

Dashboards change their layout from time to time. If a button has moved, look for the same words nearby; the setting names below are the ones each provider uses in its documentation (checked 2026-11-04).

---

## 1. Supabase (database, file storage, sign-in)

### 1.1 Create the project

1. Go to <https://supabase.com/dashboard> and sign in (you can sign in with GitHub or email).
2. Click **New project**.
3. Fill in:
   - **Name:** `muaeen`
   - **Database password:** click **Generate a password**, then **copy it into a password manager now**. You need it in step 1.3 and Supabase will not show it again.
   - **Region:** the region closest to Madinah, e.g. **Middle East (Bahrain)** if offered, otherwise **Central EU (Frankfurt)**.
   - **Plan:** Free.
4. Click **Create new project** and wait about two minutes until the dashboard says the project is ready.

### 1.2 Project URL and API keys

Supabase now has two kinds of keys. The old `anon` and `service_role` keys are being retired at the end of 2026, so Mu'een uses the new ones (see DECISIONS.md D11):

| New key | Starts with | Who may see it | Goes into |
|---|---|---|---|
| **Publishable key** | `sb_publishable_` | Anyone (it is in the browser) | `SUPABASE_ANON_KEY` **and** `VITE_SUPABASE_ANON_KEY` |
| **Secret key** | `sb_secret_` | Only the server. It bypasses all security rules. | `SUPABASE_SERVICE_ROLE_KEY` |

Steps:

1. In your project, click **Project Settings** (gear icon, bottom of the left sidebar) → **API Keys**.
2. Under **Publishable key**, copy the key (`sb_publishable_…`). Paste it into `.env` as both:
   ```
   SUPABASE_ANON_KEY=sb_publishable_...
   VITE_SUPABASE_ANON_KEY=sb_publishable_...
   ```
3. Under **Secret keys**, click the eye / **Reveal** button on the `default` secret key (create one with **Add new secret key** if the list is empty), copy it and paste:
   ```
   SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
   ```
4. Find the **Project URL**: click **Connect** at the top of the page (or **Project Settings → Data API**). It looks like `https://abcdefghijklmnop.supabase.co`. Paste it twice:
   ```
   SUPABASE_URL=https://abcdefghijklmnop.supabase.co
   VITE_SUPABASE_URL=https://abcdefghijklmnop.supabase.co
   ```
   The part before `.supabase.co` (here `abcdefghijklmnop`) is your **project ref**. You will need it for Google sign-in in step 1.7.

> If a tutorial asks you for a long key starting with `eyJ…`, it was written for the old keys. Use the new ones above.

### 1.3 Database connection string (Session pooler)

The server talks to PostgreSQL directly for the job queue and for vector search, so it needs a connection string.

**Why the Session pooler and not the direct connection:**
Supabase's *direct* connection (`db.<ref>.supabase.co:5432`) is reachable only over **IPv6** (unless you buy the IPv4 add-on). Many hosting platforms, including Railway, and many home and university networks connect out over **IPv4 only**, so the direct connection fails there with a "could not connect" / "network unreachable" error. The **Session pooler** is reachable over IPv4 on every plan, keeps one real database session per client connection (so the job queue's long-lived connections and prepared statements work), and is what Supabase recommends for a long-running server on an IPv4 network. (The *Transaction* pooler on port 6543 is meant for short-lived serverless functions and does not keep a session, so it is not suitable for the job queue.)

Steps:

1. Click **Connect** at the top of the project page.
2. Choose the **Connection String** tab, type **URI**.
3. Under **Method**, choose **Session pooler**.
4. Copy the string. It looks like:
   ```
   postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```
   Copy the host exactly as shown; it cannot be guessed from the project ref.
5. Replace `[YOUR-PASSWORD]` (including the brackets) with the database password from step 1.1. If the password contains `@`, `:`, `/`, `?` or `#`, either generate a new password without them (**Project Settings → Database → Reset database password**) or URL-encode those characters.
6. Paste into `.env`:
   ```
   DATABASE_URL=postgresql://postgres.abcdefghijklmnop:yourpassword@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```

### 1.4 Enable pgvector

1. Left sidebar → **Database** → **Extensions**.
2. Type `vector` in the search box.
3. Turn on the toggle for **vector**. When asked for a schema, choose **extensions** and confirm.

(The project's migrations will also run `create extension if not exists vector`, but enabling it here confirms it is available.)

### 1.5 Email sign-up and password reset

1. Left sidebar → **Authentication** → **Sign In / Providers**.
2. Make sure **Email** is enabled.
3. Open the **Email** provider and check:
   - **Enable Email provider:** on.
   - **Confirm email:** on (students confirm their address before signing in).
   - **Minimum password length:** `8` (FR-1).
   - Click **Save**.
4. Left sidebar → **Authentication** → **URL Configuration**:
   - **Site URL:** `http://localhost:5173` for now. (Change it to your Railway URL when the app is deployed; see step 1.8.)
   - **Redirect URLs** → **Add URL**, add both:
     - `http://localhost:5173/**`
     - `https://YOUR-APP.up.railway.app/**` (replace `YOUR-APP` when you know your Railway URL; you can add it later)
   - Click **Save**.

   These links are where confirmation and password-reset emails send the student back to (FR-4).

### 1.6 Email delivery (custom SMTP) — required for real students

Supabase's built-in email service only sends to members of your Supabase team and at most **2 emails per hour**. Any other student would never receive the confirmation or password-reset email. Configure your own sender (DECISIONS.md D12). The simplest option for a student project is a Gmail account:

1. Use a Gmail account for the project (for example a new `muaeen.project@gmail.com`).
2. Turn on 2-Step Verification for it: <https://myaccount.google.com/security> → **2-Step Verification**.
3. Create an app password: <https://myaccount.google.com/apppasswords> → name it `Supabase` → **Create** → copy the 16-character password.
4. In Supabase: left sidebar → **Authentication** → **Emails** → **SMTP Settings** → turn on **Enable Custom SMTP** and fill in:
   - **Sender email:** your Gmail address
   - **Sender name:** `Mu'een`
   - **Host:** `smtp.gmail.com`
   - **Port:** `465`
   - **Username:** your Gmail address
   - **Password:** the 16-character app password
   - Click **Save**.
5. Under **Authentication → Rate Limits**, the email limit can now be raised (for example to 30 per hour).

These values are entered in the Supabase dashboard only. They do **not** go into `.env`.

### 1.7 Google sign-in (FR-2)

This has two halves: create an OAuth client in Google Cloud, then paste its ID and secret into Supabase.

**A. Google Cloud project**

1. Go to <https://console.cloud.google.com/>.
2. At the top, click the project picker → **New project** → name `muaeen` → **Create**. Make sure the new project is selected afterwards. (Section 2 uses the same project.)

**B. Consent screen (what students see when they choose Google)**

1. Open <https://console.cloud.google.com/auth/overview> (menu: **Google Auth Platform**) and click **Get started**.
2. **App information:** App name `Mu'een`, User support email = your email → **Next**.
3. **Audience:** **External** → **Next**.
4. **Contact information:** your email → **Next**, tick the agreement → **Continue** → **Create**.
5. **Data access** (left menu) → **Add or remove scopes** → tick `.../auth/userinfo.email`, `.../auth/userinfo.profile` and `openid` → **Update** → **Save**.
6. **Audience** (left menu): while the app is in **Testing**, only the Google accounts listed under **Test users** can sign in. Click **Add users** and add your own account, your teammate's and the instructor's (up to 100). This is enough for a university project; publishing the app is not required.

**C. OAuth client**

1. **Clients** (left menu) → **Create client**.
2. **Application type:** **Web application**. **Name:** `Mu'een web`.
3. **Authorized JavaScript origins** → **Add URI**, add:
   - `http://localhost:5173`
   - `https://YOUR-APP.up.railway.app` (add when you know it)
4. **Authorized redirect URIs** → **Add URI**, add exactly (with your project ref from step 1.2):
   - `https://abcdefghijklmnop.supabase.co/auth/v1/callback`

   This one URL serves both local development and Railway: Google always returns the student to Supabase, and Supabase then sends them on to the Site URL / Redirect URL from step 1.5. You can copy the exact callback URL from the Supabase Google provider page (step D.2).
5. Click **Create**. Copy the **Client ID** and **Client secret** (download the JSON if you want a backup; keep it out of the project folder).

**D. Supabase Google provider**

1. Supabase → **Authentication** → **Sign In / Providers** → **Google**.
2. Turn on **Enable Sign in with Google**. The page shows the **Callback URL (for OAuth)**; check it matches the redirect URI you added in C.4.
3. Paste the **Client ID** into **Client IDs** and the **Client secret** into **Client Secret (for OAuth)**.
4. Click **Save**.

The Google client ID and secret live in Supabase only. They do **not** go into `.env`.

### 1.8 Later, when you deploy to Railway

When Railway gives you the app's address (e.g. `https://muaeen-production.up.railway.app`):

1. Supabase → **Authentication → URL Configuration**: set **Site URL** to that address and make sure `https://<that address>/**` is in **Redirect URLs**.
2. Google Cloud → **Google Auth Platform → Clients → Mu'een web**: add the address to **Authorized JavaScript origins**.
3. In Railway's **Variables** tab, add the same variables as your `.env`. Leave `VITE_API_URL` empty: the Railway web service serves the app and the API on the same address. Also set `NODE_ENV=production` (both services): the API then redirects any plain-HTTP request to HTTPS (NFR-13).
4. **Run the worker too.** The app is two processes from the same code (Arch §11): the **API** (the pages, REST, live streams) and the **worker**, which reads uploaded files, transcribes recordings and runs the agents. Without the worker, every upload stays **Waiting**. `npm start` (`scripts/start.mjs`) chooses with the variable `APP_ROLE`:
   - **One app (simplest):** add `APP_ROLE=all` to the app's variables and redeploy. Both processes run in the same container; if one stops, both stop so the host restarts the app, and unfinished jobs resume. Leave any custom run/start command empty. On **Dokploy**: the app → **Environment** → add `APP_ROLE=all` → **Save** → **Deploy**; in **Advanced → Run Command** the field must be empty.
   - **Two apps:** leave `APP_ROLE` unset on the web app, and create a second app from the same repository and branch with the same variables plus `APP_ROLE=worker` (no domain, no custom command).
   The log then shows `[worker] started; waiting for jobs` (and the ffmpeg version) as well as `[api] listening on …`.

---

## 2. Google Cloud: YouTube Data API v3 (FR-64)

Use the same Google Cloud project as in 1.7.

1. Open <https://console.cloud.google.com/apis/library> (menu: **APIs & Services → Library**).
2. Search **YouTube Data API v3**, open it, click **Enable**.
3. Go to **APIs & Services → Credentials** → **+ Create credentials** → **API key**.
4. Copy the key. Then click **Edit API key** (or the key's name):
   - **API restrictions:** **Restrict key** → tick only **YouTube Data API v3** → **Save**.
   - **Application restrictions:** leave **None** (the key is used by our server, not a website).
5. Paste into `.env`:
   ```
   YOUTUBE_API_KEY=...
   ```

**Quota:** the default free allowance is **100 search calls per day** (plus 10,000 units for other calls). Mu'een searches in English and Arabic per topic and stores the results (FR-65), so each topic is searched only once; a large course may take more than one day to fill all its video recommendations.

---

## 3. Other keys

### 3.1 OpenRouter (AI models and embeddings)

1. Go to <https://openrouter.ai> and sign in.
2. Add credit: <https://openrouter.ai/settings/credits> → **Add credits** (the models chosen in DECISIONS.md D4 are paid; a few US dollars is enough for development).
3. Create the key: <https://openrouter.ai/settings/keys> → **Create key** → name `muaeen-server`. Optionally set a **credit limit** for the key (e.g. 10 USD) so a bug can never spend more.
4. Copy the key (`sk-or-v1-…`); it is shown only once.
5. Paste into `.env`:
   ```
   OPENROUTER_API_KEY=sk-or-v1-...
   ```

The model variables (`MODEL_*`, `EMBEDDING_MODEL`) are already filled in `.env.example` with the choices from DECISIONS.md D4–D5. Leave them as they are unless we change a decision.

### 3.2 Tavily (written references, FR-64)

1. Go to <https://app.tavily.com> and sign up (free plan: 1,000 credits per month, no card).
2. On the dashboard, under **API Keys**, copy the default key (`tvly-…`) or click **+** to create one named `muaeen`.
3. Paste into `.env`:
   ```
   TAVILY_API_KEY=tvly-...
   ```

### 3.3 Deepgram (speech-to-text, DECISIONS.md D1)

1. Go to <https://console.deepgram.com/signup> and create an account. You receive **$200 free credit**; no card is needed.
2. Sign up creates your first project. Use the **Projects** drop-down at the top-left to make sure it is selected.
3. Click **Settings** → **API Keys** → **Create a New API Key**:
   - **Friendly name:** `muaeen-server`
   - **Permissions:** **Member** (enough for transcription)
   - **Expiration:** **Never** (or the end of the semester)
   - Click **Create Key**.
4. Copy the **key secret** now; Deepgram will not show it again.
5. Paste into `.env`:
   ```
   DEEPGRAM_API_KEY=...
   ```
   Leave `STT_PROVIDER=deepgram`, `DEEPGRAM_MODEL=nova-3` and `STT_LANGUAGE=ar` as they are.

### 3.4 ffmpeg (audio conversion, G14)

The server converts every recording with **ffmpeg** before it goes to Deepgram (uploaded files to FLAC, live audio to 16 kHz PCM).

- **Development:** install it once — Windows: `winget install Gyan.FFmpeg`; macOS: `brew install ffmpeg`; Ubuntu/Debian: `sudo apt install ffmpeg`. Check with `ffmpeg -version`. If it is not on your `PATH`, set `FFMPEG_PATH` in `.env` to the full path of the program.
- **Railway:** nothing to do. `railpack.json` (Railpack, Railway's current builder) and `nixpacks.toml` (the older builder) in the repository install ffmpeg in both services.
- The worker prints the ffmpeg version when it starts, or an error if it cannot find it (recordings then fail with a clear message).

### 3.5 Measuring transcription (NFR-3, NFR-12)

Put lecture recordings in `samples/` (mp3, m4a, wav or webm), each with a careful reference transcript of the same name (`lecture-1.mp3` + `lecture-1.txt`), then run `npm run measure:transcription`. It writes the word error rate and the time taken to `reports/transcription-accuracy.md`. It uses your Deepgram credit.

---

## 4. Verified Quran text (DECISIONS.md D2)

The import script reads this file once; it is not called while the app runs.

1. Open <https://tanzil.net/download/>.
2. Set:
   - **Quran text type:** **Uthmani**
   - **Output file format:** **Text (with aya numbers)**
   - Leave the other check boxes at their defaults.
   - Read the **Terms of Use**, then tick **I agree with Terms of Use**.
3. Click **Download**. Save the file as `server/data/quran-uthmani.txt` in the project (create the folders if needed).
4. Do **not** edit the file. Its copyright notice at the end must stay in it (Tanzil licence: CC BY 3.0, verbatim copies only, credit "Tanzil Project" with a link to tanzil.net).
5. Optional but recommended by Tanzil: join their mailing list (link on the download page) to hear about corrections.

---

## 5. Check your `.env`

Open `.env` and confirm that every line that ends in `=` with nothing after it now has a value, except the ones marked *optional* in the comments. Then tell Claude: **".env is filled in"**.

Quick self-check:

- [ ] `SUPABASE_URL` and `VITE_SUPABASE_URL` are the same `https://….supabase.co` address.
- [ ] `SUPABASE_ANON_KEY` and `VITE_SUPABASE_ANON_KEY` are the same `sb_publishable_…` key.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` starts with `sb_secret_` and appears **nowhere** with a `VITE_` prefix.
- [ ] `DATABASE_URL` contains `pooler.supabase.com:5432` and your real password (no brackets).
- [ ] `OPENROUTER_API_KEY`, `YOUTUBE_API_KEY`, `TAVILY_API_KEY`, `DEEPGRAM_API_KEY` are filled.
- [ ] `server/data/quran-uthmani.txt` exists.
- [ ] Supabase: vector extension on; Email provider on with minimum length 8; custom SMTP saved; Google provider on; Site URL and Redirect URLs set.

## 6. Checking processing on your own material (Phase 4)

After `.env` is filled in and `samples/` holds real course files:

1. Start the app (`npm run dev`), create a course, upload the files, set the study settings and press **Build study environment**.
2. Copy the course id from the address bar (`/workspaces/<id>`), then check what was generated:

```bash
npm run verify:generated -- <course id>
```

3. Time a full run, in parallel and one agent after another (NFR-6). This makes real API calls; use a test course:

```bash
npm run measure:processing -- <course id> both
```

To try the app without any API cost, set `USE_STUB_AGENTS=true` in `.env`: the agents then answer with test data.

