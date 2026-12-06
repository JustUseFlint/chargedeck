"""Chargedeck hourly pipeline: run every county scraper, merge into stored history,
write shards + indexes + status.json. One county failing never stops the others.
Idempotent: re-running with the same source data produces the same files."""
import json, os, sys, traceback
from collections import defaultdict
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "counties"))

from common import ROOT, Gated, now_iso  # noqa: E402
import clinton, injail, jailtracker, parke  # noqa: E402

DATA = os.path.join(ROOT, "data")
BOOKINGS = os.path.join(DATA, "bookings")
RECENT_LIMIT = 400

# Each county lists its official public sources in the order we try them.
COUNTIES = [
    {"id": "montgomery", "name": "Montgomery", "seat": "Crawfordsville", "sheriff": "Montgomery County Sheriff's Office",
     "sources": [{"vendor": "JailTracker", "url": jailtracker.roster_url("MONTGOMERY_COUNTY_IN"), "run": lambda: jailtracker.scrape("MONTGOMERY_COUNTY_IN", "montgomery"), "roster": True}]},
    {"id": "tippecanoe", "name": "Tippecanoe", "seat": "Lafayette", "sheriff": "Tippecanoe County Sheriff's Office",
     "sources": [{"vendor": "JailTracker", "url": jailtracker.roster_url("Tippecanoe_County_IN"), "run": lambda: jailtracker.scrape("Tippecanoe_County_IN", "tippecanoe"), "roster": True}]},
    {"id": "boone", "name": "Boone", "seat": "Lebanon", "sheriff": "Boone County Sheriff's Office",
     "sources": [{"vendor": "JailTracker", "url": jailtracker.roster_url("Boone_County_IN"), "run": lambda: jailtracker.scrape("Boone_County_IN", "boone"), "roster": True}]},
    {"id": "putnam", "name": "Putnam", "seat": "Greencastle", "sheriff": "Putnam County Sheriff's Department",
     "sources": [{"vendor": "INjail Public Access", "url": injail.roster_url("67"), "run": lambda: injail.scrape("67", "putnam"), "roster": True, "known_gate": injail.KNOWN_GATE},
                 {"vendor": "JailTracker", "url": jailtracker.roster_url("Putnam_County_IN"), "run": lambda: jailtracker.scrape("Putnam_County_IN", "putnam"), "roster": True}]},
    {"id": "fountain", "name": "Fountain", "seat": "Covington", "sheriff": "Fountain County Sheriff's Office",
     "sources": [{"vendor": "INjail Public Access", "url": injail.roster_url("23"), "run": lambda: injail.scrape("23", "fountain"), "roster": True, "known_gate": injail.KNOWN_GATE}]},
    {"id": "parke", "name": "Parke", "seat": "Rockville", "sheriff": "Parke County Sheriff's Office",
     "sources": [{"vendor": "Sheriff news releases", "url": parke.SOURCE, "run": parke.scrape, "roster": False}]},
    {"id": "hendricks", "name": "Hendricks", "seat": "Danville", "sheriff": "Hendricks County Sheriff's Office",
     "sources": [{"vendor": "INjail Public Access", "url": injail.roster_url("32"), "run": lambda: injail.scrape("32", "hendricks"), "roster": True, "known_gate": injail.KNOWN_GATE},
                 {"vendor": "JailTracker", "url": jailtracker.roster_url("Hendricks_County_IN"), "run": lambda: jailtracker.scrape("Hendricks_County_IN", "hendricks"), "roster": True}]},
    {"id": "clinton", "name": "Clinton", "seat": "Frankfort", "sheriff": "Clinton County Sheriff's Office",
     "sources": [{"vendor": "OCV sheriff site", "url": clinton.SOURCE, "run": clinton.scrape, "roster": True}]},
]


def read_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path, obj, compact=True):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        if compact:
            json.dump(obj, f, separators=(",", ":"), ensure_ascii=False, sort_keys=True)
        else:
            json.dump(obj, f, indent=2, ensure_ascii=False, sort_keys=True)
    os.replace(tmp, path)


def load_county(cid):
    store = {}
    d = os.path.join(BOOKINGS, cid)
    if os.path.isdir(d):
        for fn in sorted(os.listdir(d)):
            if fn.endswith(".json"):
                for b in read_json(os.path.join(d, fn), []):
                    store[b["id"]] = b
    return store


