# Finn onboarding

Get Finn running, finish first-run setup, and connect banks / AI / MCP when you want them.

You can run Finn **natively** (Node on your machine) or with **Docker**. Either way the UI is at
[http://127.0.0.1:1688](http://127.0.0.1:1688); but the two modes keep **separate ledgers**. Only one
should bind port `1688` at a time.

## Native vs Docker

| Aspect | Native (FedTerm / Terminal / PowerShell) | Docker |
| --- | --- | --- |
| Ledger | On your machine (`data/`, or a path you chose, e.g. `Documents/Finn`) | Docker volume `finn-data` → `/var/data` |
| First run | Setup wizard until that path is configured | New volume ⇒ setup wizard again (does **not** import native data) |
| Switching | Stop Docker, start native → your native desk | Stop native, `docker compose up` → Docker desk |
| Wipe | Delete / move those DB files (careful) | `docker compose down -v` then start again |

---

## What you need

### Native

- **Node.js 22 or newer** (`node -v` to check)
- A browser
- A shell: **FedTerm** (macOS menubar, recommended), **Terminal** (macOS / Linux), or **PowerShell** (Windows)

### Docker

- Docker Desktop (macOS / Windows) or Docker Engine + Compose (Linux)
- A browser
- No Node install required on the host

Optional later (either mode):

- A [SimpleFIN Bridge](https://beta-bridge.simplefin.org/) account for bank sync
- An OpenAI-compatible model (LM Studio, OpenRouter, or any compatible API) for Ask and helpers
- An MCP client (Cursor, Claude Desktop, Quorum, etc.) for ledger chat outside the desk

---

## 1. Choose how to run Finn

### A. Native: install dependencies

From the Finn project root:

```bash
npm install
```

### B. Docker: no Node install required

Skip `npm install`. You only need the project files (`Dockerfile`, `docker-compose.yml`) and Docker. Build/run with Compose in the next section.

Before starting Docker, **stop** any native Finn (FedTerm / Terminal / PowerShell / `Finn.command` / `Finn.ps1`) so port **1688** is free.

---

## 2. Start Finn

### macOS: FedTerm (recommended for native)

**FedTerm** is a local menubar terminal utility. Use it to start and keep Finn running without leaving a Terminal window on the desktop:

1. Open FedTerm from the menu bar.
1. `cd` to your Finn project directory (or use a saved FedTerm profile / shortcut).
1. Run:

   ```bash
   npm run dev
   ```

1. Leave that session running. Open [http://127.0.0.1:1688](http://127.0.0.1:1688).

Stop with `Ctrl+C` in the FedTerm session.

### macOS: Finn.command

```bash
chmod +x Finn.command   # once
./Finn.command
```

Or double-click `Finn.command` in Finder. It runs `npm run dev` (requires `node_modules` from step 1).

### macOS / Linux: Terminal

```bash
cd /path/to/finn
npm run dev
```

Production-style:

```bash
npm run build
npm start
```

### Windows: PowerShell

```powershell
cd path\to\finn
npm install          # first time
.\Finn.ps1
```

Or:

```powershell
npm run dev
```

If script execution is blocked once:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Production-style:

```powershell
npm run build
npm start
```

### Docker (any platform)

1. Quit native Finn if it is running.
1. From the project root:

   ```bash
   docker compose up --build
   ```

1. Open [http://127.0.0.1:1688](http://127.0.0.1:1688).

On a **new** volume you get the same first-run wizard as a new user. That is expected; Docker is not wired to your FedTerm database.

| Detail | Value |
| --- | --- |
| Image | Built from `Dockerfile` (Node 22, Next.js standalone) |
| Port | `1688` → container `1688` (`docker-compose.yml`) |
| Data | Named volume `finn-data` → `/var/data` |
| Bootstrap | `/var/data/finn-bootstrap.json` (`FINN_BOOTSTRAP`) |
| Env | `FINN_DATA_DIR=/var/data`, `FINN_RP_ID` / `FINN_ORIGIN` for passkeys |

Useful commands:

```bash
# detached
docker compose up --build -d

# logs
docker compose logs -f finn

# stop container, keep Docker ledger
docker compose down

# stop and wipe Docker ledger (next up = brand-new setup)
docker compose down -v
```

**Host LLMs (LM Studio, etc.):** inside Docker, `127.0.0.1` is the container, not your Mac/PC. Point AI at the host; uncomment in `docker-compose.yml`:

```yaml
FINN_AI_BASE_URL: http://host.docker.internal:1234
FINN_AI_PROVIDER: lmstudio
FINN_AI_KEY: lmstudio
FINN_AI_MODEL: your-model-id
```

(`extra_hosts: host.docker.internal:host-gateway` is already set for Linux Engine.)

**Passkeys:** compose no longer pins `FINN_RP_ID` / `FINN_ORIGIN`. Finn follows the browser host.
Set those env vars only if you want to lock passkeys to one URL.

**Setup path picker:** in Docker you browse the *container* filesystem. Accept the default under `/var/data` so the ledger lands on the persistent volume.

---

## 3. First-run wizard

The first time you open Finn you are guided through `/setup`:

### Database

Choose where the SQLite files live.

- **Native:** default under the project `data/` folder is fine; or pick another folder on your machine.
- **Docker:** use the default under `/var/data` so files stay on the `finn-data` volume.

Finn typically uses a **settings** DB and a **transactions** DB (split). A legacy single `finn.db` path is still supported if you already have one.

### Passphrase

Create a vault passphrase. This wraps SimpleFIN credentials (and related vault material). You can also set a **4-digit PIN** later in Settings → Security.

Store the passphrase somewhere safe; it is how you unlock the desk if you do not use a passkey.

### Passkey (optional)

Register a WebAuthn passkey with PRF support for unlock. You can skip and add one later in Settings → Security.

Finn follows the host in the address bar. Passkeys need `localhost`, `127.0.0.1`, or HTTPS.
PIN and passphrase work on any host. Set `FINN_RP_ID` and `FINN_ORIGIN` only to pin one URL.

### Banks (optional)

Paste a **SimpleFIN setup token** (or skip):

1. Sign up at [SimpleFIN Bridge](https://beta-bridge.simplefin.org/) and connect institutions there.
1. Create a setup token for Finn.
1. Paste it into the wizard (or later: Settings → Banks).
1. Finn claims the token once and stores the access URL in the vault.

Without SimpleFIN you can still add **manual accounts**, enter transactions by hand, or use the Copilot Money import step below.

Plaid is an optional backup after setup, in Settings → Banks. SimpleFIN remains the main connection. Set `FINN_PLAID=0` to turn Plaid off without affecting SimpleFIN.

### Import from Copilot Money (optional)

Last wizard step. Choose a **Copilot Money CSV** export, or skip. If you choose a file, Finn finishes setup, opens the desk, then takes you to **Settings → Import** so mapping and the import run with the full UI. You can always import later from Settings → Import.

When setup completes you land on the **Dashboard** (or Settings → Import when a CSV was chosen).

---

## 4. After setup: recommended order

1. **Sync** (if SimpleFIN is connected): toolbar sync or Settings → Banks. First sync may take a bit as history windows fill in.
1. **Categories**: rename, set expense / income / transfer, mark excluded categories, set soft budgets.
1. **Rules**: teach Finn how recurring merchants should land (category, title, tags).
1. **Recurrings**: capture known bills and income on the calendar.
1. **Review**: clear the uncategorized queue on the Dashboard / Transactions.
1. **Appearance**: theme, density, date format, and Ask chrome under Settings → Appearance.

---

## 5. AI helpers & Ask Finn (optional)

### Configure a provider

Settings → **AI**, or (native) copy `config/ai-config.example.json` to `config/ai-config.json` and edit:

```json
{
  "provider": "lmstudio",
  "baseUrl": "http://127.0.0.1:1234",
  "apiKey": "lmstudio",
  "model": "your-model-id"
}
```

Supported shapes: **LM Studio**, **OpenRouter**, or a **custom** OpenAI-compatible base URL + key + model. Env overrides: `FINN_AI_PROVIDER`, `FINN_AI_BASE_URL`, `FINN_AI_KEY`, `FINN_AI_MODEL` (and `FINN_AI_CONFIG` for a file path).

In **Docker**, prefer compose `environment` (or Settings in the UI after first boot) so config lives with the container/volume story; and use `host.docker.internal` for host-side model servers.

With a provider configured you get:

- Category suggestions on transactions
- AI verification during duplicate review
- **Ask Finn** (`/ask`): chat with tool access to your ledger

Without a provider, the rest of the desk still works; AI steps are simply unavailable.

---

## 6. MCP (optional)

Keep Finn running, then point an MCP client at:

```text
http://127.0.0.1:1688/api/mcp
```

Useful tools: `finn_ledger_snapshot`, `finn_sql_schema`, `finn_sql`, `finn_list_accounts`, `finn_list_categories`. For ad-hoc breakdowns in the desk UI, use **Ask Finn** (`/ask`); there is no separate Reports page.

In Settings → **MCP** you can enable/disable the server and manage named bearer tokens. For anything beyond loopback, set a token (`FINN_MCP_TOKEN` or Settings) and send `Authorization: Bearer …`.

Vault lock only gates the desk UI; **MCP can still read the ledger while the UI is locked**. That is intentional for local agents; do not expose the port casually.

---

## 7. Import from Copilot Money

1. Export a transactions CSV from Copilot Money.
1. Finn → Settings → **Import Copilot Money CSV**.
1. Map accounts and categories (Finn remembers mappings).
1. Connect SimpleFIN afterward so you are not stuck on one-shot exports.

---

## 8. Everyday habits

| Goal | Where |
| --- | --- |
| See the month | Dashboard |
| Scrub spend | Transactions |
| Soft budgets | Categories |
| Teach merchants | Rules |
| Bills calendar | Recurrings |
| Holdings | Investments |
| Custom breakdowns | Ask Finn (`/ask`) or an MCP client (`finn_sql`) |
| Duplicates / trash | Settings → Data |
| Lock the desk | Lock control in the shell; auto-lock in Settings → Security |

---

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| `node_modules` missing / `Finn.command` / `Finn.ps1` exits | Run `npm install` in the project root |
| PowerShell blocks `Finn.ps1` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| Port `1688` in use | Stop the other Finn (native **or** Docker); only one listener on that port |
| Docker shows setup but FedTerm already had a desk | Expected; separate data; mount/import is not automatic |
| Locked out of the UI | Use passphrase or PIN on the lock screen; passkey if registered |
| Database moved / missing | Follow the on-screen recovery (adopt path, create new, or reset) |
| Docker data “reset” after recreate | Avoid `docker compose down -v`; plain `down` keeps `finn-data` |
| Want a clean Docker trial again | `docker compose down -v` then `docker compose up --build` |
| Docker + LM Studio unreachable | Use `http://host.docker.internal:1234`, not `127.0.0.1` |
| Sync empty / failing | Confirm SimpleFIN token was claimed; check Settings → Banks; SimpleFIN rate-limits aggressive polling. Plaid backup errors should not block SimpleFIN; set `FINN_PLAID=0` to disable Plaid |
| Ask / suggestions do nothing | Configure Settings → AI and confirm the model server is reachable from Finn’s network namespace |
| MCP client cannot connect | Finn must be running; URL must be `http://127.0.0.1:1688/api/mcp`; check token settings |

---

## Next reading

- [README.md](./README.md): feature overview, env vars, privacy, stack
