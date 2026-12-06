"""JailTracker (InterAct / public-safety-cloud.com) rosters.

Every county we cover on JailTracker currently sets captchaRequired=true, which means
the roster is only shown after a person solves an image captcha. Chargedeck does not
solve or bypass captchas, so the scraper only checks the public AgencyOptions/roster
handshake each run and reports the county as gated. If an agency ever turns the
captcha off, the roster JSON is parsed below (best-effort mapping, unverified until
real captcha-free output is seen)."""
from common import Gated, booking, make_id, polite_get, polite_post

BASE = "https://omsweb.public-safety-cloud.com/jtclientweb"


def roster_url(agency):
    return f"{BASE}/jailtracker/index/{agency}"


def scrape(agency, county):
    polite_get(f"{BASE}/Offender/{agency}/AgencyOptions")
    r = polite_post(f"{BASE}/Offender/{agency}", json={})
    r.raise_for_status()
    data = r.json()
    if data.get("captchaRequired", True):
        raise Gated("JailTracker roster requires solving an image captcha (captchaRequired=true)")
    out = []
    for o in data.get("offenders") or []:
        first, last = (o.get("firstName") or "").title(), (o.get("lastName") or "").title()
        name = " ".join(x for x in [first, (o.get("middleName") or "").title(), last] if x)
        booked = o.get("originalBookDateTime") or o.get("bookDate")
        b = booking(id=make_id(county, booked, name, o.get("arrestNo") or booked), county=county, name=name,
                    first=first, last=last, age=o.get("age"), booked=booked,
                    released=o.get("finalReleaseDateTime"), status="Released" if o.get("finalReleaseDateTime") else "In custody",
                    source=roster_url(agency), sourceType="JailTracker roster")
        b["extra"] = {"Booking number": o.get("arrestNo")}
        out.append(b)
    return out
