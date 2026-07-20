# Recon depo firmware

ESP-IDF project for a USB-connected authoritative resource chest. The box never
joins the LAN and does not contain a server URL or bearer token. It speaks a
line-oriented `RECON/1` protocol at 115200 baud over its USB serial connection.
Normal ESP-IDF logs may share the same port; the organizer hub ignores every
line without the protocol marker.

Open `http://localhost:8787/depo-mux` in a Web Serial capable browser on the
organizer PC. One page can own multiple DEPO ports and forwards their messages
through `POST /api/world/depo-mux`. Each detected box must be assigned to a
different team on that page. A status reply carries the team ID
and six-digit RGB color; the box shows the team ID and recolors its header and
transfer indicators at runtime.

The four chest counters and their revision are stored in NVS. A non-empty valid
Gwenlian card deposits all its resources locally and is cleared. An empty card
receives every resource available in the chest up to its Strength capacity per
resource. Interrupted card writes retain an NVS journal and require the same
card to return.

The server only requests withdrawals caused by game orders. The hub sends them
as `WITHDRAW` commands one at a time. DEPO subtracts each request durably,
remembers its ID for retry safety, and replies with `WITHDRAWN` plus its new
revision and complete balance. `HELLO` also includes the current revision and
balance so local card deposits and withdrawals are reflected on the server.

Private bandit and camp reports arrive as `NOTICE` commands. DEPO shows the same
narrative title and body as the team's web report in a full-screen popup for ten
seconds or longer when the body must scroll, and plays an arrival sound, then
returns `NOTICE_ACK`. The server sends
only one unacknowledged popup at a time and remembers acknowledgements across
restarts. Czech text is transliterated to the display's ASCII character set in
transit.

```sh
source ~/esp-idf/export.sh
idf.py set-target esp32
idf.py build
idf.py -p /dev/ttyUSB1 flash monitor
```
