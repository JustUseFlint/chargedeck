"""Parke County: the Sheriff's Office publishes arrest write-ups on its home page
(Wix site, robots.txt allows crawling). There is no online roster and no mugshots,
so each booking carries the Sheriff's own words plus the fields they state."""
import re
from datetime import date, datetime

from bs4 import BeautifulSoup

from common import EASTERN, booking, class_from_text, level_from_text, make_id, polite_get

SOURCE = "https://www.parkecountysheriff.net/"
AGENCY = "Parke County Sheriff's Office"
NAME = r"[A-Z][A-Za-z'\.-]+(?: [A-Z][A-Za-z'\.-]+){1,3}"
DATE_ONLY = re.compile(r"^(\d{1,2})/(\d{1,2})$")
DASH_ENTRY = re.compile(rf"^(\d{{1,2}})/(\d{{1,2}})\s*-\s*(?P<name>{NAME})\s*\((?P<age>\d{{1,3}})\)\s*-\s*Arrested for (?P<chg>.+)$")
ARREST_WORDS = re.compile(r"into custody|under arrest|arrested|turned (?:him|her)self in|being held in the Parke County Jail", re.I)


def infer_date(month, day, today=None):
    today = today or datetime.now(EASTERN).date()
    d = date(today.year, int(month), int(day))
    if (d - today).days > 7:
        d = date(today.year - 1, int(month), int(day))
    return d.isoformat()


def split_list(text):
    text = re.sub(r"\s+", " ", text).strip().rstrip(".")
    parts = re.split(r",\s+(?:and\s+)?(?=[A-Z][a-z])|\s+and\s+(?=[A-Z][a-z])", text)
    return [p.strip(" ,") for p in parts if p.strip(" ,")]


def charge(desc, ctx=""):
    return {"description": desc, "statute": None, "level": level_from_text(desc) or level_from_text(ctx),
            "class": class_from_text(desc) or class_from_text(ctx), "bond": None, "counts": None}


def bond_of(text):
    m = re.search(r"bond of \$([\d,]+)", text) or re.search(r"\$([\d,]+)[^.]{0,40}bond", text)
    return int(m.group(1).replace(",", "")) if m else None