def save_county(cid, store):
    shards = defaultdict(list)
    for b in store.values():
        month = b["id"].split("-")[1]
        shards[f"{month[:4]}-{month[4:]}"].append(b)
    d = os.path.join(BOOKINGS, cid)
    for month, rows in shards.items():
        rows.sort(key=lambda b: (b.get("booked") or "", b["id"]), reverse=True)
        write_json(os.path.join(d, f"{month}.json"), rows)
    return sorted(shards.keys(), reverse=True)


MUTABLE = ("status", "released", "bondTotal", "agency", "age", "dob")


def merge(store, scraped, ts, roster):
    new = 0
    ids = set()
    for b in scraped:
        ids.add(b["id"])
        old = store.get(b["id"])
        if not old:
            b["firstSeen"] = b["lastSeen"] = ts
            store[b["id"]] = b
            new += 1
            continue
        old["lastSeen"] = ts
        for k in MUTABLE:
            if b.get(k) is not None:
                old[k] = b[k]
        if b.get("charges"):
            old["charges"] = b["charges"]
        if b.get("photo") and not old.get("photo"):
            old["photo"] = b["photo"]
        old.setdefault("extra", {}).update({k: v for k, v in (b.get("extra") or {}).items() if v})
    if roster and scraped:
        for b in store.values():
            if b["id"] not in ids and b.get("status") == "In custody":
                b["status"] = "Released"
                b.setdefault("extra", {})["Release note"] = f"No longer on the public roster as of {ts}"
    return new


def main():
    ts = now_iso()
    prev = read_json(os.path.join(DATA, "status.json"), {}).get("counties", {})
    status, manifest, everything = {}, {}, []
    for c in COUNTIES:
        cid = c["id"]
        p = prev.get(cid, {})
        st = {"id": cid, "order": COUNTIES.index(c), "name": c["name"], "seat": c["seat"], "sheriff": c["sheriff"], "lastRun": ts,
              "lastSuccess": p.get("lastSuccess"), "state": "error", "vendor": c["sources"][0]["vendor"],
              "sourceUrl": c["sources"][0]["url"], "error": None, "note": None, "newThisRun": 0, "attempts": []}
        store = load_county(cid)
        for src in c["sources"]:
            try:
                rows = src["run"]()
                st["newThisRun"] = merge(store, rows, ts, src["roster"])
                st.update(state="live", vendor=src["vendor"], sourceUrl=src["url"], lastSuccess=ts, error=None,
                          lastFetched=len(rows), roster=src["roster"])
                st["attempts"].append({"vendor": src["vendor"], "result": f"ok ({len(rows)} records)"})
                break
            except Gated as e:
                st["attempts"].append({"vendor": src["vendor"], "url": src["url"], "result": "gated", "reason": str(e)})
                st.update(state="gated", note=str(e))
            except Exception as e:  # fault isolation: log and move on
                if src.get("known_gate"):
                    reason = f"{src['known_gate']} (this check: {type(e).__name__})"
                    st["attempts"].append({"vendor": src["vendor"], "url": src["url"], "result": "gated", "reason": reason})
                    st.update(state="gated", note=reason)
                    continue
                st["attempts"].append({"vendor": src["vendor"], "url": src["url"], "result": "error", "reason": f"{type(e).__name__}: {e}"})
                if st["state"] != "gated":
                    st.update(state="error", error=f"{type(e).__name__}: {e}")
                traceback.print_exc()
        if st["state"] == "gated":
            g = [a for a in st["attempts"] if a["result"] == "gated"]
            st["vendor"], st["sourceUrl"] = g[0]["vendor"], g[0]["url"]
            st["note"] = " / ".join(f"{a['vendor']}: {a['reason']}" for a in g) if len(g) > 1 else g[0]["reason"]
        months = save_county(cid, store) if store else []
        manifest[cid] = months
        st["total"] = len(store)
        status[cid] = st
        everything.extend(store.values())
        print(f"[{cid}] {st['state']} total={len(store)} new={st['newThisRun']} {st.get('note') or st.get('error') or ''}")

    everything.sort(key=lambda b: (b.get("booked") or "", b.get("firstSeen") or ""), reverse=True)
    recent = []
    for b in everything[:RECENT_LIMIT]:
        r = dict(b)
        r["extra"] = {k: v for k, v in (b.get("extra") or {}).items() if k != "statement"}
        recent.append(r)
    write_json(os.path.join(DATA, "recent.json"), recent)
    write_json(os.path.join(DATA, "manifest.json"), {"generatedAt": ts, "months": manifest, "recentLimit": RECENT_LIMIT})
    write_json(os.path.join(DATA, "status.json"), {"generatedAt": ts, "counties": status}, compact=False)


if __name__ == "__main__":
    main()
