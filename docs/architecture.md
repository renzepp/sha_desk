# Sha-Desk — Architecture Overview

This document explains how the app is built, for anyone curious about the code or wanting to make changes.

---

## Big Picture

Sha-Desk is a **static single-page application** — there's no server, no compilation step, and no framework. It's plain HTML, CSS, and JavaScript that runs entirely in your browser.

Data is saved to **Supabase**, a hosted database service, so your work syncs across devices and browsers automatically.

```
Browser
 ├── index.html   (page structure)
 ├── styles.css   (visual styling)
 ├── config.js    (your private Supabase credentials)
 └── app.js       (all logic)
       │
       └── Supabase REST API  (cloud database)
```

---

## Data Model

Data is stored in the relational tables from `db/schema.sql`. In memory it is nested, roughly like this:

```json
{
  "subjects": [
    {
      "id": "abc123",
      "name": "Calculus",
      "icon": "🧮",
      "open": true,
      "driveUrl": "https://...",
      "assignments": [
        {
          "id": "def456",
          "name": "Problem Set 3",
          "icon": "🎀",
          "status": "on-progress",
          "startDate": "2025-03-01T00:00",
          "deadline": "2025-03-07T23:59",
          "submitLink": "",
          "materialFiles": [],
          "materialLinks": [],
          "questionFiles": [],
          "questionLinks": [],
          "tasks": [],
          "notes": "",
          "folderFiles": [],
          "pinned": false
        }
      ],
      "examFolders": [
        {
          "id": "ghi789",
          "type": "uts",
          "name": "UTS Calculus",
          "icon": "📖",
          "examDate": "2025-04-10T08:00",
          "room": "Room B-201",
          "sources": { "book": "", "ppt": "", "collection": "" },
          "materials": [],
          "notes": ""
        }
      ]
    }
  ],
  "examEvents": [
    {
      "id": "jkl012",
      "folderId": "ghi789",
      "date": "2025-04-10",
      "time": "08:00",
      "room": "Room B-201"
    }
  ]
}
```

---

## State Management

State lives in global JavaScript variables at the top of `app.js`:

| Variable | What it holds |
|----------|-------------|
| `subjects` | Array of all subjects (the main data model) |
| `examEvents` | Array of calendar events |
| `mode` | Current mode: `'hw'` or `'exam'` |
| `activeSid` / `activeAid` | ID of the currently open homework subject / assignment |
| `activeESid` / `activeEFid` | ID of the currently open exam subject / folder |

When you interact with the app (click something, type in a field), the JavaScript:
1. Mutates the relevant global array/object
2. Calls `save()`, which writes to `localStorage` at once and syncs to Supabase 400ms later
3. Calls the appropriate render function to update what you see

---

## Persistence

The sync layer in `app.js` compares two flat snapshots: `cur` (what is on screen) and `_base` (what Supabase has confirmed). Any difference is a pending change.

- **Every edit** writes `cur` and `_base` to `localStorage` (`sha-state-v2`). File contents go to IndexedDB (`sha-desk`), because `localStorage` only holds about 5 MB.
- **Sync** sends only pending rows. A row counts as saved only after Supabase answers with success.
- **Failures** are retried with a growing delay (2s up to 60s), when the network returns, and on the next visit. The indicator stays visible until the cloud has everything.
- **On load** the cloud is merged with pending local changes, so an old cloud copy never overwrites unsaved work. If the same row was edited on two devices, the last one to sync wins.
- **Recovery**: data from the previous version's `sha-backup`, or from another Supabase project, is kept aside and offered in a bar at the bottom.

---

## Rendering Approach

There is no virtual DOM or reactive framework. Every state change triggers a **full re-render** of the affected area:

- `renderSidebar()` — rebuilds the entire left sidebar
- `renderHW(sid, aid)` — rebuilds the main content area for a homework assignment
- `renderExam(sid, fid)` — rebuilds the main content area for an exam folder
- `renderCalContent()` — rebuilds the calendar grid inside the modal

After setting `innerHTML`, the corresponding `_bind*()` function wires up all event listeners.

---

## Mode Switching

The app has two modes, toggled at startup via a splash screen:

- **Homework mode** (`body` has no special class) — pink theme, assignment tracking
- **Exam mode** (`body.exam-mode`) — purple-tinted theme, exam folders and materials

Night mode is handled separately by toggling `body.night`. All four combinations are supported via CSS variables.

---

## Files at a Glance

| File | Role |
|------|------|
| `index.html` | Static HTML shell: modals, sidebar container, header, script tags |
| `styles.css` | All CSS — variables, layout, component styles, themes, responsive |
| `config.js` | Two constants: `SB_URL` and `SB_KEY` (loaded before `app.js`) |
| `app.js` | Everything else: data normalization, Supabase I/O, rendering, event handling |