def parse_entry(day_iso, text):
    """Return a list of arrestees found in one dated write-up. Conservative: only
    sentence shapes that unambiguously name the person arrested."""
    if not ARREST_WORDS.search(text):
        return []
    found = []
    # "took Kevin Tincher (70) of Rockville into custody for/on ..."
    for m in re.finditer(rf"took (?P<name>{NAME}) \((?P<age>\d{{1,3}})\)(?: of (?P<city>[A-Z][A-Za-z .'-]+?))? into custody (?P<rest>[^.]*(?:\.\d[^.]*)*)\.", text):
        rest = m.group("rest")
        ctx = rest
        warrant = None
        wm = re.search(r"warrants? for (.+)$", rest, re.I)
        if wm:
            warrant = re.sub(r"^(?:for|on)\s+(?:an?\s+)?", "", rest[: wm.start()].strip(), flags=re.I)
            warrant = (warrant + (" warrants" if wm.group(0).lower().startswith("warrants") else " warrant")).strip()
            warrant = warrant[0].upper() + warrant[1:]
            descs = split_list(wm.group(1))
        else:
            descs = split_list(re.sub(r"^(?:for|on)\s+(?:an?\s+)?", "", rest, flags=re.I))
        chs = [charge(d, ctx) for d in descs]
        found.append(dict(name=m.group("name"), age=int(m.group("age")), city=m.group("city"), charges=chs, warrant=warrant))
    # "an adult, Paul Wyndham, 37 of Bloomingdale ... held in the Parke County Jail ... on the following charges: ..."
    if not found:
        m = re.search(rf"(?:an adult|suspect|male|female), (?P<name>{NAME}), (?P<age>\d{{1,3}}),? of (?P<city>[A-Z][A-Za-z .'-]+?)[,.\s]", text)
        if m and re.search(r"held in the Parke County Jail|turned (?:him|her)self in", text, re.I):
            chs = []
            for c in re.finditer(r"(?P<cnt>one|two|three|four|five|\d+) counts?, as (?:an? )?(?P<cls>[A-Z]\d?) (?P<lvl>felony|misdemeanors?)\s*-\s*(?P<desc>[^.]+)", text, re.I):
                cnt = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5}.get(c.group("cnt").lower(), None) or int(c.group("cnt")) if c.group("cnt").isdigit() or c.group("cnt").lower() in ("one","two","three","four","five") else None
                lvl = "felony" if c.group("lvl").lower().startswith("felon") else "misdemeanor"
                cls = c.group("cls").upper()
                cls = ("F" + cls) if lvl == "felony" and cls[0] == "F" and len(cls) > 1 and cls[1].isdigit() is False else cls
                code = cls if lvl == "felony" else "M" + cls[0]
                chs.append({"description": c.group("desc").strip().capitalize(), "statute": None, "level": lvl,
                            "class": code if re.match(r"^(F[1-6]|M[ABC])$", code) else None, "bond": None, "counts": cnt})
            found.append(dict(name=m.group("name"), age=int(m.group("age")), city=m.group("city").strip(), charges=chs, warrant=None))
    # "a female (Stephanie Rohrkaste) ... Rohrkaste was placed under arrest for public intoxication."
    if not found:
        for m in re.finditer(rf"\((?P<name>{NAME})\)", text):
            last = m.group("name").split()[-1]
            am = re.search(rf"{re.escape(last)} was (?:placed under arrest|arrested) for (?P<chg>[^.]+)\.", text)
            if am:
                found.append(dict(name=m.group("name"), age=None, city=None, charges=[charge(d.capitalize()) for d in split_list(am.group("chg"))], warrant=None))
    out = []
    for f in found:
        status = "In custody" if re.search(r"(?:is being|being) held in the Parke County Jail", text) else "Reported arrest"
        tm = re.search(r"transferred to the custody of (?:an? )?([^.]+?)\.", text)
        if tm and f["name"].split()[0] in text[text.find(f["name"]):]:
            status = "Transferred"
        assisted = re.search(r"assisted by ([^.]+)\.", text)
        first, last = f["name"].split()[0], f["name"].split()[-1]
        b = booking(
            id=make_id("parke", day_iso, f["name"], day_iso), county="parke", name=f["name"], first=first, last=last,
            age=f["age"], booked=day_iso, status=status, agency=AGENCY, charges=f["charges"], bondTotal=bond_of(text),
            source=SOURCE, sourceType="Sheriff news release",
        )
        b["extra"] = {k: v for k, v in {
            "City": f["city"], "Warrant": f["warrant"], "Assisted by": assisted.group(1) if assisted else None,
            "Transferred to": tm.group(1) if status == "Transferred" else None,
            "statement": text, "bookedPrecision": "date",
        }.items() if v}
        out.append(b)
    return out


def scrape():
    html = polite_get(SOURCE).text
    soup = BeautifulSoup(html, "html.parser")
    results = []
    for block in soup.select('[data-testid="richTextElement"]'):
        current_day, buf = None, []

        def flush():
            if current_day and buf:
                results.extend(parse_entry(current_day, " ".join(buf)))

        for p in block.find_all(["p", "h1", "h2", "h3", "h4", "h5", "h6"]):
            t = re.sub(r"[\u200b\s]+", " ", p.get_text(" ", strip=True)).strip()
            if not t:
                continue
            dm = DATE_ONLY.match(t)
            de = DASH_ENTRY.match(t)
            if dm:
                flush(); current_day, buf = infer_date(dm.group(1), dm.group(2)), []
            elif de:
                flush(); current_day, buf = None, []
                day = infer_date(de.group(1), de.group(2))
                name = de.group("name")
                b = booking(id=make_id("parke", day, name, day), county="parke", name=name, first=name.split()[0],
                            last=name.split()[-1], age=int(de.group("age")), booked=day, status="Reported arrest", agency=AGENCY,
                            charges=[charge(d) for d in split_list(de.group("chg"))], source=SOURCE,
                            sourceType="Sheriff news release")
                b["extra"] = {"statement": t, "bookedPrecision": "date"}
                results.append(b)
            elif current_day:
                buf.append(t)
        flush()
    # de-dupe within one run
    seen, uniq = set(), []
    for b in results:
        if b["id"] not in seen:
            seen.add(b["id"]); uniq.append(b)
    return uniq
