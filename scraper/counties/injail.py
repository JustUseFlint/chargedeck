"""INjail Public Access (public.indianajail.gov), the State of Indiana's shared jail portal.

Its search API requires a Google reCAPTCHA token on every search request
("The token field is required."). Chargedeck does not generate or bypass captcha
tokens, so the county is reported as gated. If the state ever drops the token
requirement, the parser below maps the published fields (charge strings look like
"35-43-2-1: (F5) Burglary")."""
import re

from common import Gated, booking, class_from_text, level_from_text, make_id, polite_get, polite_post, save_photo

BASE = "https://public.indianajail.gov"
KNOWN_GATE = "INjail search requires a Google reCAPTCHA token on every request"


def roster_url(fips):
    return f"{BASE}/search"


def parse_charge(display, counts=None):
    m = re.match(r"^\s*(?P<statute>[\d.\-()a-zA-Z]+)\s*:\s*(?:\((?P<cls>[A-Z]\w?)\)\s*)?(?P<desc>.+)$", display or "")
    if not m:
        return {"description": display, "statute": None, "level": level_from_text(display), "class": class_from_text(display), "bond": None, "counts": counts}
    return {"description": m.group("desc").strip(), "statute": m.group("statute"), "level": level_from_text(display),
            "class": m.group("cls"), "bond": None, "counts": counts}


def scrape(county_code, county, status="CurrentlyIncarcerated"):
    body = {"name": {"prefix": None, "first": None, "middle": None, "last": None, "suffix": None}, "dob": None,
            "countyCode": county_code, "bookedBetween": None, "releasedBetween": None, "custodyStatus": status}
    r = polite_post(f"{BASE}/api/search?api-version=1.0", json=body)
    if r.status_code == 400 and "token" in r.text.lower():
        raise Gated("INjail search requires a Google reCAPTCHA token on every request")
    r.raise_for_status()
    key = r.json()["key"]
    out, page = [], 1
    while True:
        pg = polite_get(f"{BASE}/api/search/{key}?page={page}&api-version=1.0").json()
        for row in pg.get("data") or []:
            name = row["name"]["fullName"]
            booked = row.get("bookedOn")
            bid = make_id(county, booked, name, booked)
            det = polite_get(f"{BASE}/api/search/{key}/inmates/{row['resultKey']}?api-version=1.0").json()
            charges, cases = [], []
            for c in det.get("cases") or []:
                cases.append({"Case": c.get("caseNumber"), "Court": c.get("courtName")})
                for ch in c.get("bookingCharges") or []:
                    charges.append(parse_charge(ch.get("displayValue"), ch.get("counts")))
            b = booking(id=bid, county=county, name=name, first=row["name"].get("first"), last=row["name"].get("last"),
                        age=row.get("age"), booked=booked, released=row.get("released"),
                        status="Released" if row.get("released") else "In custody",
                        agency=(det.get("arresting") or {}).get("agency"), charges=charges,
                        source=roster_url(county_code), sourceType="INjail Public Access")
            b["extra"] = {k: v for k, v in {"Booking number": det.get("bookingNumber"), "Arresting officer": (det.get("arresting") or {}).get("officer"),
                                            "Cases": ", ".join(x["Case"] for x in cases if x.get("Case")) or None}.items() if v}
            try:
                img = polite_get(f"{BASE}/api/search/{key}/inmates/{row['resultKey']}/mugshot?api-version=1.0").json()
                if isinstance(img, str) and "base64," in img:
                    import base64
                    b["photo"] = save_photo(base64.b64decode(img.split("base64,", 1)[1].strip()), county, bid)
            except Exception:
                pass
            out.append(b)
        if page * (pg.get("size") or 25) >= (pg.get("count") or 0):
            break
        page += 1
    return out
