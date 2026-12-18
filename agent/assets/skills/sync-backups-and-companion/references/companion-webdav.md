# ComfyCarry Desktop Companion & WebDAV Integration

Configure the ComfyCarry Desktop Companion (`ComfyCarry.exe`) protocol contract, internal WebDAV loopback server, WSGI streaming reverse proxy, Windows client rules, and HTTP status troubleshooting.

## 1. Architecture & Protocol Contract

Desktop Companion pulls generated images and videos directly from the remote ComfyCarry container to a local Windows PC over HTTPS/HTTP without routing files through third-party cloud storage.

- **Colab runtime boundary**: In Google Colab runtime (`runtime: "colab"` from `GET /api/version`), the internal WebDAV daemon does not start, and all `/api/companion/*` and `/api/companion/dav*` requests return HTTP `403`. Use Google Drive symlinks on Colab instead.
- **Server vs client responsibility split**:
  - **ComfyCarry Dashboard**: Exposes a read-write WebDAV data source rooted at `{ComfyUI}/output` by default—never exposing `{ComfyUI}/models`—and maintains an in-memory online client table for UI observability.
  - **Windows client (`ComfyCarry.exe`)**: Owns all pull rules, media type filters, polling intervals, copy-vs-move policies, and local destination folders. The server ignores any client-submitted `rule_summaries` fields and writes zero Desktop Companion state to SQLite.

### Internal Loopback WebDAV Daemon

The `dashboard` process manages an internal `rclone serve webdav` child process rather than a separate PM2 service:

```bash
rclone serve webdav <output_dir> \
  --addr 127.0.0.1:8688 \
  --baseurl /api/companion/dav \
  --user comfy \
  --pass <dashboard_password> \
  --dir-cache-time 5s
```

- **Loopback isolation**: Binds `127.0.0.1:8688` only and is never exposed on `0.0.0.0` or a separate public port, allowing Desktop Companion to work identically over direct port `5000`, public tunnels, and custom Cloudflare Tunnels.
- **Read-write mode for `Move` cleanup**: Runs without `--read-only` so Windows client `Move` rules can issue WebDAV `DELETE` requests after verifying local downloads.
- **Fast directory cache (`--dir-cache-time 5s`)**: Overrides rclone's default 5-minute directory cache so newly generated images and videos appear in `PROPFIND` listings within `5 s`.
- **Non-empty password requirement**: Refuses to start if the Dashboard password is empty; `POST /api/companion/connect` returns HTTP `503` until a password is set.
- **Live password synchronization**: Updating the Dashboard password via `PUT /api/settings/password` or importing `password` via `POST /api/settings/import-config` immediately restarts the internal WebDAV child process so Basic Auth credentials stay synchronized.

### WSGI Streaming Reverse Proxy (`/api/companion/dav/*`)

- **Pre-Flask WSGI interception**: Intercepts `/api/companion/dav` and all subpaths at the WSGI layer ahead of Flask routing and Dashboard Cookie / `X-API-Key` authentication.
- **Full WebDAV verb & Basic Auth passthrough**: Supports `PROPFIND`, `PROPPATCH`, `MKCOL`, `MOVE`, `COPY`, `LOCK`, and `UNLOCK` alongside standard `GET`, `PUT`, `DELETE`, `HEAD`, and `OPTIONS`, forwarding the client's `Authorization` Basic Auth header straight to `127.0.0.1:8688`.
- **Chunked streaming for large videos**: Streams request and response payloads in `64 KB` chunks with a `300 s` upstream timeout so multi-GB video downloads do not buffer in Dashboard RAM.
- **Header and Unicode path normalization**: Strips hop-by-hop headers, rewrites absolute `Destination` and `Source` URLs on `MOVE` and `COPY` requests to `http://127.0.0.1:8688`, aligns `--baseurl /api/companion/dav` so `PROPFIND` `<href>` elements match external client paths, and percent-encodes raw WSGI `PATH_INFO` and `QUERY_STRING` bytes so CJK or full-width folder and file names never trigger ASCII encoding `500` errors.

## 2. Desktop Companion HTTP Endpoints

