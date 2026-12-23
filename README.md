# Sha-Desk 🎀

Your personal digital study desk — homework tracker and exam prep tool, all in one pretty place.

---

## How to Run

There's no installation, no terminal, no complicated setup. You just need a browser (Chrome, Firefox, Safari, or Edge).

**Step 1 — Set up your credentials file**

1. Find the file called `config.example.js` in this folder
2. Make a copy of it
3. Rename the copy to exactly: `config.js`
4. Open `config.js` in any text editor (Notepad, TextEdit, etc.)
5. Replace `YOUR_SUPABASE_PROJECT_URL` and `YOUR_SUPABASE_ANON_KEY` with your real values (see below)
6. Save the file

**Step 2 — Open the app**

Double-click `index.html` — it will open in your browser and you're good to go!

> If the page loads but shows a "could not connect" style error, it usually means the credentials in `config.js` aren't correct. Double-check them.

---

## How to Get Your Supabase Credentials

Supabase is the cloud database that saves all your notes and assignments. Here's how to find your keys:

1. Go to [https://supabase.com](https://supabase.com) and sign in to your account
2. Click on your project
3. In the left sidebar, click **Settings** (the gear icon at the bottom)
4. Click **API** under the Settings section
5. You'll see two things you need:
   - **Project URL** — looks like `https://xxxxxxxx.supabase.co` → copy this into `SB_URL`
   - **anon / public** key — a long string of letters and numbers → copy this into `SB_KEY`

> `config.js` is published with the website, so only ever put the **anon / publishable** key in it, never the `service_role` / secret key. With the current database policies, anyone who has this key can read and change the data.

---

## Features

- **Homework Mode** — track assignments by subject with status, deadlines, tasks, file attachments, and notes
- **Exam Prep Mode** — organize exam folders (Quiz, UTS, UAS) with study materials, source links, and a live countdown timer
- **Exam Calendar** — see all upcoming exams in a monthly view
- **Dark Mode** — click the 🌙 button in the top-right corner
- **Auto-save** — your work saves to this device as you type and syncs to Supabase; if the cloud is unreachable it keeps retrying
- **Pin important items** — right-click any assignment to pin it to the top of the sidebar

---

## File Overview

| File | What it does |
|------|-------------|
| `index.html` | The app's page structure (this is what you open) |
| `styles.css` | All the visual styling and colors |
| `app.js` | All the app logic |
| `config.js` | Supabase project URL and publishable key |
| `config.example.js` | A blank template for `config.js` — safe to share |

---

## Troubleshooting

**The page opens but nothing loads / it stays on the loading screen**
- Check that `config.js` exists and has your real credentials in it (not the placeholder text)

**It says "cloud unreachable"**
- Your edits are kept in this browser and sent automatically once Supabase answers. Don't clear the browser's site data before that.
- The usual cause is a **paused Supabase project** (free projects pause after about 7 quiet days). Open the [Supabase dashboard](https://supabase.com/dashboard), select the project and click **Resume project**. It can be resumed for one year after the pause.
- `.github/workflows/keep-supabase-awake.yml` calls the database every day to prevent this. GitHub turns scheduled workflows off after 60 days without a commit, so re-enable it in the **Actions** tab when GitHub emails you. The Pro plan never pauses.

**It says "cloud refused the save"**
- Hover over the message to see the reason. If you made a new Supabase project, run `db/schema.sql` in its SQL Editor first.

**I want to use it on a different computer**
- Copy the whole `sha_desk` folder to the other computer, including your `config.js`
- Open `index.html` there — your data loads from Supabase automatically

---

## More Info

See the [`docs/`](docs/) folder for a deeper look at how the app works:
- [`docs/architecture.md`](docs/architecture.md) — how the data and code are structured
- [`docs/style-guide.md`](docs/style-guide.md) — color palette, fonts, and CSS variable reference
