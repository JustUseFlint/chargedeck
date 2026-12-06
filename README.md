# Chargedeck

West-central Indiana jail bookings, as published. A static, mobile-first site on GitHub Pages
with an hourly GitHub Actions scraper.

Live: https://justuseflint.github.io/chargedeck/

> An arrest is not a conviction. Everyone listed is presumed innocent unless proven guilty in court.

## Counties and sources

| County | Official source | System | Collected? | Why |
|---|---|---|---|---|
| Montgomery | omsweb.public-safety-cloud.com/jtclientweb/jailtracker/index/MONTGOMERY_COUNTY_IN | JailTracker | No | Roster requires an image captcha (`captchaRequired: true`) |
| Tippecanoe | .../jailtracker/index/Tippecanoe_County_IN | JailTracker | No | Image captcha |
| Boone | .../jailtracker/index/Boone_County_IN | JailTracker | No | Image captcha |
| Putnam | public.indianajail.gov + JailTracker | INjail / JailTracker | No | INjail requires a Google reCAPTCHA token per search; JailTracker captcha |
| Fountain | public.indianajail.gov | INjail Public Access | No | reCAPTCHA token required |
| Hendricks | public.indianajail.gov + JailTracker | INjail / JailTracker | No | reCAPTCHA token / image captcha |
| Clinton | clintoncountysheriff.com/inmateSearch | OCV sheriff site | No | robots.txt: `User-agent: * Disallow: /` |
| Parke | parkecountysheriff.net (home page news releases) | Wix site | **Yes** | No roster exists; the Sheriff posts arrest write-ups. No mugshots |

Chargedeck never solves, farms or bypasses captchas, never ignores robots.txt, and never logs in.
Every gated source is re-checked every run, so a county switches on automatically if the agency
removes the gate (JailTracker and INjail parsers are already written; Clinton needs its parser
enabled in `scraper/counties/clinton.py` once robots.txt or written permission allows it).

## How it works

- `.github/workflows/scrape.yml` runs at `:00` and `:30` every hour (plus manual dispatch).
- `scraper/run.py` runs each county in isolation; a failure in one is recorded and the rest continue.
- Results merge into `data/bookings/<county>/<YYYY-MM>.json` (sharded by county and month). A booking's
  `firstSeen` never changes; `lastSeen` and mutable fields update. For roster sources, a booking that
  disappears from the roster is marked released, so history is kept even when the roster only shows
  current inmates.
- `data/recent.json` holds the newest 400 bookings for the home feed; `data/manifest.json` lists shards;
  `data/status.json` records per-county state, last run, last success, errors and the reason a source is gated.
- Photos (when a source publishes them) are stored as 320px WebP at quality 70 in `photos/<county>/`.

### Normalized booking schema

`id, county, name, first, last, dob, age, sex, race, booked, released, status, agency,
charges[{description, statute, level, class, bond, counts}], bondTotal, photo, source, sourceType,
firstSeen, lastSeen, extra{}`. Fields a source doesn't publish stay `null` and are hidden in the UI.
Charge level is only set when the source states it (e.g. `(F6)`, "felony", "A misdemeanor").

### Polite scraping

User-Agent `ChargedeckBot/1.0 (+https://github.com/JustUseFlint/chargedeck)`, 2 s between requests
to the same host, one pass per run.

## Limits

- **GitHub cron is best effort.** Scheduled runs can start several minutes late (sometimes more at peak),
  and GitHub disables schedules in repos with no activity for 60 days (the hourly data commits count as activity).
- **Repo growth.** JSON text is small; photos are ~10–20 KB each. GitHub recommends repos stay under ~1 GB
  and Pages sites under 1 GB. At ~50 photos/day that's roughly 0.3 GB/year. Upgrade path: write photos to
  Cloudflare R2 (or S3) from the Action with `rclone`/`aws s3 cp`, serve them from a public bucket URL, and
  set `photo` to that URL. Optionally move old monthly shards to the bucket too.
- **Rosters vs history.** Roster-style sources only list current inmates; Chargedeck only knows bookings it
  has seen since its first run.

## Removal and corrections

Free, always, via the site's removal page (email) or the GitHub issue template. **The removal email in
`assets/js/app.js` (`REMOVAL_EMAIL`) is a placeholder and must be replaced with a monitored inbox.**

## Brand

All tokens (palette, type, spacing, radius, motion) live in `assets/css/brand.css`.
Type: Archivo (width axis, expanded for display), Geist, Geist Mono. Mark: `assets/img/mark.svg`.

## Local

```
pip install -r scraper/requirements.txt
python scraper/run.py
python -m http.server 8000
```
