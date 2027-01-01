# 11. Runbooks

For the person who runs the RiveCoreHealth servers. Each section can be followed on its own, also by somebody who did not build the product. Commands run from the repository folder on the server; `dc` stands for:

```bash
alias dc='docker compose -f deploy/docker-compose.yml'
```

| Something is wrong | Go to |
|---|---|
| A new release does not work | 11.3 |
| Data is lost or damaged | 11.4 |
| One clinic must be stopped, or was deleted by mistake | 11.5 |
| A key or password may be known to others | 11.6 |
| Somebody may have seen data they should not have | 11.7 |

## 11.1 Install

You need one Linux server with Docker, an encrypted disk, 4 GB of memory or more, and an email service. `deploy/docker-compose.yml` is an example with everything on one server; with a managed database, remove `db` and change the addresses.

1. Copy `deploy/.env.example` to `deploy/.env`, readable by one account only. Fill in every line. `npm run setup` in a separate, empty copy of the repository makes the key pair and the encryption key; `openssl rand -base64 32` makes `BACKUP_KEY`.
2. Put `DATA_ENCRYPTION_KEY` and `BACKUP_KEY` in a second safe place, away from the server and away from the backups. **Without `BACKUP_KEY` no backup can be read.**
3. Make the backup folder and give it to user 1000: `mkdir -p /srv/rivecorehealth/backups/clinics && chown -R 1000:1000 /srv/rivecorehealth/backups`. The API stores the backups of deleted clinics in `clinics`; they are not encrypted, so the disk must be.
4. `dc build`, then `dc run --rm ops node tools/db/migrate.mjs`, then `dc up -d`.
5. Put a proxy or load balancer in front (Caddy, nginx, or the host's own). It must:
   - bring TLS, and send port 80 to 443;
   - speak **HTTP/2** to browsers: each open tab keeps one connection for live updates, and HTTP/1.1 allows only six in all;
   - pass the caller's address in `X-Forwarded-For`, and not accept one from outside;
   - take uploads of **62 MB** on the two addresses for website videos, as in `deploy/nginx.conf.template`, and send the headers of `deploy/security-headers.conf` (`media-src` lets the videos play);
   - not buffer `/api/v1/staff/branches/*/live`, and allow an answer to take **620 seconds**: deleting a very large clinic takes minutes.
6. First Super Admin: `dc run --rm ops node tools/platform/create-admin.mjs --email you@example.com --name "Your Name"`. It prints a link that works once.
7. Set up the backup (11.4) and run the first drill **before the first real patient**.

The API does not start in production with two-step sign-in for the console or the breached-password check switched off, with an address that is not `https`, or with a database account other than `rivecore_app`. That is on purpose.

Run **one** API container. A second one would leave some screens without live updates (docs 2.10).

## 11.2 Deploy a release

1. Read the change list. Is there a new `V###` migration? Then take a backup first (11.4). Did `db/bootstrap/00_roles.sql` change (as before V024)? Then run it again as `postgres` before the migrations: `dc exec db sh -c 'psql -U postgres -d rivecore -v owner_password="$RIVECORE_OWNER_PASSWORD" -v app_password="$RIVECORE_APP_PASSWORD" -f /rivecore/bootstrap/00_roles.sql'`. It adds what is missing and keeps passwords.
2. Raise `BUILD_NUMBER` in `deploy/.env`. Never use a number twice: open apps compare it to know that there is an update.
3. `dc build`
4. `dc run --rm ops node tools/db/migrate.mjs --status` shows what will be applied. Then the same without `--status`.
5. `dc up -d api`, wait for `healthy` in `dc ps`, then `dc up -d web`. The order is database, API, web (rule Q-11).
6. Check: sign in, open the calendar, and look at Operations in the console: every job has run in the last minutes.

Expect a few seconds without the API. Notes that are being written are kept on the page and saved when it is back.

## 11.3 Roll back

A release never removes or renames something the previous one needs (rule D-12), so the program can go back while the database stays.

1. Put the previous `BUILD_NUMBER` back in `deploy/.env`.
2. If the release changed database functions, check out the previous version of the repository and run its migrations: `dc build ops && dc run --rm ops node tools/db/migrate.mjs`. Functions go back to the older text. Tables and columns of the newer release stay, unused. The command says so if it refuses; then leave the functions as they are.
3. `dc up -d api web`

Restoring a backup is **not** a way to roll back: everything since the backup would be lost. Do it only for damaged data.

## 11.4 Backup and restore

The target is to lose at most 15 minutes of work and to be back within 4 hours (docs 6.8).

### Backup

Every 15 minutes, from the server's scheduler:

```cron
*/15 * * * * cd /srv/rivecorehealth/app && flock -n /tmp/rc-backup docker compose -f deploy/docker-compose.yml run --rm ops node tools/ops/backup.mjs >> /var/log/rc-backup.log 2>&1 || logger -p user.err "RiveCoreHealth backup failed"
```

- One set holds the database and the uploaded files, encrypted. All sets of two days are kept, then the first of each day for 30 days, and always the last three.
- **Copy the folder to another place** (another provider or region) after each run, with an account that can add but not delete. The sets are encrypted, so the other place cannot read them.
- Raise an alarm when a run fails, and also when the newest set is older than an hour. A backup that silently stopped looks just like a quiet day.
- When the database is so large that a run takes more than about 10 minutes, move to a managed database with point-in-time recovery, and keep this backup once a day. In our test a database of 1.7 GB took 12 seconds.

### Drill: before launch and every quarter

```bash
dc run --rm ops node tools/ops/restore.mjs --from /backups/rivecore-2027-01-31T020000Z --drill
```

It restores into a new database beside the real one, compares the number of rows in every table, the sums of money and stock, every uploaded file and the rights of the API account, and removes the copy again. Use a set from the **other** place, and the keys from the **second** safe place: that is what the drill is for. Write the date and the seconds in the table at the end of this section.

### Restore for real

1. `dc stop web api`. Do not delete anything: keep the damaged database.
2. Choose the newest good set. Everything after it is lost; tell the clinics which minutes.
3. Make an empty database and folder:
   ```bash
   dc exec db psql -U postgres -c 'ALTER DATABASE rivecore RENAME TO rivecore_damaged' -c 'CREATE DATABASE rivecore OWNER rivecore_owner'
   dc run --rm ops sh -c 'mkdir -p /files/old && find /files -mindepth 1 -maxdepth 1 ! -name old -exec mv {} /files/old/ \;'
   ```
4. Restore into a folder of its own, then move it into place:
   ```bash
   dc run --rm ops node tools/ops/restore.mjs --from /backups/<set> --into rivecore --files /files/new
   dc run --rm ops sh -c 'mv /files/new/* /files/ && rmdir /files/new'
   ```
   On a **new server**, do step 1 to 4 of 11.1 first but without migrating: the backup brings the tables.
5. `dc run --rm ops node tools/db/migrate.mjs`, `dc up -d`, sign in, compare the last appointments with a clinic by telephone.
6. Remove `rivecore_damaged` and `/files/old` when the cause is known, not before.

| Drill | Set | Result |
|---|---|---|
| December 2026, trial installation with test data | 1.7 GB, 41 clinics | Good, 38 seconds. A wrong key, a damaged file and a changed list were each refused |
| December 2026, trial installation with uploaded files | 60 files, database after heavy use | Good, 15 seconds. Again with files appearing, growing and going while the backup ran: good, 35 seconds |

## 11.5 Stop, delete or bring back one clinic

| Need | Do |
|---|---|
| Stop a clinic at once | Console, the clinic, change its status to **Suspended**, with the reason. All staff are signed out at once and the patient portal closes. The owner can still sign in, sees a notice, and can take a copy of the data |
| Start it again | Same place, status **Active**. Nothing was lost |
| Delete it for good | Console, the clinic, **Backups**, **Delete the clinic**. The server makes and checks a full backup first and keeps it in the folder `clinics` of the backup folder. Copy that file to another place, and remove it when the contract says so |
| Bring a deleted clinic back | Console, **Operations**, **Deleted clinics**, **Restore**; or **Restore from a file**. On the server: `dc run --rm ops node tools/platform/restore-clinic.mjs --file /backups/<name>.zip`. The clinic comes back closed, and everybody chooses a new password with "Forgot password" |
| Close the software for everybody | Console, **Maintenance**. The console goes on working. Open it again there |

Files of one clinic cannot be taken from a full backup separately. Restore the set into a second database, make the clinic's own backup there, and bring that in.

## 11.6 Change keys and passwords

Change a secret when somebody who knew it leaves, or when it may have been seen. After each change: `dc up -d`.

| Secret | How | What people notice |
|---|---|---|
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | New pair with `npm run setup` in an empty copy | Nothing: the app asks for a new pass by itself |
| `RIVECORE_APP_PASSWORD` | `ALTER ROLE rivecore_app PASSWORD '…'` as `postgres`, then the setting | A few seconds without service |
| `RIVECORE_OWNER_PASSWORD`, `POSTGRES_SUPERUSER_PASSWORD` | The same, for `rivecore_owner` and `postgres` | Nothing |
| `SMTP_URL` | New password at the email provider | Nothing: waiting email goes out later |
| `BACKUP_KEY` | New value. **Keep the old one** until the last set made with it is gone, 30 days | Nothing |
| `DATA_ENCRYPTION_KEY` | Avoid it unless it leaked. It locks the secrets of authenticator apps, the clinics' keys for email and WhatsApp, and email that waits | Enter the keys again on each clinic's Messages tab; until then its email goes out through the platform's server and its WhatsApp messages do not. Everybody with two-step sign-in needs a recovery code, or a reset by the clinic's owner or another Super Admin. Email that waited is not sent |

Leaked database password or key: change it first, then go to 11.7.

## 11.7 Somebody may have seen data

Speed matters more than being sure. The law often counts in hours from the moment you know: the legal review (Phase 11) fills in the deadline and the authority for each country.

**1. Stop it, within the hour**

- One staff account: the clinic's owner disables it, or suspend the clinic (11.5). All its sessions end.
- A console account: another Super Admin disables it. Its visits to clinics end as well.
- A key or password: 11.6. A fault in the program: `dc stop web`, and tell the clinics why.

**2. Keep the proof**

- Take a backup now and set it aside. Copy the logs: `dc logs --no-color api web > incident.log`. Containers that are replaced lose theirs.
- Start a list: time, what is known, who decided what.

**3. Find out what was seen**

- Clinic, Activity: who opened which record (access log), what was changed (audit log), sign-ins and failed ones, visits by the platform. The owner can export it.
- Console, Audit: what was done by the platform's own people.
- Every answer to a user carries a request number, which is also in the log. The logs hold no patient data, only ids.

**4. Tell**

- The clinics concerned: what, when, which records, what you did, what they should do. They are responsible to their patients; you help them.
- The authority and the patients, as the law of the country asks. Never send patient data in that email.

**5. Afterwards**: write down the cause, add a test that would have caught it, and correct this runbook.

## 11.8 Is it still fast?

Before a large release and before a large clinic joins, on a **trial installation, never the real one** (its own database, `deploy/.env` and folder):

```bash
node tools/ops/load-test.mjs fill    # one clinic with 100,000 patients and two years of work, and 40 ordinary ones
node tools/ops/load-test.mjs run     # 40 people at work for a minute
node tools/ops/load-test.mjs clear
```

`run` fails when a target of docs 1.6 is missed. The results so far are in [06](06-security-and-quality.md) section 6.9.

## 11.9 Watch every day

| Look at | Alarm when |
|---|---|
| `/health` and `/ready` of the API | No answer for a minute. `/ready` also asks the database |
| Newest backup, here and in the other place | Older than an hour |
| Console, Operations | A job has not run, or failed; email is waiting |
| API log, `"level":50` | More than a few in an hour. Each has a request number |
| Disk | 80% full |
| Certificate | Less than two weeks left |

## 11.10 Neon and Render

The database is a Neon project (PostgreSQL 18, Ohio); web app and API are **one** container on Render (`deploy/render.Dockerfile`, `render.yaml`). One container, because live updates and videos must not pass a second proxy that holds them back.

A push to `main` runs all tests on GitHub. The last job applies the migrations to Neon, and only then Render starts the new release.

**First time**

1. Neon: a new project, version 18, with an empty database. Put the connection string (Connection pooling off) into `var/deploy/neon-url.txt`.
2. `node --import ./tools/deploy/public-dns.mjs tools/deploy/neon-setup.mjs` makes the roles and keys. Everything secret goes to `var/deploy/`, which Git ignores. Keep a copy in a password manager: without `DATA_ENCRYPTION_KEY` two-step sign-in and the keys of email services must be set up again.
3. `npm run live:migrate` creates the tables. Later GitHub does this.
4. GitHub, Settings, Secrets and variables, Actions: `NEON_DATABASE_MIGRATION_URL`.
5. Push to `main` and wait until every check is green.
6. Render, New, Blueprint: choose the repository and paste the values from `var/deploy/paste-into-render-and-github.txt`. If the address is not `rivecorehealth.onrender.com`, correct `APP_URL` and `CORS_ORIGINS` in `render.yaml` and push again.
7. `npm run live:admin -- --email you@example.com --name "Your Name"` prints the link of the first Super Admin.
8. `npm run live:check` looks at everything from outside.

| Command | Does |
|---|---|
| `npm run live:status` | What would be applied to the live database |
| `npm run live:migrate` | Applies it |
| `npm run live:check -- https://address` | Checks the live installation. Only reads |

**Which page opens at the bare address.** Staff sign in there, and a clinic's website is at `/c/<short name>`. With `HOME_CLINIC=<short name>` in Render, Environment, visitors see the website of that clinic instead; staff who are signed in still get their work, and the others use `/login` (also linked at the bottom of every website). The clinic must exist and its patient portal must be open. All other clinics keep their own address.

Never run `npm run demo`, `db:test`, `test:api` or the browser tests against the live database.

**Email.** Render's free plan blocks the ports 25, 465 and 587. Brevo also takes 2525: `smtp://LOGIN:KEY@smtp-relay.brevo.com:2525`, with `%40` for the @ in the login.

**The free plans are for a demonstration only.** The app sleeps after 15 minutes without visitors and then sends no reminders. Uploaded files and the backups of deleted clinics are lost at every restart. Before the first real patient:

1. Render: `plan: starter` and the disk in `render.yaml`. Then upload a file, restart, and see that it is still there.
2. Neon: a paid plan, because an app that is always on needs more compute hours than the free plan has.
3. The backup of 11.4 from another machine, with the files, and one restore drill.
4. A decision about the country where the data lies (6.5).
