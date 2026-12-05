# AI Centre

AI research news, papers, conferences and the posts of labs and institutes, gathered in
one place. A crawler (`crawl.py`) reads 191 sources and writes plain data files. A static
page (`site/`) turns those files into seven views. There is no server, no database and no
account: the site is a folder of files that any static host can serve.

Everything the page shows comes from the data files, and everything in the data files
comes from the rules below. Where a rule is a guess, this file says so.

## The seven tabs

- **Map**: the topics in the headlines as bubbles joined by shared headlines, and the
  week's new AI papers as dots placed where Paperscape puts them on its map of arXiv.
- **Screen**: the same data as one dense screen, with a wire of everything newest first,
  area tiles, top stories, topics and trending papers.
- **Daily**: one page per UTC day from the archive, with that day's stories, names,
  papers and headlines, and a search over the days kept.
- **Watchlist**: labs, companies, institutes, models, people, policies and benchmarks
  ranked by how often they are mentioned, each with its own page, and names you follow.
- **Papers**: the papers on the trending lists of alphaXiv and Hugging Face, and every
  new AI paper of the last week from arXiv.
- **Conferences**: coming conferences with their deadlines in your own time, where the
  sources disagree, and which entries were checked by hand.
- **Sources**: every source, how it is read, when it was last read and what is left out.

Across the tabs: the address bar holds the view, so a copied link reopens it. No cookies
and no tracking. Fonts and the d3 library are served by the site itself. What you follow
is kept in your browser's local storage only.

## Run it

