# Team mode

## Language

Sign-in follows the browser's preferred languages, falling back to English. After signing in, open **Settings → You → Language** (Настройки → Профиль → Язык). The selection applies to your workspace across devices. **Use browser language** lets each device choose again. Administrators choose their own language at the top of the workspace list and press **Save**.

To add a translation, copy `locales/en.json` to `locales/<language>.json` (a lowercase two- or three-letter language code). Set `name` to the language's own name, translate message values, keep `{placeholders}`, and add noun forms under `plurals` using `Intl.PluralRules` categories as in `ru.json`. Missing messages use the English source. Restart the service or rebuild its image. The server discovers catalogs at startup. Use `tr('English source')` for dashboard text, `esc(tr(...))` in HTML templates, and `htmlText` for the portal. Keep user content, URLs and protocol values out of the catalog.

For help and feedback, open **Settings → About** (Настройки → О сервисе).

## Deployment

Run `docker compose -f compose.team.yml up -d --build --wait` with these values in a private `.env` file. Use a new Compose project and volume for a team. The original standalone installation and its data stay separate.

```dotenv
TEAM_BIND=192.168.1.8
TEAM_URL=http://192.168.1.8:8800
TEAM_FILES_URL=http://files.lan
TEAM_ADMIN_PASSWORD=replace-with-a-random-password
```

Both hostnames must resolve to the Docker host from every client. Use a dedicated address for websites. Cookies are shared across ports, so keep other services off both hostnames. The example uses HTTP for a trusted LAN. Use HTTPS on untrusted networks, terminating TLS on a proxy that forwards the original Host including the port and preserves each external port. Keep the internal listeners private behind that proxy.

1. Open `TEAM_URL` and sign in as `admin`. The initial password is read on first boot only. The administrator manages accounts, with no sign-in-as-user action. The management form expires after 15 minutes or on another administrator login.
2. Create a user with a temporary password and storage quota in MB. The user can change the password from the sign-in page. Changing it signs out the dashboard. Managed API keys are independent: revoke them in the workspace if needed.
3. Users sign in at the same address. Each gets a personal library, projects, site settings and API keys. Use the workspace address shown after login for CLI and MCP clients. One active workspace per browser profile. Sign out before changing users on a shared machine.
4. To share a site, send its link. Private links grant access to anyone holding the complete link. For a password-protected site, send the password separately. Sharing a site does not grant dashboard access.
5. Disabling an account stops its workspace, including sites and API access. Enabling it restores its files and keys. Changing the quota restarts that workspace. Sign in again after restarts.

## Operation

The supplied Compose file runs one container and supports ten accounts plus the administrator. Port 8800 is the portal. Each permanent numeric account ID `n` gets a dashboard on `8800 + 2n - 1` and a content listener on `8800 + 2n`. Keep the published range and `TEAM_CAPACITY` in sync. Size memory for one Node process per enabled account plus the portal.

The portal stores scrypt password hashes and account settings in `/data/team/accounts.json`. Each worker has a separate local data directory (`/data/team/<id>`), session secrets and credentials. The portal signs a single-use ticket for that workspace only. The server never uses a client-supplied username as a directory name. Isolation is enforced by the application; all processes share a container and OS identity. Use a single replica. Back up the entire volume with the container stopped and restore it as a unit. Keep the hostnames and port assignments stable for existing links.

`GET /healthz` on the portal reports readiness of all enabled workspaces. For diagnostics use `docker compose -f compose.team.yml logs --tail=50`. If a hostname does not resolve on another computer, configure LAN DNS before sharing links.