| Method & Endpoint | Auth Requirement | Request Payload | Response & Behavior |
| :--- | :--- | :--- | :--- |
| `POST /api/companion/connect` | Exempt; authenticates via body `password` | `{"password": "<dashboard_password>"}` | Returns `{"ok": true, "api_key": "cc-...", "dav_url": "https://<host>/api/companion/dav", "dav_user": "comfy", "comfyui_dir": "...", "instance_label": "..."}`. Infers `dav_url` from `X-Forwarded-Proto` and `X-Forwarded-Host` or `request.host_url`. Returns `503` if password is unset, `401` on wrong password, `403` in Colab. |
| `POST /api/companion/heartbeat` | Cookie or `X-API-Key` | `{"client_id": "...", "hostname": "...", "app_version": "...", "status": "..."}` | Updates in-memory client presence and `last_seen` timestamp; returns `400` if `client_id` is missing; ignores `rule_summaries`. |
| `GET /api/companion/clients` | Cookie or `X-API-Key` | None | Returns `{"clients": [...], "serve": {"running": true \| false, "pid"?: int, "addr": "127.0.0.1:8688", "baseurl": "/api/companion/dav", "serve_root": "..."}, "dav_url": "..."}`. Filters out clients whose `last_seen` is older than `45 s` so offline PCs disappear automatically. |
| `WebDAV * /api/companion/dav/*` | HTTP Basic Auth (`comfy` : `<dashboard_password>`) | Standard HTTP or WebDAV XML body | Streamed through WSGI proxy to `127.0.0.1:8688`. |

## 3. Windows Client Configuration Rules

- **Use the ComfyCarry Dashboard URL, never native ComfyUI (`8188`)**: Enter the ComfyCarry Dashboard URL (port `5000` or its HTTPS tunnel domain) in `ComfyCarry.exe`. Pointing the client at native ComfyUI (`8188`) fails because `/api/companion/*` exists only on the ComfyCarry Dashboard server.
- **Separate Image and Video rules**: Each Desktop Companion pull rule targets either **Images** or **Videos**. Create two rules when pulling both media types; both rules can safely write into the same local Windows directory.
- **Keep "Include subdirectories" enabled**: ComfyCarry writes generated outputs into date and model subdirectories under `{ComfyUI}/output`, so recursive subdirectory scanning is required to catch panel generations.
- **`Copy` vs `Move` trade-off**:
  - `Copy`: Keeps original files inside `{ComfyUI}/output` so items remain viewable and playable in the web Generate History drawer.
  - `Move`: Deletes remote source files after successful local download to conserve container disk space; moved outputs cannot be previewed or downloaded from web Generate History.
- **Default polling and stability timing**: The Windows client polls every `60 s` by default with a `30 s` file-stability delay so in-progress MP4 video encodes finish writing before transfer begins.

## 4. Troubleshooting & HTTP Status Triage

| Symptom or HTTP Code | Root Cause | Resolution |
| :--- | :--- | :--- |
| HTTP `404` on connect | Windows client URL points to native ComfyUI (`8188`) or an invalid path prefix instead of the ComfyCarry Dashboard. | Replace the URL in `ComfyCarry.exe` with the ComfyCarry Dashboard URL (port `5000` or panel tunnel URL). |
| HTTP `503` on connect | The ComfyCarry instance has an empty Dashboard password, preventing the internal WebDAV daemon from starting. | Set a Dashboard password in Settings (`PUT /api/settings/password`, minimum 4 characters) and reconnect. |
| HTTP `401` on connect or WebDAV pull | Dashboard password was changed or overwritten by config import while the Windows client still holds old credentials. | Re-enter the current Dashboard password in `ComfyCarry.exe` and click reconnect to refresh `api_key` and Basic Auth credentials. |
| HTTP `502` on `/api/companion/dav/*` | Internal `rclone serve webdav` child process on `127.0.0.1:8688` is down or `rclone` binary is missing. | Check `serve.running` in `GET /api/companion/clients` or open `ui_navigate(route="sync", tab="clients")`, and verify `rclone` is installed. |
| HTTP `403` on `/api/companion/*` | Instance is running in Colab runtime (`runtime: "colab"`), where Desktop Companion WebDAV is disabled. | Persist `{ComfyUI}/output` through Colab's `/content/drive/MyDrive/ComfyCarry/output` Google Drive symlink instead. |
| Client stops pulling after instance restart | Ephemeral public tunnel URL changed when the container or tunnel restarted. | Copy the current ComfyCarry Dashboard tunnel URL into `ComfyCarry.exe` and reconnect. |
| New outputs do not appear on Windows PC | Subdirectory recursion is unchecked, media type rule (Image vs Video) is missing, or file age is still under the `30 s` stability window. | Enable **Include subdirectories**, add both Image and Video rules if needed, and wait one `60 s` poll cycle after the `30 s` file stability window. |