With [uv](https://docs.astral.sh/uv/) (it fetches Python 3.12 and the packages):

```bash
export ANTHROPIC_API_KEY=sk-ant-...   # optional: without it you get everything but the briefing
uv run -q --no-project --python 3.12 --with-requirements requirements.txt python crawl.py
python3 -m http.server -d site 8765   # open http://localhost:8765
```

Without uv:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python crawl.py
```

A run takes a few minutes (about two and a half with 191 sources). It stops starting new
requests after 15 minutes and finishes with what it has. `python crawl.py other.json`
reads another source list in place of `feeds.json`.

Tests need no network:

```bash
uv run -q --no-project --python 3.12 --with-requirements requirements-dev.txt python -m pytest -q
```

## Files

| File | What it is |
|---|---|
| `crawl.py` | The crawler. Its settings are the constants at the top. |
| `feeds.json` | The sources, one entry each. Edited by hand. |
| `entities.json` | The names items are tagged with. Edited by hand. |
| `conferences.json` | Conference entries checked by hand on the official sites, and the list of well-known series. Edited by hand. |
| `state.json` | What the crawler remembers between runs. Written by the crawler. |
| `site/data.json` | The last 14 days: items, stories, sources, entities, conferences, the paper map, run times. |
| `site/papers.json` | Every new AI paper of the last 7 days from arXiv. |
| `site/archive/YYYY-MM-DD.json` | One file per UTC day, kept after the 14 days. `index.json` lists the days. |
| `site/digest.xml` | An Atom feed with one entry per complete day. |
| `site/index.html`, `app.js`, `app.css` | The page. |
| `tests/test_crawl.py` | The tests. They also check `feeds.json`, `entities.json` and `conferences.json`. |

## How the combined information is made

### Sources and how each is read

Each entry in `feeds.json` is one source. Its `type` decides how it is read. Today the
file has 130 feeds, 31 scraped pages, 24 Bluesky profiles, 4 Hugging Face model lists and
the two paper lists.

- **Feeds** (no `type`): RSS or Atom, read with feedparser. A post's date is the feed's
  published time, or its updated time when it has none. If the address is a web page, the
  crawler follows the feed that page advertises and remembers it.
- **Scraped pages** (`"type": "html"`): links on an index page whose address contains
  `match`. The heading inside the link (or its first long text) is the title. A date
  written in the link is used as a day with no time. When there is none, the post's own
  page is read, at most 20 per source per run: its `published_time` or `datePublished`
  first, else the first date written after the headline, else a month standing alone
  ("August 2026", stored as the first of that month). A post whose page gives no date
  either is dated no newer than the dated post listed above it, and is dropped as old on
  the first read of a source. Such estimates are marked (see "What every date means").
  `robots.txt` is obeyed for these pages and for article pages.
- **arXiv API** (not in `feeds.json`): `site/papers.json` is every paper submitted in the
  last 7 days whose primary category is one of cs.CV, cs.LG, stat.ML, cs.CL, cs.AI, cs.MA,
  cs.RO, cs.NE, cs.IR. It is fetched at most every 12 hours, 1,000 papers per request,
  3 seconds apart, at most 12 requests per run. When the limit is reached the file says
  `"complete": false` with a note. The same API gives the submission time, authors and
  categories of the voted papers, and these win over what the vote sites say.
- **alphaXiv** (`"type": "alphaxiv"`): its Hot list of the last 7 days, 40 papers, with
  votes and the organisations alphaXiv names. The list covers all of arXiv, so a paper
  whose primary arXiv category is not one of the nine above is left out. So is an
  alphaXiv-only copy of a paper also held under its arXiv id.
- **Hugging Face daily papers** (`"type": "hf_papers"`): the newest 60, with upvotes. A
  day's whole list is read once more when the day has been over for 12 hours, at most 3
  such days per run, which also brings in days on which no run happened. Hugging Face's
  list is kept whole: a paper there from outside the nine categories gets the field
  "Other".
- **Votes** are read again for papers that have left the live lists, one request per
  paper, at most 120 from Hugging Face and 30 from alphaXiv per run, stalest first.
- **Paperscape** (not in `feeds.json`): the paper map. Paperscape lists new papers by
  whole archive (all of `cs`, all of `stat`), at most 500 per request, so the crawler asks
  day by day for 7 days, keeps the nine categories and asks for each paper's place on the
  map. Fetched at most every 12 hours. A very busy day can lose papers past the 500th.
- **Bluesky** (`"type": "bluesky"`): a profile's own posts through the public API, no
  replies or reposts, with like counts.
- **Hugging Face model lists** (`"type": "hf_models"`): the newest 30 public model
  repositories of one organisation. Each new repository becomes an item titled "New model
  on Hugging Face: org/name", dated by when it was created.
- **Conferences** come from three places: the compiled list of
  [ccf-deadlines](https://github.com/ccfddl/ccf-deadlines) (its AI area whole, and from
  other areas only the venues named in `CONF_ALSO`), the conference files of
  [huggingface/ai-deadlines](https://github.com/huggingface/ai-deadlines), and
  `conferences.json`. Each list is read at most every 12 hours. A list that cannot be
  read keeps its last copy.

After reading, each source's posts go through its filters (`skip`, `strip`,
`strip_start`, `only_ai`, `only`), are sorted newest first and cut to `limit` (15 by
default). Items kept from earlier runs are held to the filters as they are now, so an
edit to `feeds.json` takes effect on the next run.

### Duplicates and cross-posts

- **Same link.** Links are compared without tracking parameters, scheme, `www.` and a
  trailing slash. When several sources list one link, one copy stays: one with a summary
  first, then one that is not a paper or social post, then the source that comes first in
  `feeds.json`. The other sources are named in the item's `also`.
- **Same headline on two sites.** Two items from different sources with the same title
  (at least 25 characters and 4 words, compared without case or punctuation) are one
  article. The earliest stays and names the others in `also`. Papers and social posts are
  left alone: the two paper lists each keep their own votes.
- **A report put up in pieces.** For a source with `burst` set to a number of minutes,
  three or more of its posts published within that many minutes of one another are one
  item: the last one stays and names the others under `parts`.
- **A site that moved.** When a source's address in `feeds.json` changes host, a post kept
  under the old host and listed again under the new one is one item. This applies only
  to that source, for 14 days after the change.

### Stories

Top stories are groups of articles from the last 4 days (no papers, no social posts)
that are about the same thing. Articles are compared by TF-IDF cosine over the words and
adjacent word pairs of title and summary, a word in the title counting double. Only two
articles that share three words are compared. Two single articles pair up at 0.2
(`STORY_LINK`); joining a group takes 0.25 against the centre of the group (`STORY_FIT`).
A story needs two publishers (two feeds of one `publisher` count as one), and a group of
several articles needs a word of its own that at least half of them use. Stories are
ranked by the number of publishers, each counting half as much for every 24 hours since
its newest article. The top 20 are kept.

### Names

`entities.json` lists labs, companies, institutes, models, people, policies and
benchmarks, each with aliases.

- **`ents`**: the entities an item's title and summary mention. Aliases match whole
  words, case counts unless the entity has `"nocase": true`, and where matches overlap the
  longest wins ("Google DeepMind" is not Google as well). A phrase under `not` takes the
  place of an alias and names nobody ("MIT Technology Review" is not MIT).
- **`org`**: the organisation that wrote the item, from its source's `org` in
  `feeds.json`, narrowed by `own`, `orgs`, `press` and `press_text` (see the options).
  It is not read from the text.
- **`affil`**: for a paper, the labs, companies and institutes among the organisations
  alphaXiv names for it. Hugging Face names none, so a Hugging Face copy has `affil` only
  when alphaXiv has the same arXiv id. A parent company named beside its own lab is
  dropped ("Google" beside "Google DeepMind").
- **`release`**: set on a lab's own post (category Labs, with an `org`) whose headline
  reads like a release. This is a guess from the title, see "Known limits".
- **`entities` in `data.json`**: every entity with its `name`, `type` and `aliases` (its
  other names, for the page's search).

Every item is tagged again on each run, so an edit to `entities.json` takes effect next
time.

### What every date means

All times are UTC seconds.

- **`date`**: when the item was published. For a paper it is arXiv's submission time
  once arXiv has been asked, else the date the vote site gives. Never in the future.
- **`dated`**: how exact `date` is when it is not a full time from the source. `"day"`
  means the source gave a day only (stored as 12:00 UTC), `"month"` a month only (the
  first, 12:00 UTC), `"seen"` that it is an estimate because neither the listing nor the
  article's page gave a date.
- **`listed`**: for a paper, when it entered a list. From Hugging Face it is the time
  the paper was put on the daily list. alphaXiv does not say, so it is the time of the
  run that first saw the paper there: after a stop in collecting, or on the first run,
  the true time can be days earlier. A paper from arXiv's own feed gets `listed` too (the
  feed's announcement time), although it is on no trending list.
- **`seen`**: when the crawler first collected the item. It is carried from run to run
  by link.
- **`score`** and **`score_at`**: a paper's votes, a Bluesky post's likes or a Hacker
  News item's points, and for a paper the time the votes were last read. A count not
  reached this run keeps its old `score_at`, so its age shows.

A paper is filed in the archive under the day it was listed, everything else under the
day of its `date`.

### Conferences

An event is a venue and a year, matched by short title across the three sources.

- Between the two lists, ccf-deadlines' values are used where it has them. ai-deadlines
  adds the kinds of deadline ccf-deadlines has none of.
- Where both lists speak and differ, the event says so under `conflicts`: a paper
  deadline more than a day apart, other first or last days, another town. Each value is
  the list's own words.
- For the meeting's dates, when one list's range holds the other's and is wider, the
  wider is shown (one list often gives the main conference days, the other the whole
  meeting). The conflict stays visible.
- An entry in `conferences.json` replaces every field it has, its deadlines as a whole,
  and settles the conflicts about those fields. The event then carries `official` (the
  page it was checked on) and `checked` (the day). Nothing records what was seen on that
  page: the claim rests on whoever wrote the entry.
- A deadline with no time means the end of that day in its zone. A deadline that falls
  at 23:59 anywhere on Earth but is written in another zone is labelled AoE, so the day
  printed is the official day.
- A list's comment on a timeline goes into the label of the paper deadline when short,
  onto the single deadline it stands beside, or once onto the event as a note that starts
  "From ccf-deadlines:".
- An event leaves 60 days after its last day or last deadline. `series` are the
  well-known series typed in `conferences.json` that have nothing still to come in the
  data: the page shows them as not announced yet.

### Runs, gaps, partial days and the digest

- `data.json` holds the last 14 days (`KEEP_DAYS`). A feed lists only its latest posts,
  so each run keeps what earlier runs collected.
- `runs` in `data.json` are the times of the last 60 runs, and `since` is when the
  history began. Runs from before the field existed were rebuilt from collection times
  shared by at least 3 items, so a run that collected little can be missing.
- Each run adds to `site/archive/`, one file per UTC day. A day is marked
  `"partial": true` when it began before the history did, when it is not over yet, or
  when a stop in collecting of more than 12 hours touches it (`"gap_hours"` gives the
  length of the stop).
- An archive day inside the 14 days loses an item only for a stated reason: its source's
  filter now turns it down, it became a section of a report, its page dates it before the
  window, another copy of the same link replaced it, or it is a paper from a vote site
  that the collector no longer holds. Items of a source deleted from `feeds.json` stay.
- `site/digest.xml` has one entry per complete, finished UTC day, for the last 30: the
  briefing headline, up to 8 top stories, the 5 papers with the most votes and the 8 most
  mentioned names. Partial days are left out, so after a long stop the feed can be empty.
- The briefing: when `ANTHROPIC_API_KEY` is set, Claude is asked for a short briefing of
  the last 36 hours of items (up to 250, no social posts), at most every 12 hours, failed
  tries included. The model is `BRIEFING_MODEL` (default `claude-sonnet-5-5`), the effort
  `BRIEFING_EFFORT` (default `low`). A briefing older than 36 hours is not shown.

## Freshness

- **How often.** The crawler runs when you run it. The workflow below runs it every three
  hours. Nothing is fresher than the last run: `generated` in `data.json` is its time.
- **What each run reads again.** Every source in `feeds.json` is asked on every run. One
  that sent an `ETag` or `Last-Modified` last time is asked "anything new since then?"
  and may answer that nothing changed. An edited entry is read in full. The votes of up
  to 150 papers are read again. The arXiv week, the paper map and each conference list
  are fetched again only when their last copy is older than 12 hours.
  `conferences.json` and `entities.json` are read on every run.
- **Quiet or unread.** Each entry of `sources` in `data.json` tells them apart:
  `ok_at` is the last good read, `fails` the failed runs in a row and `error` the last
  error. `found` is how many posts the last full read gave (0 from a scraped page means
  no link matched, which is a broken source, not a quiet one). `latest` is the date of
  the newest post found, even one too old to be kept, so a source with nothing in the
  window can be seen to be quiet. `newest` is the date of its newest item still held, and
  `moved` is where its address now redirects for good, when `feeds.json` is out of date.
- **Conferences.** Each of the two lists carries `updated` (the time of its newest
  commit on GitHub) and `fetched`. A hand-checked entry is as fresh as its `checked` day.

## Options

### feeds.json

```json
{"name": "OpenAI", "category": "Labs", "url": "https://openai.com/news/rss.xml", "org": "OpenAI"}
```

`name`, `category` and `url` are required. The areas on the site are the categories.

| Option | Meaning |
|---|---|
| `type` | How the source is read: leave out for a feed, or `html`, `alphaxiv`, `hf_papers`, `bluesky`, `hf_models`. |
| `match` | For `html`: keep links whose address contains this text. |
| `kind` | `"paper"` or `"post"` (a social post). Such items are shown in their own panels and are left out of stories and of headline folding. |
| `limit` | Most posts kept from one read (default 15). |
| `only_ai` | `true` keeps only posts whose title or summary has one of the words in `AI_WORDS`. For general outlets. |
| `only` | A regular expression: keep only posts whose title or summary matches. For an outlet read for one subject. |
| `only_note` | That subject in plain words, passed to the page as the source's `only`. |
| `skip` | A regular expression: drop posts whose address matches (a team page, one chapter of a report). |
| `strip` | Text the feed adds to the end of every title, removed. |
| `strip_start` | Text the page puts before every title, removed (a link label such as "Read "). |
| `page_dates` | `true` for a feed that dates old articles by the day they were edited. Each post's own page is asked once (20 per run), and a page date more than 3 days before the feed's is used. |
| `burst` | Minutes: three or more posts within this span are one report (see above). |
| `org` | The entity whose own outlet this is. It must be a name in `entities.json`. |
| `own` | A regular expression: only addresses that match are the organisation's own. |
| `orgs` | A map from an address pattern to the entity that wrote such items. |
| `press`, `press_text` | Patterns for an address or a summary that mark coverage by another outlet, which gets no `org`. |
| `publisher` | Who publishes the source, when two sources share one: they count once in a story. |

### entities.json

```json
{"name": "Mistral AI", "type": "lab", "aliases": ["Mistral AI", "Mistral"]}
```

| Option | Meaning |
|---|---|
| `name` | The name shown. |
| `type` | One of `lab`, `company`, `institute`, `model`, `person`, `policy`, `benchmark`. Papers are matched against labs, companies and institutes only. |
| `aliases` | Plain text, whole words. An alias ending in `*` also takes letters, digits, dots and hyphens after it: `"GPT-*"` finds GPT-6 and GPT-5.5. |
| `nocase` | `true` to ignore case for this entity's aliases. |
| `not` | Longer phrases that hold an alias and mean something else. |

Short names that are also ordinary words cause false matches: prefer the longer spelling.

### conferences.json

`events` are entries checked by hand, `series` the well-known series.

| Option | Meaning |
|---|---|
| `title`, `year` | The venue's short title and the year. Required. |
| `official`, `checked` | The page it was checked on and the day (`YYYY-MM-DD`). An entry without both is left out. |
| `date_text`, `start`, `end` | The dates as announced and their first and last day. With `date_text` alone the days are read from it. |
| `place`, `full_name`, `link`, `tags` | Each replaces the lists' value when given. `link` defaults to `official`. |
| `note` | Shown with the event, for example which days are the main conference. |
| `deadlines` | The whole official timeline. Each has `type` (`abstract`, `paper`, `supplementary`, `rebuttal`, `notification`, `camera_ready`, `other`), `label`, `date` (`YYYY-MM-DD`, with ` HH:MM` if a time is stated), `tz` (`AoE`, `UTC+8`, `PT`, or an IANA name) and an optional `note`. When left out, the lists' deadlines stay. |
| `kind` | `"review"` for a rolling review (ARR): deadlines, no dates or place. |
| series: `title`, `full_name`, `tags`, `link`, `last_year` | A series to show as not announced yet when the data has no coming edition. `last_year` is the last edition known when the data has none. |

Add an entry only for what the official page itself states, and update `checked` when
you look again.

### Settings and state

The constants at the top of `crawl.py` hold every number used above: `KEEP_DAYS` (14),
`PER_SOURCE` (15), `PAGE_DATES` (20), `PAGE_OLDER` (3 days), `STORY_DAYS` (4),
`STORY_LINK` (0.2), `STORY_FIT` (0.25), `STORY_HALF_LIFE` (24 hours), `PAPERS_DAYS` (7),
`PAPER_MAP_DAYS` (7), `CONF_EVERY_HOURS` (12), `CONF_KEEP_DAYS` (60), `GAP_HOURS` (12),
`RUNS_KEPT` (60), `DIGEST_DAYS` (30), `BRIEFING_HOURS` (36), `PER_HOST` (2), `RETRIES` (2),
`MAX_BYTES` (5 MB), `FETCH_SECONDS` (60), `RUN_SECONDS` (15 minutes). Setting
`PAPERS_DAYS`, `PAPER_MAP_DAYS` or `CONF_EVERY_HOURS` to 0 turns that part off.

`state.json` holds what the crawler remembers: dates worked out for posts (`posts`), the
validators each source sent (`http`), feed addresses found on pages (`feeds`), each
source's health (`health`), the two conference lists as last read (`conferences`), what
arXiv said about voted papers (`arxiv`), the Hugging Face days read whole (`hf_days`),
each source's host and recent moves (`hosts`, `moved`) and the time of the run that wrote
it (`run`). `run` must match `generated` in `data.json`; if it does not, everything is
read in full. Deleting `state.json` costs one slower run and the remembered dates.

## How it treats the sites it reads

- It says who it is: `AICentre/1.0 (AI Centre news site; +SITE_URL/)`.
- At most two requests to one site at a time. A timeout, a server error (5xx) or "too
  many requests" (429) is tried again twice, and `Retry-After` is obeyed up to 10 seconds.
- `robots.txt` is obeyed for scraped pages and for the article pages read for a date
  (rules for `aicentre`, `ai-radar` or `*`). Feeds and JSON APIs are published for
  programs to read, so they are not checked.
- A reply over 5 MB, or one whose body takes over 60 seconds, is refused.
- A source that fails is skipped and shown on the Sources tab with how many runs in a row
  it has failed, so a dead address never breaks the site.

## Put it online (GitHub Pages)

1. Create a GitHub repository and push this folder to `main`.
2. Settings > Pages > Source: **GitHub Actions**.
3. Settings > Secrets and variables > Actions:
   - Secrets: add `ANTHROPIC_API_KEY` for the briefing. Set a monthly spend limit on that
     key in the Anthropic console, since the crawl step has to be able to read it.
   - Variables: add `SITE_URL`, the address the site is published at (such as
     `https://you.github.io/ai-centre`). It makes the digest's links and the share card
     full addresses and puts the address in the crawler's user agent.
4. The workflow (`.github/workflows/update.yml`) runs every three hours, on every push to
   `main`, and by hand from the Actions tab.

The workflow has three jobs, and only the first installs anything from PyPI, with a
read-only token.

- **build** installs the pinned packages, runs the tests (a failing test stops the run)
  and crawls. It hands on only data files.
- **publish** installs nothing. It takes the data files into a fresh checkout, refuses a
  digest that holds anything but Atom, commits the data to `main`, writes the full
  `SITE_URL` into the share tags of the deployed copy, and packs the site.
- **deploy** holds the Pages permissions and does nothing but deploy.

Runs queue and do not cancel each other, and the bot's own commits do not start new
runs. The repository grows by one data commit per run.

The workflow hands on `data.json`, `papers.json`, `state.json`, the archive and
`digest.xml`, and commits them so the next run starts from them.

## Desktop wallpaper

`site/wall.html` is the whole site on one screen with no scrolling, made to sit on a Mac
desktop: the top story (rotating), the wire (moving), the paper map with a spotlight,
deadline countdowns, the most voted papers, the labs' own posts and a tape of the most
mentioned names. It reads the same `data.json`, asks for it again every 5 minutes and
redraws when a new collection run has finished.

1. `bash desktop/install.sh` once. It adds two background jobs for your user: a local
   server on port 8765 that is always on, and a collection run every 3 hours while the
   Mac is awake. `bash desktop/uninstall.sh` removes both.
2. Install a "website as wallpaper" app such as Plash (free, Mac App Store) and give it
   `http://127.0.0.1:8765/wall.html`.
3. The page leaves room for the menu bar and the Dock. Change it in the address, for
   example `wall.html?top=40&bottom=0` when the Dock hides itself.

## Dependencies

`requirements.txt` (what the crawler needs) and `requirements-dev.txt` (adds pytest) are
the files to edit. The workflow installs the exact versions and hashes in
`requirements.lock` and `requirements-dev.lock`. After changing either input, rebuild
both locks, runtime first:

```bash
uv pip compile requirements.txt --universal --python-version 3.12 --generate-hashes -o requirements.lock
uv pip compile requirements-dev.txt -c requirements.lock --universal --python-version 3.12 --generate-hashes -o requirements-dev.lock
```

## Known limits

- **The release mark is a guess from the headline.** It still marks some announcements
  that release nothing ("Introducing preemptible compute") and misses a release whose
  headline is only a name without a version. Launches reported only by the news are not
  marked at all.
- **Conference deadlines from the two lists can lag** behind the official sites, and a
  deadline that only one list gives is not confirmed anywhere. Only the entries in
  `conferences.json` were checked, on the day each states.
- **Institution tags exist only where alphaXiv names an organisation.** Papers that only
  Hugging Face lists have none, so counts by institution cover a small part of the
  trending papers.
- **When an alphaXiv paper started trending is the time the crawler first saw it**, which
  after a stop in collecting can be days late.
- **Topics, stories and name tags come from matching words**, so some are wrong.
- **Dates of scraped posts can be estimates** (`dated`), and a feed's date is trusted
  unless the source has `page_dates`.
- **The briefing has never been run against the real API.** The code path is tested only
  with the call replaced, so the request and its options may need fixing on first use.
- **X (Twitter) is not included**: it does not let posts be read without a paid API.
- **The deploy workflow has not been run**: this folder is not a git repository yet.
- **Before charging for the site, check each publisher's terms.** Many feeds allow
  personal, non-commercial use only. The alphaXiv and Paperscape addresses used here are
  those sites' own internal APIs, used without an agreement, and can change or be
  withdrawn. arXiv's API metadata is free to reuse; the two conference lists are MIT
  licensed.
