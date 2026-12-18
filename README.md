# zebra-http

A small REST API for the Zebra MS4777 fixed-mount barcode scanner. It talks Zebra's SSI protocol
over USB CDC, so besides barcodes you get the symbology, software trigger, beeper/LED/aimer
control, every configuration parameter (with names and value labels), snapshots and live video.
Tested with an MS4777-LU000R (firmware PAAELS00-005-R01); other MS47 / SSI scanners should work.

- Swagger UI at `/swagger`
- Receive scans three ways: live Server-Sent Events, trigger-and-wait, or polling recent scans,
  plus optional signed webhooks
- Read and write any parameter by number or name; `GET /params/catalog` explains all of them
- Snapshots (JPEG/BMP/TIFF) and an MJPEG video stream you can drop into an `<img>`
- MCP endpoint so Claude can scan, beep and configure the scanner
- Reconnects on its own when the scanner is unplugged or rebooted
- Optional API key auth; configured entirely through env vars, and a bad config stops the service
  at startup
- Docker image with a healthcheck; runs as a non-root user with access to `dialout` devices

## Scanner setup

The service needs the scanner in **SSI over USB CDC** mode. Scan the "SSI over USB CDC" programming
barcode from the integrator guide once. If the scanner is already in another USB CDC mode, the
service switches it to SSI on every connect (`ESC s`, temporary), and
`POST /scanner/ssi-permanent` makes that stick.

On connect the service turns on ACK/NAK handshaking, packeted decode data and decode/boot/parameter
events. These are temporary changes, applied again after every reconnect or scanner reboot.

## Quick start (Docker Compose)

```yaml
services:
  zebra:
    image: ghcr.io/craftycram/barcodescanner_http:latest
    restart: unless-stopped
    ports:
      - '3001:3001'
    environment:
      SCANNER_PORT: /dev/ttyACM0
      API_KEY: change-me-please
    devices:
      - /dev/ttyACM0:/dev/ttyACM0
```

```sh
docker compose up -d
curl -X POST -H 'X-API-Key: change-me-please' localhost:3001/scan
```

### USB notes

- Linux exposes the scanner as `/dev/ttyACM0` through the `cdc_acm` kernel module
  (`ls -l /dev/ttyACM*`). For a stable name use `/dev/serial/by-id/usb-Symbol_Technologies*`.
- The container runs as `node`, which belongs to group `dialout` (gid 20). This matches the
  device's default group on Debian, Ubuntu and Raspberry Pi OS. If your device has a different
  group, add `group_add: ['<gid>']`.
- Docker only passes through devices that exist when the container starts. After replugging the
  scanner, restart the container.
- USB passthrough doesn't work with Docker Desktop on macOS or Windows. On a Mac run it directly:
  `SCANNER_PORT=/dev/cu.usbmodem1101 yarn start:dev`.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port (3001, so it can run next to thermalprint-http) |
| `API_KEY` | – | If set, every endpoint except `/` and `/health` needs `X-API-Key: <key>`, `Authorization: Bearer <key>` or `?key=<key>` (at least 8 characters) |
| `MCP_API_KEY` | – | An extra key accepted only on `/mcp`, so Claude's access can be revoked on its own. Setting it alone protects `/mcp` only |
| `SWAGGER_ENABLED` | `true` | Serve the Swagger UI |
| `SWAGGER_PATH` | `swagger` | Swagger UI path; the OpenAPI JSON is served at `/<path>-json` |
| `CORS_ORIGIN` | – | `*`, or origins separated by `\|`. Leave empty to disable CORS |
| `SCANNER_PORT` | `/dev/ttyACM0` | Serial device. macOS: `/dev/cu.usbmodem*` |
| `SCANNER_RECONNECT_MS` | `3000` | Retry interval while the scanner is missing |
| `SCANNER_TRIGGER_MODE` | – | `host` or `presentation`, set (temporarily) on connect. Empty leaves the scanner's setting alone |
| `SCANS_BUFFER` | `100` | Recent decodes kept in memory for `GET /scans` |
| `SCANNER_DEBUG` | `false` | Log every SSI packet in hex |
| `WEBHOOK_URLS` | – | POST every decode to these URLs, separated by `\|` |
| `WEBHOOK_SECRET` | – | Sign webhook bodies: `X-Signature: sha256=<hex hmac>` |

