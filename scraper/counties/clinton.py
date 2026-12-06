"""Clinton County Sheriff (OCV-hosted site, clintoncountysheriff.com/inmateSearch).

The page itself is public and lists booking date, age, sex, race, height, weight,
eye/hair colour, arresting agency and charges, but the site's robots.txt says
`User-agent: *  Disallow: /` (only named search engines are allowed). Chargedeck
honours robots.txt, so this county stays off until the Sheriff's Office allows it
(robots.txt change or written permission). The check runs every hour."""
from common import Gated, robots_allows

SOURCE = "https://www.clintoncountysheriff.com/inmateSearch"


def scrape():
    if not robots_allows(SOURCE):
        raise Gated("Sheriff's site robots.txt disallows automated access (User-agent: * Disallow: /)")
    raise Gated("robots.txt now allows access; parser not enabled yet. See scraper/counties/clinton.py")
