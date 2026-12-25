# Finn

**A local personal finance desk** for people who want Copilot Money–, Rocket Money–, or Monarch-class budgeting without another $70–150/year SaaS subscription, and without shipping their entire ledger to someone else’s cloud.

Finn runs on your machine; **natively** (Node 22+) or in **Docker**. Your transactions live in a SQLite database you control. Bank sync uses [SimpleFIN Bridge](https://beta-bridge.simplefin.org/) (a small third-party fee; see [Bank sync & cost](#bank-sync--cost)). AI features use **models you bring**: a local OpenAI-compatible server, or your own API keys. Natural-language ledger questions go through **Ask Finn** in the desk, or **MCP** to whatever client you already use (Cursor, Claude Desktop, a local agent, etc.).

**Amounts:** **negative = money out**, **positive = money in** (same convention in the UI, Ask, and MCP SQL).

**Default URL:** [http://127.0.0.1:1688](http://127.0.0.1:1688). The desk also answers on `localhost`, this machine’s hostname, and LAN addresses on the same port.

Procedural walkthrough (FedTerm, Terminal, PowerShell, Docker, wizard, troubleshooting): **[onboarding.md](./onboarding.md)**.

---

## Why I built Finn

I didn’t set out to build “another budgeting app.” I set out to stop renting one.

Like a lot of people who care about their money, I tried the polished paid desks: Copilot Money, Rocket Money, Monarch, and the usual cast. They’re good products. The transaction lists feel fast. Categorization mostly works. The charts look expensive because they _are_ expensive. And every year the invoice shows up again for the privilege of looking at **my** accounts.

What bothered me wasn’t only the price. It was the shape of the deal:

- My household ledger lived on someone else’s servers.
- Features I actually used (reviewing spend, soft budgets, recurrings, “what did we spend on dining last year?”) were bundled with features I didn’t (bill negotiation theater, credit-score side quests, upsells).
- When I wanted an honest AI answer about my own history, I still had to trust a vendor’s chat stack with the most intimate dataset I own.

“Finn” started as a way to talk about money with tools I already controlled; then grew into a full **desk**: transactions, categories, accounts, rules, Ask chat, and vault-locked bank credentials, on my machine, for as long as I keep the files.

The important part for everyone else is the protocol: expose Finn over MCP to _your_ local AI or agent, and plug in _your_ OpenAI-compatible endpoint or API keys for helpers like category hints and duplicate review. Finn never sells you an “AI finance subscription”; it just speaks the protocols you already use.

I wanted something that felt like Copilot Money when I’m scrubbing a month of spend (dense tables, excluded categories, soft budgets), but that I could open in ten years without hoping a company still likes that product line. I wanted bank sync that is boring and explicit about cost (SimpleFIN), not magically “free” until the series-B finance team decides otherwise. And I wanted to ask “how much did we spend in 2021?” in plain language without uploading a CSV to a chatbot that forgets me tomorrow.

Finn is that desk. It’s opinionated, local-first, and deliberately incomplete in the SaaS sense: no social graph, no marketplace, no “premium tier.” Just a household ledger you can own, sync, and interrogate.

If you’ve ever exported from Copilot Money because the subscription stopped making sense, Finn has an import path for that CSV. That feature exists because I needed it.

---

## Who it’s for

- You’re paying for **Copilot Money**, **Rocket Money**, **Monarch**, **YNAB** (if you mainly want sync + review, not pure envelope methodology), or similar, and you’d rather own the data.
- You’re fine running a local web app in the browser; **Node 22+** on the host, or **Docker**; instead of a hosted SaaS site.
- You want **AI on your terms**: local models, OpenAI-compatible APIs you configure, Ask Finn in-app, and MCP into your own tools; not a hosted finance chatbot.
- You can accept that **automatic bank sync isn’t free**: SimpleFIN Bridge charges a modest subscription for connecting institutions (details below). Finn itself doesn’t take a cut.

## Who it’s not for

- You need multi-user cloud sync across phones and tablets with zero local setup.
- Your bank isn’t available through SimpleFIN (or you’re unwilling to enter transactions manually / import CSVs).
- You want a company to negotiate your cable bill or sell you insurance inside the budgeting UI.
- You expect Finn to ship and bill for its own cloud LLM. It doesn’t.

---

## What you get

| Area                     | What Finn does                                                                                                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**            | Period spend vs soft budgets (bar/area); net worth series; cash-flow Sankey or bars (optional include excluded); top categories; uncategorized review queue                                                                                        |
| **Transactions**         | Dense filterable ledger (account, category, tag, type, direction, amount, notes, recurring, duplicate status); pending vs posted; notes & tags; **category splits**; bulk edit; soft-delete / trash; manual entries; AI category hints (BYO model) |
| **Categories & budgets** | Kinds: `expense` / `income` / `transfer`; emoji; **excluded** (Copilot Money–style); **soft budgets** + optional rollover; notes; period spend                                                                                                     |
| **Accounts**             | Types: credit card, depository, investment, loan, real estate, other, manual; colors; Logo.dev logos; archive/restore; **per-account SimpleFIN transaction sync** toggle                                                                           |
| **Investments**          | Holdings from SimpleFIN (symbol, description, shares, market value, cost basis); ticker logos when Logo.dev is configured                                                                                                                          |
| **Rules**                | Match title (OR list), amount min/max, account(s); set category, kind, retitle, tags; enable/disable; drag sort; applied on sync                                                                                                                   |
| **Recurrings**           | List + calendar; weekly / biweekly / monthly; amount match bands; paid/archive; link to matching txs; create from a transaction                                                                                                                    |
| **Ask Finn**             | Built-in chat (`/ask`) for custom breakdowns and ledger Q&A; streaming; tool-calling (`finn_sql` and friends); image / PDF / text attachments; history                                                                                             |
| **Data quality**         | Duplicate scan (mechanical groups) + optional AI verify; trash with restore (~**30-day** retention); Copilot Money CSV import; export all txs CSV                                                                                                  |
| **Security**             | Vault passphrase and/or **4-digit PIN**; WebAuthn passkeys (**PRF**); auto-lock; Lock now; UI lock screen                                                                                                                                          |
| **AI (BYO)**             | On-desk helpers + Ask via your OpenAI-compatible provider; ledger Q&A via **MCP** (Cursor, Claude Desktop, local agents, etc.)                                                                                                                     |
| **Settings**             | Appearance, Budgeting, Security, Data & Storage, Import, Banks & Institutions, AI, MCP, About                                                                                                                                                      |

Sidebar: accounts grouped by type with balances; resizable/collapsible. Shell: toolbar sync, lock control, Settings.

---

## Navigation map

| Nav            | Routes                                     |
| -------------- | ------------------------------------------ |
| Top            | Dashboard, Categories, Transactions        |
| Bottom         | Accounts, Investments, Rules, Recurrings   |
| Chat           | **Ask Finn** (`/ask`)                      |
| Settings       | `/settings` (dialog sections listed above) |
| First-run only | `/setup`                                   |

`/budgets` redirects to `/categories`.

---

## Bank sync & cost

Finn does **not** talk to your bank with your password. It uses **[SimpleFIN Bridge](https://beta-bridge.simplefin.org/)**:

1. Subscribe to SimpleFIN and connect institutions there.
1. Create a **setup token** and paste it into Finn (setup wizard or Settings → Banks).
1. Finn **claims the token once**, stores the **access URL in the vault** (not the raw token forever), and syncs balances / transactions / holdings.

Optional file fallback: `config/simplefin.json` (`FINN_SIMPLEFIN_CONFIG`) with an `accessUrl` field; vault remains the source of truth for day-to-day unlock.

### What that costs (paid to SimpleFIN, not to Finn)

As listed on SimpleFIN Bridge’s site at the time of writing:

- **$1.50 + tax / month**, or
- **$15.00 + tax / year**

That covers up to **25 institutions** and **25 apps**. Prices can change; confirm on [beta-bridge.simplefin.org](https://beta-bridge.simplefin.org/).

|                        | Typical paid PFM | Finn + SimpleFIN                                         |
| ---------------------- | ---------------- | -------------------------------------------------------- |
| App subscription       | ~$70–150+/year   | **$0** (Finn is yours to run)                            |
| Bank data bridge       | Bundled / opaque | **~$15/year** to SimpleFIN                               |
| Where the ledger lives | Vendor cloud     | **Your disk** (native path or Docker volume `finn-data`) |

### Sync behavior

- Manual sync from the toolbar or Settings → Banks (including date-range / refresh connection).
- **Auto-sync** while the Node process is up: intervals `1m`, `1h` (default), `2h`, `3h`, `4h`, `6h`, `8h`, `12h`, `24h`; hourly+ schedules use minute-of-hour **`:37`** by default.
- First sync may walk history in overlapping ~40-day windows; give it time.
- Per-account: turn off transaction sync without removing the account; archived accounts are respected.
- Pending → posted twin claiming and rule application run as part of sync.
- **Rate limits:** SimpleFIN Bridge is roughly **≤24 `/accounts` calls/day**. Prefer longer auto-sync intervals; aggressive polling will get throttled.
- Background sync can continue after the UI is locked if the vault was unlocked once in this process lifetime.

**Without SimpleFIN:** manual accounts, hand-entered transactions, and Copilot Money CSV import still work.

### Plaid backup (optional)

SimpleFIN stays the main sync. Plaid can fill gaps: missed transactions, balances, holdings, and banks SimpleFIN cannot connect.

- Hidden kill switch: `FINN_PLAID` defaults **on**. Set `FINN_PLAID=0` to hide Plaid UI and skip all Plaid calls. SimpleFIN setup, cron, toolbar sync, and the ledger keep working.
- Settings → Banks (when the flag is on): save Trial or Sandbox keys, connect with Plaid Link, then map each Plaid account onto an existing Finn account or create a new one.
- Mapped SimpleFIN accounts: Plaid inserts a transaction only when no live row already matches. SimpleFIN keeps balance and holdings when it already returned them.
- Mapped credit cards: Plaid Liabilities fills statement date, statement balance, due date, and minimum payment when the Item has consented. Existing connections may need Update in Settings.
- Trial plan: real production data, **10 Items**. Removing an Item does **not** free a Trial slot. Persist access tokens.
- Optional env: `FINN_PLAID_CLIENT_ID`, `FINN_PLAID_SECRET`, `FINN_PLAID_ENV` (`sandbox` or `production`).
- If Plaid or the Trial fails, Finn records a Plaid error and still finishes the SimpleFIN refresh.

Toolbar refresh runs SimpleFIN first, then Plaid as best-effort.

### Logo.dev (optional bank / holding logos)

- Settings → Banks, or env `LOGO_DEV_PUBLISHABLE_KEY` / `NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY` (publishable `pk_…` key).
- Loads institution / ticker art from `img.logo.dev`. Without a key, Finn shows a generic icon; the desk still works.
- For local use, restrict the key to `localhost` in the Logo.dev dashboard when you can.

---

## AI you bring (not AI we sell)

Finn has no hosted model and no AI upsell. Three optional paths:

### 1. On-desk helpers (Settings → AI)

Configure an **OpenAI-compatible** provider:

| Provider id  | Typical base URL                | Notes                                    |
| ------------ | ------------------------------- | ---------------------------------------- |
| `lmstudio`   | `http://127.0.0.1:1234`         | Local; key often `lmstudio`              |
| `openrouter` | `https://openrouter.ai/api/v1`  | Cloud; your OpenRouter key + model id    |
| `custom`     | Your OpenAI-compatible base URL | Any chat-completions compatible endpoint |

Used for **category suggestions** and **duplicate AI verification**. Editable system prompts for both live in Settings → AI. No provider ⇒ those AI steps are unavailable; the rest of the desk still works.

Config order: Settings UI, `config/ai-config.json` (copy from `config/ai-config.example.json`), or env `FINN_AI_CONFIG` / `FINN_AI_PROVIDER` / `FINN_AI_BASE_URL` / `FINN_AI_KEY` / `FINN_AI_MODEL`.

**Docker:** `127.0.0.1` inside the container is not your host. Point at
[`http://host.docker.internal:1234`](http://host.docker.internal:1234) (see `docker-compose.yml`).

### 2. Ask Finn (`/ask`)

Built-in multi-turn chat with streaming, tool-calling (same ledger tools as MCP), chat history, and attachments.

Attachments (easy to miss):

- Images, PDFs, and text-ish files (`.txt` / `.md` / `.csv` / `.json` / `.log`)
- Size caps: images/PDFs ~**10MB**, text ~**1MB** (model limits also apply)
- Stored under `data/ask-attachments/` (beside the settings DB) or `FINN_ATTACHMENTS_DIR`

### 3. Ledger chat via MCP

Streamable-HTTP MCP at:

```text
http://127.0.0.1:1688/api/mcp
```

Settings → MCP: enable/disable (default **on**), copy URL, manage **named bearer tokens** (optional expiry in days/months/years, revoke). Env: `FINN_MCP_TOKEN`.

- Loopback without tokens is allowed until you introduce tokens / `FINN_MCP_TOKEN`; then **Bearer** is required.
- Vault lock gates the **desk UI only**. **MCP can still read the ledger while the UI is locked.** That is intentional for local agents; do not expose the port casually.

| Tool                   | Role                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| `finn_ledger_snapshot` | Preferred first call: year or rolling-window overview                                                    |
| `finn_sql_schema`      | Call before the first `finn_sql` (tables, fields, leaf filter, examples)                                 |
| `finn_sql`             | Preferred custom analysis: read-only `SELECT`; default limit 500 / max 2000; response capped (~200 rows) |
| `finn_list_accounts`   | Resolve nicknames / balances / SimpleFIN-Plaid feed / mapped card dues; optional archived                 |
| `finn_list_categories` | Taxonomy + excluded flags                                                                                |
| `finn_projections`     | 12-month forecast from the current month, what-if, one-offs, category outlook, ending balances            |

There is **no separate Reports page**. Custom analysis goes through **Ask Finn** (in-process tools) or an external MCP client; both use `finn_sql` / `finn_ledger_snapshot`. Full transaction CSV export remains under Settings → Data.

Allowed SQL tables include transactions, categories, accounts, tags, transaction_tags, budgets, recurrings, holdings, balance_snapshots, account_provider_links. Leaf filters skip soft-deleted rows and split parents. Transaction `external_id` prefixes: `sf:` SimpleFIN, `plaid:` Plaid, `copilot:` Copilot CSV. Mapped credit cards can carry Plaid statement and due-date fields.

---

## Security (vault, PIN, passkeys)

- Vault wraps the SimpleFIN **access URL** (and related vault material) with a data-encryption key.
- Unlock methods: **recovery passphrase** (min 8 characters), **exactly 4-digit PIN**, and/or **WebAuthn passkeys with PRF**. At least one method must remain.
- PIN throttle: **5 failures → ~60s lockout** (process-local).
- Auto-lock idle: **0–240** minutes (default **15**; `0` = never). Lock now from the shell.
- WebAuthn: by default `FINN_RP_ID` / `FINN_ORIGIN` follow the browser host. Set them only to pin passkeys to one URL. Passkeys need a secure context (`localhost`, `127.0.0.1`, or HTTPS); PIN and passphrase work on any host.
- If the database was moved or is missing: on-screen **DB recovery** (adopt path / create / reset).

**Privacy caveats:** Desk lock ≠ full encryption of the SQLite files. Treat filesystem or Docker volume access like access to the app. Use full-disk encryption (FileVault, BitLocker, etc.). AI helpers call **only** the endpoint you configure.

---

## Data layout

| Artifact                  | Role                                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `settings.db`             | Settings, vault meta, prefs (default under `data/` or `FINN_DATA_DIR`)                                                  |
| `transactions.db`         | Live ledger                                                                                                             |
| `archives/*.db`           | Named **read-only shelves**; split a period out of live; browse; **bring back** merges into live then removes the shelf |
| Legacy `finn.db`          | Monolith path still supported / migratable (`FINN_DB_PATH`)                                                             |
| Bootstrap JSON            | Paths + `setupComplete` (see below)                                                                                     |
| Ask attachments           | `data/ask-attachments/` or `FINN_ATTACHMENTS_DIR`                                                                       |
| Docker volume `finn-data` | Mounted at `/var/data`; DBs + bootstrap for Compose                                                                     |

**Bootstrap** (`config/finn-bootstrap.json` or `FINN_BOOTSTRAP`):

```json
{
  "settingsPath": "/absolute/path/to/settings.db",
  "transactionsPath": "/absolute/path/to/transactions.db",
  "liveTransactionsPath": "/absolute/path/to/transactions.db",
  "setupComplete": true
}
```

Legacy `dbPath` (single file) is still accepted and migrated. The checked-in `config/finn-bootstrap.example.json` may still show the older `dbPath` shape; prefer the fields above.

Trash: soft-deleted transactions retained ~**30 days**, then purged; restore from Settings → Data → Data quality.

Factory reset and “clear local cache” live under Settings → Data (destructive; use carefully).

---

## Settings reference

| Section                  | What you configure                                                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Appearance**           | Theme (light/dark/auto); table density; text size; Ask chat chrome; chat bubble width / progress style; date & time formats; transaction row layout; page size (50/100/200/500) |
| **Budgeting**            | Enable budgeting; enable rollover; excluded-category color                                                                                                                      |
| **Security**             | Auto-lock; Lock now; PIN; recovery passphrase; passkeys                                                                                                                         |
| **Data & Storage**       | DB paths/size; split to archive / open shelves; duplicates + trash; export CSV; clear cache; factory reset                                                                      |
| **Import**               | Copilot Money CSV (account/category mappings remembered)                                                                                                                        |
| **Banks & Institutions** | SimpleFIN claim/sync; auto-sync schedule; Logo.dev key; setup guides                                                                                                            |
| **MCP**                  | Enable/disable; URL; named bearer tokens                                                                                                                                        |
| **AI**                   | Provider, base URL, key, model; category & duplicate prompts                                                                                                                    |
| **About**                | Version, blurb, and GitHub link                                                                                                                                                 |

---

## Requirements

| Mode       | What you need                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------- |
| **Native** | **Node.js 22+** (built-in `node:sqlite`) + a browser                                              |
| **Docker** | Docker Desktop (macOS/Windows) or Engine + Compose (Linux) + a browser; **no host Node required** |

Optional either way: SimpleFIN Bridge, OpenAI-compatible LLM, MCP client, Logo.dev publishable key.

Finn needs a **long-lived Node process** and a **writable SQLite location** (host disk or Docker volume). It is not a serverless/Functions app.

---

## Quick start

Detailed steps: **[onboarding.md](./onboarding.md)**.

### Option A: Native (FedTerm / Terminal / PowerShell)

```bash
npm install
npm run dev
```

| Platform          | Typical launch                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| **macOS**         | **FedTerm** (menubar terminal) → `npm run dev`, or `./Finn.command` / double-click after `chmod +x Finn.command` |
| **macOS / Linux** | Terminal → `npm run dev`                                                                                         |
| **Windows**       | PowerShell → `.\Finn.ps1` or `npm run dev` (may need `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`)      |

Production-style:

```bash
npm run build
npm start
```

- `npm run dev` → `next dev -p 1688`
- `npm start` → `next start -H 0.0.0.0 -p 1688`
- Cron / Docker honor `PORT` / `FINN_PORT` (default `1688`)

`Finn.command` / `Finn.ps1` require `node_modules` (run `npm install` first).

### Option B: Docker

Ensure port **1688** is free:

```bash
docker compose up --build
```

| Detail           | Value                                                                                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image            | `Dockerfile`: Node 22 bookworm-slim, Next **standalone**, runs as `node`, `EXPOSE 1688`                                                                                                                    |
| Compose          | `1688:1688`, volume `finn-data` → `/var/data`, `FINN_DATA_DIR` + `FINN_BOOTSTRAP` on the volume, `FINN_RP_ID` / `FINN_ORIGIN`, `extra_hosts: host.docker.internal:host-gateway`, `restart: unless-stopped` |
| Stop keep data   | `docker compose down`                                                                                                                                                                                      |
| Wipe Docker desk | `docker compose down -v` then `up --build` again                                                                                                                                                           |

**Native vs Docker:** separate ledgers. Docker does **not** read your FedTerm / `Documents/Finn` / project `data/` files. First Compose run on a new volume is a **new-user setup wizard**. Switching back to FedTerm opens the native desk unchanged.

In Docker setup, accept the default DB path under `/var/data` so files land on the volume. Path browsing sees the **container** filesystem, not your Mac/PC home.

Host LM Studio example (uncomment in `docker-compose.yml`):

```yaml
FINN_AI_BASE_URL: http://host.docker.internal:1234
FINN_AI_PROVIDER: lmstudio
FINN_AI_KEY: lmstudio
FINN_AI_MODEL: your-model-id
```

---

## First-run setup

`/setup` walks you through:

1. **Database path**: native: project `data/` or a folder you choose; Docker: keep `/var/data`
1. **Vault passphrase**: wraps SimpleFIN / vault material; PIN can be added later in Settings → Security
1. **Passkey** (optional): WebAuthn unlock, or skip
1. **SimpleFIN**: setup token, or skip (manual accounts / import later)
1. **Import from Copilot Money** (optional): choose a CSV (or skip). If you pick a file, Finn opens the desk then Settings → Import for mapping and the actual import

Then you land on the **Dashboard** (and Import settings when a CSV was chosen).

---

## Day-to-day use

1. **Sync**: toolbar or Settings → Banks (or wait for auto-sync).
1. **Review**: Dashboard and Transactions for uncategorized / pending rows.
1. **Teach**: Rules for repeat merchants; AI category hints when a model is configured.
1. **Plan**: Soft budgets on Categories; Recurrings for known bills.
1. **Ask**: Custom spend questions and breakdowns via Ask Finn (`/ask`), or an MCP client at `/api/mcp`.
1. **Clean**: Settings → Data → duplicates and trash; AI verify uses your model.

---

## Migrating from Copilot Money (and friends)

1. Export transactions CSV from Copilot Money.
1. Finn → Settings → **Import Copilot Money CSV**.
1. Map accounts and categories (mappings are remembered).
1. Connect SimpleFIN for ongoing sync so you’re not stuck in export limbo.

Rocket Money / Monarch / others: use whatever CSV or OFX export you have, or start fresh with SimpleFIN and rebuild categories once. That is often faster than fighting a half-mapped import.

---

## Environment (`FINN_*` and friends)

| Variable                                                                  | Purpose                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `FINN_DATA_DIR`                                                           | Default directory for DB files (`data/` native; `/var/data` Docker) |
| `FINN_DB_PATH`                                                            | Absolute path to a legacy monolith SQLite file                      |
| `FINN_SETTINGS_PATH` / `FINN_TRANSACTIONS_PATH`                           | Split DB path overrides                                             |
| `FINN_BOOTSTRAP`                                                          | Path to bootstrap JSON                                              |
| `FINN_SIMPLEFIN_CONFIG`                                                   | Path to SimpleFIN config JSON (`accessUrl`)                         |
| `FINN_PLAID`                                                              | Plaid backup kill switch. Default on; set `0` / `false` / `off` to disable |
| `FINN_PLAID_CLIENT_ID` / `FINN_PLAID_SECRET` / `FINN_PLAID_ENV`           | Optional Plaid key and environment overrides                        |
| `FINN_MCP_TOKEN`                                                          | Optional env bearer token for MCP                                   |
| `FINN_AI_CONFIG`                                                          | Path to AI config JSON                                              |
| `FINN_AI_PROVIDER` / `FINN_AI_BASE_URL` / `FINN_AI_KEY` / `FINN_AI_MODEL` | AI slot overrides                                                   |
| `FINN_ATTACHMENTS_DIR`                                                    | Ask attachment storage root                                         |
| `FINN_PORT` / `PORT`                                                      | Listen port (default `1688`)                                        |
| `HOSTNAME` / `FINN_HOSTNAME`                                              | Standalone bind address. `Finn.command` defaults to `0.0.0.0` and ignores the macOS computer-name `HOSTNAME`. Docker sets `0.0.0.0`. |
| `FINN_RP_ID` / `FINN_ORIGIN`                                              | Optional WebAuthn pin. Unset follows the browser host.               |
| `LOGO_DEV_PUBLISHABLE_KEY` / `NEXT_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY`       | Optional Logo.dev publishable key                                   |

Gitignored runtime files (do not commit): `config/finn-bootstrap.json`, `config/ai-config.json`, `config/simplefin.json`, `/data/*`.

---

## Privacy model

- Ledger stays on disk (or a Docker volume) you control.
- SimpleFIN never gives Finn your bank password; Finn stores a **revocable access URL** inside the vault.
- Desk lock ≠ full-disk encryption of the database files.
- AI helpers call **only the endpoint you configure**.
- MCP clients you authorize can read ledger data for Q&A; intentional. Prefer loopback; use tokens if you go beyond localhost.

---

## Stack

- Next.js 15, React 19, Tailwind v4, [shadcn/ui](https://ui.shadcn.com) (Radix)
- SQLite via Node’s built-in `node:sqlite` (`DatabaseSync`)
- WebAuthn (`@simplewebauthn/browser` + `@simplewebauthn/server`) for passkey unlock
- Optional OpenAI-compatible LLMs for Ask and helpers
- MCP (Streamable HTTP) for ledger tools
- Optional Docker: `Dockerfile` + `docker-compose.yml` (Node 22 standalone image, named volume)

---

## Philosophy

Finn optimizes for **ownership, clarity, and longevity** over growth metrics. Soft budgets beat shame dashboards. Excluded categories beat lying to yourself about transfers. Ask Finn with real `finn_sql` beats pasting CSV into a chatbot that doesn’t know your schema. Bring-your-own models beat an AI upsell. And paying SimpleFIN ~$15/year for honest bank pipes beats pretending sync is free.

If that trade matches how you want to run a household, welcome. Open the desk, claim a token, and take your ledger home.

---

## Docs

- **[onboarding.md](./onboarding.md)**: FedTerm / Terminal / PowerShell / Docker step-by-step, native vs Docker data, wizard, AI/MCP wiring, troubleshooting matrix
- [SimpleFIN Bridge](https://beta-bridge.simplefin.org/): bank connections (third-party)
- `config/*.example.json`: AI / SimpleFIN / bootstrap templates

---

## License / status

[MIT](./LICENSE); use, fork, modify, and run Finn however you like.

Public release (`1.0.0`). Expect sharp edges; expect rapid iteration. Bug reports are welcome.

**Copilot Money**, **Rocket Money**, **Monarch**, **YNAB**, and **SimpleFIN** are trademarks of their respective owners. Finn is an independent project and is not affiliated with, endorsed by, or sponsored by them.

---

> **Disclaimer: Quorum**
>
> You may notice **Quorum** in Finn’s source code (routes like `/api/quorum/health`, Appearance “Ask chat” options, sidebar labels) and occasional **health-check traffic** toward `127.0.0.1:8989` in logs or network tools. That is expected.
>
> **Quorum** is my separate, local Chief-of-Staff personal advisor. It can chat with Finn over MCP when both are running on my machine. Quorum is **real but unreleased**; it is **not** part of this repo, **not** required to use Finn, and **not** available to the public yet.
>
> Finn stands alone: use **Ask Finn** in the desk and/or point any MCP client (Cursor, Claude Desktop, a local agent, etc.) at `http://127.0.0.1:1688/api/mcp` with your own models and API keys. If nothing is listening on `:8989`, the health probes simply report Quorum as down and the desk behaves normally.