For local development, a `.env` file is loaded automatically. See `.env.example`.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/` | Greeting, version, scanner status and a message of the day (public) |
| GET | `/health` | Scanner status; `503` while it is disconnected (public) |
| POST | `/scan` | Trigger a scan and wait for the next barcode (`?timeout=` ms, at most the scanner's decode session timeout) |
| GET | `/scans` | Recent decodes, newest first (`?limit=`) |
| GET | `/scans/stream` | Live decodes as Server-Sent Events |
| GET | `/scanner/status` | Connection, busy state, model, serial, firmware (cached) |
| GET | `/scanner/info` | The same, read live, plus supported SSI opcodes |
| GET | `/scanner/rsm/:attr` | Read an RSM attribute (533 model, 534 serial, 535 manufacture date, 20004 firmware, …) |
| POST | `/scanner/beep` | `{ "code": 0-29 }`, see Swagger for the list |
| POST | `/scanner/led/on` / `off` | `{ "mask": 1 }`, bit 0 = decode LED |
| POST | `/scanner/control/:action` | `aim-on`, `aim-off`, `illumination-on`, `illumination-off`, `scan-enable`, `scan-disable`, `session-start`, `session-stop`, `flush-queue`, `sleep`, `wakeup` |
| POST | `/scanner/ssi-permanent` | Store SSI over USB CDC as the host mode |
| POST | `/scanner/factory-defaults` | `{ "confirm": true }`. **The scanner goes back to USB keyboard mode and this service loses it** until SSI over USB CDC is set again |
| POST | `/scanner/raw` | `{ "op": 163, "data": [], "status": 0 }`: send any SSI command and get the reply |
| GET | `/params/catalog` | Parameter lookup table, no scanner access (`?group=`) |
| GET | `/params` | Read parameters from the scanner, explained. No group = everything the scanner reports |
| GET | `/params/:key` | Read one parameter by number or name (`8`, `code-128`) |
| PUT | `/params/:key` | `{ "value": 1, "permanent": false }` |
| PATCH | `/params` | `{ "values": { "code-128": 1, "140": 2 }, "permanent": false }` |
| POST | `/image/snapshot` | Capture an image; returns the image bytes |
| GET | `/video` | Live MJPEG stream (`multipart/x-mixed-replace`) |
| POST | `/mcp` | MCP server for Claude, see [MCP](#mcp-claude-desktop--claudeai) |

Errors use Nest's standard shape `{ statusCode, message, error }`:

- `400`: invalid request, or the scanner NAKed the command (for example an invalid parameter value)
- `401`: missing or wrong API key
- `404`: unknown parameter name, or RSM attribute not supported
- `408`: `POST /scan` saw no barcode in time
- `409`: busy, because a `POST /scan`, snapshot or video stream is running (imaging mode can't decode)
- `503`: the scanner is disconnected
- `504`: the scanner didn't answer

### Scans

Every decode looks like this:

```json
{
  "data": "4006381333931",
  "raw": "NDAwNjM4MTMzMzkzMQ==",
  "symbology": "EAN-13",
  "symbologyId": 11,
  "timestamp": "2026-12-18T10:00:00.000Z"
}
```

`data` is the barcode decoded as UTF-8. `raw` holds the exact bytes as base64, for binary barcodes.

Decodes come from wherever the scanner was triggered. In presentation mode (the MS4777 default) it
reads anything held in front of it, and those decodes go to SSE, `GET /scans` and webhooks too.
`POST /scan` sends a software trigger and returns the next decode, whatever triggered it.

`POST /scan` waits as long as the scanner's decode session lasts: parameter
`decode-session-timeout` (136), at most 9.9 s, read from the scanner on connect and shown as
`scanTimeoutMs` in `/scanner/status`. A shorter `?timeout=` stops the session early; a longer one
is rejected with `400`, because the scanner stops reading after its session anyway (in host
trigger mode).

```sh
# trigger and wait up to 5 s
curl -X POST 'localhost:3001/scan?timeout=5000'

