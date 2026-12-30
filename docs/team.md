# Team mode

## Administration

The **Overview** shows account counts, free space on the team data volume and the current sign-in mode. Open **Users** to add an account or select **Edit** to change its quota, suspend access or link it to FreeIPA. Open **LDAP / FreeIPA** to configure the directory or synchronize access. Save changes before switching sections.

## Language

Sign-in follows the browser's preferred languages, falling back to English. After signing in, open **Settings → You → Language** (Настройки → Профиль → Язык). The selection applies to your workspace across devices. **Use browser language** lets each device choose again. Administrators choose their own language under **Profile** and press **Save**.

To add a translation, copy `locales/en.json` to `locales/<language>.json` (a lowercase two- or three-letter language code). Set `name` to the language's own name, translate message values, keep `{placeholders}`, and add noun forms under `plurals` using `Intl.PluralRules` categories as in `ru.json`. Missing messages use the English source. Restart the service or rebuild its image. The server discovers catalogs at startup. Use `tr('English source')` for dashboard text, `esc(tr(...))` in HTML templates, and `htmlText` for the portal. Keep user content, URLs and protocol values out of the catalog.

For help and feedback, open **Settings → About** (Настройки → О сервисе).

## Deployment

Run `docker compose -f compose.team.yml up -d --build --wait` with these values in a private `.env` file. Use a new Compose project and volume for a team. The original standalone installation and its data stay separate.

```dotenv
TEAM_BIND=127.0.0.1
TEAM_URL=https://team.example.org
TEAM_WORKSPACES_URL=https://work.example.org
TEAM_FILES_URL=https://sites.example.net
TEAM_ADMIN_PASSWORD=replace-with-a-random-password
```

Point `team.example.org`, `*.work.example.org` and `*.sites.example.net` at your reverse proxy. Terminate HTTPS there with certificates covering those names. Forward all three to `http://127.0.0.1:8800`, preserving the original `Host` header, request path and body. Keep the listener private. Use the same parent domain for the portal and dashboards so strict session cookies work after login. Use a different registrable domain for uploaded content. Supply the two zone URLs without `*.` in the environment.

1. Open `TEAM_URL` and sign in as `admin`. The initial password is read on first boot only. The administrator manages accounts, with no sign-in-as-user action. The management form expires after 15 minutes or on another administrator login.
2. Create a user with a temporary password and storage quota in MB. The user can change the password from the sign-in page. Changing it signs out the dashboard. Managed API keys are independent: revoke them in the workspace if needed.
3. Users sign in at the same address. Each gets a personal library, projects, site settings and API keys. Use the workspace address shown after login for CLI and MCP clients. One active workspace per browser profile. Sign out before changing users on a shared machine.
4. To share a site, send its link. Private links grant access to anyone holding the complete link. For a password-protected site, send the password separately. Sharing a site does not grant dashboard access.
5. Disabling an account stops its workspace, including sites and API access. Enabling it restores its files and keys. Changing the quota restarts that workspace. Sign in again after restarts.

## FreeIPA

Sign in as the local `admin` and open **LDAP / FreeIPA** in the menu. The initial mode is **Local only**. Use HTTPS for the portal and dashboards before entering directory credentials. LDAPS protects the connection from the portal to FreeIPA, not the browser connection.

1. Choose **Local + LDAP** or **LDAP only**. The local `admin` can always sign in. Switching modes stops excluded workspaces, including their sites and API access. **Switch to local only** works even during an outage.
2. Enter the FreeIPA domain, server hostname and optional backup hostname. Use LDAPS (636) or StartTLS (389). Both verify the server certificate. Upload the issuing CA in PEM format for a private CA. Provide a read-only bind DN and password. To reuse the stored password, leave it blank. Changes to the servers, port, transport, CA or bind DN require re-entry.
3. Leave the search bases blank to derive them from the domain. For `example.org` the base is `dc=example,dc=org` and users are under `cn=users,cn=accounts,dc=example,dc=org`. The bind account needs search access and visibility of `uid`, `ipaUniqueID`, `memberOf`, `nsAccountLock`, `displayName` and `mail`. Login names follow the local 3 to 32 character rule.
4. Set group names under `cn=groups,cn=accounts` in the base. Members of `artifacts-users` get workspaces. Members of `artifacts-admins` also get workspace management through **Administration → Open admin panel** on the sign-in form. Clear the admin group to disable delegated management. Only local `admin` can change the connection or link accounts.
5. **Test connection** checks the bind, search base and groups. **Check access** checks directory eligibility without testing a user password. Re-enter new credentials and **Save**. Saving validates the connection and applies settings immediately.

First login creates a workspace if automatic creation is enabled and space is available. Local names are reserved. To transfer an existing workspace to the same login in FreeIPA, use **Link to FreeIPA** and confirm. This removes the local password and preserves files and API keys. The portal tracks subsequent renames by `ipaUniqueID`. Directory users change passwords in FreeIPA.

The portal checks membership at login and synchronizes existing directory accounts every 15 minutes by default. **Sync now** runs the check immediately. A lock, removal or loss of group membership stops the workspace at sync. Restoring access keeps the files. A manual local block takes precedence. A failed directory connection leaves running workspaces online. The portal logs access and configuration events to container output.

Back up `ldap.enc` and `ldap.key` together with the team volume. The key protects the bind password in the settings file. Anyone with both files can decrypt it. User passwords are never saved for directory accounts.

## Operation

The supplied Compose file uses one listener for any number of local and FreeIPA accounts. Workspace `n` gets `w<n>.work.example.org` and `w<n>.sites.example.net`. Each worker starts on first use and listens on a private Unix socket. Budget memory for the portal and every workspace used since startup. Workers stay running until disabled, restarted or stopped. Storage quotas are ceilings, not reservations. Monitor free space on the data volume and the backing host.

Older IP-only deployments without `TEAM_WORKSPACES_URL` retain their original port assignments. Keep their original Compose file and `TEAM_CAPACITY` matching the published port pairs. To migrate, back up the volume, set up the DNS names and proxy above, then use the new Compose file with the same project and volume. Account IDs and data stay in place. Update bookmarks, CLI addresses and shared links: switching to DNS changes their origins.

The portal stores scrypt password hashes and account settings in `/data/team/accounts.json`. Each worker has a separate local data directory (`/data/team/<id>`), session secrets and credentials. The portal signs a single-use ticket for that workspace only. The server never uses a client-supplied username as a directory name. Isolation is enforced by the application; all processes share a container and OS identity. Use a single replica. Back up the entire volume with the container stopped and restore it as a unit. Keep the hostnames and port assignments stable for existing links.

`GET /healthz` reports portal readiness. In legacy port mode it also checks all enabled workers. For diagnostics use `docker compose -f compose.team.yml logs --tail=50`.
