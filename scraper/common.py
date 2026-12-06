"""Shared helpers for Chargedeck scrapers: HTTP session, schema, photos, ids."""
import hashlib, io, os, re, time, urllib.robotparser
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import requests

REPO_URL = "https://github.com/JustUseFlint/chargedeck"
USER_AGENT = f"Mozilla/5.0 (compatible; ChargedeckBot/1.0; +{REPO_URL})"
EASTERN = ZoneInfo("America/Indiana/Indianapolis")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POLITE_DELAY = 2.0  # seconds between requests to the same host


class Gated(Exception):
    """Source is behind a captcha, login, robots.txt rule or other access control.
    Chargedeck never works around these; the county is shown as unavailable."""


_session = None
_last_hit = {}


def session():
    global _session
    if _session is None:
        _session = requests.Session()
        _session.headers.update({"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.8"})
    return _session


def polite_get(url, **kw):
    host = re.sub(r"^https?://([^/]+).*$", r"\1", url)
    wait = POLITE_DELAY - (time.time() - _last_hit.get(host, 0))
    if wait > 0:
        time.sleep(wait)
    kw.setdefault("timeout", (10, 30))
    r = session().get(url, **kw)
    _last_hit[host] = time.time()
    r.raise_for_status()
    return r


def polite_post(url, **kw):
    host = re.sub(r"^https?://([^/]+).*$", r"\1", url)
    wait = POLITE_DELAY - (time.time() - _last_hit.get(host, 0))
    if wait > 0:
        time.sleep(wait)
    kw.setdefault("timeout", (10, 30))
    r = session().post(url, **kw)
    _last_hit[host] = time.time()
    return r


def robots_allows(url):
    base = re.sub(r"^(https?://[^/]+).*$", r"\1", url)
    rp = urllib.robotparser.RobotFileParser()
    try:
        txt = session().get(base + "/robots.txt", timeout=20)
        if txt.status_code >= 400 or "<html" in txt.text[:500].lower():
            return True  # no robots file published
        rp.parse(txt.text.splitlines())
    except requests.RequestException:
        return True
    return rp.can_fetch("ChargedeckBot", url)


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def make_id(county, booked_iso, *parts):
    month = (booked_iso or now_iso())[:7].replace("-", "")
    h = hashlib.sha1("|".join([county, *[str(p or "").lower().strip() for p in parts]]).encode()).hexdigest()[:10]
    return f"{county}-{month}-{h}"


LEVEL_PATTERNS = [
    (re.compile(r"\b(?:level\s*)?\(?F\s?(?:[1-6]|A|B|C|D)\)?\b|\bfelony\b|\bfelonies\b", re.I), "felony"),
    (re.compile(r"\(?M\s?[ABC]\)?\b|\b(?:class\s+)?[ABC]\s+misdemeanou?rs?\b|\bmisdemeanou?rs?\b", re.I), "misdemeanor"),
    (re.compile(r"\binfraction\b", re.I), "infraction"),
]


def level_from_text(text):
    """Only return a level the source itself states (e.g. 'F6', 'felony', 'MA'). Never infer from the offence name."""
    if not text:
        return None
    m = re.search(r"\((F[1-6A-D]|M[ABC]|I[ABC]?)\)", text)
    if m:
        code = m.group(1)
        return {"F": "felony", "M": "misdemeanor", "I": "infraction"}[code[0]]
    for rx, lvl in LEVEL_PATTERNS:
        if rx.search(text):
            return lvl
    return None


def class_from_text(text):
    if not text:
        return None
    m = re.search(r"\((F[1-6A-D]|M[ABC]|I[ABC]?)\)", text)
    if m:
        return m.group(1)
    m = re.search(r"\b(?:Level|F)\s?([1-6])\s+felony", text, re.I)
    if m:
        return "F" + m.group(1)
    m = re.search(r"\bclass\s+([ABC])\s+misdemeanor", text, re.I) or re.search(r"\b([ABC])\s+misdemeanou?rs?\b", text)
    if m:
        return "M" + m.group(1).upper()
    return None


def booking(**kw):
    """Return a booking dict in the normalized schema. Unknown fields stay None."""
    base = {
        "id": None, "county": None, "name": None, "first": None, "last": None,
        "dob": None, "age": None, "sex": None, "race": None,
        "booked": None, "released": None, "status": None,
        "agency": None, "charges": [], "bondTotal": None,
        "photo": None, "source": None, "sourceType": None,
        "firstSeen": None, "lastSeen": None, "extra": {},
    }
    base.update({k: v for k, v in kw.items() if k in base})
    return base


def save_photo(content, county, booking_id):
    """Convert a mugshot to a 320px WebP (q70). Returns the repo-relative path."""
    from PIL import Image
    im = Image.open(io.BytesIO(content)).convert("RGB")
    im.thumbnail((320, 400))
    rel = f"photos/{county}/{booking_id}.webp"
    path = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, "WEBP", quality=70, method=6)
    return rel
