# Recon depo firmware

ESP-IDF project for a USB-connected resource receiving box. The box never
joins the LAN and does not contain a server URL or bearer token. It speaks a
line-oriented `RECON/1` protocol at 115200 baud over its USB serial connection.
Normal ESP-IDF logs may share the same port; the organizer hub ignores every
line without the protocol marker.

Open `http://localhost:8787/depo-mux` in a Web Serial capable browser on the
organizer PC. One page can own multiple DEPO ports and forwards their messages
through the authenticated `POST /api/world/depo-mux` endpoint. Each detected
box must be assigned to a team on that page. A status reply carries the team ID
and six-digit RGB color; the box shows the team ID and recolors its header and
transfer indicators at runtime.

For each non-empty valid Gwenlian card, DEPO sends the seven world counters with
an ID derived from the card UID, resource revision, and counter snapshot. It
retries the same ID until the server acknowledges it. Only then does it subtract
the acknowledged counters using the card's transactional inactive bank. If the
card is removed during the acknowledgement window, the box retains the pending
operation and asks for that card to be returned.

```sh
source ~/esp-idf/export.sh
idf.py set-target esp32
idf.py build
idf.py -p /dev/ttyUSB1 flash monitor
```