# live stream
curl -N localhost:3001/scans/stream
```

```js
const es = new EventSource('http://scanner-host:3001/scans/stream?key=change-me-please');
es.addEventListener('decode', (e) => console.log(JSON.parse(e.data)));
```

### Webhooks

With `WEBHOOK_URLS` set, every decode is sent as a JSON `POST` with the shape above. Any non-2xx
response or network error is retried after 1, 2 and 4 seconds, then dropped. Pending retries are
lost on restart. With `WEBHOOK_SECRET` set, verify `X-Signature`:

```js
const expected = 'sha256=' + crypto.createHmac('sha256', SECRET).update(rawBody).digest('hex');
```

### Parameters

The scanner has hundreds of numbered parameters. `GET /params/catalog` lists the 247 documented in
the MS47 integrator guide, with key, name, group, description, value labels, default and range:

```sh
curl localhost:3001/params/trigger-mode
# { "num": 138, "key": "trigger-mode", "name": "Trigger Mode", "group": "user-preferences",
#   "options": { "0": "Host", "7": "Presentation Mode" }, "default": 7,
#   "type": "byte", "value": 7, "valueLabel": "Presentation Mode", ... }

curl -X PUT localhost:3001/params/beeper-volume -H 'content-type: application/json' -d '{"value": 2}'
curl -X PATCH localhost:3001/params -H 'content-type: application/json' \
  -d '{"values": {"code-128": 1, "qr-code": 1}, "permanent": true}'
```

Groups: `user-preferences`, `imaging-preferences`, `usb`, `ssi`, `symbologies`, `ocr`, `cjk`,
`drivers-license`. Writes are temporary (lost on reboot) unless `permanent: true`. Parameters the
catalog doesn't know come back with only `num`, `type` and `value`. String parameters can be read
but not written.

### Imaging

```sh
curl -X POST localhost:3001/image/snapshot -o snap.jpg
```

```html
<img src="http://scanner-host:3001/video?key=change-me-please" />
```

The format follows parameter `image-file-format` (304): JPEG, BMP or TIFF. A snapshot takes about
1.6 s at full resolution (1280×800). Video stops when the last viewer disconnects.

## MCP (Claude Desktop / claude.ai)

`POST /mcp` is a stateless [Streamable HTTP](https://modelcontextprotocol.io) MCP endpoint. Its
tools: `scanner_status`, `scan`, `recent_scans`, `beep`, `scanner_control`, `device_info`,
`param_catalog`, `get_params`, `set_params` and `snapshot` (returns the image to Claude).
Factory defaults and raw commands are left out on purpose.

In claude.ai: Settings → Connectors → Add custom connector, with URL
`https://your-host/mcp?key=<MCP_API_KEY>`.

## Hardware notes

These are behaviours of the MS4777 (fw PAAELS00-005-R01) on the bench. The code works around each
one, and each workaround is marked with a `ponytail:` comment:

- On macOS, node-serialport's poller held scanner replies back until the next write. The service
  reads the tty through a non-blocking libuv stream instead (`stty` configures the port), so there
  is no native dependency.
- A full parameter dump (`GET /params` with no group) stalls after its first packet, and the
  scanner ignores the ACK. Only a new command packet resumes it, so the service re-sends the request
  when the dump stalls.
- A START sent within about 300 ms of a STOP is ACKed but never runs. The service keeps START at
  least 500 ms after the last STOP.

## Development

```sh
yarn install
cp .env.example .env   # set SCANNER_PORT
yarn start:dev
yarn test
yarn lint
```

The SSI protocol is in `src/scanner/ssi.ts` (pure functions and a framer, unit tested). Serial I/O
and session state are in `src/scanner/scanner.service.ts`. The parameter catalog
`src/scanner/params.catalog.ts` was generated from the MS47 integrator guide.

## Release

This uses the same flow as the other services. GitHub Actions builds the image and pushes it to
GHCR:

- a push to `dev` publishes `:dev`, `:dev-<run>` and `:sha-<sha>`
- a `v*` tag publishes `:latest`, `:<tag>` and `:sha-<sha>`
