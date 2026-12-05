"""Tests for the parts of crawl.py that need no network: python -m pytest"""
import calendar
import json
import math
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import crawl  # noqa: E402

NOW = calendar.timegm((2026, 11, 26, 12, 0, 0))
HOUR = 3600


def item(source, title, summary="", hours_ago=1, url=None, **more):
    url = url or f"https://{source.lower().replace(' ', '')}.example/{crawl.uid(title)}"
    return {"id": crawl.uid(url), "title": title, "url": url, "summary": summary, "date": NOW - hours_ago * HOUR,
            "source": source, "category": "News", **more}


# ---------- links ----------

def test_canonical_strips_tracking_and_fragment():
    assert crawl.canonical("https://a.example/post?utm_source=rss&utm_medium=feed#comments") == "https://a.example/post"
    assert crawl.canonical("https://a.example/post?id=7&fbclid=abc&gclid=x&mc_cid=1&mc_eid=2") == "https://a.example/post?id=7"
    assert crawl.canonical("https://www.bbc.co.uk/news/x?at_medium=RSS&at_campaign=rss") == "https://www.bbc.co.uk/news/x"
    assert crawl.canonical("https://www.ft.com/content/abc?syn-25a6b1a6=1") == "https://www.ft.com/content/abc"


def test_canonical_keeps_parameters_that_name_the_page():
    assert crawl.canonical("https://scottaaronson.blog/?p=9321") == "https://scottaaronson.blog/?p=9321"
    assert crawl.canonical("https://news.ycombinator.com/item?id=50638220") == "https://news.ycombinator.com/item?id=50638220"
    assert crawl.canonical("https://a.example/?author=x&page=2") == "https://a.example/?author=x&page=2"


def test_url_key_ignores_scheme_www_and_trailing_slash():
    same = ["https://openai.com/index/gpt/", "http://www.openai.com/index/gpt", "https://OpenAI.com/index/gpt?utm_source=hn#top"]
    assert len({crawl.url_key(u) for u in same}) == 1
    assert crawl.url_key("https://a.example/x?p=1") != crawl.url_key("https://a.example/x?p=2")
    assert crawl.url_key("https://a.example/x") != crawl.url_key("https://b.example/x")


# ---------- dates and pages ----------

def test_text_date():
    noon = lambda y, m, d: calendar.timegm((y, m, d, 12, 0, 0))
    assert crawl.text_date("Posted Nov 25, 2026 by the team") == noon(2026, 11, 25)
    assert crawl.text_date("25 November 2026") == noon(2026, 11, 25)
    assert crawl.text_date("Sept. 3, 2025") == noon(2025, 9, 3)
    assert crawl.text_date("Published 1 Jan, 2026") == noon(2026, 1, 1)
    assert crawl.text_date("Version 12, 2026 edition") is None
    assert crawl.text_date("no date here") is None


def test_from_html():
    page = """<html><body>
      <a href="/news/">News</a>
      <a href="/about/team">About the team behind the lab</a>
      <a href="/news/big-launch"><div><span>Announcements</span><h3>A big launch for the new model family</h3>
        <p>Today we are releasing three models that are faster and cheaper than before.</p>
        <time>Nov 24, 2026</time></div></a>
      <a href="/news/undated-post"><svg><title>arrow icon, not a headline</title></svg>An undated post with a long enough title</a>
      <a href="/news/big-launch">Read more</a>
      <a href="/news/tiny">Short</a>
    </body></html>"""
    posts = crawl.from_html({"url": "https://lab.example/news/", "match": "/news/"}, page)
    assert [p["url"] for p in posts] == ["https://lab.example/news/big-launch", "https://lab.example/news/undated-post"]
    assert posts[0]["title"] == "A big launch for the new model family"
    assert posts[0]["summary"].startswith("Today we are releasing three models")
    assert posts[0]["date"] == calendar.timegm((2026, 11, 24, 12, 0, 0))
    assert posts[1] == {"title": "An undated post with a long enough title", "url": "https://lab.example/news/undated-post",
                        "summary": "", "date": None}


def test_page_facts_reads_date_and_description():
    page = """<head><meta content="What the article is about, in one &amp; a half lines." property="og:description">
      <meta name="description" content="A second choice"><meta property="article:published_time" content="2026-11-20T08:30:00Z"></head>"""
    date, summary, exact = crawl.page_facts(page, NOW)
    assert date == calendar.timegm((2026, 11, 20, 8, 30, 0)) and exact is None  # the page gave the time of day
    assert summary == "What the article is about, in one & a half lines."
    # a date only written out is known to the day
    assert crawl.page_facts("<meta name='description' content='Only this'><p>Nov 3, 2026</p>", NOW) == \
        (calendar.timegm((2026, 11, 3, 12, 0, 0)), "Only this", "day")
    assert crawl.page_facts('<meta property="article:published_time" content="2026-11-20">', NOW)[2] == "day"
    assert crawl.page_facts("<p>nothing useful</p>", NOW) == (None, "", None)
    future = '<meta property="article:published_time" content="2027-06-01T00:00:00Z">'
    assert crawl.page_facts(future, NOW)[0] is None  # a date well in the future is a mistake, not a date


def test_a_closing_date_is_not_the_publication_date():
    noon = lambda *day: calendar.timegm((*day, 12, 0, 0))
    # P14: the only date in the text is when a call closes; the byline date sits in an attribute
    call = """<d-article><div class="section-authors" data-author="October 30, 2026"></div>
      <p>Today we are opening applications.</p><p>Applications for this round close on November 22, 2026. Apply now.</p>"""
    assert crawl.page_facts(call, NOW)[0] == noon(2026, 10, 30)
    # with no byline at all, a closing date is still not taken: the post stays undated
    for text in ("Applications for this round close on November 22, 2026.", "The deadline is Nov 22, 2026.",
                 "Please apply by 22 November 2026.", "Open until Nov 22, 2026", "Submissions are due Nov 22, 2026"):
        assert crawl.page_facts(f"<p>{text}</p>", NOW)[0] is None, text
    assert crawl.byline_date("<p>Apply by Nov 22, 2026. Posted Nov 3, 2026 by the team</p>") == noon(2026, 11, 3)
    assert crawl.byline_date("<script>var d = 'Nov 1, 2026'</script><p>Published 5 Nov 2026</p>") == noon(2026, 11, 5)
    # a date the page states for programs wins over anything in the text, and a published time over a <time> tag
    both = '<time datetime="2026-11-22T09:00:00Z">closes</time><meta property="article:published_time" content="2026-10-30T10:00:00Z">'
    assert crawl.page_facts(both, NOW)[0] == calendar.timegm((2026, 10, 30, 10, 0, 0))
    assert crawl.text_dates("From Nov 3, 2026 to 5 Nov 2026, not Version 12, 2026") == [(5, noon(2026, 11, 3)), (20, noon(2026, 11, 5))]


def test_from_html_reads_cards_with_an_empty_link_and_dates_to_the_day():
    page = """<div><a aria-label="A few lines of text bypass the model&#x27;s safeguards" href="/blog/bypass" class="card"></a></div>
      <a href="/blog/dated"><h3>A dated post on the index page</h3><time>Nov 20, 2026</time></a>"""
    card, dated = crawl.from_html({"url": "https://lab.example/blog", "match": "/blog/"}, page)
    assert card["title"] == "A few lines of text bypass the model's safeguards" and card["date"] is None and "dated" not in card
    assert dated["date"] == calendar.timegm((2026, 11, 20, 12, 0, 0)) and dated["dated"] == "day"


def test_feed_link():
    page = """<head><link rel="stylesheet" href="/a.css"><link rel="alternate" type="text/html" href="/fr/">
      <link href="/feed.xml" type="application/atom+xml" rel="alternate" title="Posts"></head>"""
    assert crawl.feed_link(page, "https://blog.example/posts/") == "https://blog.example/feed.xml"
    assert crawl.feed_link("<link rel='alternate' type='application/rss+xml' href='https://f.example/rss?a=1&amp;b=2'>",
                           "https://blog.example/") == "https://f.example/rss?a=1&b=2"
    assert crawl.feed_link("<html><body>no feed</body></html>", "https://blog.example/") is None


def test_from_feed_and_hacker_news_points():
    feed = """<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
      <item><title>Show HN: A thing</title><link>https://thing.example/?utm_source=hn</link>
        <pubDate>Wed, 25 Nov 2026 10:00:00 +0000</pubDate>
        <description><![CDATA[<p>Article URL: <a href="https://thing.example/">https://thing.example/</a></p>
          <p>Comments URL: <a href="https://news.ycombinator.com/item?id=1">https://news.ycombinator.com/item?id=1</a></p>
          <p>Points: 215</p><p># Comments: 81</p>]]></description></item>
      <item><title>An ordinary post</title><link>https://blog.example/post</link>
        <description>Points: 3 reasons this is a normal summary.</description></item>
    </channel></rss>"""
    hn, plain = crawl.from_feed({}, feed.encode())
    assert (hn["score"], hn["comments"], hn["summary"]) == (215, "https://news.ycombinator.com/item?id=1", "")
    assert hn["date"] == calendar.timegm((2026, 11, 25, 10, 0, 0))
    assert plain["summary"] == "Points: 3 reasons this is a normal summary." and "score" not in plain and plain["date"] is None


def test_from_html_takes_a_missing_close_as_the_next_link():
    page = ('<a class="card" data-href="/x" href="/news/one"><h3>The first headline, long enough</h3>'
            '<a href="/news/two"><svg><path d="M0"/>never closed<h3>The second headline, long enough</h3></a>'
            '<a href="/news/three">An unclosed last link with a long text')
    posts = crawl.from_html({"url": "https://lab.example/news/", "match": "/news/"}, page)
    assert [(p["url"], p["title"]) for p in posts] == [("https://lab.example/news/one", "The first headline, long enough")]


def test_hostile_markup_takes_linear_time():
    # Each of these took minutes on a few MB with the old regexes, which rescanned to the end for every open tag.
    pages = ["<a " * 100_000, '<a href="/blog/x">' * 20_000, "<meta " * 50_000, "<meta " + "a" * 300_000 + ">",
             '<a href="/blog/x">' + "<svg " * 50_000 + "</a>", '<a href="/blog/x">' + "<h1>x" * 50_000 + "</a>"]
    for page in pages:
        started = time.monotonic()
        crawl.clean(page)
        crawl.page_facts(page, NOW)
        crawl.from_html({"url": "https://example.com/", "match": "/blog/"}, page)
        assert time.monotonic() - started < 2, page[:20]
    assert crawl.clean("<b>bold</b> <i>and</i> a < b, done") == "bold and a < b, done"


def test_json_readers_check_every_field():
    hf = json.dumps([
        {"title": "Good paper", "summary": "s", "publishedAt": "2026-11-20T19:00:00Z",
         "paper": {"id": "2611.00001", "upvotes": 12, "submittedOnDailyAt": "2026-11-25T00:00:00.000Z"}},
        {"title": "No daily date", "publishedAt": "2026-11-20T19:00:00Z", "paper": {"id": "2611.00002", "upvotes": True}},
        {"title": "Text count \ud83d cut", "paper": {"id": "2611.00003", "upvotes": "7"}},
        {"title": "A bad id", "paper": {"id": "x\" onclick=\"1", "upvotes": 3}},
        {"title": ["not", "text"], "paper": {"id": "2611.00004", "upvotes": -1}},
        "not even an object",
    ]).encode()
    papers = list(crawl.from_hf_papers({}, hf))
    assert [p["arxiv"] for p in papers] == ["2611.00001", "2611.00002", "2611.00003", "2611.00004"]
    # `date` is when the paper was published, `listed` the day it made the daily list
    assert papers[0]["date"] == calendar.timegm((2026, 11, 20, 19, 0, 0)) and papers[0]["score"] == 12
    assert papers[0]["listed"] == calendar.timegm((2026, 11, 25, 0, 0, 0))
    assert papers[1]["date"] == calendar.timegm((2026, 11, 20, 19, 0, 0)) and papers[1]["score"] is None and papers[1]["listed"] is None
    assert papers[2]["title"] == "Text count cut" and papers[2]["score"] is None
    assert papers[3]["title"] == "" and papers[3]["score"] is None
    nan = b'[{"title": "NaN votes", "paper": {"id": "2611.00005", "upvotes": NaN}}]'
    assert list(crawl.from_hf_papers({}, nan))[0]["score"] is None

    ax = json.dumps({"papers": [
        {"universal_paper_id": "2611.00009", "title": "Hot", "abstract": "a", "publication_date": "2026-10-01T00:00:00Z",
         "metrics": {"public_total_votes": 40}, "organization_info": [{"name": "Lab A"}, {"name": 5}, "x", {"name": "Lab B"}]},
        {"universal_paper_id": "../../evil?", "title": "Bad id"},
        {"universal_paper_id": "2611.00010", "title": "Odd metrics", "metrics": [1, 2], "organization_info": "Lab"},
    ]}).encode()
    hot, odd = crawl.from_alphaxiv({}, ax)
    assert hot["date"] == calendar.timegm((2026, 10, 1, 0, 0, 0)) and hot["score"] == 40 and hot["by"] == "Lab A, Lab B"
    assert odd["score"] is None and odd["by"] == "" and odd["date"] is None  # crawl() dates it when first seen

    sky = json.dumps({"feed": [{"post": {"uri": "at://did/app.bsky.feed.post/3k", "likeCount": "9",
                                         "record": {"text": "A post", "createdAt": "2026-11-25T08:00:00Z"}}},
                               {"post": {"uri": None, "record": {}}}]}).encode()
    (post,) = crawl.from_bluesky({"url": "https://bsky.app/profile/a.example"}, sky)
    assert post["score"] is None and post["url"] == "https://bsky.app/profile/a.example/post/3k"


def test_alphaxiv_papers_are_listed_when_first_seen_and_dated_when_published(tmp_path):
    body = json.dumps({"papers": [{"universal_paper_id": "2611.00009", "title": "Hot paper", "publication_date": "2026-10-01",
                                   "metrics": {"public_total_votes": 7}},
                                  {"universal_paper_id": "2611.00011", "title": "Older news"}]})
    (tmp_path / "ax.json").write_text(body)
    src = {"name": "alphaXiv", "category": "Research", "url": str(tmp_path / "ax.json"), "type": "alphaxiv", "kind": "paper"}
    state = {"posts": {"https://www.alphaxiv.org/abs/2611.00011": {"date": NOW - 30 * HOUR}}, "http": {}, "feeds": {}}
    _, items, error, memory, _ = crawl.crawl(src, state, NOW)
    hot, older = sorted(items, key=lambda i: i["title"])
    # P3, P54: the date is alphaXiv's publication date, never the time of the run; first sight is `listed`
    assert error is None and hot["date"] == calendar.timegm((2026, 10, 1, 0, 0, 0)) and hot["listed"] == NOW
    assert older["date"] == older["listed"] == NOW - 30 * HOUR  # alphaXiv gave no date: the first sighting is all there is
    assert hot["score_at"] == NOW and "score_at" not in older  # votes carry the time they were read
    assert memory == {"https://www.alphaxiv.org/abs/2611.00009": {"date": NOW}}  # no page was looked up for it
    assert [i["title"] for i in items] == ["Hot paper", "Older news"]  # newest listing first, not newest paper


def test_a_busy_day_on_hugging_face_keeps_its_most_voted_papers(tmp_path):
    # The daily list dates papers by day only and lists the newest submission first, so the earliest, most voted
    # papers of a busy day come last. A limit must cut the least voted, not those.
    day = "2026-11-25T00:00:00.000Z"
    body = [{"title": f"Paper {n}", "paper": {"id": f"2611.{n:05d}", "upvotes": n, "submittedOnDailyAt": day}}
            for n in range(1, 6)] + [{"title": "Unvoted", "paper": {"id": "2611.00099", "submittedOnDailyAt": day}}]
    (tmp_path / "hf.json").write_text(json.dumps(body))
    src = {"name": "HF", "category": "Research", "url": str(tmp_path / "hf.json"), "type": "hf_papers", "kind": "paper",
           "limit": 3}
    _, items, error, _, _ = crawl.crawl(src, {"posts": {}, "http": {}, "feeds": {}}, NOW)
    assert error is None and [i["title"] for i in items] == ["Paper 5", "Paper 4", "Paper 3"]
    # and the real entry keeps every paper it asks the API for
    (hf,) = [s for s in json.loads((crawl.ROOT / "feeds.json").read_text()) if s.get("type") == "hf_papers"]
    assert hf["url"].endswith(f"limit={hf['limit']}")


def test_save_writes_strict_json_whatever_the_values(tmp_path):
    crawl.save(tmp_path / "d.json", {"score": math.nan, "x": [math.inf, 1.5], "title": "half \ud83d an emoji", "ok": "é"})
    text = (tmp_path / "d.json").read_text(encoding="utf-8")
    assert json.loads(text, parse_constant=lambda c: pytest.fail(c)) == {"score": None, "x": [None, 1.5],
                                                                         "title": "half  an emoji", "ok": "é"}
    assert not (tmp_path / "d.json.part").exists()


def test_retry_after():
    answer = lambda value: type("R", (), {"headers": {"Retry-After": value} if value else {}})()
    assert crawl.retry_after(answer("7")) == 7
    assert crawl.retry_after(answer("Wed, 21 Oct 2015 07:28:00 GMT")) == 0  # a time already past
    assert crawl.retry_after(answer("soon")) is None and crawl.retry_after(answer("")) is None


# ---------- robots.txt ----------

ROBOTS = """
User-agent: GPTBot
Disallow: /

User-agent: *
Disallow: /private/
Disallow: /*.pdf$
Allow: /private/press/
Disallow: /search   # trailing comment
Sitemap: https://a.example/sitemap.xml
"""


def test_robots_rules_for_everyone():
    rules = crawl.robots_rules(ROBOTS)
    allowed = lambda path: crawl.robots_allow(rules, path)
    assert allowed("/") and allowed("/blog/post") and allowed("/pdf-guide")
    assert not allowed("/private/notes") and not allowed("/search?q=x") and not allowed("/files/paper.pdf")
    assert allowed("/private/press/release")  # the longer Allow beats the shorter Disallow
    assert allowed("/files/paper.pdf.html")   # "$" pins the pattern to the end


def test_robots_own_group_wins_over_star():
    text = "User-agent: *\nDisallow: /\n\nUser-agent: ai-radar\nUser-agent: other\nDisallow: /drafts/\n"
    assert not crawl.robots_allow(crawl.robots_rules(text, ("somebody",)), "/blog/")
    assert crawl.robots_allow(crawl.robots_rules(text), "/blog/") and not crawl.robots_allow(crawl.robots_rules(text), "/drafts/x")
    assert crawl.robots_allow(crawl.robots_rules(""), "/anything")
    assert not crawl.robots_allow(crawl.robots_rules("\ufeffUser-Agent : *\nDISALLOW: /\n"), "/anything")
    assert crawl.robots_allow(crawl.robots_rules("User-agent: *\nDisallow:\n"), "/anything")  # an empty Disallow allows all


def test_robots_answers_to_the_new_name_and_the_old_one():
    both = "User-agent: *\nDisallow: /\n\nUser-agent: AICentre\nDisallow: /a/\n\nUser-agent: ai-radar\nDisallow: /b/\n"
    rules = crawl.robots_rules(both)
    assert crawl.robots_allow(rules, "/blog/") and not crawl.robots_allow(rules, "/a/x") and not crawl.robots_allow(rules, "/b/x")
    assert not crawl.robots_allow(crawl.robots_rules("User-agent: aicentre\nDisallow: /\n"), "/feed")


def test_robots_patterns_match_without_regexes():
    match = crawl.robots_match
    assert match("/private/", "/private/x") and not match("/private/", "/public/")
    assert match("/*.pdf$", "/files/a.pdf") and not match("/*.pdf$", "/files/a.pdf.html") and match("/*.pdf", "/a.pdf.html")
    assert match("/a*b*c", "/axxbyyc/z") and not match("/a*b*c", "/axxbyy") and match("*", "/x") and match("/x$", "/x")
    started = time.monotonic()  # as a regex this pattern backtracks for a very long time against this path
    assert not match("/" + "*a" * 30 + "b", "/" + "a" * 200)
    assert time.monotonic() - started < 1


# ---------- filters and duplicates ----------

def test_only_ai_filter():
    yes = ["OpenAI ships a new model", "Why A.I. stocks fell", "Chips for data centres", "The agentic web", "Nvidia earnings"]
    no = ["A recipe for rain", "The mail must get through", "Football results", "Paid in full", "Train strikes again"]
    assert all(crawl.about_ai({"title": t, "summary": ""}) for t in yes)
    assert not any(crawl.about_ai({"title": t, "summary": ""}) for t in no)
    assert crawl.about_ai({"title": "Quarterly results", "summary": "Demand for GPUs keeps growing"})


def test_merge_keeps_one_item_and_names_the_other_sources():
    hn = item("Hacker News", "GPT-6 does proteins", url="https://openai.com/index/gpt-6-proteins/?utm_source=hn")
    lab = item("OpenAI", "GPT-6 does proteins", "A real summary.", url="https://www.openai.com/index/gpt-6-proteins")
    other = item("The Verge", "Something else entirely")
    out = crawl.merge([hn, lab, other])
    assert len(out) == 2
    assert out[0]["source"] == "OpenAI" and out[0]["also"] == ["Hacker News"] and "also" not in out[1]


def test_merge_prefers_summary_then_no_kind_then_the_earlier_one():
    url = "https://a.example/x"
    post = item("Someone (Bluesky)", "Look at this", "With a summary", url=url, kind="post")
    plain = item("A Blog", "Look at this", "With a summary", url=url)
    bare = item("B Blog", "Look at this", url=url)
    assert crawl.merge([post, bare, plain])[0]["source"] == "A Blog"
    assert crawl.merge([post, bare, plain])[0]["also"] == ["B Blog", "Someone (Bluesky)"]
    assert crawl.merge([bare, {**bare, "source": "C Blog"}])[0]["source"] == "B Blog"


def test_merge_breaks_ties_by_the_order_of_feeds_json():
    # Equal copies on two UTC days: which one is fresh this run must not decide the item's id and day.
    pub = item("Pub", "Same story", url="https://pub.example/a", hours_ago=13)
    hn = item("HN", "Same story (HN)", url="https://www.pub.example/a/", hours_ago=11)
    order = {"Pub": 0, "HN": 1}
    assert crawl.merge([pub, hn], order)[0]["id"] == crawl.merge([hn, pub], order)[0]["id"] == pub["id"]
    assert crawl.merge([hn, pub], order)[0]["also"] == ["HN"]
    assert crawl.merge([hn, {**pub, "summary": "A summary wins first."}], order)[0]["source"] == "Pub"


def test_merge_same_source_keeps_the_first_and_what_was_known():
    url = "https://a.example/x"
    fresh, earlier = item("A Blog", "New title", url=url), item("A Blog", "Old title", "Old summary", url=url + "/", also=["HN"])
    (out,) = crawl.merge([fresh, earlier])
    assert out["title"] == "New title" and out["also"] == ["HN"]


# ---------- entities ----------

ENTS = [
    {"name": "Google DeepMind", "type": "lab", "aliases": ["Google DeepMind", "DeepMind"]},
    {"name": "Google", "type": "company", "aliases": ["Google"]},
    {"name": "Meta", "type": "company", "aliases": ["Meta", "Meta AI"]},
    {"name": "Muse", "type": "model", "aliases": ["Muse Spark", "Muse"]},
    {"name": "Spark", "type": "model", "aliases": ["Spark"]},
    {"name": "GPT", "type": "model", "aliases": ["GPT-*"]},
    {"name": "ChatGPT", "type": "model", "aliases": ["ChatGPT"]},
    {"name": "Character.AI", "type": "lab", "aliases": ["Character.AI"]},
    {"name": "Zhipu AI", "type": "lab", "aliases": ["Z.ai"]},
    {"name": "C++", "type": "model", "aliases": ["C++"]},
    {"name": "Export controls", "type": "policy", "nocase": True, "aliases": ["export controls"]},
]


def ents(text, entities=ENTS):
    return crawl.mentions(text, crawl.entity_matchers(entities))


def test_aliases_are_case_sensitive_unless_nocase():
    assert ents("Meta's new glasses") == ["Meta"] and ents("Meta’s, Meta. (Meta)") == ["Meta"]
    assert ents("a meta analysis") == [] and ents("META") == [] and ents("the Metaverse") == []
    assert ents("New EXPORT CONTROLS on chips") == ents("export Controls") == ["Export controls"]


def test_a_star_alias_takes_a_run_of_letters_digits_dots_and_hyphens():
    for text in ("GPT-6 is out", "GPT-5.5 scores", "on GPT-4o-mini.", "(GPT-6)", "GPT-6’s"):
        assert ents(text) == ["GPT"], text
    assert crawl.alias_regex("GPT-*").search("try GPT-5.5-pro, now").group(0) == "GPT-5.5-pro"
    assert ents("a GPT model") == [] and ents("ChatGPT-5 ships") == ["ChatGPT"]  # GPT- inside a word is not GPT


def test_aliases_are_escaped_and_bounded_only_at_a_word_character():
    assert ents("Character.AI raises money") == ["Character.AI"] and ents("CharacterXAI") == []
    assert ents("Zhipu is now Z.ai.") == ["Zhipu AI"] and ents("Zxai") == [] and ents("XZ.ai") == []
    assert ents("C++20 and C++ code") == ["C++"] and ents("ObjC++") == []


def test_the_longest_overlapping_match_wins():
    assert ents("Google DeepMind ships") == ["Google DeepMind"]
    assert ents("Google says DeepMind ships") == ["Google", "Google DeepMind"]
    assert ents("Meta AI app") == ["Meta"]
    assert ents("Muse Spark is out") == ["Muse"]  # Spark sits inside the longer match
    assert ents("Muse runs on Spark") == ["Muse", "Spark"]


def test_tag_matches_every_item_again():
    stale = item("Wire", "Google ships a phone", ents=["Spark"])
    plain = item("Wire", "Nothing to see", ents=["Meta"])
    summed = item("Wire", "A lab update", "DeepMind and Meta on export controls.")
    out = crawl.tag([stale, plain, summed], crawl.entity_matchers(ENTS))
    assert out[0]["ents"] == ["Google"] and "ents" not in out[1]
    assert out[2]["ents"] == ["Export controls", "Google DeepMind", "Meta"]


def test_entities_json_is_valid():
    entities = crawl.load_entities()
    matchers, owner = crawl.entity_matchers(entities), {}
    assert entities and len({e["name"] for e in entities}) == len(entities)
    for e in entities:
        assert set(e) <= {"name", "type", "aliases", "nocase", "not"} and e["type"] in crawl.ENTITY_TYPES and e["aliases"], e
        for phrase in e.get("not", []):  # a longer phrase that holds an alias and is something else
            assert any(a.rstrip("*") in phrase and a != phrase for a in e["aliases"]), f"{phrase!r} holds no alias of {e['name']}"
            assert e["name"] not in crawl.mentions(f"News: {phrase} today", matchers), f"{phrase!r} still finds {e['name']}"
        for alias in e["aliases"]:
            key = alias.lower() if e.get("nocase") else alias
            assert owner.setdefault(key, e["name"]) == e["name"], f"{alias!r} is an alias of two entities"
            sample = alias[:-1] + "5" if alias.endswith("*") else alias
            assert e["name"] in crawl.mentions(f"News: {sample} today", matchers), f"{alias!r} does not find itself"


# ---------- stories ----------

def lead_titles(items):
    by = {i["id"]: i for i in items}
    return [[by[n]["title"] for n in s["ids"]] for s in crawl.stories(items, NOW)]


FILLER = [item(f"Filler {n}", t, s, hours_ago=5 + n) for n, (t, s) in enumerate([
    ("Quantum startup raises seed round", "Investors bet on error correction hardware."),
    ("Hospital trial tests triage chatbot", "Nurses report mixed results in emergency wards."),
    ("Regulators publish audit guidance", "The guidance covers credit scoring and hiring."),
    ("Open weights released for speech recognition", "The checkpoint runs on a laptop."),
    ("Robot dog learns to climb stairs", "Researchers trained it in simulation."),
    ("Museum uses image generators for exhibits", "Curators debate authenticity."),
    ("Chipmaker plans a plant in Arizona", "Construction starts in spring."),
    ("Schools rewrite homework policies", "Teachers want oral exams instead of essays."),
])]

ACME = [
    item("Wire One", "Acme reinstates founder Dana Reyes as chief executive",
         "The Acme board reversed course after a week of investor pressure over the ousting of Reyes."),
    item("Wire Two", "Dana Reyes returns to lead Acme after board reversal",
         "Reyes is back as chief executive of Acme, days after the board removed her."),
    item("Daily Tech", "Dana Reyes is back at Acme", "Investors cheered the return of founder Reyes to the chipmaker Acme."),
    item("Wire One", "What the Acme board got wrong about Dana Reyes", "An analysis of the reversal and of founder Reyes."),
]


def test_stories_groups_same_event_across_sources():
    (story,) = crawl.stories(FILLER + ACME, NOW)
    assert story["sources"] == 3 and len(story["ids"]) == 4
    assert story["date"] == NOW - HOUR and set(story) == {"ids", "sources", "date"}


def test_stories_ignores_shared_everyday_words():
    generic = [
        item("Paper A", "Do this to protect your data", "A security expert explains what to do with old accounts."),
        item("Paper B", "Maple raises $5.3M to build products that protect your data", "The encrypted design hides chats from the firm."),
        item("Paper C", "Bankruptcy sale is too soon to protect kids' data", "Advocates want the court to slow the auction."),
    ]
    assert crawl.stories(FILLER + generic, NOW) == []


def test_stories_need_a_word_of_their_own():
    # Two release round-ups about different products. Every word they share is used just as much elsewhere.
    roundups = [
        item("Daily Tech", "Changelog digest for gardeners", "Soil sensors, seed catalogues and greenhouse heating."),
        item("Daily Tech", "A tutorial on sourdough hydration", "Flour, water, salt and patience."),
        item("Wire Two", "Firmware flaw strands electric scooters", "Riders in Lyon and Turin were locked out overnight."),
        item("Local Paper", "Library publishes a changelog of its opening hours", "Evening sessions return in January."),
        item("Local Paper", "Knitting tutorial draws a crowd", "The yarn shop ran out of chairs."),
        item("Trade Sheet", "Tractor firmware dispute reaches parliament", "Farmers want the right to repair."),
        item("Wire One", "Falcon release notes: firmware, a changelog and a tutorial", "What changed in the Falcon compiler toolchain."),
        item("Wire Two", "Osprey update: firmware, changelog, tutorial", "The Osprey camera gets a night mode."),
    ]
    assert crawl.stories(FILLER + roundups, NOW) == []


def test_stories_need_more_than_a_shared_name():
    # The same company and person, two different events: three shared words in forty are not enough.
    loose = [
        item("Wire One", "Dana Reyes testifies on export licences before Senate committee",
             "The Acme chief executive defended shipments to distributors in Singapore and Malaysia during a tense hearing "
             "where senators pressed her on customs paperwork, resale audits and warehouse inspections."),
        item("Wire Two", "Acme opens design centre in Lisbon as Dana Reyes courts European engineers",
             "The office will employ two hundred people working on packaging, cooling and photonics research, with "
             "scholarships for graduates from Porto, Coimbra and Braga."),
    ]
    assert crawl.stories(FILLER + loose, NOW) == []


def test_stories_need_two_sources():
    twice = [item("Wire One", "Zeta Labs unveils the Orion reasoning model", "Orion tops the Zeta Labs leaderboard for reasoning."),
             item("Wire One", "Orion reasoning model from Zeta Labs tops leaderboard", "Zeta Labs says Orion beats rivals.")]
    assert crawl.stories(FILLER + twice, NOW) == []
    assert len(crawl.stories(FILLER + twice + [item("Wire Two", "Zeta Labs launches Orion, a reasoning model",
                                                    "The Orion model from Zeta Labs leads the reasoning leaderboard.")], NOW)) == 1


def test_stories_count_merged_sources():
    one = item("OpenAI", "A paper on protein design", "Summary.", also=["Hacker News", "Lobsters"])
    (story,) = crawl.stories(FILLER + [one], NOW)
    assert story == {"ids": [one["id"]], "sources": 3, "date": one["date"]}


def test_stories_do_not_chain():
    # The middle headline is about both events. Linking through it must not put the two events in one story.
    chain = [
        item("Wire One", "Tidal bans generated music from its catalogue", "Tidal will delete millions of generated tracks from the catalogue."),
        item("Wire Two", "Tidal to delete generated music tracks", "The streaming service Tidal bans generated tracks from its catalogue."),
        item("Daily Tech", "Tidal bans generated tracks as Vortex wins satellite approval",
             "Tidal deletes generated music from its catalogue. Vortex got approval for orbital satellite launches."),
        item("Wire One", "Vortex wins approval for orbital satellite launches", "Regulators cleared Vortex to launch orbital satellites."),
        item("Wire Two", "Regulators approve Vortex satellite launches", "Vortex won approval to launch its orbital satellites."),
    ]
    groups = lead_titles(FILLER + chain)
    assert len(groups) == 2
    for titles in groups:
        assert not (any(t.startswith("Tidal to delete") for t in titles) and any(t.startswith("Regulators approve") for t in titles))


def test_stories_rank_fresh_over_bigger_but_old():
    old = [item(f"Old {n}", "Borealis open sources its Glacier weather model",
                "The Glacier weather model from Borealis is now open source.", hours_ago=74) for n in range(5)]
    new = [item(f"New {n}", "Helix buys robotics maker Tern for two billion dollars",
                "Helix agreed to buy Tern, a robotics maker.", hours_ago=2) for n in range(2)]
    ranked = crawl.stories(FILLER + old + new, NOW)
    assert [s["sources"] for s in ranked] == [2, 5]
    same_age = crawl.stories(FILLER + [{**i, "date": NOW - 2 * HOUR} for i in old] + new, NOW)
    assert [s["sources"] for s in same_age] == [5, 2]


def test_stories_leave_out_papers_posts_and_old_articles():
    stale = [{**i, "date": NOW - (crawl.STORY_DAYS * 24 + 1) * HOUR} for i in ACME]
    assert crawl.stories(FILLER + stale, NOW) == []
    assert crawl.stories(FILLER + [{**i, "kind": "post"} for i in ACME], NOW) == []


# ---------- state ----------

def test_state_starts_from_seen_json(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "STATE", tmp_path / "state.json")
    monkeypatch.setattr(crawl, "SEEN", tmp_path / "seen.json")
    assert crawl.load_state({}) == {"posts": {}, "http": {}, "feeds": {}, "health": {}}
    (tmp_path / "seen.json").write_text(json.dumps({"https://a.example/post?utm_source=x": 1795000000}))
    assert crawl.load_state({})["posts"] == {"https://a.example/post": {"date": 1795000000}}


def test_state_drops_validators_that_belong_to_another_data_json(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "STATE", tmp_path / "state.json")
    saved = {"posts": {"u": {"date": 1}}, "http": {"https://a.example/feed": {"etag": "abc"}}, "feeds": {}, "health": {}, "run": 100}
    (tmp_path / "state.json").write_text(json.dumps(saved))
    assert crawl.load_state({"generated": 100})["http"] == saved["http"]
    assert crawl.load_state({"generated": 99})["http"] == {} and crawl.load_state({})["posts"] == saved["posts"]


# ---------- archive and digest ----------

import xml.etree.ElementTree as ET  # noqa: E402

ATOM = "{http://www.w3.org/2005/Atom}"


def on(day, hour=9, *args, **more):
    """An item dated on 2026-11-`day` at `hour` UTC."""
    i = item(*args, **more)
    return {**i, "date": calendar.timegm((2026, 11, day, hour, 0, 0))}


def day_file(folder, day):
    return json.loads((folder / f"{day}.json").read_text())


def test_archive_merges_with_what_earlier_runs_wrote(tmp_path):
    x_old, y = on(25, 8, "Wire", "Old title", url="https://a.example/x"), on(25, 7, "Wire", "Only in the file")
    dup_old = on(25, 6, "HN", "Same article, other link", url="https://b.example/post/")
    crawl.save(tmp_path / "2026-11-25.json", {"day": "2026-11-25", "items": [x_old, y, dup_old], "briefing": {"headline": "Earlier"},
                                              "stories": [{"ids": [x_old["id"], "z"], "sources": 2}, {"ids": [y["id"], "w"], "sources": 3}]})
    crawl.save(tmp_path / "2026-11-24.json", {"day": "2026-11-24", "items": [], "stories": [], "briefing": {"headline": "Monday"}})
    x = {**on(25, 8, "Wire", "New title", url="https://a.example/x"), "ents": ["Meta"], "score": 5, "not_archived": 1}
    dup = on(25, 6, "Lab", "Same article", "Summary.", url="https://b.example/post")
    n, m = on(25, 10, "Blog", "A new post"), on(24, 9, "Blog", "Monday post")
    top = [{"ids": [x["id"], n["id"]], "sources": 4, "date": n["date"]}]
    crawl.archive(tmp_path, [n, x, dup, m], top, {"headline": "Now", "themes": []}, calendar.timegm((2026, 11, 25, 12, 0, 0)), NOW)

    tue = day_file(tmp_path, "2026-11-25")
    assert [i["title"] for i in tue["items"]] == ["A new post", "New title", "Only in the file", "Same article"]
    assert tue["items"][1] == {k: x[k] for k in crawl.ARCHIVE_FIELDS if k in x}  # this run's copy, archive fields only
    assert tue["items"][2]["seen"] == y["date"]  # archived before "seen" existed: seen when dated
    assert tue["stories"] == [{"ids": [x["id"], n["id"]], "sources": 4}, {"ids": [y["id"], "w"], "sources": 3}]
    assert tue["briefing"] == {"headline": "Now", "themes": []} and tue["day"] == "2026-11-25" and "partial" not in tue
    mon = day_file(tmp_path, "2026-11-24")
    assert [i["title"] for i in mon["items"]] == ["Monday post"] and mon["briefing"] == {"headline": "Monday"}
    assert "\n" not in (tmp_path / "2026-11-25.json").read_text()  # no indentation: the archive only grows

    crawl.archive(tmp_path, [], [], None, None, NOW)  # a run without a briefing leaves the files' briefings alone
    assert day_file(tmp_path, "2026-11-25")["briefing"]["headline"] == "Now"
    assert day_file(tmp_path, "2026-11-25")["items"] == [{"seen": min(i["date"], NOW), **i} for i in tue["items"]]


def test_archive_moves_an_article_whose_date_changed(tmp_path):
    # Archived on the 25th under one source's copy; this run's copy of the same link is dated on the 26th.
    early = on(25, 23, "HN", "Same story (HN)", url="https://www.pub.example/a/")
    other = on(25, 9, "Wire", "Another story")
    crawl.archive(tmp_path, [early, other], [{"ids": [early["id"], other["id"]], "sources": 2, "date": early["date"]}],
                  None, None, NOW)
    late = on(26, 1, "Pub", "Same story", url="https://pub.example/a")
    crawl.archive(tmp_path, [late, other], [], None, None, NOW)
    assert [i["title"] for i in day_file(tmp_path, "2026-11-25")["items"]] == ["Another story"]
    assert [i["title"] for i in day_file(tmp_path, "2026-11-26")["items"]] == ["Same story"]
    # the 25th's story now names the article by its new id, so it can still be found
    assert day_file(tmp_path, "2026-11-25")["stories"] == [{"ids": [late["id"], other["id"]], "sources": 2}]
    # moved to a day whose file cannot be read (and is left alone): the earlier copy stays, or the article is lost
    (tmp_path / "2026-11-24.json").write_text("{broken")
    crawl.archive(tmp_path, [{**late, "date": calendar.timegm((2026, 11, 24, 9, 0, 0))}, other], [], None, None, NOW)
    assert [i["title"] for i in day_file(tmp_path, "2026-11-26")["items"]] == ["Same story"]


def test_archive_takes_a_moved_article_off_a_day_with_nothing_else_new(tmp_path):
    # Alone on the 22nd, then re-dated to the 26th: this run has nothing else for the 22nd, which is not yesterday.
    alone = on(22, 9, "Pub", "Old post", url="https://pub.example/old")
    crawl.archive(tmp_path, [alone], [], None, None, NOW)
    crawl.archive(tmp_path, [{**alone, "date": on(26, 8, "Pub", "x")["date"]}], [], None, None, NOW, moved={"2026-11-22"})
    assert day_file(tmp_path, "2026-11-22")["items"] == []
    assert [i["title"] for i in day_file(tmp_path, "2026-11-26")["items"]] == ["Old post"]
    crawl.archive(tmp_path, [], [], None, None, NOW, moved={"2026-11-01"})  # a day with no file is not made
    assert not (tmp_path / "2026-11-01.json").exists()


def test_archive_files_do_not_change_when_the_items_come_in_another_order(tmp_path):
    same_time = [on(25, 9, "Wire", f"Post {n}") for n in range(6)]
    crawl.archive(tmp_path, same_time, [], None, None, NOW)
    before = (tmp_path / "2026-11-25.json").read_text()
    crawl.archive(tmp_path, same_time[::-1], [], None, None, NOW)
    assert (tmp_path / "2026-11-25.json").read_text() == before


def test_archive_puts_a_briefing_on_its_own_day_and_leaves_bad_files_alone(tmp_path):
    (tmp_path / "2026-11-25.json").write_text("{half a file")
    crawl.archive(tmp_path, [on(25, 9, "Wire", "A post")], [], {"headline": "B"}, calendar.timegm((2026, 11, 26, 0, 30, 0)), NOW)
    assert (tmp_path / "2026-11-25.json").read_text() == "{half a file"
    assert day_file(tmp_path, "2026-11-26") == {"day": "2026-11-26", "partial": True, "items": [], "stories": [],
                                                "briefing": {"headline": "B"}}  # today is not over: partial


def test_archive_index_is_rebuilt_from_the_files(tmp_path):
    crawl.save(tmp_path / "2025-01-01.json", {"day": "2025-01-01", "items": [{"id": "a"}], "stories": [], "briefing": None})
    crawl.archive(tmp_path, [on(25, 9, "Wire", "One"), on(25, 8, "Wire", "Two"), on(24, 9, "Wire", "Three")],
                  [{"ids": ["q", "r"], "sources": 2, "date": calendar.timegm((2026, 11, 25, 9, 0, 0))}], None, None, NOW)
    (tmp_path / "2026-11-20.json").write_text("not json")
    (tmp_path / "2026-11-26.json.part").write_text("{}")
    days = crawl.archive_index(tmp_path, NOW)
    assert days == [{"day": "2026-11-25", "items": 2, "stories": 1}, {"day": "2026-11-24", "items": 1, "stories": 0},
                    {"day": "2025-01-01", "items": 1, "stories": 0}]
    assert json.loads((tmp_path / "index.json").read_text()) == {"days": days}


def test_days_the_history_only_partly_covers_are_marked(tmp_path):
    since = calendar.timegm((2026, 11, 24, 22, 40, 0))  # the first run: the 24th began before it, and older days too
    crawl.archive(tmp_path, [on(d, 9, "Wire", f"Post {d}") for d in (23, 24, 25, 26)], [], None, None, NOW, since)
    marks = {d: day_file(tmp_path, f"2026-11-{d}").get("partial") for d in (23, 24, 25, 26)}
    assert marks == {23: True, 24: True, 25: None, 26: True}  # 26th: today, not over yet
    index = {d["day"]: d.get("partial") for d in crawl.archive_index(tmp_path, NOW, since)}
    assert index == {f"2026-11-{d}": mark for d, mark in marks.items()}
    # the next day the 26th is over, so it loses the mark, even in a run with nothing new for it
    tomorrow = NOW + 24 * HOUR
    crawl.archive(tmp_path, [], [], None, None, tomorrow, since)
    assert "partial" not in day_file(tmp_path, "2026-11-26")
    assert crawl.partial("2026-11-24", calendar.timegm((2026, 11, 24, 0, 0, 0)), NOW) is False  # began exactly with it


def digest_days(folder):
    """Three days of archive: yesterday (25th) with everything in it, the 24th, and today (26th), still going."""
    nasty = on(25, 9, "Wire", "<script>alert(1)</script> & friends", url="https://a.example/x?a=1&b=2", ents=["Meta", "Google"])
    other = on(24, 20, "Daily", "Earlier piece of the story", ents=["Meta"])
    bad = on(25, 8, "Wire", "A link that runs code", url="javascript:alert(1)", ents=["Meta"])
    papers = [on(25, 7, "alphaXiv", "Paper one", url="https://alphaxiv.example/1", kind="paper", score=10, arxiv="2611.1"),
              on(25, 7, "HF", "Paper one, again", url="https://hf.example/1", kind="paper", score=30, arxiv="2611.1"),
              on(25, 6, "HF", "Paper two", url="https://hf.example/2", kind="paper", score=1, arxiv="2611.2"),
              on(25, 6, "arXiv", "Paper without votes", kind="paper")]
    crawl.save(folder / "2026-11-25.json", {"day": "2026-11-25", "items": [nasty, bad, *papers], "briefing": {"headline": "Busy & <loud>"},
                                            "stories": [{"ids": [bad["id"]], "sources": 2}, {"ids": [nasty["id"]], "sources": 3},
                                                        {"ids": ["gone", other["id"], nasty["id"]], "sources": 5}]})
    crawl.save(folder / "2026-11-24.json", {"day": "2026-11-24", "items": [other], "stories": [], "briefing": None})
    crawl.save(folder / "2026-11-26.json", {"day": "2026-11-26", "items": [on(26, 1, "Wire", "Today")], "stories": [], "briefing": None})


def test_digest_is_atom_with_one_entry_per_finished_day(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "SITE_URL", "")
    digest_days(tmp_path)
    text = crawl.digest(tmp_path, NOW)
    feed = ET.fromstring(text.encode())
    entries = feed.findall(ATOM + "entry")
    assert [e.find(ATOM + "id").text for e in entries] == ["urn:ai-centre:digest:2026-11-25", "urn:ai-centre:digest:2026-11-24"]
    first = entries[0]
    assert first.find(ATOM + "title").text == "AI Centre, 25 November 2026"
    assert first.find(ATOM + "updated").text == "2026-11-25T23:59:59Z" == feed.find(ATOM + "updated").text
    assert first.find(ATOM + "link").get("href") == "./#daily?day=2026-11-25" and first.find(ATOM + "content").get("type") == "html"
    assert feed.get("{http://www.w3.org/XML/1998/namespace}base") is None
    assert [link.get("rel") for link in feed.findall(ATOM + "link")] == ["alternate"]  # no rel="self" without SITE_URL
    monkeypatch.setattr(crawl, "DIGEST_DAYS", 1)
    assert len(ET.fromstring(crawl.digest(tmp_path, NOW)).findall(ATOM + "entry")) == 1


def test_digest_content_escapes_what_came_from_feeds(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "SITE_URL", "")
    digest_days(tmp_path)
    text = crawl.digest(tmp_path, NOW)
    assert "<script>" not in text and "&lt;script&gt;" not in text  # escaped twice in the XML: once as HTML, once as XML
    body = ET.fromstring(text.encode()).find(ATOM + "entry").find(ATOM + "content").text  # the HTML a reader gets
    assert "<script>" not in body and "&lt;script&gt;alert(1)&lt;/script&gt; &amp; friends" in body
    page = ET.fromstring(f"<div>{body}</div>")  # and it is well formed
    assert [p.text for p in page.findall("p")][:1] == ["Busy & <loud>"]
    stories = page.find("ol").findall("li")
    # Ranked by sources; the lead is the first article that can be found, in this day's file or the day before.
    assert [li.find("a").text if li.find("a") is not None else li.text for li in stories] == \
        ["Earlier piece of the story", "<script>alert(1)</script> & friends", "A link that runs code, 2 sources"]
    assert "javascript" not in body  # only http(s) links are linked
    assert [(li.find("a").get("href"), li.find("a").tail) for li in page.find("ul").findall("li")] == \
        [("https://hf.example/1", ", 30 votes"), ("https://hf.example/2", ", 1 vote")]
    assert page.findall("p")[1].text == "Meta (2), Google (1)"
    assert page.findall("p")[-1].find("a").get("href") == "./#daily?day=2026-11-25"
    nasty = [i for i in day_file(tmp_path, "2026-11-25")["items"] if "friends" in i["title"]][0]
    assert f'<a href="{nasty["url"].replace("&", "&amp;")}">' in body


def test_digest_with_a_site_url_links_absolutely(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "SITE_URL", "https://ai.example/centre")
    digest_days(tmp_path)
    feed = ET.fromstring(crawl.digest(tmp_path, NOW).encode())
    assert feed.get("{http://www.w3.org/XML/1998/namespace}base") == "https://ai.example/centre/"
    assert {link.get("rel"): link.get("href") for link in feed.findall(ATOM + "link")} == \
        {"alternate": "https://ai.example/centre/", "self": "https://ai.example/centre/digest.xml"}
    assert feed.find(ATOM + "entry").find(ATOM + "link").get("href") == "https://ai.example/centre/#daily?day=2026-11-25"
    empty = tmp_path / "empty"
    empty.mkdir()
    assert ET.fromstring(crawl.digest(empty, NOW).encode()).findall(ATOM + "entry") == []


def test_digest_leaves_out_days_the_history_only_partly_covers(tmp_path, monkeypatch):
    monkeypatch.setattr(crawl, "SITE_URL", "")
    digest_days(tmp_path)
    entries = lambda since: {e.find(ATOM + "id").text[-10:]: e.find(ATOM + "content").text
                             for e in ET.fromstring(crawl.digest(tmp_path, NOW, since).encode()).findall(ATOM + "entry")}
    assert list(entries(calendar.timegm((2026, 11, 24, 0, 0, 0)))) == ["2026-11-25", "2026-11-24"]
    late = entries(calendar.timegm((2026, 11, 24, 22, 40, 0)))  # the history began late on the 24th
    assert list(late) == ["2026-11-25"] and "Earlier piece of the story" in late["2026-11-25"]  # its items still lead stories
    assert entries(calendar.timegm((2026, 11, 25, 6, 0, 0))) == {}
    # a vote count that is not a number (from an archive file written before the checks) is skipped, not a crash
    assert "Papers" not in crawl.digest_html({"items": [on(25, 9, "HF", "P", kind="paper", score="7")]}, {}, "./")


# ---------- the HTTP layer and a whole run, against a server on this machine ----------

import threading  # noqa: E402
from email.utils import formatdate  # noqa: E402
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # noqa: E402

import pytest  # noqa: E402
import requests  # noqa: E402


CLOCK = {}  # "now": the time a run in a test takes itself to start at; a test moves it on to run again later


@pytest.fixture(autouse=True)
def clock_held_at_now(monkeypatch):
    """A run reads the clock once. Held at NOW in every test, so the dates written into these tests never age out
    of the KEEP_DAYS window however long after November 2026 they are run."""
    real = crawl.datetime
    CLOCK["now"] = NOW

    class Clock(real):
        @classmethod
        def now(cls, tz=None):
            return real.fromtimestamp(CLOCK["now"], tz)
    monkeypatch.setattr(crawl, "datetime", Clock)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        self.server.hits.append((path, self.headers))
        answer = self.server.routes.get(path, (404, {}, ""))
        status, headers, body = answer(self) if callable(answer) else answer
        body = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        for key, value in {**headers, "Content-Length": str(len(body))}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture
def web(monkeypatch):
    """A local web server with `routes` (path to answer) and `hits`. Waiting between tries is recorded, not done."""
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.routes, server.hits, server.naps, server.sleep = {}, [], [], time.sleep
    server.base = f"http://127.0.0.1:{server.server_port}"
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    monkeypatch.setattr(crawl.time, "sleep", server.naps.append)
    crawl.ROBOTS.clear()
    yield server
    server.shutdown()
    server.server_close()


def in_turn(*answers):
    """A route that gives each answer once, then keeps giving the last."""
    left = list(answers)
    return lambda handler: left.pop(0) if len(left) > 1 else left[0]


def test_fetch_tries_again_after_a_server_error(web):
    web.routes["/flaky"] = in_turn((500, {}, ""), (503, {}, ""), (200, {}, "fine"))
    assert crawl.fetch(web.base + "/flaky").text == "fine"
    assert web.naps == [1, 3] and len(web.hits) == 3


def test_fetch_gives_up_after_three_tries(web):
    web.routes["/down"] = (502, {}, "")
    assert crawl.fetch(web.base + "/down").status_code == 502 and len(web.hits) == 3
    with pytest.raises(requests.HTTPError):
        crawl.load(web.base + "/down")


def test_fetch_obeys_retry_after(web):
    web.routes["/busy"] = in_turn((429, {"Retry-After": "2"}, ""), (200, {}, "fine"))
    assert crawl.fetch(web.base + "/busy").text == "fine" and web.naps == [2]
    web.routes["/later"] = (429, {"Retry-After": "120"}, "")  # more than MAX_WAIT: wait for the next run instead
    assert crawl.fetch(web.base + "/later").status_code == 429
    assert web.naps == [2] and [path for path, _ in web.hits].count("/later") == 1


def test_fetch_takes_a_403_as_no_and_uses_one_honest_name(web):
    web.routes["/closed"] = (403, {}, "")
    assert crawl.fetch(web.base + "/closed").status_code == 403 and len(web.hits) == 1 and web.naps == []
    assert web.hits[0][1]["User-Agent"] == crawl.UA
    assert crawl.user_agent("") == "AICentre/1.0 (AI Centre news site)"
    assert crawl.user_agent("https://ai.example/centre") == "AICentre/1.0 (AI Centre news site; +https://ai.example/centre/)"


def test_fetch_refuses_a_reply_too_big(web, monkeypatch):
    monkeypatch.setattr(crawl, "MAX_BYTES", 1000)
    web.routes["/big"] = (200, {}, "x" * 5000)
    web.routes["/fine"] = (200, {}, "x" * 900)
    with pytest.raises(requests.RequestException, match="over 1000 bytes"):
        crawl.fetch(web.base + "/big")
    assert len(web.hits) == 1 and crawl.fetch(web.base + "/fine").text == "x" * 900  # not tried again


def test_fetch_refuses_a_reply_that_trickles_in(monkeypatch):
    # A server that sends a byte every 0.2 s never trips the read timeout, so only a deadline for the whole body helps.
    import socket
    monkeypatch.setattr(crawl, "FETCH_SECONDS", 1)
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(1)

    def trickle():
        conn, _ = sock.accept()
        conn.recv(65536)
        conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n")
        try:
            for _ in range(25):
                conn.sendall(b"x")
                time.sleep(0.2)
        except OSError:
            pass
        conn.close()
    threading.Thread(target=trickle, daemon=True).start()
    started = time.monotonic()
    with pytest.raises(requests.RequestException, match="took over 1 s"):
        crawl.fetch(f"http://127.0.0.1:{sock.getsockname()[1]}/", timeout=(2, 3))
    assert time.monotonic() - started < 3
    sock.close()


def test_fetch_starts_nothing_once_the_run_is_out_of_time(web, monkeypatch):
    web.routes["/feed"] = (200, {}, "fine")
    monkeypatch.setattr(crawl, "RUN_UNTIL", time.monotonic() - 1)
    with pytest.raises(requests.Timeout):
        crawl.fetch(web.base + "/feed")
    assert web.hits == []


def test_a_source_that_never_finishes_does_not_hold_up_the_run(monkeypatch):
    monkeypatch.setattr(crawl, "RUN_UNTIL", time.monotonic() + 0.5)
    monkeypatch.setattr(crawl, "FETCH_SECONDS", 0.5)
    stuck = threading.Event()
    monkeypatch.setattr(crawl, "crawl", lambda src, state, now: stuck.wait() if src["name"] == "Tarpit" else (src, [], None, {}, {}))
    sources = [{"name": "Tarpit"}, {"name": "Fine"}]
    started = time.monotonic()
    results = crawl.crawl_all(sources, {}, NOW, workers=2)
    assert time.monotonic() - started < 3
    assert [(r[0]["name"], r[2]) for r in results] == [("Tarpit", "no answer before the run's time was up"), ("Fine", None)]
    stuck.set()


def test_fetch_tries_again_after_a_dropped_connection(web, monkeypatch):
    calls, inner = [], crawl.HTTP.request

    def request(method, url, **more):
        calls.append(url)
        if len(calls) < 3:
            raise requests.ConnectTimeout("no answer")
        return inner(method, url, **more)
    monkeypatch.setattr(crawl.HTTP, "request", request)
    web.routes["/slow"] = (200, {}, "fine")
    assert crawl.fetch(web.base + "/slow").text == "fine" and web.naps == [1, 3]
    calls.clear()
    monkeypatch.setattr(crawl.HTTP, "request", lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError("refused")))
    with pytest.raises(requests.ConnectionError):
        crawl.fetch(web.base + "/slow")


def test_fetch_keeps_to_two_requests_per_host(web):
    busy, most = [], []

    def slow(handler):
        busy.append(1)
        most.append(len(busy))
        web.sleep(0.05)
        busy.pop()
        return 200, {}, "fine"
    web.routes["/slow"] = slow
    workers = [threading.Thread(target=crawl.fetch, args=(web.base + "/slow",)) for _ in range(8)]
    [w.start() for w in workers], [w.join() for w in workers]
    assert len(most) == 8 and max(most) == crawl.PER_HOST


def test_load_asks_only_for_what_changed(web):
    web.routes["/feed"] = lambda h: (304, {}, "") if h.headers.get("If-None-Match") == '"v1"' \
        else (200, {"ETag": '"v1"', "Last-Modified": "Wed, 25 Nov 2026 10:00:00 GMT"}, "body")
    keep = {}
    assert crawl.load(web.base + "/feed", {}, keep) == b"body"
    assert keep == {web.base + "/feed": {"etag": '"v1"', "modified": "Wed, 25 Nov 2026 10:00:00 GMT"}}
    again = {}
    with pytest.raises(crawl.Unchanged):
        crawl.load(web.base + "/feed", keep, again)
    assert again == keep  # the validators are carried to the next run
    assert web.hits[-1][1]["If-Modified-Since"] == "Wed, 25 Nov 2026 10:00:00 GMT"


def rss(*posts):
    entries = "".join(f"<item><title>{t}</title><link>{u}</link><description>{s}</description>"
                      f"<pubDate>{formatdate(NOW - 3600, usegmt=True)}</pubDate></item>" for t, u, s in posts)
    return f'<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>{entries}</channel></rss>'


def test_load_says_where_an_address_has_moved_to(web):
    # P63: x.ai/news now sends readers to another site, and the entry in feeds.json went on naming the old one
    web.routes["/news"] = (301, {"Location": "/research-and-news/"}, "")
    web.routes["/research-and-news/"] = (200, {"ETag": '"v2"'}, "the page")
    web.routes["/feed"] = (301, {"Location": "/feed/"}, "")
    web.routes["/feed/"] = (200, {}, "the feed")
    keep = {}
    assert crawl.load(web.base + "/news", {}, keep) == b"the page" and crawl.load(web.base + "/feed", {}, keep) == b"the feed"
    assert keep == {web.base + "/news": {"etag": '"v2"', "moved": web.base + "/research-and-news/"}, web.base + "/feed": {}}
    # a temporary redirect is the site's own plumbing (The Register serves its feed from its API): nothing has moved
    web.routes["/headlines.atom"] = (302, {"Location": "/api/v1/article"}, "")
    web.routes["/api/v1/article"] = (200, {}, "the feed")
    web.routes["/old"] = (301, {"Location": "/hop"}, "")
    web.routes["/hop"] = (307, {"Location": "/api/v1/article"}, "")
    keep = {}
    assert crawl.load(web.base + "/headlines.atom", {}, keep) == crawl.load(web.base + "/old", {}, keep) == b"the feed"
    assert keep == {web.base + "/headlines.atom": {}, web.base + "/old": {}}


def test_a_whole_run_twice(web, tmp_path, monkeypatch, capsys):
    base = web.base
    feed = rss(("Lab ships the Heron model today", "https://lab.example/heron/", "Heron is a small fast model."),
               ("A second post about evaluations", "https://lab.example/evals", "How the evaluations were run."))
    web.routes.update({
        "/robots.txt": (200, {}, "User-agent: *\nDisallow: /private/\n"),
        "/feed.xml": lambda h: (304, {}, "") if h.headers.get("If-None-Match") == '"v1"' else (200, {"ETag": '"v1"'}, feed),
        "/blog/": (200, {}, '<meta name="description" content="The stock line of this site, on every page.">'
                            '<a href="/blog/dated"><h3>A dated post on the index page</h3><time>Nov 20, 2026</time></a>'
                            '<a href="/blog/undated"><h3>An undated post on the index page</h3></a>'
                            '<a href="/blog/stock"><h3>A post with only the stock description</h3></a>'),
        "/blog/undated": (200, {}, '<meta property="og:description" content="What the undated post says about itself.">'
                                   '<meta property="article:published_time" content="2026-11-22T09:00:00Z">'),
        "/blog/stock": (200, {}, '<meta name="description" content="The stock line of this site, on every page.">'
                                 '<time datetime="2026-11-21T09:00:00Z">'),
        "/private/news": (200, {}, '<a href="/private/news/x"><h3>Nobody should read this headline</h3></a>'),
        "/home": (200, {}, '<html><head><link rel="alternate" type="application/rss+xml" href="/other.xml"></head></html>'),
        "/other.xml": (200, {}, rss(("Heron, the new model from the lab", "http://www.lab.example/heron?utm_source=other", ""))),
        "/broken": (500, {}, ""),
    })
    sources = [{"name": "Feed", "category": "News", "url": base + "/feed.xml"},
               {"name": "Blog", "category": "Labs", "url": base + "/blog/", "type": "html", "match": "/blog/"},
               {"name": "Private", "category": "Labs", "url": base + "/private/news", "type": "html", "match": "/private/"},
               {"name": "Home", "category": "News", "url": base + "/home"},
               {"name": "Broken", "category": "News", "url": base + "/broken"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl, "PAPER_MAP_DAYS", 0)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    crawl.main()
    data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    status = {s["name"]: s for s in data["sources"]}
    items = {i["title"]: i for i in data["items"]}
    assert {n: s["error"] for n, s in status.items() if s["error"]} == {
        "Private": "robots.txt does not allow reading this page",
        "Broken": f"500 Server Error: Internal Server Error for url: {base}/broken"}
    assert [(s["fails"], s["ok_at"]) for s in (status["Private"], status["Broken"])] == [(1, None), (1, None)]
    assert status["Feed"]["ok_at"] == data["generated"] and status["Feed"]["fails"] == 0
    # the same article from two sources is one item, and both sources count it
    heron = items["Lab ships the Heron model today"]
    assert heron["also"] == ["Home"] and heron["url"] == "https://lab.example/heron/" and len(data["items"]) == 5
    assert {n: s["count"] for n, s in status.items()} == {"Feed": 2, "Blog": 3, "Private": 0, "Home": 1, "Broken": 0}
    assert data["stories"] == [{"ids": [heron["id"]], "sources": 2, "date": heron["date"]}]
    # the web page given as a feed led to its feed, which is remembered
    assert state["feeds"] == {base + "/home": base + "/other.xml"}
    # the undated post got its date and summary from its own page, the stock description was not taken
    undated = items["An undated post on the index page"]
    assert undated["date"] == calendar.timegm((2026, 11, 22, 9, 0, 0)) and undated["summary"] == "What the undated post says about itself."
    assert items["A post with only the stock description"]["summary"] == ""
    assert items["A dated post on the index page"]["date"] == calendar.timegm((2026, 11, 20, 12, 0, 0))
    assert state["posts"][base + "/blog/undated"] == {"date": undated["date"], "summary": undated["summary"]}
    assert base + "/blog/dated" not in state["posts"] and state["run"] == data["generated"]
    # the validators carry a fingerprint of the source's entry in feeds.json
    assert state["http"] == {base + "/feed.xml": {"etag": '"v1"', "src": crawl.uid(json.dumps(sources[0], sort_keys=True))}}
    assert not any(path.startswith("/private/") for path, _ in web.hits)
    assert "5 posts from 3/5 sources (0 unchanged since the last run); failed: Private, Broken" in capsys.readouterr().out
    # every item says when it was first collected: this run
    assert {i["seen"] for i in data["items"]} == {data["generated"]}

    # "seen" is carried forward: one item's is set earlier, another loses it, as items from before it existed did
    data["items"][0]["seen"] = 123
    del data["items"][1]["seen"]
    crawl.OUT.write_text(json.dumps(data))
    first = len(web.hits)
    crawl.main()
    data2, state2 = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    status = {s["name"]: s for s in data2["sources"]}
    asked = [path for path, _ in web.hits[first:]]
    assert asked.count("/feed.xml") == 1 and "/blog/undated" not in asked and "/home" not in asked
    assert asked.count("/robots.txt") == 0  # read once per run of the program
    assert [status[n]["fails"] for n in ("Feed", "Private", "Broken")] == [0, 2, 2]
    assert {n: s["count"] for n, s in status.items()} == {n: s["count"] for n, s in zip(status, data["sources"])}
    assert sorted(i["id"] for i in data2["items"]) == sorted(i["id"] for i in data["items"])
    assert state2["health"]["Broken"]["fails"] == 2 and state2["health"]["Broken"]["error"].startswith("500 Server Error")
    assert state2["http"] == state["http"] and state2["posts"] == state["posts"]
    assert "(1 unchanged since the last run)" in capsys.readouterr().out
    seen2 = {i["id"]: i["seen"] for i in data2["items"]}
    assert seen2[data["items"][0]["id"]] == 123 and seen2[data["items"][1]["id"]] == min(data["items"][1]["date"], data2["generated"])
    archived = [i for f in (tmp_path / "site" / "archive").glob("2*.json") for i in json.loads(f.read_text())["items"]]
    assert {i["id"]: i["seen"] for i in archived} == seen2


def test_an_edited_source_is_read_in_full_and_a_removed_one_hands_on_its_items(web, tmp_path, monkeypatch):
    feed = rss(("Pub post one", "https://pub.example/1", "Pub summary one."), ("Pub post two", "https://pub.example/2", ""))
    web.routes["/pub.xml"] = lambda h: (304, {}, "") if h.headers.get("If-None-Match") == '"v1"' else (200, {"ETag": '"v1"'}, feed)
    web.routes["/hn.xml"] = (200, {}, rss(("Pub post two", "https://pub.example/2", "HN has the summary.")))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl, "PAPER_MAP_DAYS", 0)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    def run(sources):
        (tmp_path / "feeds.json").write_text(json.dumps(sources))
        monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
        crawl.main()
        data = json.loads(crawl.OUT.read_text())
        return {i["title"]: (i["source"], i.get("also")) for i in data["items"]}, {s["name"]: s["count"] for s in data["sources"]}

    pub, hn = {"name": "Pub", "category": "News", "url": web.base + "/pub.xml"}, {"name": "HN", "category": "News", "url": web.base + "/hn.xml"}
    pub_hits = lambda: [h for path, h in web.hits if path == "/pub.xml"]
    assert run([pub, hn])[0] == {"Pub post one": ("Pub", None), "Pub post two": ("HN", ["Pub"])}
    # HN is removed while Pub answers 304: the post HN had won stays, under Pub, which still lists it
    assert run([pub]) == ({"Pub post one": ("Pub", None), "Pub post two": ("Pub", None)}, {"Pub": 2})
    assert pub_hits()[-1].get("If-None-Match") == '"v1"'
    # Pub is renamed: its server would answer 304, but the edited entry is read in full, so its posts come back
    renamed = {**pub, "name": "Pub News"}
    assert run([renamed]) == ({"Pub post one": ("Pub News", None), "Pub post two": ("Pub News", None)}, {"Pub News": 2})
    assert "If-None-Match" not in pub_hits()[-1]
    run([renamed])  # an unchanged entry uses its validators again
    assert pub_hits()[-1].get("If-None-Match") == '"v1"'


def test_briefing_and_paper_map_are_kept_while_fresh(web, tmp_path, monkeypatch):
    feed = rss(("Lab ships the Heron model today", "https://lab.example/heron", "Heron is a small fast model."))
    web.routes["/feed.xml"] = (200, {}, feed)
    (tmp_path / "feeds.json").write_text(json.dumps([{"name": "Feed", "category": "News", "url": web.base + "/feed.xml"}]))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not a real key")  # briefing() itself is replaced: nothing is called
    briefs, maps, failing = [], [], []
    monkeypatch.setattr(crawl, "briefing", lambda items, now: briefs.append(now) or (None if failing else {
        "headline": f"Briefing {len(briefs)}", "themes": [{"title": "t", "summary": "s", "posts": [items[0]["id"], "gone"]}]}))
    monkeypatch.setattr(crawl, "paper_map", lambda old: maps.append(1) or {"papers": [], "other": [], "labels": []})

    def run(hours_later=0):
        if hours_later:  # move the last briefing, try and paper map into the past, as if that long had gone by
            data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
            data["briefing_at"] -= hours_later * 3600
            data["papermap"]["fetched"] -= hours_later * 3600
            state["briefing_tried"] -= hours_later * 3600
            crawl.OUT.write_text(json.dumps(data))
            crawl.STATE.write_text(json.dumps(state))
        crawl.main()
        return json.loads(crawl.OUT.read_text())

    one = run()
    assert one["briefing"]["headline"] == "Briefing 1" and one["briefing_at"] == one["papermap"]["fetched"] == one["generated"]
    two = run(11)  # both still fresh: nothing is made again, and the kept briefing drops the post that no longer exists
    assert two["briefing"]["headline"] == "Briefing 1" and len(briefs) == len(maps) == 1
    assert two["briefing_at"] == two["papermap"]["fetched"] == one["generated"] - 11 * 3600
    assert two["briefing"]["themes"][0]["posts"] == [one["items"][0]["id"]]
    three = run(2)  # now 13 hours old: both are made again
    assert three["briefing"]["headline"] == "Briefing 2" and len(briefs) == len(maps) == 2
    assert three["briefing_at"] == three["papermap"]["fetched"] == three["generated"]

    failing.append(1)  # from now on every call fails
    four = run(13)  # tried and failed: the last briefing stays, with its own time
    assert len(briefs) == 3 and four["briefing"]["headline"] == "Briefing 2" and four["briefing_at"] == three["generated"] - 13 * 3600
    run(3)  # a failed try counts: the next one waits as long as after a good one, not just until the next run
    assert len(briefs) == 3
    run(10)
    assert len(briefs) == 4
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    five = run(9)  # without a key nothing is tried; at 35 hours old the last briefing still shows
    assert len(briefs) == 4 and five["briefing"]["headline"] == "Briefing 2"
    six = run(2)  # 37 hours old: it no longer covers the last BRIEFING_HOURS, so it would pass for today's
    assert len(briefs) == 4 and six["briefing"] is None and six["briefing_at"] is None
    days = [json.loads(p.read_text()) for p in (tmp_path / "site" / "archive").glob("2*.json")]
    assert any((d.get("briefing") or {}).get("headline") == "Briefing 2" for d in days)  # its archive day keeps it


def test_a_failing_briefing_is_dropped_once_too_old_for_the_screen(web, tmp_path, monkeypatch):
    # Every call fails (credit run out, model retired): the last briefing is not shown as today's for ever.
    web.routes["/feed.xml"] = (200, {}, rss(("Lab ships the Heron model today", "https://lab.example/heron", "Heron.")))
    (tmp_path / "feeds.json").write_text(json.dumps([{"name": "Feed", "category": "News", "url": web.base + "/feed.xml"}]))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.setattr(crawl, "PAPER_MAP_DAYS", 0)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not a real key")
    tries = []
    monkeypatch.setattr(crawl, "briefing", lambda items, now: tries.append(now) or None)
    old = {"since": NOW - 72 * HOUR, "briefing_at": NOW - 35 * HOUR, "items": [],
           "briefing": {"headline": "Old news", "themes": [{"title": "t", "summary": "s", "posts": []}]}}
    crawl.OUT.write_text(json.dumps(old))
    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    assert len(tries) == 1 and data["briefing"]["headline"] == "Old news"  # failed, but still within 36 hours
    crawl.OUT.write_text(json.dumps({**data, "briefing_at": data["briefing_at"] - 2 * HOUR}))
    crawl.STATE.write_text(json.dumps({**json.loads(crawl.STATE.read_text()), "briefing_tried": 0}))
    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    assert len(tries) == 2 and data["briefing"] is None and data["briefing_at"] is None


def claude_reply(content, stop_reason="end_turn", stop_details=None):
    """A Messages API reply, built from the SDK's own types."""
    from anthropic.types.beta import BetaMessage, BetaUsage
    return BetaMessage(id="msg_test", type="message", role="assistant", model=crawl.MODEL, content=content,
                       stop_reason=stop_reason, stop_sequence=None, stop_details=stop_details,
                       usage=BetaUsage(input_tokens=10, output_tokens=10))


@pytest.fixture
def claude(monkeypatch):
    """Stands in for the Anthropic client: records each request and gives the reply in `claude.reply`."""
    anthropic = pytest.importorskip("anthropic")

    class Fake:
        requests, reply = [], None

        def __init__(self, **options):
            self.options, self.beta = options, self
            self.messages = self

        def create(self, **request):
            Fake.requests.append(request)
            return Fake.reply
    monkeypatch.setattr(anthropic, "Anthropic", Fake)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not a real key")
    return Fake


def test_briefing_reads_the_answer_after_the_thinking(claude):
    from anthropic.types.beta import BetaTextBlock, BetaThinkingBlock
    items = [item("Wire", f"Headline {n}", "Summary.", hours_ago=n + 1) for n in range(3)]
    answer = json.dumps({"headline": "A busy day", "themes": [{"title": "Labs", "summary": "S.", "posts": [0, 2, 9, "x"]}]})
    # Sonnet 5.5 thinks first; under the default display the thinking block comes back empty
    claude.reply = claude_reply([BetaThinkingBlock(type="thinking", thinking="", signature="sig"),
                                 BetaTextBlock(type="text", text="Here it is:\n" + answer)])
    assert crawl.briefing(items, NOW) == {"headline": "A busy day", "themes": [
        {"title": "Labs", "summary": "S.", "posts": [items[0]["id"], items[2]["id"]]}]}
    (request,) = claude.requests
    assert request["model"] == crawl.MODEL == "claude-sonnet-5-5" and request["max_tokens"] >= 16000
    assert request["output_config"] == {"effort": "low"} and "thinking" not in request  # thinking stays on, kept short
    assert request["fallbacks"] == "default" and request["betas"] == ["server-side-fallback-2026-07-01"]
    assert "Headline 0: Summary." in request["messages"][0]["content"]


def test_briefing_request_and_reply_through_the_real_client(monkeypatch):
    # The SDK's own client with a stand-in for the network: the request must pass its checks, and a reply shaped like
    # the API's (thinking first) must be read.
    anthropic, httpx = pytest.importorskip("anthropic"), pytest.importorskip("httpx2")
    sent, answer = [], json.dumps({"headline": "A day", "themes": [{"title": "t", "summary": "s", "posts": [0]}]})

    def api(request):
        sent.append(request)
        return httpx.Response(200, json={
            "id": "msg_1", "type": "message", "role": "assistant", "model": crawl.MODEL, "stop_reason": "end_turn",
            "content": [{"type": "thinking", "thinking": "", "signature": "sig"}, {"type": "text", "text": answer}],
            "stop_sequence": None, "usage": {"input_tokens": 100, "output_tokens": 50}})
    real = anthropic.Anthropic
    monkeypatch.setattr(anthropic, "Anthropic", lambda **options: real(
        **options, http_client=anthropic.DefaultHttpxClient(transport=httpx.MockTransport(api))))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "not a real key")
    one = item("Wire", "Headline", "Summary.")
    assert crawl.briefing([one], NOW) == {"headline": "A day", "themes": [{"title": "t", "summary": "s", "posts": [one["id"]]}]}
    (request,) = sent
    assert request.headers["anthropic-beta"] == "server-side-fallback-2026-07-01"
    assert {k: v for k, v in json.loads(request.content).items() if k != "messages"} == {
        "model": "claude-sonnet-5-5", "max_tokens": 16000, "output_config": {"effort": "low"}, "fallbacks": "default"}


def test_briefing_gives_up_on_a_reply_cut_off_or_declined(claude, capsys):
    from anthropic.types.beta import BetaRefusalStopDetails, BetaThinkingBlock
    items = [item("Wire", "Headline", "Summary.")]
    claude.reply = claude_reply([BetaThinkingBlock(type="thinking", thinking="", signature="sig")], "max_tokens")
    assert crawl.briefing(items, NOW) is None
    assert "briefing failed: the reply stopped with max_tokens" in capsys.readouterr().err
    claude.reply = claude_reply([], "refusal", BetaRefusalStopDetails(type="refusal", category="general_harms", explanation=None))
    assert crawl.briefing(items, NOW) is None
    assert "briefing failed: the reply stopped with refusal (general_harms)" in capsys.readouterr().err


def test_a_run_tags_entities_and_writes_the_archive_and_digest(web, tmp_path, monkeypatch):
    feed = rss(("Google DeepMind ships Gemini 5", "https://lab.example/gemini", "It beats GPT-6, DeepMind says."),
               ("A quiet post", "https://lab.example/quiet", "Nothing named here."))
    web.routes["/feed.xml"] = lambda h: (304, {}, "") if h.headers.get("If-None-Match") == '"v1"' else (200, {"ETag": '"v1"'}, feed)
    (tmp_path / "feeds.json").write_text(json.dumps([{"name": "Feed", "category": "News", "url": web.base + "/feed.xml"}]))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl, "PAPER_MAP_DAYS", 0)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    entities = [{"name": "Google DeepMind", "type": "lab", "aliases": ["Google DeepMind", "DeepMind"]},
                {"name": "Google", "type": "company", "aliases": ["Google"]},
                {"name": "GPT", "type": "model", "aliases": ["GPT-*"]},
                {"name": "Gemini", "type": "model", "aliases": ["Gemini"]}]
    crawl.ENTITIES.write_text(json.dumps(entities))

    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    items = {i["title"]: i for i in data["items"]}
    assert items["Google DeepMind ships Gemini 5"]["ents"] == ["GPT", "Gemini", "Google DeepMind"]
    assert "ents" not in items["A quiet post"]
    # each entity with its other names, for the page's search: not the name again, and "GPT-*" as "GPT"
    assert data["entities"] == [{"name": "Google DeepMind", "type": "lab", "aliases": ["DeepMind"]},
                                {"name": "Google", "type": "company", "aliases": []},
                                {"name": "GPT", "type": "model", "aliases": []},
                                {"name": "Gemini", "type": "model", "aliases": []}]
    day = crawl.day_of(items["A quiet post"]["date"])
    archived = json.loads((tmp_path / "site" / "archive" / f"{day}.json").read_text())
    assert {i["title"]: i.get("ents") for i in archived["items"]} == {t: i.get("ents") for t, i in items.items()}
    # the first run's day began before the history did (and is not over): partial
    assert json.loads((tmp_path / "site" / "archive" / "index.json").read_text())["days"][0] == \
        {"day": day, "items": 2, "stories": 0, "partial": True}
    today = crawl.day_of(data["generated"])
    digest = ET.fromstring((tmp_path / "site" / "digest.xml").read_bytes())
    assert all(e.find(ATOM + "id").text.rsplit(":", 1)[1] < today for e in digest.findall(ATOM + "entry"))

    # The feed has not changed, so the posts are carried forward from data.json, and matched again.
    crawl.ENTITIES.write_text(json.dumps([e for e in entities if e["name"] != "GPT"]))
    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    assert {i["title"]: i.get("ents") for i in data["items"]}["Google DeepMind ships Gemini 5"] == ["Gemini", "Google DeepMind"]
    assert [i.get("ents") for i in json.loads((tmp_path / "site" / "archive" / f"{day}.json").read_text())["items"]
            if i["title"].startswith("Google")] == [["Gemini", "Google DeepMind"]]


def test_a_malformed_link_fails_its_source_not_the_run(web):
    web.routes["/feed.xml"] = (200, {}, rss(("A post with a broken link", "http://[not-an-address/post", "Summary.")))
    src = {"name": "Feed", "category": "News", "url": web.base + "/feed.xml"}
    _, items, error, _, keep = crawl.crawl(src, {"posts": {}, "http": {}, "feeds": {}}, NOW)
    assert items == [] and "Invalid IPv6 URL" in error and keep == {}


# ---------- organisations: whose outlet, whose paper ----------

def test_a_not_phrase_takes_its_place_and_names_nobody():
    entities = [{"name": "MIT", "type": "institute", "aliases": ["MIT"], "not": ["MIT Technology Review", "MIT license"]},
                {"name": "IBM", "type": "company", "aliases": ["IBM"]}]
    assert ents("MIT researchers build a robot", entities) == ["MIT"]
    assert ents("As MIT Technology Review reports, the MIT license applies", entities) == []
    assert ents("MIT Technology Review visits MIT", entities) == ["MIT"]
    assert ents("The MIT-IBM lab", entities) == ["IBM", "MIT"]


def test_feeds_json_names_organisations_that_are_entities():
    sources, entities = json.loads((crawl.ROOT / "feeds.json").read_text()), crawl.load_entities()
    names = {e["name"] for e in entities}
    orgs = {s["name"]: s["org"] for s in sources if "org" in s}
    assert {s["org"] for s in sources if "org" in s} <= names, set(orgs.values()) - names
    assert "institute" in crawl.ENTITY_TYPES and set(crawl.ORG_TYPES) < set(crawl.ENTITY_TYPES)
    assert sum(e["type"] == "institute" for e in entities) >= 30
    # a lab's own outlets carry its name, a person's blog or a news site carries none
    assert orgs["OpenAI"] == "OpenAI" and orgs["Transformer Circuits"] == orgs["Anthropic Alignment Science"] == "Anthropic"
    assert orgs["Google Research"] == "Google" and orgs["Meta AI"] == "Meta" and orgs["BAIR Blog"] == "UC Berkeley"
    assert orgs["UK AI Security Institute"] == "AI Security Institute" and orgs["METR (Bluesky)"] == "METR"
    assert not {"Simon Willison", "Gary Marcus", "Andrej Karpathy", "alphaXiv", "Hugging Face Papers"} & set(orgs)
    assert not any("org" in s for s in sources if s["category"] == "News")


def test_institute_aliases_on_real_organisation_names():
    who = crawl.entity_matchers([e for e in crawl.load_entities() if e["type"] in crawl.ORG_TYPES])
    found = lambda text: crawl.mentions(text, who)
    assert found("Massachusetts Institute of Technology\nMIT Computer Science and Artificial Intelligence Laboratory") == ["MIT"]
    assert found("University of California, Berkeley\nUniversity of California, Los Angeles") == ["UC Berkeley"]
    assert found("ETH Zürich\nÉcole Polytechnique Fédérale de Lausanne\nCarnegie Mellon University") == ["CMU", "EPFL", "ETH Zurich"]
    assert found("Chinese University of Hong Kong\nUniversity of Hong Kong") == ["CUHK", "University of Hong Kong"]
    assert found("City University of Hong Kong (Dongguan)\nWashington University in St. Louis\nIntellindust AI Lab") == []
    assert found("Microsoft Research Asia\nGoogle DeepMind\nMeta Superintelligence Labs") == ["Google DeepMind", "Meta", "Microsoft"]
    assert found("Qwen\nClaude") == []  # a model is not where a paper comes from
    # in a headline, the publication and the licence are not the university
    everyone = crawl.entity_matchers(crawl.load_entities())
    assert "MIT" not in crawl.mentions("MIT Technology Review on a model under the MIT license", everyone)
    assert crawl.mentions("A Mila and Stanford study", everyone) == ["Mila", "Stanford"]


def test_tag_stamps_the_outlet_and_a_papers_organisations():
    entities = [{"name": "MIT", "type": "institute", "aliases": ["MIT", "Massachusetts Institute of Technology"]},
                {"name": "Nvidia", "type": "company", "aliases": ["NVIDIA"]},
                {"name": "Stanford", "type": "institute", "aliases": ["Stanford"]},
                {"name": "Claude", "type": "model", "aliases": ["Claude"]}]
    matchers = crawl.entity_matchers(entities)
    who = crawl.entity_matchers([e for e in entities if e["type"] in crawl.ORG_TYPES])
    org = {"MIT News": "MIT", "Lab blog": "Nvidia"}
    items = [
        item("MIT News", "A robot learns to fold", org="Someone else", affil=["Stale"]),
        item("Wire", "NVIDIA ships a chip", also=["Lab blog"]),          # the lab's own post, won by another source
        item("Wire", "Nothing of anyone's"),
        item("alphaXiv", "Paper one", kind="paper", arxiv="2611.00001", by="NVIDIA, Massachusetts Institute of Technology, Lab C",
             orgs=["NVIDIA", "Massachusetts Institute of Technology", "Lab C", "Stanford University"]),
        item("HF", "Paper one", kind="paper", arxiv="2611.00001", by="Claude"),  # the same paper, with no organisation known
        item("alphaXiv", "Paper two", kind="paper", arxiv="2611.00002", by="Stanford University, Lab D"),  # from before `orgs`
        item("alphaXiv", "Paper three", kind="paper", arxiv="2611.00003", by="Lab E", affil=["Stale"]),
        item("arXiv", "Paper four", kind="paper"),
        item("Wire", "MIT said so", by="MIT"),  # not a paper: `by` means nothing here
    ]
    out = crawl.tag(items, matchers, org, who)
    assert [i.get("org") for i in out] == ["MIT", "Nvidia", None, None, None, None, None, None, None]
    assert [i.get("affil") for i in out] == [None, None, None, ["MIT", "Nvidia", "Stanford"], ["MIT", "Nvidia", "Stanford"],
                                             ["Stanford"], None, None, None]
    assert out[1]["ents"] == ["Nvidia"] and out[8]["ents"] == ["MIT"] and "org" not in out[2] and "affil" not in out[7]
    # without the two maps it tags entities only, as before
    assert all("org" not in i and "affil" not in i for i in crawl.tag(items, matchers))


def test_paper_readers_keep_every_organisation():
    ax = json.dumps({"papers": [{"universal_paper_id": "2611.00009", "title": "Hot", "organization_info": [
        {"name": "Lab A"}, {"name": 5}, {"name": "Lab B"}, {"name": "Lab C"}, {"name": "<b>Lab D</b>"}, {"name": ""}]},
        {"universal_paper_id": "2611.00010", "title": "Alone", "organization_info": None}]}).encode()
    hot, alone = crawl.from_alphaxiv({}, ax)
    assert hot["by"] == "Lab A, Lab B, Lab C" and hot["orgs"] == ["Lab A", "Lab B", "Lab C", "Lab D"]
    assert alone["by"] == "" and alone["orgs"] is None
    hf = json.dumps([
        {"title": "Claimed", "paper": {"id": "2611.00001", "organization": {"name": "sjtu", "fullname": "Shanghai Jiao Tong University"}}},
        {"title": "Outer", "paper": {"id": "2611.00002"}, "organization": {"fullname": "Sony"}},
        {"title": "Nobody's", "paper": {"id": "2611.00003", "organization": {"fullname": ["not", "text"]}}},
    ]).encode()
    papers = list(crawl.from_hf_papers({}, hf))
    # P57, P73: who shared a paper on Hugging Face is kept apart and is never an affiliation
    assert [p["shared_by"] for p in papers] == ["Shanghai Jiao Tong University", "Sony", None]
    assert all("by" not in p and "orgs" not in p for p in papers)
    who = crawl.entity_matchers([{"name": "SJTU", "type": "institute", "aliases": ["Shanghai Jiao Tong University"]}])
    shared = [{**item("Hugging Face Papers", p["title"], kind="paper"), **{k: v for k, v in p.items() if v is not None}} for p in papers]
    assert all("affil" not in i for i in crawl.tag(shared, [], {}, who))


# ---------- conferences ----------

@pytest.fixture(autouse=True)
def no_conference_lists(monkeypatch, tmp_path):
    """The conference lists live on the network: off in every test but those that point them at local files. So do
    arXiv's list of the week, its look-ups of voted papers, the vote re-reads and the missed Hugging Face lists, and
    papers.json and conferences.json are never the real ones."""
    monkeypatch.setattr(crawl, "CONF_EVERY_HOURS", 0)
    monkeypatch.setattr(crawl, "PAPERS_DAYS", 0)
    monkeypatch.setattr(crawl, "ARXIV_REQUESTS", 0)
    monkeypatch.setattr(crawl, "VOTE_READS", {})
    monkeypatch.setattr(crawl, "HF_DAYS_PER_RUN", 0)
    monkeypatch.setattr(crawl, "PAPERS", tmp_path / "no-papers.json")
    monkeypatch.setattr(crawl, "CONF_FILE", tmp_path / "no-conferences.json")


def utc(*parts):
    return calendar.timegm(parts)


def test_a_deadline_becomes_a_moment_in_utc():
    assert crawl.when("2026-05-15 23:59:59", "AoE") == utc(2026, 5, 16, 11, 59, 59)  # anywhere on Earth is UTC-12
    assert crawl.when("2026-05-15 23:59:59", "UTC-12") == crawl.when("2026-05-15 23:59:59", "aoe") == utc(2026, 5, 16, 11, 59, 59)
    assert crawl.when("2026-05-15 20:00:00", "UTC+8") == utc(2026, 5, 15, 12, 0, 0)
    assert crawl.when("2026-05-15 20:00", "UTC-5") == utc(2026, 5, 16, 1, 0, 0)
    assert crawl.when("2026-05-15 12:00:00", "GMT+02") == crawl.when("2026-05-15T12:00:00", "UTC+2") == utc(2026, 5, 15, 10, 0, 0)
    assert crawl.when("2026-05-15 12:00:00", "UTC") == crawl.when("2026-05-15 12:00:00", "UTC+0") == utc(2026, 5, 15, 12, 0, 0)
    assert crawl.when("2026-05-15 12:00:00", "UTC+5:30") == utc(2026, 5, 15, 6, 30, 0)
    # a named zone keeps its summer time: London is an hour ahead in July and not in December
    assert crawl.when("2026-07-01 12:00:00", "Europe/London") == utc(2026, 7, 1, 11, 0, 0)
    assert crawl.when("2026-12-01 12:00:00", "Europe/London") == utc(2026, 12, 1, 12, 0, 0)
    assert crawl.when("2026-07-01 23:59:59", "PT") == utc(2026, 7, 2, 6, 59, 59)
    assert crawl.when("2027-01-15 23:59:59", "PST") == utc(2027, 1, 16, 7, 59, 59)
    # a date with no time is the end of that day, where it is written
    assert crawl.when("2026-05-15", "AoE") == utc(2026, 5, 16, 11, 59, 59)
    assert crawl.when("2026-05-15", "UTC") == utc(2026, 5, 15, 23, 59, 59)
    # a placeholder, an unknown zone or a day that does not exist is no deadline at all
    for text, tz in (("TBD", "AoE"), ("", "AoE"), (None, "AoE"), (20260515, "AoE"), ("2026-05-15", None), ("2026-05-15", ""),
                     ("2026-05-15 23:59:59", "Mars/Olympus"), ("2026-05-15 23:59:59", "UTC+99"), ("2026-02-30", "UTC"),
                     ("2026-05-15 23:59:59", "../../etc/passwd"), ("May 15, 2026", "AoE")):
        assert crawl.when(text, tz) is None, (text, tz)


def test_written_conference_dates():
    span = crawl.date_span
    assert span("July 6-11, 2026", 2026) == ("2026-07-06", "2026-07-11")
    assert span("Aug 30 - Sep 3, 2027", 2027) == ("2027-08-30", "2027-09-03")
    assert span("December 8-10 (Sydney), December 9-11 (Atlanta and Paris), 2026", 2026) == ("2026-12-08", "2026-12-11")
    assert span("April 29-May 4, 2027", 2027) == ("2027-04-29", "2027-05-04")
    assert span("May 10 - 14, 2027", 2027) == span(f"May 10{chr(0x2013)}14, 2027", 2027) == ("2027-05-10", "2027-05-14")
    assert span("Sep. 14-18, 2026", 2026) == span("SEPTEMBER 14-18 2026", 2026) == span("Sept 14th to 18th, 2026", 2026) \
        == ("2026-09-14", "2026-09-18")
    assert span("July 5, 2026", 2026) == ("2026-07-05", "2026-07-05")
    assert span("6-11 July 2026", 2026) == ("2026-07-06", "2026-07-11")
    assert span("30 June - 4 July 2026", 2026) == ("2026-06-30", "2026-07-04")
    assert span("May 31 and June 2-4, 2026", 2026) == ("2026-05-31", "2026-06-04")
    assert span("December 6-9, 2027 (To be confirmed)", 2027) == ("2027-12-06", "2027-12-09")
    assert span("July 6-11", 2026) == ("2026-07-06", "2026-07-11")
    # unsure is no date: never a guess
    for text in ("TBD", "", "Summer 2026", "July 2026", "May 9-14 (in-person) and 6-7 (virtual), 2026", "August 17-21, 2025",
                 "February 30, 2026", "July 6-11, 2026 in Seoul", "December 30 - January 3, 2026", "March 1 - June 1, 2026",
                 "July 106, 2026", "Ma 5, 2026"):
        assert span(text, 2026) == (None, None), text


def test_deadline_types_from_ai_deadlines():
    kind = crawl.deadline_type
    assert kind("paper", "Paper submission deadline") == kind("submission", "Full Paper Submission") == "paper"
    assert kind("submission", "Paper Submission (Round 1) - Extended") == "paper"
    assert kind("abstract", "Abstract registration deadline") == "abstract"
    assert kind("supplementary", "x") == "supplementary" and kind("camera_ready", "x") == kind("camera-ready", "x") == "camera_ready"
    assert kind("rebuttal_start", "x") == kind("rebuttal_end", "x") == kind("author_response", "x") == "rebuttal"
    assert kind("notification", "x") == kind("first-notification", "x") == kind("final-notification", "x") == "notification"
    # everything else, and the side tracks, are "other": "paper" stays the main paper deadline
    for other in (("submission", "Workshop proposal deadline"), ("submission", "AI Art Submission"), ("paper", "Paper video submission deadline"),
                  ("submission", "Short paper submission deadline"), ("abstract", "Doctoral Consortium abstract deadline"),
                  ("registration", "Paper Registration"), ("commitment_deadline", "ARR commitment deadline"), ("", ""),
                  ("review_release", "Reviews released"), ("withdrawal", "Withdrawal deadline")):
        assert kind(*other) == "other", other


def test_conference_names_match_across_the_lists():
    assert crawl.conf_title("SIGKDD") == crawl.conf_title("KDD") == "KDD"
    assert crawl.conf_title("NIPS") == crawl.conf_title("NeurIPS") == "NeurIPS"
    assert crawl.conf_title("IEEE CEC") == "CEC" and crawl.conf_title("ACM SIGGRAPH") == "SIGGRAPH"
    assert crawl.conf_title("ECML-PKDD") == crawl.conf_title("ECML PKDD") == "ECML PKDD"
    assert crawl.conf_title("InterSpeech") == "Interspeech" and crawl.conf_title("IJCNLP & AACL") == "IJCNLP"
    assert crawl.conf_key("RuleML+RR") == "rulemlrr" and crawl.conf_title(None) == "" and crawl.conf_title("ICML") == "ICML"


CCF_LIST = """
- title: NeurIPS
  description: Conference on Neural Information Processing Systems
  sub: AI
  rank: {ccf: A, core: A*, thcpl: A}
  confs:
  - year: 2025
    id: nips25
    link: https://neurips.cc/Conferences/2025
    timeline: [{deadline: '2025-05-15 23:59:59'}]
    timezone: AoE
    date: December 2-7, 2025
    place: San Diego, USA
  - year: 2026
    id: nips26
    link: https://neurips.cc/Conferences/2026
    timeline:
    - abstract_deadline: '2026-05-05 11:59:59'
      deadline: '2026-05-07 11:59:59'
      rebuttal_deadline: '2026-08-04 11:59:59'
      decision_deadline: '2026-09-25 11:59:59'
    timezone: UTC+0
    date: December 8-10 (Sydney), December 9-11 (Atlanta and Paris), 2026
    place: Sydney, Australia; Atlanta, USA; Paris, France
- title: SIGKDD
  description: ACM Knowledge Discovery and Data Mining
  sub: DB
  rank: {ccf: A, core: A*, thcpl: N}
  confs:
  - year: 2027
    id: sigkdd27
    link: https://kdd2027.kdd.org/
    timeline:
    - {abstract_deadline: '2026-07-19 23:59:59', deadline: '2026-07-26 23:59:59', comment: Round 1}
    - {deadline: '2027-02-01', comment: Round 2}
    timezone: AoE
    date: August 1-5, 2027
    place: San Jose, California, USA
- title: ICLR
  description: International Conference on Learning Representations
  sub: AI
  confs:
  - {year: 2027, id: iclr27, link: 'https://iclr.cc/Conferences/2027', timeline: [{deadline: TBD}], timezone: AoE,
     date: TBD, place: TBD}
- title: ACL
  description: Annual Meeting of the Association for Computational Linguistics
  sub: AI
  confs:
  - year: 2027
    id: acl27
    link: javascript:alert(1)
    timeline:
    - {deadline: '2027-01-04 23:59:59', comment: ARR Submission}
    - {deadline: '2027-03-20 23:59:59', comment: Commitment deadline for papers reviewed by ARR}
    - {deadline: '2027-01-20 23:59:59', comment: Demo papers}
    - deadline: '2027-02-01 23:59:59'
      comment: A long remark about a satellite event in another town, which says nothing of this deadline
    timezone: UTC-12
    date: August 20-22, 2027
    place: Kyoto, Japan
- title: EMNLP
  description: The annual Conference on Empirical Methods in Natural Language Processing
  sub: AI
  rank: {ccf: B, core: A*, thcpl: A}
  confs:
  - year: 2026
    id: emnlp26
    link: https://2026.emnlp.org/
    timeline: [{deadline: '2026-05-25 23:59:59'}]
    timezone: UTC-12
    date: October 25-27, 2026
    place: Budapest, Hungary (Hybrid)
- title: ECCV
  description: European Conference on Computer Vision
  sub: AI
  confs:
  - {year: 2026, id: eccv26, link: 'https://eccv.ecva.net/', timeline: [{deadline: '2026-03-05 14:00:00'}],
     timezone: UTC-8, date: 'September 10-12, 2026', place: 'Malmö, Sweden'}
- title: BMVC
  description: British Machine Vision Conference
  sub: AI
  confs:
  - {year: 2027, id: bmvc27, link: 'https://bmvc2027.bmva.org/', timeline: [{deadline: TBD}], timezone: AoE,
     date: 'November 23-26, 2027', place: 'Sheffield, UK'}
- title: FOCS
  description: IEEE Symposium on Foundations of Computer Science
  sub: CT
  confs:
  - {year: 2027, id: focs27, link: 'https://focs.computer.org/', timeline: [{deadline: '2027-04-01 23:59:59'}],
     timezone: AoE, date: 'December 1-4, 2027', place: 'Somewhere'}
- title: Broken
  sub: AI
  confs: [nonsense, {year: next year}, {year: 2027, timeline: {deadline: '2027-01-01'}, timezone: [1], date: 5, place: {a: b}}]
- not a venue
"""

HF_FILES = {
    "src/data/conferences/neurips.yml": """
- title: NeurIPS
  year: 2026
  id: neurips26
  full_name: Conference on Neural Information Processing Systems
  link: https://neurips.cc/
  deadlines:
    - {type: abstract, label: Abstract registration deadline, date: '2026-05-04 23:59:59', timezone: AoE}
    - {type: paper, label: Paper submission deadline, date: '2026-05-06 23:59:59', timezone: AoE}
    - {type: supplementary, label: Supplementary materials deadline, date: '2026-05-06 23:59:59', timezone: AoE}
    - {type: review_release, label: Reviews released to authors, date: '2026-07-22 23:59:59', timezone: AoE}
    - {type: rebuttal_end, label: Discussion period ends, date: '2026-08-03 23:59:59', timezone: AoE}
    - {type: camera_ready, label: Camera-ready deadline, date: '2026-10-22 23:59:59', timezone: America/Los_Angeles}
    - {type: registration, label: Early registration, date: TBD, timezone: AoE}
    - {type: notification, label: Author notification, date: '2026-09-24 23:59:59'}
  date: December 6-12, 2026
  start: '2026-12-06'
  end: '2026-12-12'
  city: Sydney
  country: Australia
  venue: International Convention Centre, Sydney, Australia
  era_rating: a
  tags: [machine-learning]
""",
    "src/data/conferences/kdd.yml": """
- title: KDD
  year: 2026
  id: kdd26
  full_name: ACM SIGKDD Conference on Knowledge Discovery and Data Mining
  link: https://kdd2026.kdd.org/
  deadlines: [{type: paper, label: Paper submission, date: '2026-02-08 23:59:59', timezone: AoE}]
  date: August 9-13, 2026
  start: 2026-08-09
  end: 2026-08-13
  city: Jeju
  country: South Korea
  tags: [data-mining, machine learning, data-mining]
""",
    "src/data/conferences/iclr.yml": """
- title: ICLR
  year: 2027
  id: iclr27
  full_name: The International Conference on Learning Representations
  link: https://iclr.cc/
  deadlines: [{type: paper, label: Paper Submission, date: '2026-09-25 23:59:59', timezone: AoE}]
  date: April 26-28, 2027
  start: 2027-04-26
  end: 2027-04-28
  city: San Francisco
  country: USA
  tags: [machine-learning]
  rankings: 'CCF: A, CORE: A*, THCPL: A'
""",
    "src/data/conferences/emnlp.yml": """
- title: EMNLP
  year: 2026
  id: emnlp26
  full_name: Conference on Empirical Methods in Natural Language Processing
  link: https://2026.emnlp.org/
  deadlines:
    - {type: submission, label: Paper Submission, date: '2026-05-19 23:59:59', timezone: AoE}
    - {type: notification, label: Author notification date, date: '2026-08-20 23:59:59', timezone: AoE}
  date: October 24 - 29, 2026
  start: 2026-10-24
  end: 2026-10-29
  city: Vienna
  country: Austria
  tags: [natural-language-processing]
""",
    "src/data/conferences/facct.yml": """
- title: FAccT
  year: 2027
  id: facct27
  full_name: ACM Conference on Fairness, Accountability, and Transparency
  link: ftp://facct.example/
  deadline: '2027-01-13 23:59:59'
  abstract_deadline: '2027-01-06 23:59:59'
  timezone: UTC
  date: June 7-10, 2027
  city: Montreal
  country: Canada
  tags: [fairness]
- title: FAccT
  year: 2028
  id: facct28
  full_name: ACM Conference on Fairness, Accountability, and Transparency
  link: https://facctconference.org/
  date: TBD
  city: TBD
  country: TBD
""",
    "src/data/conferences/broken.yml": "- title: [unclosed\n  year: 2027\n",
    "src/data/conferences/notes.txt": "- title: Not YAML by name\n  year: 2027\n",
    "src/other/icml.yml": "- title: ICML\n  year: 2027\n  date: July 1-5, 2027\n",
    "README.md": "# ai-deadlines\n",
}


def tarball(files, top="ai-deadlines-main"):
    """A repository tarball as GitHub's codeload sends it: every file under one top folder, gzipped."""
    import io
    import tarfile
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for name, text in files.items():
            info, body = tarfile.TarInfo(f"{top}/{name}"), text.encode()
            info.size = len(body)
            tar.addfile(info, io.BytesIO(body))
    return out.getvalue()


def conference_lists(now=NOW):
    return {"ccf-deadlines": {"fetched": now - 60, "updated": now - 3600, "events": crawl.ccf_events(CCF_LIST.encode())},
            "ai-deadlines": {"fetched": now - 30, "updated": None, "events": crawl.hf_events(tarball(HF_FILES))}}


def test_ccf_deadlines_is_read_for_ai_venues_only():
    events = {(e["title"], e["year"]): e for e in crawl.ccf_events(CCF_LIST.encode())}
    assert set(events) == {("NeurIPS", 2025), ("NeurIPS", 2026), ("KDD", 2027), ("ICLR", 2027), ("ACL", 2027), ("EMNLP", 2026),
                           ("ECCV", 2026), ("BMVC", 2027), ("Broken", 2027)}  # KDD is on the short list, FOCS is theory
    kdd = events["KDD", 2027]
    assert kdd["key"] == "kdd" and kdd["rank"] == {"ccf": "A", "core": "A*"} and kdd["tags"] == ["data-mining"]  # N: unranked
    assert (kdd["start"], kdd["end"], kdd["date_text"]) == ("2027-08-01", "2027-08-05", "August 1-5, 2027")
    assert [(d["type"], d["label"], d["at"]) for d in kdd["deadlines"]] == [
        ("abstract", "Abstract deadline: Round 1", utc(2026, 7, 20, 11, 59, 59)),
        ("paper", "Paper submission deadline: Round 1", utc(2026, 7, 27, 11, 59, 59)),
        ("paper", "Paper submission deadline: Round 2", utc(2027, 2, 2, 11, 59, 59))]  # no time given: the end of that day
    assert kdd["deadlines"][1]["said"] == "2026-07-26 23:59:59 AoE" and "said" not in kdd["deadlines"][0]
    # a placeholder is nothing, never a date
    iclr = events["ICLR", 2027]
    assert (iclr["start"], iclr["end"], iclr["date_text"], iclr["place"], iclr["deadlines"]) == (None, None, "", "", [])
    # ARR commitment and a side track are not the paper deadline, a long comment stays out of the label, and a link
    # is http(s) or nothing
    acl = events["ACL", 2027]
    assert [(d["type"], d["label"]) for d in acl["deadlines"]] == [
        ("paper", "Paper submission deadline: ARR Submission"), ("other", "Commitment deadline"),
        ("other", "Paper submission deadline: Demo papers"), ("paper", "Paper submission deadline")]
    # P27, P59: a comment too long for the label still travels with its dates, as a note
    assert [d.get("note") for d in acl["deadlines"]] == [
        None, "Commitment deadline for papers reviewed by ARR", None,
        "A long remark about a satellite event in another town, which says nothing of this deadline"]
    # P5, P22: a language venue is filed under language, a vision venue under vision, whatever area the list has it in
    assert acl["link"] == "" and events["BMVC", 2027]["tags"] == ["computer-vision"] and acl["tags"] == ["natural-language-processing"]
    assert events["ECCV", 2026]["tags"] == ["computer-vision"] and events["EMNLP", 2026]["tags"] == ["natural-language-processing"]
    assert {crawl.CONF_TAGS[k] for k in ("iccv", "cvpr", "wacv")} == {"computer-vision"} and crawl.CONF_TAGS["coling"] == "natural-language-processing"
    assert {crawl.CONF_TAGS[k] for k in ("icra", "iros", "rss", "corl")} == {"robotics"}
    assert events["NeurIPS", 2026]["start"] == "2026-12-08" and events["NeurIPS", 2026]["end"] == "2026-12-11"
    broken = events["Broken", 2027]  # every field of the wrong kind: an event with nothing in it, not an error
    assert (broken["deadlines"], broken["start"], broken["place"], broken["date_text"]) == ([], None, "", "5")
    assert crawl.ccf_events(b"title: one venue, not a list") == []


def test_ai_deadlines_is_read_from_the_tarball():
    events = {(e["title"], e["year"]): e for e in crawl.hf_events(tarball(HF_FILES))}
    # the broken file costs itself only; files elsewhere or not YAML are not conferences
    assert set(events) == {("NeurIPS", 2026), ("KDD", 2026), ("ICLR", 2027), ("EMNLP", 2026), ("FAccT", 2027), ("FAccT", 2028)}
    nips = events["NeurIPS", 2026]
    assert [(d["type"], d["tz"]) for d in nips["deadlines"]] == [
        ("abstract", "AoE"), ("paper", "AoE"), ("supplementary", "AoE"), ("other", "AoE"), ("rebuttal", "AoE"),
        ("camera_ready", "America/Los_Angeles")]  # "TBD" and a deadline with no time zone are left out
    assert nips["deadlines"][5]["at"] == utc(2026, 10, 23, 6, 59, 59)  # Los Angeles is on summer time in October
    assert (nips["start"], nips["end"], nips["place"], nips["city"]) == ("2026-12-06", "2026-12-12", "Sydney, Australia", "Sydney")
    assert nips["rank"] == {"era": "A"} and nips["tags"] == ["machine-learning"]
    assert events["KDD", 2026]["tags"] == ["data-mining", "machine-learning"]
    assert events["ICLR", 2027]["rank"] == {"ccf": "A", "core": "A*", "thcpl": "A"}
    # the older form: one deadline and one abstract deadline in the conference's time zone, and written dates only
    facct = events["FAccT", 2027]
    assert [(d["type"], d["label"], d["at"]) for d in facct["deadlines"]] == [
        ("abstract", "Abstract deadline", utc(2027, 1, 6, 23, 59, 59)), ("paper", "Paper submission deadline", utc(2027, 1, 13, 23, 59, 59))]
    assert (facct["start"], facct["end"], facct["link"]) == ("2027-06-07", "2027-06-10", "")
    empty = events["FAccT", 2028]
    assert (empty["start"], empty["date_text"], empty["place"], empty["deadlines"]) == (None, "", "", [])
    with pytest.raises(Exception):
        crawl.hf_events(b"not a tarball")


def test_a_tarball_that_unpacks_to_too_much_is_refused(monkeypatch):
    import gzip
    monkeypatch.setattr(crawl, "MAX_BYTES", 100_000)
    with pytest.raises(ValueError, match="unpacks to over 1000000 bytes"):
        crawl.hf_events(gzip.compress(bytes(5_000_000)))  # five megabytes of nothing in five kilobytes
    assert len(crawl.hf_events(tarball(HF_FILES))) == 6


def test_conferences_merges_the_two_lists():
    out = crawl.conferences(conference_lists(), NOW)
    assert out["fetched"] == NOW - 60  # the older of the two reads
    assert out["sources"] == [
        {"name": "ccf-deadlines", "url": "https://github.com/ccfddl/ccf-deadlines", "license": "MIT", "updated": NOW - 3600, "fetched": NOW - 60},
        {"name": "ai-deadlines", "url": "https://github.com/huggingface/ai-deadlines", "license": "MIT", "updated": None, "fetched": NOW - 30}]
    events = {e["id"]: e for e in out["events"]}
    # Gone: NeurIPS 2025, KDD 2026 and ECCV 2026 are over for more than 60 days; FAccT 2028 and Broken have neither
    # dates nor deadlines. EMNLP 2026 ended a month ago and stays.
    assert list(events) == ["emnlp-2026", "neurips-2026", "iclr-2027", "facct-2027", "kdd-2027", "acl-2027", "bmvc-2027"]
    assert all(set(e) == {"id", "title", "full_name", "year", "link", "start", "end", "date_text", "place", "tags", "rank",
                          "deadlines", "from", "conflicts"} for e in out["events"])
    assert all({"type", "label", "at", "tz"} <= set(d) <= {"type", "label", "at", "tz", "note"} for e in out["events"] for d in e["deadlines"])
    assert out["series"] == []  # no series is named without conferences.json
    assert all(e["deadlines"] == sorted(e["deadlines"], key=lambda d: d["at"]) for e in out["events"])

    nips = events["neurips-2026"]
    assert nips["from"] == ["ccf-deadlines", "ai-deadlines"] and nips["title"] == "NeurIPS" and nips["year"] == 2026
    # the first list's values win: its link, place and deadlines. Not its dates here: the second list's range holds
    # them and is wider (the whole meeting, not the main conference days), and the event still says the lists differ
    assert nips["link"] == "https://neurips.cc/Conferences/2026" and (nips["start"], nips["end"]) == ("2026-12-06", "2026-12-12")
    assert nips["date_text"] == "December 6-12, 2026" and nips["place"] == "Sydney, Australia; Atlanta, USA; Paris, France"
    assert nips["tags"] == ["machine-learning"] and nips["rank"] == {"ccf": "A", "core": "A*", "thcpl": "A", "era": "A"}
    # and the second adds the kinds of deadline the first has none of: not its abstract, paper or rebuttal
    assert [(d["type"], d["label"], d["tz"]) for d in nips["deadlines"]] == [
        # written as 11:59:59 UTC+0, which is the end of the day before anywhere on Earth: labelled AoE
        ("abstract", "Abstract deadline", "AoE"), ("paper", "Paper submission deadline", "AoE"),
        ("supplementary", "Supplementary materials deadline", "AoE"), ("other", "Reviews released to authors", "AoE"),
        ("rebuttal", "Rebuttal deadline", "AoE"), ("notification", "Notification", "AoE"),
        ("camera_ready", "Camera-ready deadline", "America/Los_Angeles")]
    assert nips["deadlines"][1]["at"] == utc(2026, 5, 7, 11, 59, 59)
    # 11:59 UTC on the 7th and the end of the 6th anywhere on Earth are one moment: no conflict. The first day differs.
    assert nips["conflicts"] == [{"field": "dates", "values": {
        "ccf-deadlines": "December 8-10 (Sydney), December 9-11 (Atlanta and Paris), 2026", "ai-deadlines": "December 6-12, 2026"}}]

    assert events["emnlp-2026"]["conflicts"] == [
        {"field": "paper deadline", "values": {"ccf-deadlines": "2026-05-25 23:59:59 UTC-12", "ai-deadlines": "2026-05-19 23:59:59 AoE"}},
        {"field": "dates", "values": {"ccf-deadlines": "October 25-27, 2026", "ai-deadlines": "October 24 - 29, 2026"}},
        {"field": "place", "values": {"ccf-deadlines": "Budapest, Hungary (Hybrid)", "ai-deadlines": "Vienna, Austria"}}]
    # where the first list has only placeholders, the second speaks
    iclr = events["iclr-2027"]
    assert iclr["from"] == ["ccf-deadlines", "ai-deadlines"] and iclr["conflicts"] == [] and iclr["place"] == "San Francisco, USA"
    assert (iclr["start"], iclr["end"], iclr["date_text"]) == ("2027-04-26", "2027-04-28", "April 26-28, 2027")
    assert iclr["link"] == "https://iclr.cc/Conferences/2027" and [d["type"] for d in iclr["deadlines"]] == ["paper"]
    assert iclr["full_name"] == "International Conference on Learning Representations"
    # SIGKDD is KDD: this year's event is the first list's alone, tagged as the second tags the venue
    kdd = events["kdd-2027"]
    assert kdd["title"] == "KDD" and kdd["from"] == ["ccf-deadlines"] and kdd["tags"] == ["data-mining", "machine-learning"]
    assert kdd["conflicts"] == [] and kdd["rank"] == {"ccf": "A", "core": "A*"}
    facct = events["facct-2027"]
    assert facct["from"] == ["ai-deadlines"] and facct["link"] == "" and facct["rank"] == {} and facct["tags"] == ["fairness"]
    assert events["bmvc-2027"]["deadlines"] == [] and events["bmvc-2027"]["tags"] == ["computer-vision"]
    # the same lists give the same ids and the same order on every run, and JSON can carry all of it
    assert crawl.conferences(conference_lists(), NOW) == out == json.loads(json.dumps(out))


def test_conferences_age_out_and_survive_a_missing_list():
    lists = conference_lists()
    later = crawl.conferences(lists, NOW + 40 * 86400)  # EMNLP 2026 ended 27 October: 60 days later it goes
    assert "emnlp-2026" not in {e["id"] for e in later["events"]} and "neurips-2026" in {e["id"] for e in later["events"]}
    only = crawl.conferences({"ccf-deadlines": lists["ccf-deadlines"]}, NOW)
    assert only["fetched"] == NOW - 60 and only["sources"][1] == {
        "name": "ai-deadlines", "url": "https://github.com/huggingface/ai-deadlines", "license": "MIT", "updated": None, "fetched": None}
    ids = {e["id"]: e for e in only["events"]}
    assert set(ids) == {"emnlp-2026", "neurips-2026", "kdd-2027", "acl-2027", "bmvc-2027"}  # ICLR had only placeholders
    assert ids["neurips-2026"]["from"] == ["ccf-deadlines"] and ids["kdd-2027"]["tags"] == ["data-mining"]
    assert crawl.conferences({}, NOW) == {"fetched": None, "events": [], "series": [], "sources": [
        {"name": s["name"], "url": s["url"], "license": "MIT", "updated": None, "fetched": None} for s in crawl.CONF_SOURCES]}


def test_places_differ_only_when_neither_names_the_other():
    same = crawl.same_place
    assert same("Sydney, Australia; Atlanta, USA; Paris, France", "Sydney") and same("Montréal, Québec, Canada", "Montreal")
    assert same("Singapore EXPO", "Singapore") and same("Riocentro, Rio de Janeiro, Brazil", "Rio de Janeiro")
    assert same("Jeju, Korea", "Jeju Island") and same("Seattle, WA, United States", "Seattle", "Seattle Convention Center")
    assert same("Hilton Union Square, San Francisco, USA", "SF", "Hilton Union Square")  # the venue says it
    assert same("", "Vienna") and same("Vienna, Austria", "")  # nothing to compare
    assert not same("Budapest, Hungary (Hybrid)", "Vienna") and not same("Seattle, WA, United States", "Nashville", "Music City Center, USA")


def test_a_paper_deadline_conflict_needs_both_lists_to_be_alone():
    def event(*moments, start=None):
        return {"deadlines": [{"type": "paper", "at": at, "said": f"at {at}"} for at in moments], "start": start, "end": start,
                "date_text": "", "place": "", "city": "", "venue": ""}
    day = 86400
    assert crawl.conf_conflicts(event(100 * day), event(100 * day + day)) == []  # a day apart is not more than a day
    assert crawl.conf_conflicts(event(100 * day), event(102 * day)) == [
        {"field": "paper deadline", "values": {"ccf-deadlines": f"at {100 * day}", "ai-deadlines": f"at {102 * day}"}}]
    # a round only one list has is a gap, not a disagreement
    assert crawl.conf_conflicts(event(100 * day, 200 * day), event(200 * day)) == []
    assert crawl.conf_conflicts(event(100 * day), event()) == []
    # two rounds, one of them told differently: only that one is named
    assert crawl.conf_conflicts(event(100 * day, 200 * day), event(105 * day, 200 * day))[0]["values"] == {
        "ccf-deadlines": f"at {100 * day}", "ai-deadlines": f"at {105 * day}"}
    # dates given as days only, when the list wrote none out
    assert crawl.conf_conflicts(event(start="2027-05-01"), event(start="2027-05-02")) == [
        {"field": "dates", "values": {"ccf-deadlines": "2027-05-01 to 2027-05-01", "ai-deadlines": "2027-05-02 to 2027-05-02"}}]


def test_a_yaml_file_that_repeats_itself_is_cut_short():
    # One list written once and used by reference at every level: a few kilobytes that stand for half a billion deadlines.
    steps = "[" + ", ".join(["{deadline: '2027-01-01 23:59:59'}"] * 500) + "]"
    bomb = ("- &v\n  title: ICML\n  sub: AI\n  confs:\n"
            + f"  - {{year: 2027, timezone: AoE, date: TBD, timeline: &t {steps}}}\n"
            + "  - {year: 2027, timezone: AoE, date: TBD, timeline: *t}\n" * 299 + "- *v\n" * 3000)
    started = time.monotonic()
    events = crawl.ccf_events(bomb.encode())
    assert len(events) == 600 * 20 and all(len(e["deadlines"]) == 20 for e in events[:50]) and time.monotonic() - started < 20
    assert crawl.many("text") == [] and crawl.many(None) == [] and len(crawl.many(list(range(5000)))) == 600


def conference_files(tmp_path, monkeypatch, commit="2026-11-25T10:00:00Z"):
    """Point the two conference lists at local files, as the web would serve them."""
    (tmp_path / "allconf.yml").write_text(CCF_LIST, encoding="utf-8")
    (tmp_path / "hf.tar.gz").write_bytes(tarball(HF_FILES))
    for name in ("ccf", "hf"):
        (tmp_path / f"{name}.commits.json").write_text(json.dumps([{"sha": "abc", "commit": {"committer": {"date": commit}}}]))
    monkeypatch.setattr(crawl, "CONF_EVERY_HOURS", 12)
    monkeypatch.setattr(crawl, "CONF_SOURCES", tuple(
        {**src, "data": str(tmp_path / data), "commits": str(tmp_path / f"{name}.commits.json")}
        for src, name, data in zip(crawl.CONF_SOURCES, ("ccf", "hf"), ("allconf.yml", "hf.tar.gz"))))


def test_conference_lists_are_read_every_twelve_hours_and_kept_when_a_read_fails(tmp_path, monkeypatch, capsys):
    conference_files(tmp_path, monkeypatch)
    one = crawl.read_conferences({}, NOW)
    assert {n: (v["fetched"], v["updated"]) for n, v in one.items()} == {
        "ccf-deadlines": (NOW, utc(2026, 11, 25, 10, 0, 0)), "ai-deadlines": (NOW, utc(2026, 11, 25, 10, 0, 0))}
    # kept for merging: this year's events and later, and none from years gone by that are long over
    assert {(e["title"], e["year"]) for e in one["ccf-deadlines"]["events"]} >= {("NeurIPS", 2026), ("ECCV", 2026), ("ICLR", 2027)}
    assert ("NeurIPS", 2025) not in {(e["title"], e["year"]) for e in one["ccf-deadlines"]["events"]}
    assert json.loads(json.dumps(one)) == one  # it goes in state.json
    assert "conference file broken.yml unreadable" in capsys.readouterr().err  # said, and the other files still read

    # eleven hours on nothing is read: the files can be gone
    for name in ("allconf.yml", "hf.tar.gz", "ccf.commits.json", "hf.commits.json"):
        (tmp_path / name).rename(tmp_path / (name + ".away"))
    assert crawl.read_conferences(one, NOW + 11 * HOUR) == one and capsys.readouterr().err == ""
    # thirteen hours on both are due and both fail: what was read before stays, with its own time
    two = crawl.read_conferences(one, NOW + 13 * HOUR)
    assert two == one and "conference list ccf-deadlines failed" in (err := capsys.readouterr().err) and "ai-deadlines failed" in err
    # one list comes back, GitHub refuses the commit lookup: its events are new, its commit time the last one known
    (tmp_path / "allconf.yml").write_text(CCF_LIST.replace("August 1-5, 2027", "August 2-6, 2027"), encoding="utf-8")
    three = crawl.read_conferences(two, NOW + 14 * HOUR)
    assert three["ai-deadlines"] == one["ai-deadlines"] and three["ccf-deadlines"]["fetched"] == NOW + 14 * HOUR
    assert three["ccf-deadlines"]["updated"] == utc(2026, 11, 25, 10, 0, 0) and "no commit time for ccf-deadlines" in capsys.readouterr().err
    assert [e["start"] for e in three["ccf-deadlines"]["events"] if e["title"] == "KDD"] == ["2027-08-02"]
    # a list that reads as empty, or a commit time from the future, changes nothing
    (tmp_path / "allconf.yml").write_text("- title: FOCS\n  sub: CT\n", encoding="utf-8")
    (tmp_path / "ccf.commits.json").write_text(json.dumps([{"commit": {"committer": {"date": "2031-01-01T00:00:00Z"}}}]))
    assert crawl.read_conferences(three, NOW + 27 * HOUR)["ccf-deadlines"] == three["ccf-deadlines"]
    assert "no conferences in it" in capsys.readouterr().err
    (tmp_path / "allconf.yml").write_text(CCF_LIST, encoding="utf-8")
    assert crawl.read_conferences(three, NOW + 27 * HOUR)["ccf-deadlines"]["updated"] == utc(2026, 11, 25, 10, 0, 0)


def test_a_run_says_where_everything_comes_from(web, tmp_path, monkeypatch, capsys):
    conference_files(tmp_path, monkeypatch)
    web.routes["/feed.xml"] = lambda h: (304, {}, "") if h.headers.get("If-None-Match") == '"v1"' else (200, {"ETag": '"v1"'}, rss(
        ("MIT researchers fold a shirt", "https://mit.example/shirt", "A robot from MIT and NVIDIA.")))
    web.routes["/wire.xml"] = (200, {}, rss(
        ("MIT researchers fold a shirt", "https://mit.example/shirt", "The wire's copy, naming MIT and NVIDIA."),
        ("Markets wobble", "https://wire.example/markets", "Nothing of anyone's.")))
    web.routes["/robots.txt"] = (404, {}, "")
    web.routes["/blog/"] = (200, {}, "<p>No posts yet.</p>")
    (tmp_path / "ax.json").write_text(json.dumps({"papers": [{
        "universal_paper_id": "2611.00009", "title": "A paper on folding", "organization_info": [
            {"name": "NVIDIA"}, {"name": "Lab B"}, {"name": "Lab C"}, {"name": "Massachusetts Institute of Technology"}]}]}))
    sources = [{"name": "Wire", "category": "News", "url": web.base + "/wire.xml"},
               {"name": "MIT News", "category": "Research", "url": web.base + "/feed.xml", "org": "MIT"},
               {"name": "Lab blog", "category": "Labs", "url": web.base + "/blog/", "type": "html", "match": "/blog/", "org": "Nobody"},
               {"name": "alphaXiv", "category": "Research", "url": str(tmp_path / "ax.json"), "type": "alphaxiv", "kind": "paper"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    crawl.ENTITIES.write_text(json.dumps([{"name": "MIT", "type": "institute", "aliases": ["MIT", "Massachusetts Institute of Technology"]},
                                          {"name": "Nvidia", "type": "company", "aliases": ["NVIDIA"]}]))
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.setattr(crawl, "paper_map", lambda old: {"papers": [], "other": [], "labels": []})
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    crawl.main()
    data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    out = capsys.readouterr()
    items, status = {i["title"]: i for i in data["items"]}, {s["name"]: s for s in data["sources"]}
    # each source: its address, how it is read, whose outlet it is and the date of its newest item
    shirt = items["MIT researchers fold a shirt"]
    assert {k: status["MIT News"][k] for k in ("url", "how", "org", "newest")} == {
        "url": web.base + "/feed.xml", "how": "feed", "org": "MIT", "newest": shirt["date"]}
    assert (status["Lab blog"]["how"], status["Lab blog"]["newest"], status["alphaXiv"]["how"]) == ("page", None, "api")
    assert "org" not in status["Wire"] and "org" not in status["Lab blog"] and "'Nobody' is not in entities.json" in out.err
    assert status["Wire"]["newest"] == max(i["date"] for i in data["items"] if i["source"] == "Wire")
    assert all({"name", "category", "count", "error", "ok_at", "fails", "url", "how", "newest"} <= set(s) for s in data["sources"])
    # the article is MIT's own, though the wire's copy of it won
    assert shirt["source"] == "Wire" and shirt["also"] == ["MIT News"] and shirt["org"] == "MIT" and shirt["ents"] == ["MIT", "Nvidia"]
    assert "org" not in items["Markets wobble"]
    paper = items["A paper on folding"]
    assert paper["by"] == "NVIDIA, Lab B, Lab C" and paper["affil"] == ["MIT", "Nvidia"] and "org" not in paper
    assert data["entities"] == [{"name": "MIT", "type": "institute", "aliases": ["Massachusetts Institute of Technology"]},
                                {"name": "Nvidia", "type": "company", "aliases": ["NVIDIA"]}]
    assert data["papermap"]["source"] == {"name": "Paperscape", "url": "https://paperscape.org/"}
    assert data["papermap"]["fetched"] == data["generated"]
    # the archive keeps both
    archived = {i["title"]: i for f in (tmp_path / "site" / "archive").glob("2*.json") for i in json.loads(f.read_text())["items"]}
    assert archived["MIT researchers fold a shirt"]["org"] == "MIT" and archived["A paper on folding"]["affil"] == ["MIT", "Nvidia"]
    assert "orgs" not in archived["A paper on folding"]
    # the conferences are there, with the time of the read, and the lists as read are remembered
    conf = data["conferences"]
    assert conf["fetched"] == data["generated"] and [s["name"] for s in conf["sources"]] == ["ccf-deadlines", "ai-deadlines"]
    assert {s["updated"] for s in conf["sources"]} == {utc(2026, 11, 25, 10, 0, 0)}
    assert {"neurips-2026", "iclr-2027", "kdd-2027"} <= {e["id"] for e in conf["events"]}
    assert set(state["conferences"]) == {"ccf-deadlines", "ai-deadlines"} and f"; {len(conf['events'])} conferences" in out.out

    # A second run: the feed answers 304 and the lists are fresh, so nothing of them is read (the files are gone).
    # Carried items are stamped again from feeds.json and entities.json as they are now.
    (tmp_path / "allconf.yml").unlink()
    (tmp_path / "hf.tar.gz").unlink()
    sources[1]["org"] = "Nvidia"
    del sources[1]["url"]
    sources[1]["url"] = web.base + "/feed.xml"
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    crawl.ENTITIES.write_text(json.dumps([{"name": "Nvidia", "type": "company", "aliases": ["NVIDIA"]}]))
    crawl.main()
    again = json.loads(crawl.OUT.read_text())
    items = {i["title"]: i for i in again["items"]}
    assert items["MIT researchers fold a shirt"]["org"] == "Nvidia" and items["A paper on folding"]["affil"] == ["Nvidia"]
    assert again["conferences"]["events"] == conf["events"] and again["conferences"]["fetched"] == data["generated"]
    assert "conference list" not in capsys.readouterr().err
    # with the lists turned off, what data.json had is carried as it is
    monkeypatch.setattr(crawl, "CONF_EVERY_HOURS", 0)
    crawl.main()
    assert json.loads(crawl.OUT.read_text())["conferences"] == again["conferences"]
    # and so it is when merging them goes wrong: the run still finishes
    monkeypatch.setattr(crawl, "CONF_EVERY_HOURS", 12)
    monkeypatch.setattr(crawl, "conferences", lambda kept, now, hand=None: 1 / 0)
    crawl.main()
    assert json.loads(crawl.OUT.read_text())["conferences"] == again["conferences"]
    assert "conferences failed: division by zero" in capsys.readouterr().err


# ---------- papers: arXiv's list of the week, what arXiv says about a voted paper ----------

ARXIV_NS = ('xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom" '
            'xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"')


def arxiv_reply(*papers, total=None):
    """A reply from arXiv's API. A paper is (id, title, primary category, other categories, published, authors)."""
    entries = "".join(
        f"<entry><id>http://arxiv.org/abs/{pid}v2</id><published>{at}</published><title>{title}</title>"
        f"<summary>  Abstract of {title}.  </summary>" + "".join(f"<author><name>{a}</name></author>" for a in authors)
        + f'<arxiv:primary_category term="{first}"/>' + "".join(f'<category term="{c}"/>' for c in (first, *rest)) + "</entry>"
        for pid, title, first, rest, at, authors in papers)
    return (f'<?xml version="1.0"?><feed {ARXIV_NS}><opensearch:totalResults>{len(papers) if total is None else total}'
            f"</opensearch:totalResults>{entries}</feed>").encode()


class Reply:
    """What fetch() gives back, as far as the arXiv calls look at it."""
    def __init__(self, body, status=200):
        self.content, self.status_code = body, status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"{self.status_code} Server Error", response=self)


def test_an_arxiv_reply_is_read_paper_by_paper():
    body = arxiv_reply(("2611.30001", "A vision paper", "cs.CV", ["cs.LG", "not a category!"], "2026-11-24T18:59:00Z",
                        ["A One", "B Two", "C Three", "D Four", "E Five"]),
                       ("2611.30002", "A paper with no date", "cs.CL", [], "", ["A One"]), total=4321)
    papers, total = crawl.arxiv_papers(body)
    assert total == 4321 and papers == [{
        "arxiv": "2611.30001", "title": "A vision paper", "authors": "A One, B Two, C Three and 2 others",
        "cats": ["cs.CV", "cs.LG"], "date": utc(2026, 11, 24, 18, 59, 0), "summary": "Abstract of A vision paper."}]
    with pytest.raises(ValueError):  # a document type can declare entities that expand without end
        crawl.arxiv_papers(b'<!DOCTYPE feed [<!ENTITY a "aaaa">]><feed/>')
    assert crawl.author_line(["A", "B", "C", "D"]) == "A, B, C and 1 other" and crawl.author_line([]) is None
    # P28: the field is the primary category's, the first in the list
    assert crawl.paper_field(["cs.RO", "cs.CV"]) == "Robotics" and crawl.paper_field(["math.OC", "cs.LG"]) is None
    assert crawl.paper_field(["math.OC", "cs.LG"], primary=False) == "Machine learning"
    assert set(crawl.AI_FIELDS.values()) == {"Vision", "Machine learning", "Language", "AI and agents", "Robotics", "Other"}


def test_the_weeks_papers_come_page_by_page_within_the_budget(monkeypatch, capsys):
    # P12, P35, P65: every new paper with an AI primary category, from arXiv itself, and the list says when it is not whole
    monkeypatch.setattr(crawl, "ARXIV_PAGE", 2)
    monkeypatch.setattr(crawl, "PAPERS_DAYS", 7)
    naps, asked = [], []
    monkeypatch.setattr(crawl.time, "sleep", naps.append)
    paper = lambda n, cat="cs.LG", day=24: (f"2611.3000{n}", f"Paper {n}", cat, [], f"2026-11-{day}T10:00:00Z", ["A One"])
    pages = {0: arxiv_reply(paper(1, day=25), paper(2, "math.OC"), total=5),  # the query also matches cross-listed papers
             2: arxiv_reply(paper(3, "cs.RO"), paper(4, "stat.ML"), total=5), 4: arxiv_reply(paper(5, "cs.CV", day=23), total=5)}

    def fetch(url, **more):
        asked.append(url)
        return Reply(pages[int(url.rsplit("start=", 1)[1])])
    monkeypatch.setattr(crawl, "fetch", fetch)
    budget = {"left": 12, "at": 0}
    week = crawl.arxiv_week(NOW, budget)
    assert [(p["arxiv"], p["field"]) for p in week["papers"]] == [  # newest first, the paper outside AI left out
        ("2611.30001", "Machine learning"), ("2611.30003", "Robotics"), ("2611.30004", "Machine learning"), ("2611.30005", "Vision")]
    assert week["complete"] is True and week["note"] == "" and budget["left"] == 9
    assert all(url.startswith("https://export.arxiv.org/api/query?search_query=%28cat:cs.CV+OR+")
               and "submittedDate:%5B202611191200+TO+202611261200%5D" in url and "max_results=2" in url for url in asked)
    assert len(naps) == 2 and all(2.5 < nap <= crawl.ARXIV_WAIT == 3 for nap in naps)  # three seconds between requests

    # the limit is reached part way: the list is the newest papers and says so in plain words
    monkeypatch.setattr(crawl, "ARXIV_REQUESTS", 2)
    short = crawl.arxiv_week(NOW, {"left": 2, "at": 0})
    assert short["complete"] is False and [p["arxiv"] for p in short["papers"]] == ["2611.30001", "2611.30003", "2611.30004"]
    assert short["note"] == ("This run's limit of 2 requests to arXiv was reached, so this list has the newest 3 papers "
                             "of the week and misses the older ones.")
    # the API fails part way
    pages[2] = b"not xml"
    broken = crawl.arxiv_week(NOW, {"left": 12, "at": 0})
    assert broken["complete"] is False and broken["note"].startswith("arXiv's API stopped answering part way through, so")
    assert [p["arxiv"] for p in broken["papers"]] == ["2611.30001"] and "cut short at 2 of 5" in capsys.readouterr().err
    # not one page could be read: an error, so the run keeps the list it had
    with pytest.raises(ValueError):
        crawl.arxiv_week(NOW, {"left": 0, "at": 0})


def test_what_arxiv_says_about_a_voted_paper_is_asked_once(monkeypatch):
    monkeypatch.setattr(crawl.time, "sleep", lambda s: None)
    monkeypatch.setattr(crawl, "ARXIV_REQUESTS", 12)
    asked = []

    def fetch(url, **more):
        asked.append(url)
        return Reply(arxiv_reply(("2611.30007", "Found", "cs.RO", ["cs.CV"], "2026-11-20T10:00:00Z", ["A One"])))
    monkeypatch.setattr(crawl, "fetch", fetch)
    week = [{"arxiv": "2611.30001", "date": 5, "authors": "W", "cats": ["cs.CV"], "title": "In this week's list"}]
    kept = {"2611.30002": {"date": 6, "authors": "K", "cats": ["cs.CL"]}, "2611.30003": {"none": NOW - HOUR},
            "2611.30004": {"none": NOW - 25 * HOUR}}
    ids = ["2611.30001", "2611.30002", "2611.30003", "2611.30004", "2611.30007"]
    facts = crawl.paper_facts(ids, week, kept, {"left": 3, "at": 0}, NOW)
    # only the unknown one and the one not found over a day ago are asked for, in one request
    assert len(asked) == 1 and asked[0].endswith("?id_list=2611.30004,2611.30007&max_results=2")
    assert facts == {"2611.30001": {"date": 5, "authors": "W", "cats": ["cs.CV"]}, "2611.30002": kept["2611.30002"],
                     "2611.30003": kept["2611.30003"], "2611.30004": {"none": NOW},
                     "2611.30007": {"date": utc(2026, 11, 20, 10, 0, 0), "authors": "A One", "cats": ["cs.RO", "cs.CV"]}}
    # with the run's requests used up nothing is asked: the paper waits for the next run
    assert crawl.paper_facts(["2611.30009"], [], {}, {"left": 0, "at": 0}, NOW) == {} and len(asked) == 1


def test_papers_carry_what_arxiv_says():
    kinds = {"alphaXiv": "alphaxiv", "HF": "hf_papers"}
    facts = {"2611.30001": {"date": NOW - 90 * HOUR, "authors": "A One and 3 others", "cats": ["cs.RO", "cs.CV"]},
             "2611.30002": {"date": NOW - 50 * HOUR, "authors": "", "cats": ["physics.optics", "cs.LG"]},
             "2611.30003": {"none": NOW}}
    paper = lambda source, title, **more: item(source, title, kind="paper", listed=NOW - HOUR, **more)
    items = [paper("HF", "A robot paper", arxiv="2611.30001", authors="As Listed"),
             paper("alphaXiv", "A robot paper", arxiv="2611.30001"),
             paper("alphaXiv", "An optics paper", arxiv="2611.30002"),
             paper("HF", "An optics paper", arxiv="2611.30002", authors="As Listed"),
             paper("alphaXiv", "Not looked up yet", arxiv="2611.30003", cats=["cs.CL", "cs.IR"]),
             paper("alphaXiv", "Topics outside AI", arxiv="2611.30004", cats=["math.OC"]),
             paper("alphaXiv", "A Robot  Paper", url="https://www.alphaxiv.org/abs/2611.a-robot-paper"),
             paper("alphaXiv", "Hosted on alphaXiv alone", url="https://www.alphaxiv.org/abs/2611.alone"),
             paper("alphaXiv", "An Optics Paper", url="https://www.alphaxiv.org/abs/2611.an-optics-paper"),  # Hugging Face has the real one
             item("arXiv cs.AI", "A robot paper", kind="paper", arxiv="2611.30001", url="https://arxiv.org/abs/2611.30001"),
             item("Wire", "An article")]
    out = {(i["source"], i["title"]): i for i in crawl.with_facts(items, facts, kinds, NOW)}
    # P3, P23, P28: the date is arXiv's submission time and the field its primary category, whoever listed the paper
    robot = out["HF", "A robot paper"]
    assert (robot["date"], robot["listed"], robot["field"], robot["cats"], robot["authors"]) == (
        NOW - 90 * HOUR, NOW - HOUR, "Robotics", ["cs.RO", "cs.CV"], "A One and 3 others")
    assert out["alphaXiv", "A robot paper"]["date"] == NOW - 90 * HOUR
    # alphaXiv's hot list covers all of arXiv: a paper whose primary category is not AI is not kept from it.
    # Hugging Face lists what its readers picked, so the same paper stays there, under "Other".
    assert ("alphaXiv", "An optics paper") not in out and ("alphaXiv", "Topics outside AI") not in out
    optics = out["HF", "An optics paper"]
    assert (optics["field"], optics["authors"], optics["date"]) == ("Other", "As Listed", NOW - 50 * HOUR)
    # until arXiv has been asked, alphaXiv's own topics give the field
    assert out["alphaXiv", "Not looked up yet"]["field"] == "Language"
    # P58: an alphaXiv-only copy of a paper the list also has under its arXiv id goes; one hosted there alone stays
    assert ("alphaXiv", "A Robot  Paper") not in out and ("alphaXiv", "An Optics Paper") not in out
    assert "field" not in out["alphaXiv", "Hosted on alphaXiv alone"]
    # a paper from arXiv's own feed was dated by its announcement: that becomes when it was listed
    own = out["arXiv cs.AI", "A robot paper"]
    assert (own["date"], own["listed"], own["field"]) == (NOW - 90 * HOUR, NOW - HOUR, "Robotics")
    assert out["Wire", "An article"] == items[-1]


def test_only_a_real_arxiv_id_is_given_as_one():
    # P30, P58: a paper hosted on alphaXiv alone has a made-up id that arXiv answers with a 404
    ax = json.dumps({"papers": [
        {"universal_paper_id": "2611.frontier-video", "title": "FrontierVideo", "topics": ["cs.CV", "Computer Science", "agents"],
         "authors": ["A One", "B Two"], "publication_date": "2026-11-20T00:00:00Z"},
        {"universal_paper_id": "2611.32067", "title": "LoopDVR", "first_publication_date": "2026-11-21T00:00:00Z"}]}).encode()
    hosted, real = crawl.from_alphaxiv({}, ax)
    assert hosted["arxiv"] is None and hosted["url"] == "https://www.alphaxiv.org/abs/2611.frontier-video"
    assert (hosted["cats"], hosted["authors"]) == (["cs.CV"], "A One, B Two")
    assert real["arxiv"] == "2611.32067" and real["date"] == utc(2026, 11, 21, 0, 0, 0) and real["cats"] is None
    # an item kept from before the check loses the made-up id, and gets `listed` and the age of its votes
    old = {**item("alphaXiv", "FrontierVideo", kind="paper", arxiv="2611.frontier-video", score=77), "seen": NOW - 30 * HOUR}
    now = crawl.as_now(old, "alphaxiv")
    assert "arxiv" not in now and now["listed"] == NOW - 30 * HOUR and now["score_at"] == NOW - 30 * HOUR
    shared = crawl.as_now({**item("HF", "P", kind="paper", arxiv="2611.30001", by="Qwen", orgs=["Qwen"]), "seen": NOW}, "hf_papers")
    assert shared["shared_by"] == "Qwen" and "by" not in shared and "orgs" not in shared and shared["arxiv"] == "2611.30001"
    assert crawl.as_now(item("Wire", "An article"), None) == item("Wire", "An article")
    # arXiv's own feed starts every abstract with the id and the kind of announcement
    feed = rss(("A paper", "https://arxiv.org/abs/2611.35062", "arXiv:2611.35062v1 Announce Type: new Abstract: We envision worlds."))
    assert next(crawl.from_feed({}, feed.encode()))["summary"] == "We envision worlds."


# ---------- votes ----------

def test_votes_of_papers_off_the_live_lists_are_read_again(monkeypatch, capsys):
    # P0, P15, P24, P46, P53: a list only gives the votes of the papers on it today, and counts go down as well as up
    monkeypatch.setattr(crawl, "VOTE_READS", {"hf_papers": 2, "alphaxiv": 5})
    naps, asked = [], []
    monkeypatch.setattr(crawl.time, "sleep", naps.append)
    votes = {crawl.HF_PAPER + "2611.30001": {"upvotes": 70}, crawl.HF_PAPER + "2611.30002": {"upvotes": 5},
             crawl.HF_PAPER + "2611.30003": {"upvotes": 9},
             crawl.ALPHAXIV_PAPER + "2611.30001": {"paper": {"paper_group": {"metrics": {"public_total_votes": 278}}}},
             crawl.ALPHAXIV_PAPER + "2611.30005": {"paper": {"paper_group": {"metrics": {"public_total_votes": "many"}}}}}

    def load(url, *more):
        asked.append(url)
        if url not in votes:
            gone = requests.Response()
            gone.status_code = 404
            raise requests.HTTPError("404 Client Error", response=gone)
        return json.dumps(votes[url]).encode()
    monkeypatch.setattr(crawl, "load", load)
    kinds = {"alphaXiv": "alphaxiv", "HF": "hf_papers"}

    def paper(source, pid, score, read_hours_ago, listed_days_ago=3):
        return item(source, f"{source} {pid}", kind="paper", score=score, url=f"https://{source.lower()}.example/papers/{pid}",
                    listed=NOW - listed_days_ago * 24 * HOUR, score_at=NOW - read_hours_ago * HOUR)
    items = [paper("HF", "2611.30001", 102, 120), paper("HF", "2611.30002", 4, 30), paper("HF", "2611.30003", 9, 100, 10),
             paper("HF", "2611.30004", 50, 0),  # on the live list in this run
             paper("alphaXiv", "2611.30001", 150, 60), paper("alphaXiv", "2611.30005", 7, 60), paper("alphaXiv", "2611.gone", 3, 60),
             item("Wire", "An article")]
    out, read = crawl.refresh_votes(items, kinds, NOW)
    by = {i["title"]: i for i in out}
    # the two Hugging Face counts that are stalest for how long the paper has been listed, within the limit of two
    assert asked[:2] == [crawl.HF_PAPER + "2611.30001", crawl.HF_PAPER + "2611.30003"]
    assert (by["HF 2611.30001"]["score"], by["HF 2611.30001"]["score_at"]) == (70, NOW)
    assert (by["HF 2611.30003"]["score"], by["HF 2611.30003"]["score_at"]) == (9, NOW)
    # a count not reached keeps its old stamp, so its real age shows
    assert (by["HF 2611.30002"]["score"], by["HF 2611.30002"]["score_at"]) == (4, NOW - 30 * HOUR)
    assert by["HF 2611.30004"] == items[3] and crawl.HF_PAPER + "2611.30004" not in asked
    assert (by["alphaXiv 2611.30001"]["score"], by["alphaXiv 2611.30001"]["score_at"]) == (278, NOW)
    assert by["alphaXiv 2611.30005"] == items[5] and by["alphaXiv 2611.gone"] == items[6]  # no count given, page gone
    assert read == {i["url"] for i in items[:7]} - {items[1]["url"], items[3]["url"]}
    assert naps == [crawl.VOTE_WAIT] * 3 and out[-1] == items[-1]  # one request at a time, a pause between two

    # a site that refuses is left alone for the rest of the run
    def refused(url, *more):
        asked.append(url)
        no = requests.Response()
        no.status_code = 429
        raise requests.HTTPError("429 Too Many Requests", response=no)
    asked.clear()
    monkeypatch.setattr(crawl, "load", refused)
    out, read = crawl.refresh_votes(items, kinds, NOW)
    assert out == items and read == set() and len(asked) == 2 and "votes from HF stopped: 429" in capsys.readouterr().err


def test_a_hugging_face_day_no_run_saw_is_read_whole_later(monkeypatch, capsys):
    # P52: the list of 27 Nov was never collected because no run happened that day
    monkeypatch.setattr(crawl, "HF_DAYS_PER_RUN", 2)
    monkeypatch.setattr(crawl.time, "sleep", lambda s: None)
    asked = []

    def load(url, *more):
        asked.append(url)
        day = url.rsplit("=", 1)[1]
        if day == "2026-11-22":
            raise requests.ConnectionError("down")
        return json.dumps([{"title": f"Paper of {day}", "publishedAt": "2026-11-20T10:00:00Z",
                            "paper": {"id": f"2611.300{day[-2:]}", "upvotes": 146, "submittedOnDailyAt": f"{day}T00:00:00.000Z"}}]).encode()
    monkeypatch.setattr(crawl, "load", load)
    src = {"name": "HF", "category": "Research", "kind": "paper"}
    # the 25th is over for 12 hours at NOW, so it counts; a day outside the window is forgotten
    items, done = crawl.missed_lists(src, {"2026-11-25": 5, "2026-11-01": 5}, NOW)
    assert asked == [crawl.HF_DAY + "2026-11-24", crawl.HF_DAY + "2026-11-23"]
    assert done == {"2026-11-25": 5, "2026-11-24": NOW, "2026-11-23": NOW}
    assert [(i["title"], i["source"], i["kind"], i["score"], i["score_at"], i["date"], i["listed"]) for i in items] == [
        (f"Paper of 2026-11-{d}", "HF", "paper", 146, NOW, utc(2026, 11, 20, 10, 0, 0), utc(2026, 11, d, 0, 0, 0)) for d in (24, 23)]
    # a day that cannot be read stays to be read
    items, again = crawl.missed_lists(src, done, NOW)
    assert items == [] and again == done and "Hugging Face list of 2026-11-22 not read" in capsys.readouterr().err
    assert crawl.missed_lists(src, {}, utc(2026, 11, 26, 11, 0, 0))[1].keys() == {"2026-11-24", "2026-11-23"}  # the 25th is too fresh


# ---------- stops in collecting ----------

def test_days_touched_by_a_long_stop_in_collecting_are_marked(tmp_path, monkeypatch):
    # P52, P66: runs on the 20th to the 22nd, then nothing until the afternoon of the 25th
    monkeypatch.setattr(crawl, "SITE_URL", "")
    run = lambda day, hour, minute=0: utc(2026, 11, day, hour, minute, 0)
    runs = [run(20, 6), run(20, 9), run(20, 21), run(21, 8, 30), run(22, 2, 30), run(25, 14, 30), run(25, 18)]
    gaps = crawl.day_gaps(runs)  # 12 hours and under is no gap; 18 hours and 84 hours are
    assert gaps == {"2026-11-21": 18, "2026-11-22": 84, "2026-11-23": 84, "2026-11-24": 84, "2026-11-25": 84}
    assert crawl.day_gaps([]) == {} and crawl.day_gaps([run(20, 6)]) == {} and crawl.GAP_HOURS == 12
    since = run(20, 0)
    crawl.archive(tmp_path, [on(d, 9, "Wire", f"Post {d}") for d in range(20, 26)], [], None, None, NOW, since, (), gaps)
    marks = lambda: {d: (day_file(tmp_path, f"2026-11-{d}").get("partial"), day_file(tmp_path, f"2026-11-{d}").get("gap_hours"))
                     for d in range(20, 26)}
    assert marks() == {20: (None, None), 21: (True, 18), 22: (True, 84), 23: (True, 84), 24: (True, 84), 25: (True, 84)}
    index = {d["day"]: (d.get("partial"), d.get("gap_hours")) for d in crawl.archive_index(tmp_path, NOW, since)}
    assert index == {f"2026-11-{d}": mark for d, mark in marks().items()}
    # the digest leaves those days out: only the 20th is a whole day
    entries = ET.fromstring(crawl.digest(tmp_path, NOW, since).encode()).findall(ATOM + "entry")
    assert [e.find(ATOM + "id").text[-10:] for e in entries] == ["2026-11-20"]
    # sixty runs later the run times are forgotten, and each file keeps the gap it states
    crawl.archive(tmp_path, [on(22, 10, "Wire", "Found later")], [], None, None, NOW + 24 * HOUR, since, (), {})
    assert marks()[22] == (True, 84) and len(day_file(tmp_path, "2026-11-22")["items"]) == 2


def test_a_paper_is_archived_on_the_day_it_was_listed(tmp_path):
    # C1: published on the 20th, on the trending list from the 24th
    paper = {**on(20, 9, "HF", "Listed later", kind="paper", score=5), "listed": utc(2026, 11, 24, 0, 0, 0), "score_at": NOW,
             "authors": "A One", "field": "Vision", "cats": ["cs.CV"], "shared_by": "A Lab"}
    crawl.archive(tmp_path, [paper, on(20, 8, "Wire", "An article")], [], None, None, NOW)
    assert day_file(tmp_path, "2026-11-24")["items"] == [paper]  # every paper field is kept
    assert [i["title"] for i in day_file(tmp_path, "2026-11-20")["items"]] == ["An article"]
    assert crawl.placed(paper) == paper["listed"] and crawl.placed(on(20, 8, "Wire", "An article")) == utc(2026, 11, 20, 8, 0, 0)


def test_run_times_are_recovered_from_first_collected_stamps():
    a, b = NOW - 50 * HOUR, NOW - 3 * HOUR
    old = {"generated": NOW, "since": NOW - 60 * HOUR,
           "items": [{"seen": a, "date": a - 5}] * 3 + [{"seen": b, "date": b - 9}] * 4 + [{"seen": 77, "date": 1}] * 5
           + [{"seen": NOW - 20 * HOUR, "date": 1}] * 2 + [{"seen": NOW - 9 * HOUR, "date": NOW - 9 * HOUR}] * 6}
    # a time three items were first collected at is a run; one from before the history, one shared by two items
    # only, and items first seen at their own date are not
    assert crawl.past_runs(old) == [a, b, NOW] and crawl.past_runs({}) == []


# ---------- who wrote it, the same article twice, ordinary words ----------

import re  # noqa: E402

FEEDS = json.loads((crawl.ROOT / "feeds.json").read_text(encoding="utf-8"))


def test_an_item_is_credited_only_to_who_wrote_it():
    # P43, P55, P33: the rules are in feeds.json. The Hugging Face blog: /blog/<post> is its own, /blog/<name>/<post> is
    # by <name>, credited where <name> is listed. An institute's press page, or a summary that says another outlet
    # published the piece, is coverage it only lists.
    names = {e["name"] for e in crawl.load_entities()}
    org = crawl.org_rules(FEEDS, names)
    hub = lambda path: item("Hugging Face", path, url=f"https://huggingface.co/blog/{path}")
    cset = lambda title, summary: item("CSET Georgetown", title, summary, url=f"https://cset.georgetown.edu/article/{crawl.uid(title)}/")
    items = [hub("training-swarms"), hub("huggingface/state-of-os"), hub("allenai/olmicro"), hub("ibm-granite/granite-docling-v2"),
             hub("nvidia/microduck-obstacle-avoidance"), hub("Arm/edge-ai-in-wonderland"), hub("ggml-org/llamacpp-amd-bench"),
             cset("China's Soft Espionage", "CSET's William C. Hannas shared his expert analysis in an op-ed published by The Diplomat."),
             cset("Dutch resist US bid", "CSET's Hanna Dohmen was featured in an article published by POLITICO Europe."),
             cset("Feldgoise on agencies", "CSET's Jacob Feldgoise joined CNBC's Squawk on the Street to discuss the investigation."),
             cset("Biodata Matters for the Genesis Mission", "The Genesis Mission aims to harness artificial intelligence."),
             cset("A new report", "A report published by CSET on chip exports."),
             item("AI Now Institute", "Too Big to Fire?", url="https://ainowinstitute.org/news/press/too-big-to-fire"),
             item("AI Now Institute", "Public Good, Private Gain", url="https://ainowinstitute.org/reports/public-good-private-gain"),
             item("Hacker News", "Olmicro on the front page", url="https://huggingface.co/blog/allenai/olmicro-2", also=["Hugging Face"]),
             item("alphaXiv", "A paper", kind="paper", url="https://www.alphaxiv.org/abs/2611.30001")]
    got = [i.get("org") for i in crawl.tag(items, [], org)]
    assert got == ["Hugging Face", "Hugging Face", "Allen Institute for AI", "IBM", "Nvidia", None, None,
                   None, None, None, "CSET", "CSET", None, "AI Now Institute", "Allen Institute for AI", None]
    # P57, P73: no source that lists papers has an organisation of its own
    assert not any(s.get("org") or s.get("orgs") for s in FEEDS if s.get("kind") == "paper")


def test_feeds_json_reads_and_names_what_exists():
    names = {e["name"] for e in crawl.load_entities()}
    assert len({s["name"] for s in FEEDS}) == len({s["url"] for s in FEEDS}) == len(FEEDS) >= 180
    for s in FEEDS:
        assert {"name", "url", "category"} <= set(s) and s["url"].startswith("https://"), s
        for key in ("own", "press", "press_text", "skip", *(s.get("orgs") or {})):
            re.compile(s.get(key, key))  # every rule is a pattern that reads
        assert {s.get("org"), *(s.get("orgs") or {}).values()} - {None} <= names, s["name"]
        assert s.get("type") != "html" or s.get("match"), s["name"]
    by = {s["name"]: s for s in FEEDS}
    # P8, P42, P63: Anthropic's research posts, the bodies that make the rules, the think tanks, and the moved addresses
    assert by["Anthropic Research"]["url"] == "https://www.anthropic.com/research" and by["Anthropic Research"]["org"] == "Anthropic"
    for name in ("NIST News", "US CAISI (NIST)", "European Commission (digital policy)", "UK DSIT", "RAND (new publications)",
                 "Brookings (AI)", "CNAS (AI)", "CSIS (AI)", "GovAI", "Ada Lovelace Institute", "FAR.AI", "Goodfire Research",
                 "Palisade Research", "ARC Prize", "DeepSeek"):
        assert name in by, name
    assert "spacexsi.com" in by["xAI (SpaceX Super Intelligence)"]["url"] and by["xAI (SpaceX Super Intelligence)"]["org"] == "xAI"
    assert by["Coefficient Giving"]["url"].endswith("/research-and-news/") and next(s for s in FEEDS if s["name"].startswith("The Register"))["url"].endswith("theregister.com/headlines.atom")


def test_a_cross_post_is_folded_into_the_original():
    # P62: the same headline on another site is one article. The earliest stays and names the others.
    first = on(18, 9, "AI Futures Project", "Pacing AI via Compute Reallocation", "The original.", url="https://ai-futures.example/pacing")
    again = on(24, 9, "LessWrong", "Pacing AI via compute reallocation", url="https://lesswrong.example/posts/abc")
    verge = on(24, 8, "The Verge", "The New York Times warns photographers about image models", also=["Techmeme"])
    link = on(24, 10, "Simon Willison", "The New York Times warns photographers about image models")
    short = [on(19, 9, "Report", "Conclusion"), on(19, 10, "Other report", "Conclusion")]  # too short to tell articles apart
    twice = [on(20, 9, "Wire", "A weekly column under the same long headline"), on(21, 9, "Wire", "A weekly column under the same long headline",
                                                                               url="https://wire.example/second")]
    papers = [on(22, 9, "alphaXiv", "A paper both vote sites list under one title", kind="paper"),
              on(22, 10, "HF", "A paper both vote sites list under one title", kind="paper")]
    out = crawl.fold([link, again, verge, first, *short, *twice, *papers])
    assert [(i["source"], i.get("also")) for i in out] == [
        ("AI Futures Project", ["LessWrong"]), ("Report", None), ("Other report", None), ("Wire", None), ("Wire", None),
        ("alphaXiv", None), ("HF", None), ("The Verge", ["Simon Willison", "Techmeme"])]
    assert crawl.title_key("Pacing AI via Compute Reallocation") == "pacing ai via compute reallocation"
    assert crawl.title_key("Conclusion") == "" and crawl.title_key("Military AI") == ""


def test_two_feeds_of_one_publisher_are_one_source():
    # P74: one article in two feeds of the same journal is not a story
    rna = item("Journal MI", "A long-context generative foundation model for versatile RNA design", "It designs RNA.", also=["Journal ML"])
    publisher = {"Journal MI": "Journal", "Journal ML": "Journal"}
    assert [s["sources"] for s in crawl.stories([rna, *FILLER], NOW)] == [2]
    assert crawl.stories([rna, *FILLER], NOW, publisher) == []
    # two articles of one publisher and one of another are a story from two sources, not three
    text = ("Chemists unveil the Heron catalyst screening system", "Heron screens catalyst candidates for chemists in minutes.")
    three = [item("Journal MI", *text), item("Journal ML", text[0] + " now", text[1]), item("Wire", "Heron catalyst screening system unveiled by chemists", text[1])]
    assert [s["sources"] for s in crawl.stories([*three, *FILLER], NOW, publisher)] == [2]
    assert [s["sources"] for s in crawl.stories([*three, *FILLER], NOW)] == [3]


def test_ordinary_words_are_not_organisations():
    # P56: the four false matches, each with the real use that must still count
    everyone = crawl.entity_matchers(crawl.load_entities())
    found = lambda text: crawl.mentions(text, everyone)
    assert found("OpenAI Shares Perplexity As Measure of Intelligence") == ["OpenAI"] and found("Perplexity and Intelligence") == []
    assert found("Perplexity launches a browser for agents") == ["Perplexity"]
    assert found("Alphabet-Sequence Analogical Reasoning in Language Models") == [] and found("Alphabet reports its earnings") == ["Google"]
    assert found("Meet Shepherd, the Meta-Agent Keeping Rogue AI in Check") == [] and found("Meta ships new glasses") == ["Meta"]
    assert found("Samsung Heavy Industries wins a shipbuilding order") == [] and found("Samsung starts making the chips") == ["Samsung"]
    # the line a feed adds to every summary names the outlet, not what the article is about
    post = item("80,000 Hours", "Spend 2027 working on safety", "A podcast. The post Spend 2027 working on safety appeared first on 80,000 Hours.")
    assert "ents" not in crawl.tag([post], everyone)[0]
    feed = rss(("A post", "https://ifp.example/a", "On trials. The post A post appeared first on Institute for Progress."))
    assert next(crawl.from_feed({}, feed.encode()))["summary"] == "On trials."
    # C6 and the missing lists: benchmarks are a type of their own, and the bodies that make policy are named
    types = {e["name"]: e["type"] for e in crawl.load_entities()}
    assert set(types.values()) == set(crawl.ENTITY_TYPES) and "benchmark" in crawl.ENTITY_TYPES
    assert found("Claude tops SWE-bench Verified and ARC-AGI-3") == ["ARC-AGI", "Claude", "SWE-bench"]
    assert types["SWE-bench"] == types["ARC-AGI"] == types["FrontierMath"] == "benchmark"
    assert found("NIST and the EU AI Office publish guidance with RAND and Brookings") == ["Brookings", "EU AI Office", "NIST", "RAND"]
    assert {types[n] for n in ("NIST", "EU AI Office", "European Commission", "OECD")} == {"policy"}
    assert {types[n] for n in ("RAND", "Brookings", "CNAS", "CSIS", "GovAI", "Ada Lovelace Institute", "FAR.AI", "Palisade Research")} == {"institute"}


# ---------- pages: dates that are not publication dates, posts the links leave out ----------

def test_a_date_still_to_come_is_not_a_publication_date():
    noon = lambda *day: calendar.timegm((*day, 12, 0, 0))
    # P14 and the ARC Prize blog: a banner announces a coming date, and the byline sits above the headline
    page = ("<p>Results will be announced December 4, 2026.</p><div>Published <!-- -->03 Sep 2026</div>"
            "<h1>A headline</h1><p>The body names no date.</p>")
    assert crawl.page_facts(page, NOW) == (noon(2026, 9, 3), "", "day")
    after = "<h1>A headline</h1><p>The winners are named on December 4, 2026. Posted Nov 3, 2026 by the team.</p>"
    assert crawl.page_facts(after, NOW)[0] == noon(2026, 11, 3)
    # a date above the headline with nothing to say what it is belongs to the site's menus
    assert crawl.page_facts("<nav>Workshop, Nov 10, 2026</nav><h1>A headline</h1><p>Body.</p>", NOW)[0] is None
    assert crawl.page_facts("<nav>Applications closed Nov 10, 2026</nav><h1>A headline</h1>", NOW)[0] is None


def test_from_html_reads_short_headlines_and_listings_kept_as_data():
    # P8: Anthropic's research page links "Working with AI" from a heading, and names its featured post only in the
    # data its scripts read, where every post also has its date
    q, amp = chr(92) + '"', chr(92) * 2 + "u0026"
    data = ('{"featured":{"articles":[{"id":"a-0","href":"/research/firmware","title":"Finding an old bug ' + amp + ' fixing it",'
            '"span":3,"date":"Nov 30, 2026","image":{"src":"x"}},{"href":"/research/working-with-ai","title":"Working with AI",'
            '"date":"Nov 23, 2026"},{"href":"/careers/x","title":"Not a research post"},{"href":"/research","title":"Research"}]}}')
    page = ('<h3 class="t"><a href="/research/working-with-ai">Working with AI</a></h3><a href="/research/more">Read more</a>'
            '<p><a href="/research/tiny">Tiny</a></p><script>self.__next_f.push([1,"' + data.replace('"', q) + '"])</script>')
    posts = crawl.from_html({"url": "https://lab.example/research", "match": "/research/"}, page)
    day = lambda d: calendar.timegm((2026, 11, d, 12, 0, 0))
    assert posts == [{"title": "Working with AI", "url": "https://lab.example/research/working-with-ai", "summary": "", "date": day(23), "dated": "day"},
                     {"title": "Finding an old bug & fixing it", "url": "https://lab.example/research/firmware", "summary": "", "date": day(30), "dated": "day"}]


# ---------- conferences checked by hand ----------

def test_hand_checked_entries_are_believed_over_the_lists():
    hand = crawl.hand_events({"events": [
        {"title": "NeurIPS", "year": 2026, "official": "https://neurips.cc/Conferences/2026/Dates", "checked": "2026-12-01",
         "date_text": "December 6-12 (Sydney), December 9-13 (Atlanta and Paris), 2026", "start": "2026-12-06", "end": "2026-12-13",
         "note": "Main conference December 8 to 10."},
        {"title": "ICLR", "year": 2027, "official": "https://iclr.cc/Conferences/2027/Dates", "checked": "2026-12-01",
         "place": "California, USA (city not announced)", "tags": ["machine-learning"],
         "deadlines": [{"type": "abstract", "label": "Extended abstract submission deadline", "date": "2026-12-04", "tz": "AoE", "note": "Stage 1 of two."},
                       {"type": "no such type", "label": "Workshop papers: suggested deadline", "date": "2027-02-01", "tz": "AoE"},
                       {"type": "paper", "label": "", "date": "2027-04-16", "tz": "AoE"},
                       {"type": "paper", "label": "On a day that does not exist", "date": "2027-02-30", "tz": "AoE"}]},
        {"title": "SaTML", "year": 2027, "full_name": "IEEE Conference on Secure and Trustworthy Machine Learning",
         "official": "https://satml.org/", "checked": "2026-11-30", "date_text": "May 3-6, 2027",
         "tags": ["machine-learning", "safety-and-security"],
         "deadlines": [{"type": "notification", "label": "Revision notification", "date": "2027-02-01", "tz": "AoE"},
                       {"type": "notification", "label": "Decision notification", "date": "2026-12-16", "tz": "AoE"}]},
        {"title": "Unchecked", "year": 2027, "date_text": "May 3-6, 2027"},  # no page and no day: left out
        {"title": "No day", "year": 2027, "official": "https://x.example/", "checked": "soon"},
        {"title": "Bad link", "year": 2027, "official": "javascript:alert(1)", "checked": "2026-12-01"},
        "not an entry"],
        "series": [{"title": "NeurIPS", "tags": ["machine-learning"], "link": "https://neurips.cc/"},
                   {"title": "ECCV", "full_name": "European Conference on Computer Vision", "last_year": 2024, "link": "https://eccv.ecva.net/"},
                   {"title": "CoRL", "tags": ["robotics", "machine-learning"], "link": "javascript:alert(1)"},
                   {"title": "EMNLP", "link": "https://2026.emnlp.org/"}, {"title": "  "}]})
    assert [e["title"] for e in hand["events"]] == ["NeurIPS", "ICLR", "SaTML"]
    out = crawl.conferences(conference_lists(), NOW, hand)
    events = {e["id"]: e for e in out["events"]}
    assert out["sources"][2] == {"name": "hand-checked", "url": None, "license": None, "fetched": NOW, "events": 3,
                                 "updated": utc(2026, 12, 1, 0, 0, 0)}
    # P40, P61, P70: the dates are the official ones, in the official words, with what each day is in the note.
    # The two lists disagreed about them; the official page settles it.
    nips, lists = events["neurips-2026"], {e["id"]: e for e in crawl.conferences(conference_lists(), NOW)["events"]}
    assert (nips["start"], nips["end"], nips["date_text"]) == ("2026-12-06", "2026-12-13", "December 6-12 (Sydney), December 9-13 (Atlanta and Paris), 2026")
    assert nips["from"] == ["ccf-deadlines", "ai-deadlines", "hand-checked"] and nips["conflicts"] == []
    assert [c["field"] for c in lists["neurips-2026"]["conflicts"]] == ["dates"]
    assert (nips["official"], nips["checked"], nips["note"]) == ("https://neurips.cc/Conferences/2026/Dates", "2026-12-01", "Main conference December 8 to 10.")
    assert nips["deadlines"] == lists["neurips-2026"]["deadlines"] and nips["place"] == lists["neurips-2026"]["place"]  # it spoke only of the dates
    # P27, P59: an entry with deadlines gives the whole official timeline, each in the site's own words with its note
    iclr = events["iclr-2027"]
    assert [(d["type"], d["label"], d.get("note")) for d in iclr["deadlines"]] == [
        ("abstract", "Extended abstract submission deadline", "Stage 1 of two."), ("other", "Workshop papers: suggested deadline", None)]
    assert iclr["place"] == "California, USA (city not announced)" and iclr["start"] == lists["iclr-2027"]["start"]
    # P17, P48: a venue neither list has, with both of its notifications under their own names
    satml = events["satml-2027"]
    assert (satml["from"], satml["start"], satml["end"], satml["link"]) == (["hand-checked"], "2027-05-03", "2027-05-06", "https://satml.org/")
    assert [d["label"] for d in satml["deadlines"]] == ["Decision notification", "Revision notification"]
    assert satml["tags"] == ["machine-learning", "safety-and-security"] and "note" not in satml
    assert set(lists) | {"satml-2027"} == set(events)
    # P5, P22: a known series with nothing still to come is named, with the last year it was held.
    # NeurIPS 2026 is still ahead, so it is not; EMNLP 2026 and ECCV 2026 are over.
    assert out["series"] == [
        {"title": "ECCV", "full_name": "European Conference on Computer Vision", "tags": ["computer-vision"], "last_year": 2026, "link": "https://eccv.ecva.net/"},
        {"title": "CoRL", "full_name": "", "tags": ["robotics", "machine-learning"], "last_year": None, "link": ""},
        {"title": "EMNLP", "full_name": "", "tags": ["natural-language-processing"], "last_year": 2026, "link": "https://2026.emnlp.org/"}]
    assert crawl.hand_events({}) == crawl.hand_events("not an object") == {"events": [], "series": []}


def test_a_venue_is_filed_under_its_own_field():
    # P5, P22: the lists file ICCV and COLING under machine learning alone
    assert crawl.conf_tags("iccv", ["machine-learning"]) == ["computer-vision", "machine-learning"]
    assert crawl.conf_tags("coling", ["machine-learning", "natural-language-processing"]) == ["natural-language-processing", "machine-learning"]
    assert crawl.conf_tags("corl", []) == ["robotics"] and crawl.conf_tags("icml", ["machine-learning"]) == ["machine-learning"]
    fields = {"computer-vision": "cvpr iccv eccv wacv bmvc accv 3dv icpr miccai", "robotics": "icra iros rss corl hri",
              "natural-language-processing": "acl emnlp naacl eacl aacl coling conll ijcnlp lrec colm arr"}
    assert all(crawl.CONF_TAGS[key] == field for field, keys in fields.items() for key in keys.split())
    listed = """- title: ICCV
  description: International Conference on Computer Vision
  sub: AI
  rank: {ccf: A}
  confs:
    - year: 2027
      id: iccv27
      link: https://iccv.thecvf.com/
      timeline: [{deadline: '2027-03-01 23:59:59'}]
      timezone: AoE
      date: October 5-7, 2027
      place: Hong Kong
"""
    (iccv,) = crawl.ccf_events(listed.encode())
    assert iccv["tags"] == ["computer-vision"]


def test_conferences_json_holds_only_what_was_checked():
    text = (crawl.ROOT / "conferences.json").read_text(encoding="utf-8")
    data, hand = json.loads(text), crawl.hand_events(json.loads(text))
    assert len(hand["events"]) == len(data["events"]) >= 15  # none is dropped for want of a page or a day
    assert chr(0x2013) not in text and chr(0x2014) not in text  # no long dashes in what the page shows
    for raw, e in zip(data["events"], hand["events"]):
        # ICDM 2026's own site answers on http only
        assert e["official"].startswith(("https://", "http://icdm2026.")) and "2026-12-01" <= e["checked"] <= "2099", e["title"]
        assert len(e["deadlines"] or []) == len(raw.get("deadlines") or []), e["title"]  # every date and zone reads
        # `start` and `end` are the first and last day of the dates as written
        assert not e["date_text"] or crawl.date_span(e["date_text"], e["year"]) == (e["start"], e["end"]), e["title"]
    by = {(e["title"], e["year"]): e for e in hand["events"]}
    labels = lambda key, kind: [d["label"] for d in by[key]["deadlines"] if d["type"] == kind]
    day = lambda key, label: next(time.strftime("%Y-%m-%d", time.gmtime(d["at"] - 12 * HOUR)) for d in by[key]["deadlines"] if d["label"] == label)
    assert labels(("SaTML", 2027), "notification") == ["Early reject notification", "Decision notification", "Revision notification"]
    assert day(("SaTML", 2027), "Decision notification") == "2026-12-16"  # a day anywhere on Earth ends at noon UTC the day after
    assert labels(("RSS", 2027), "abstract") == ["Extended abstract submission deadline"] and labels(("RSS", 2027), "paper") == ["Final paper submission deadline"]
    assert day(("WWW", 2027), "Result release") == "2026-12-15"
    assert labels(("AAMAS", 2027), "paper") == ["Main track: paper submission"] and day(("AAMAS", 2027), "AAAI fast track: submission deadline") == "2026-12-11"
    assert (by["NeurIPS", 2026]["start"], by["NeurIPS", 2026]["end"]) == ("2026-12-06", "2026-12-13")
    assert by["ICCV", 2027]["tags"] == ["computer-vision"] and by["COLING", 2027]["tags"] == ["natural-language-processing"]
    assert ("ARR", 2026) in by and ("FAccT", 2027) in by and by["ICLR", 2027]["place"].startswith("San Francisco")
    assert {"ECCV", "EMNLP", "CoRL", "AIES", "IASEAI", "ARR", "ICCV", "FAccT"} <= {c["title"] for c in hand["series"]}
    assert all(c["tags"] and c["link"].startswith("https://") for c in hand["series"])


# ---------- a whole run with papers in it ----------

def test_a_run_with_papers_keeps_to_the_contract(web, tmp_path, monkeypatch, capsys):
    base = web.base
    facts = {"2611.30001": ("A robot paper", "cs.RO", ["cs.CV"], "2026-11-21T18:00:00Z", ["A One", "B Two", "C Three", "D Four"]),
             "2611.30002": ("An optimisation paper", "math.OC", ["cs.LG"], "2026-11-22T18:00:00Z", ["A One"]),
             "2611.30003": ("A paper from the feed", "cs.AI", [], "2026-11-23T18:00:00Z", ["E Five"]),
             "2611.30005": ("A vision paper nobody voted for", "cs.CV", [], "2026-11-24T18:00:00Z", ["F Six"]),
             "2611.30006": ("Another paper", "cs.CL", [], "2026-11-24T19:00:00Z", ["G Seven"])}
    reply = lambda ids: arxiv_reply(*((i, *facts[i]) for i in ids if i in facts))

    def arxiv(h):  # the week's list, or the papers asked for by id
        ids = re.search(r"id_list=([\d.,]+)", h.path)
        return 200, {}, reply(ids.group(1).split(",") if ids else ["2611.30005", "2611.30003"])
    hf = lambda pid, title, votes: {"title": title, "summary": "s", "publishedAt": "2026-11-22T10:00:00Z", "paper": {
        "id": pid, "upvotes": votes, "submittedOnDailyAt": "2026-11-25T00:00:00.000Z", "authors": [{"name": "As Listed"}],
        "organization": {"fullname": "NVIDIA"}}}
    (tmp_path / "hf.json").write_text(json.dumps([hf("2611.30001", "A robot paper", 12)]))
    (tmp_path / "ax.json").write_text(json.dumps({"papers": [
        {"universal_paper_id": "2611.30001", "title": "A robot paper", "publication_date": "2026-11-22T00:00:00Z",
         "metrics": {"public_total_votes": 40}, "organization_info": [{"name": "Hub Lab"}], "topics": ["cs.RO"]},
        {"universal_paper_id": "2611.hosted-alone", "title": "Hosted on alphaXiv alone", "metrics": {"public_total_votes": 3}},
        {"universal_paper_id": "2611.30002", "title": "An optimisation paper", "metrics": {"public_total_votes": 9}}]}))
    web.routes.update({
        "/robots.txt": (404, {}, ""), "/api/query": arxiv,
        "/hf/2611.30001": (200, {}, json.dumps({"upvotes": 7})),
        "/arxiv.xml": (200, {}, rss(("A paper from the feed", "https://arxiv.org/abs/2611.30003", "arXiv:2611.30003v1 Announce Type: new Abstract: We do things."))),
        "/blog/": (200, {}, '<a href="/blog/agents"><h3>AI agents learn to file taxes</h3><time>Nov 24, 2026</time></a>'
                            '<a href="/blog/potato"><h3>Potato harvest breaks records</h3><time>Nov 25, 2026</time></a>'
                            '<a href="/blog/chemistry"><h3>A language model for chemistry</h3><time>Nov 23, 2026</time></a>'),
        "/hub.xml": (200, {}, rss(("Hub ships a trainer for SWE-bench Verified runs", "https://hub.example/blog/trainer", ""),
                                  ("Robots that dodge obstacles on device", "https://hub.example/blog/nvidia/microduck", ""),
                                  ("A community post by somebody else", "https://hub.example/blog/somebody/post", ""))),
        "/a.xml": (200, {}, rss(("A long-context model for versatile RNA design", "https://journal.example/rna", "It designs RNA."))),
        "/b.xml": (200, {}, rss(("A long-context model for versatile RNA design", "https://journal.example/rna", ""))),
        "/wire.xml": (200, {}, rss(("Pacing AI via compute reallocation across labs", "https://wire.example/pacing", "The original."))),
        "/mirror.xml": (200, {}, rss(("Pacing AI via Compute Reallocation Across Labs", "https://mirror.example/pacing-copy", ""))),
    })
    sources = [{"name": "Wire", "category": "News", "url": base + "/wire.xml"},
               {"name": "Mirror", "category": "News", "url": base + "/mirror.xml"},
               {"name": "Journal MI", "category": "Research", "url": base + "/a.xml", "publisher": "Journal"},
               {"name": "Journal ML", "category": "News", "url": base + "/b.xml", "publisher": "Journal"},
               {"name": "Hub", "category": "Labs", "url": base + "/hub.xml", "org": "Hub Lab", "own": "/blog/[^/]+$", "orgs": {"/blog/nvidia/": "Nvidia"}},
               {"name": "Blog", "category": "Labs", "url": base + "/blog/", "type": "html", "match": "/blog/", "only_ai": True, "limit": 1},
               {"name": "alphaXiv", "category": "Research", "url": str(tmp_path / "ax.json"), "type": "alphaxiv", "kind": "paper", "limit": 40},
               {"name": "HF", "category": "Research", "url": str(tmp_path / "hf.json"), "type": "hf_papers", "kind": "paper"},
               {"name": "arXiv cs.AI", "category": "Research", "url": base + "/arxiv.xml", "kind": "paper"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json"),
                       ("PAPERS", "site/papers.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    crawl.ENTITIES.write_text(json.dumps([{"name": "Nvidia", "type": "company", "aliases": ["NVIDIA"]},
                                          {"name": "Hub Lab", "type": "lab", "aliases": ["Hub Lab"]},
                                          {"name": "SWE-bench", "type": "benchmark", "nocase": True, "aliases": ["SWE-bench*"]}]))
    for name, value in (("PAPERS_DAYS", 7), ("ARXIV_REQUESTS", 12), ("ARXIV_API", base + "/api/query"), ("HF_PAPER", base + "/hf/"),
                        ("ALPHAXIV_PAPER", base + "/ax/"), ("VOTE_READS", {"hf_papers": 5, "alphaxiv": 5})):
        monkeypatch.setattr(crawl, name, value)
    monkeypatch.setattr(crawl, "paper_map", lambda old: {"other": [], "labels": [], "papers": [
        {"id": 1, "arxiv": "2611.30005", "title": "A vision paper nobody voted for", "field": "Vision", "authors": "F Six", "date": 1, "x": 10, "y": -20}]})
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    crawl.main()
    data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    items, status = {(i["source"], i["title"]): i for i in data["items"]}, {s["name"]: s for s in data["sources"]}
    assert data["generated"] == NOW and data["runs"] == [NOW]
    # C1: the date is arXiv's submission time, `listed` when the paper made the list, the votes say when they were read
    robot = items["HF", "A robot paper"]
    assert (robot["date"], robot["listed"]) == (utc(2026, 11, 21, 18, 0, 0), utc(2026, 11, 25, 0, 0, 0))
    assert (robot["authors"], robot["field"], robot["cats"]) == ("A One, B Two, C Three and 1 other", "Robotics", ["cs.RO", "cs.CV"])
    assert (robot["score"], robot["score_at"], robot["arxiv"]) == (12, NOW, "2611.30001")
    # the organisation of whoever shared it on Hugging Face is kept apart; the affiliation comes from alphaXiv's list of the paper's own
    assert robot["shared_by"] == "NVIDIA" and robot["affil"] == ["Hub Lab"] and "org" not in robot and "by" not in robot
    hot = items["alphaXiv", "A robot paper"]
    assert (hot["date"], hot["listed"], hot["score"], hot["score_at"], hot["field"]) == (robot["date"], NOW, 40, NOW, "Robotics")
    alone = items["alphaXiv", "Hosted on alphaXiv alone"]
    assert "arxiv" not in alone and "field" not in alone and alone["listed"] == NOW
    assert ("alphaXiv", "An optimisation paper") not in items  # its primary category is not an AI one
    own = items["arXiv cs.AI", "A paper from the feed"]
    assert (own["arxiv"], own["field"], own["date"], own["listed"], own["summary"]) == (
        "2611.30003", "AI and agents", utc(2026, 11, 23, 18, 0, 0), NOW - HOUR, "We do things.")
    assert all(re.fullmatch(r"\d{4}\.\d{5}", i["arxiv"]) for i in data["items"] if "arxiv" in i)
    # C2: papers.json has the week's list from arXiv, newest first, with a place on the map where Paperscape has one
    week = json.loads(crawl.PAPERS.read_text())
    assert {k: v for k, v in week.items() if k != "papers"} == {"fetched": NOW, "days": 7, "complete": True,
                                                                 "source": {"name": "arXiv", "url": "https://arxiv.org/"}}
    assert week["papers"] == [
        {"arxiv": "2611.30005", "title": "A vision paper nobody voted for", "authors": "F Six", "field": "Vision", "cats": ["cs.CV"],
         "date": utc(2026, 11, 24, 18, 0, 0), "summary": "Abstract of A vision paper nobody voted for.", "x": 10, "y": -20},
        {"arxiv": "2611.30003", "title": "A paper from the feed", "authors": "E Five", "field": "AI and agents", "cats": ["cs.AI"],
         "date": utc(2026, 11, 23, 18, 0, 0), "summary": "Abstract of A paper from the feed."}]
    assert data["papermap"]["papers"][0]["arxiv"] == "2611.30005"  # the map stays as it was
    # one request for the list and one for the voted papers it does not have
    asked = [h for path, h in web.hits if path == "/api/query"]
    assert len(asked) == 2 and state["arxiv"]["2611.30002"]["cats"] == ["math.OC", "cs.LG"]
    # C4: each source states its filters and how many posts its last read found; an item is credited only to who wrote it
    assert {k: status["Blog"].get(k) for k in ("only_ai", "limit", "found", "count")} == {"only_ai": True, "limit": 1, "found": 1, "count": 1}
    assert ("Blog", "AI agents learn to file taxes") in items and status["alphaXiv"]["limit"] == 40 and "only_ai" not in status["HF"]
    assert status["Hub"]["org"] == "Hub Lab" and status["Hub"]["found"] == 3
    assert [items["Hub", t].get("org") for t in ("Hub ships a trainer for SWE-bench Verified runs", "Robots that dodge obstacles on device",
                                                 "A community post by somebody else")] == ["Hub Lab", "Nvidia", None]
    # C6: a benchmark is an entity, two feeds of one publisher are one source, a cross-post is one article
    assert items["Hub", "Hub ships a trainer for SWE-bench Verified runs"]["ents"] == ["SWE-bench"]
    assert {"name": "SWE-bench", "type": "benchmark", "aliases": []} in data["entities"]
    assert items["Journal MI", "A long-context model for versatile RNA design"]["also"] == ["Journal ML"]
    pacing = items["Wire", "Pacing AI via compute reallocation across labs"]
    assert pacing["also"] == ["Mirror"] and ("Mirror", "Pacing AI via Compute Reallocation Across Labs") not in items
    assert data["stories"] == [{"ids": [pacing["id"]], "sources": 2, "date": pacing["date"]}]  # the journal's article is no story
    # the archive files the paper under the day it was listed
    archived = lambda d: {i["title"] for i in json.loads((tmp_path / "site" / "archive" / f"2026-11-{d}.json").read_text())["items"]}
    assert "A robot paper" in archived(25) and "A robot paper" in archived(26) and not (tmp_path / "site" / "archive" / "2026-11-21.json").exists()

    # Three hours on, the paper has left Hugging Face's live list: its votes are read from its own page. The list of
    # the week is not asked for again, only the new paper's facts.
    (tmp_path / "hf.json").write_text(json.dumps([hf("2611.30006", "Another paper", 2)]))
    CLOCK["now"], first = NOW + 3 * HOUR, len(web.hits)
    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    items = {(i["source"], i["title"]): i for i in data["items"]}
    robot = items["HF", "A robot paper"]
    assert (robot["score"], robot["score_at"], robot["listed"]) == (7, NOW + 3 * HOUR, utc(2026, 11, 25, 0, 0, 0))
    assert items["alphaXiv", "A robot paper"]["listed"] == NOW and items["alphaXiv", "A robot paper"]["score_at"] == NOW + 3 * HOUR
    assert items["HF", "Another paper"]["field"] == "Language" and data["runs"] == [NOW, NOW + 3 * HOUR]
    paths = [path for path, _ in web.hits[first:]]
    assert paths.count("/api/query") == 1 and paths.count("/hf/2611.30001") == 1 and "/ax/2611.30001" not in paths
    assert json.loads(crawl.PAPERS.read_text())["fetched"] == NOW
    index = {d["day"]: d for d in json.loads((tmp_path / "site" / "archive" / "index.json").read_text())["days"]}
    assert not any("gap_hours" in d for d in index.values())

    # C3: twenty hours with no run. The days that stop touches are marked, and the vote that cannot be read keeps its age.
    web.routes["/hf/2611.30001"] = (503, {}, "")
    CLOCK["now"] = NOW + 23 * HOUR
    crawl.main()
    data = json.loads(crawl.OUT.read_text())
    assert data["runs"] == [NOW, NOW + 3 * HOUR, NOW + 23 * HOUR]
    robot = {(i["source"], i["title"]): i for i in data["items"]}["HF", "A robot paper"]
    assert (robot["score"], robot["score_at"]) == (7, NOW + 3 * HOUR) and "votes from HF stopped" in capsys.readouterr().err
    index = {d["day"]: d for d in json.loads((tmp_path / "site" / "archive" / "index.json").read_text())["days"]}
    assert {d: (index[d].get("partial"), index[d].get("gap_hours")) for d in ("2026-11-25", "2026-11-26")} == {
        "2026-11-25": (True, None), "2026-11-26": (True, 20)}  # the 25th began before the history did
    assert json.loads((tmp_path / "site" / "archive" / "2026-11-26.json").read_text())["gap_hours"] == 20


def test_a_month_is_a_date_and_a_post_looked_up_again_keeps_what_it_had(web, tmp_path, monkeypatch):
    first = lambda month: calendar.timegm((2026, month, 1, 12, 0, 0))
    # an article page that gives only its month, alone in an element after the headline
    page = '<h1>Training a reward seeker</h1><div style="float: right;">August 2026</div><p>In March 2025 we said so.</p>'
    assert crawl.page_facts(page, NOW) == (first(8), "", "month")
    assert crawl.page_facts("<h1>T</h1><div>November 2026</div>", NOW)[0] is None  # the month we are in: the first would be days off
    assert crawl.page_facts("<h1>T</h1><p>In August 2026 we said so.</p>", NOW)[0] is None and crawl.month_date("<div>Maybe 2026</div>", NOW) is None

    # A run once dated posts whose pages it could not read as new on the day it asked. They are asked again: one page
    # gives its month and the post leaves the window and the day it was archived under, the other still gives
    # nothing and goes back to being old. A post first seen on an earlier run keeps that time.
    base, asked = web.base, NOW - 2 * HOUR
    web.routes.update({
        "/robots.txt": (404, {}, ""),
        "/blog/": (200, {}, '<a href="/blog/august"><h3>A post from August with a month only</h3></a>'
                            '<a href="/blog/nothing"><h3>A post whose page gives no date</h3></a>'
                            '<a href="/blog/earlier"><h3>A post first seen two days ago</h3></a>'),
        "/blog/august": (200, {}, page), "/blog/nothing": (200, {}, "<h1>T</h1>"), "/blog/earlier": (200, {}, "<h1>T</h1>")})
    sources = [{"name": "Blog", "category": "Labs", "url": base + "/blog/", "type": "html", "match": "/blog/"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site" / "archive").mkdir(parents=True)
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    monkeypatch.setattr(crawl, "PAPER_MAP_DAYS", 0)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    held = [{**item("Blog", title, url=f"{base}/blog/{slug}", dated="seen"), "date": at, "seen": at}
            for title, slug, at in (("A post from August with a month only", "august", asked), ("A post whose page gives no date", "nothing", asked),
                                    ("A post first seen two days ago", "earlier", NOW - 48 * HOUR))]
    crawl.save(crawl.OUT, {"generated": asked, "since": NOW - 100 * HOUR, "runs": [NOW - 48 * HOUR, asked], "items": held})
    crawl.save(crawl.STATE, {"run": asked, "dates": 3, "http": {}, "feeds": {}, "health": {},
                             "posts": {i["url"]: {"date": i["date"], "dated": "seen"} for i in held}})
    crawl.save(tmp_path / "site" / "archive" / "2026-11-26.json", {"day": "2026-11-26", "items": held[:2], "stories": [], "briefing": None})
    crawl.main()
    data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    assert [(i["title"], i["date"], i["dated"]) for i in data["items"]] == [("A post first seen two days ago", NOW - 48 * HOUR, "seen")]
    assert state["posts"] == {base + "/blog/august": {"date": first(8), "dated": "month"}, base + "/blog/nothing": {"date": 0, "dated": "seen"},
                              base + "/blog/earlier": {"date": NOW - 48 * HOUR, "dated": "seen"}}
    assert state["dates"] == 5 and state["was"] == {}
    assert json.loads((tmp_path / "site" / "archive" / "2026-11-26.json").read_text())["items"] == []


def test_an_article_grown_old_stays_in_the_archive(tmp_path):
    # only an article re-dated to before the window leaves its day; `gone` names those, by link
    old, wrong = on(25, 9, "Wire", "Archived on its day"), on(25, 10, "Blog", "Dated by mistake", url="https://blog.example/x/")
    crawl.save(tmp_path / "2026-11-25.json", {"day": "2026-11-25", "items": [old, wrong], "stories": [], "briefing": None})
    crawl.archive(tmp_path, [], [], None, None, NOW, 0, {"2026-11-25"}, None, {crawl.url_key("https://blog.example/x")})
    assert [i["title"] for i in day_file(tmp_path, "2026-11-25")["items"]] == ["Archived on its day"]


def test_an_undated_post_is_new_only_at_the_top_of_a_page(web):
    # A page lists its newest post first. A post far down it that was never looked up (a run asks 20 pages at most) and
    # whose own page gives no date is no newer than the dated post above it.
    web.routes.update({
        "/robots.txt": (404, {}, ""),
        "/blog/": (200, {}, '<a href="/blog/top"><h3>A new post at the top of the page</h3></a>'
                            '<a href="/blog/dated"><h3>A dated post from last week here</h3><time>Nov 20, 2026</time></a>'
                            '<a href="/blog/backlog"><h3>An old post never looked up before</h3></a>'
                            '<a href="/blog/known"><h3>A post an earlier run remembered</h3></a>'
                            '<a href="/blog/older"><h3>Another old post never looked up</h3></a>'),
        "/blog/top": (200, {}, "<h1>T</h1>"), "/blog/backlog": (200, {}, "<h1>T</h1>"), "/blog/older": (200, {}, "<h1>T</h1>")})
    src = {"name": "Blog", "category": "Labs", "url": web.base + "/blog/", "type": "html", "match": "/blog/"}
    tenth = calendar.timegm((2026, 11, 10, 9, 0, 0))
    state = {"posts": {web.base + "/blog/known": {"date": tenth}}, "http": {}, "feeds": {}, "health": {}}
    _, items, err, memory, _ = crawl.crawl(src, state, NOW)
    twentieth = calendar.timegm((2026, 11, 20, 12, 0, 0))
    assert err is None and {i["title"]: (i["date"], i.get("dated")) for i in items} == {
        "A new post at the top of the page": (NOW, "seen"), "A dated post from last week here": (twentieth, "day"),
        "An old post never looked up before": (twentieth, "seen"), "A post an earlier run remembered": (tenth, None),
        "Another old post never looked up": (tenth, "seen")}
    assert memory[web.base + "/blog/backlog"] == {"date": twentieth, "dated": "seen"}


# ---------- round 2 of the trial fixes ----------

def test_a_labs_new_models_on_hugging_face_are_releases():
    # P33: no Chinese lab was read directly, and nothing marked a release
    body = json.dumps([{"id": "Qwen/Qwen-Image-2.1", "createdAt": "2026-11-25T03:47:26.000Z", "pipeline_tag": "text-to-image"},
                       {"id": "Qwen/Qwen-Image-2.1-GGUF", "createdAt": "2026-11-25T04:00:00.000Z"},
                       {"id": "Qwen/hidden", "createdAt": "2026-11-25T04:00:00.000Z", "private": True},
                       {"id": "Qwen/undated"}, {"id": "not a name", "createdAt": "2026-11-25T04:00:00.000Z"}, {"id": 7}])
    posts = list(crawl.from_hf_models({}, body))
    assert [p["url"] for p in posts] == ["https://huggingface.co/Qwen/Qwen-Image-2.1", "https://huggingface.co/Qwen/Qwen-Image-2.1-GGUF"]
    assert posts[0] == {"title": "New model on Hugging Face: Qwen/Qwen-Image-2.1", "url": "https://huggingface.co/Qwen/Qwen-Image-2.1",
                        "summary": "A new model repository, listed as text to image.", "date": utc(2026, 11, 25, 3, 47, 26)}
    # the real entries: one per lab, read through the organisation's name, without repackaged copies
    sources = json.loads((crawl.ROOT / "feeds.json").read_text())
    labs = [s for s in sources if s.get("type") == "hf_models"]
    assert {s["org"] for s in labs} == {"Alibaba", "DeepSeek", "Moonshot AI", "Zhipu AI"}
    assert all(re.search(s["skip"], "https://huggingface.co/zai-org/GLM-5.3-BF16") for s in labs)
    assert not any(re.search(s["skip"], "https://huggingface.co/zai-org/GLM-5.3-Flash") for s in labs)


def test_a_release_is_a_labs_own_post_that_says_so():
    lab = lambda title, **more: item("Lab", title, category="Labs", **more)
    items = [lab("Introducing Heron 2, our fastest model"), lab("Heron 2 is now available in the API"), lab("How we evaluate agents"),
             lab("New model on Hugging Face: Lab/Heron-2"), lab("Releasing the Heron weights", kind="post"),
             item("Wire", "Lab launches Heron 2"), item("Tank", "Announcing our new report", category="Safety & policy"),
             lab("Introducing a guest post by somebody else", url="https://lab.example/blog/guest/post")]
    rules = crawl.org_rules([{"name": "Lab", "org": "Lab", "own": "/[0-9a-f]+$"}, {"name": "Tank", "org": "Tank"}], {"Lab", "Tank"})
    out = crawl.tag([{**i, "release": True} for i in items], [], rules)  # the mark is worked out again on every run
    assert [i.get("release") for i in out] == [True, True, None, True, None, None, None, None]


def test_only_keeps_the_posts_about_one_subject(web):
    # the Alibaba Cloud blog is read for Qwen, not for its cloud product posts
    web.routes["/robots.txt"] = (404, {}, "")
    web.routes["/blog"] = (200, {}, '<a href="/blog/a_1"><h3>RocketMQ for AI: an agent messaging architecture</h3><time>Nov 25, 2026</time></a>'
                                    '<a href="/blog/b_2"><h3>Qwen3.6 now reasons over video</h3><time>Nov 24, 2026</time></a>')
    src = {"name": "Cloud", "category": "Labs", "url": web.base + "/blog", "type": "html", "match": "/blog/", "only": r"\b(?:Qwen|Tongyi)"}
    _, got, err, _, _ = crawl.crawl(src, {"posts": {}, "http": {}, "feeds": {}}, NOW)
    assert err is None and [i["title"] for i in got] == ["Qwen3.6 now reasons over video"]
    real = next(s for s in json.loads((crawl.ROOT / "feeds.json").read_text()) if s["name"] == "Alibaba Cloud Blog")
    assert re.search(real["only"], "Qwen3.6 now reasons over video") and re.search(real["only"], "Wan 3 makes longer clips")
    assert not re.search(real["only"], "Introducing Alibaba Cloud Linux 4") and real["only_note"]


def test_a_report_put_up_in_pieces_is_one_item():
    # P51: IAPS published a report's five sections and then its overview within seven minutes, as six posts
    post = lambda source, title, minutes: item(source, title, hours_ago=48 - minutes / 60)
    names = ["Monitor and manage the risks", "Build resilience", "Preserve leadership", "Secure deployment", "Ensure oversight"]
    parts = [post("IAPS", t, n) for n, t in enumerate(names)]
    lead, later = post("IAPS", "A call for urgent action to secure the frontier", 7), post("IAPS", "Scaling securely", 24 * 60)
    wire = [post("Wire", f"Wire story {n}", n) for n in range(4)]  # a news wire is not asked to do this
    items = [later, lead, *parts, *wire, post("IAPS", "Two posts close together", 3000), post("IAPS", "are not a report", 3001)]
    out, left = crawl.bursts(items, {"IAPS": 15})
    assert left == parts and [i["title"] for i in out if i["source"] == "IAPS"] == [later["title"], lead["title"], "Two posts close together", "are not a report"]
    kept = next(i for i in out if i["id"] == lead["id"])
    assert kept["parts"] == [{"title": p["title"], "url": p["url"]} for p in parts] and "parts" not in out[0]
    assert [i for i in out if i["source"] == "Wire"] == wire
    # later the feed lists only the overview and one section: the section is still one, and the overview keeps its parts
    had = {crawl.url_key(lead["url"]): kept["parts"]}
    out, left = crawl.bursts([lead, parts[4], later], {"IAPS": 15}, had)
    assert left == [parts[4]] and [i.get("parts") for i in out] == [kept["parts"], None]
    assert crawl.bursts(items, {}) == (items, [])
    real = next(s for s in json.loads((crawl.ROOT / "feeds.json").read_text()) if s["name"] == "IAPS")
    assert real["burst"] == 15


def test_one_alphaxiv_paper_page_gives_its_facts(monkeypatch):
    # a paper hosted on alphaXiv alone, kept from before fields were read, is on no list that would give its facts
    assert crawl.js_date("Thu Nov 26 2026 00:00:00 GMT+0000 (Coordinated Universal Time)") == utc(2026, 11, 26, 0, 0, 0)
    assert crawl.js_date("Mon Nov 23 2026 09:04:36 GMT+0100 (Central European Standard Time)") == utc(2026, 11, 23, 8, 4, 36)
    assert crawl.js_date("2026-11-26") is None and crawl.js_date(None) is None and crawl.js_date("Thu Foo 26 2026 00:00:00 GMT+0000") is None
    page = {"paper": {"paper_version": {"publication_date": "Thu Nov 26 2026 00:00:00 GMT+0000 (Coordinated Universal Time)"},
                      "paper_group": {"topics": ["agents", "Computer Science", "cs.CY", "cs.AI"], "metrics": {"public_total_votes": 45}},
                      "authors_v2": [{"full_name": "A One"}, {"full_name": "B Two"}]}}
    asked = []
    monkeypatch.setattr(crawl, "load", lambda url, *more: asked.append(url) or json.dumps(page).encode())
    monkeypatch.setattr(crawl.time, "sleep", lambda s: None)
    monkeypatch.setattr(crawl, "VOTE_READS", {"alphaxiv": 2})
    seen = NOW - 3 * HOUR
    paper = lambda pid, **more: item("alphaXiv", pid, kind="paper", score=40, url=f"https://www.alphaxiv.org/abs/{pid}",
                                     **{"score_at": NOW - HOUR, **more})
    items = [paper("2611.30001", arxiv="2611.30001", field="Vision", listed=seen, score_at=NOW - 90 * HOUR),
             paper("2611.30002", arxiv="2611.30002", field="Vision", listed=seen, score_at=NOW - 80 * HOUR),
             {**paper("2611.paper-machine", listed=seen), "date": seen}]
    out, _ = crawl.refresh_votes(items, {"alphaXiv": "alphaxiv"}, NOW)
    # the paper without a field goes first, whatever the age of its count
    assert asked == [crawl.ALPHAXIV_PAPER + "2611.paper-machine", crawl.ALPHAXIV_PAPER + "2611.30001"]
    hosted = out[2]
    assert (hosted["date"], hosted["listed"]) == (utc(2026, 11, 26, 0, 0, 0), seen)  # published before it was listed
    assert (hosted["authors"], hosted["cats"], hosted["field"], hosted["score"]) == ("A One, B Two", ["cs.CY", "cs.AI"], "AI and agents", 45)
    # a paper arXiv knows keeps what arXiv says about it
    assert out[0] == {**items[0], "score": 45, "score_at": NOW} and out[1] == items[1]


def test_a_run_repairs_listed_groups_a_report_and_says_how_fresh_a_source_is(web, tmp_path, monkeypatch):
    base, day = web.base, 24 * HOUR
    since, first = NOW - 12 * HOUR, NOW - 10 * HOUR  # the history began 12 hours ago and its first run was 10 hours ago
    published = NOW - 2 * day
    ax = lambda pid, title: {"universal_paper_id": pid, "title": title, "publication_date": "2026-11-24T12:00:00Z",
                             "metrics": {"public_total_votes": 9}, "topics": ["cs.AI"]}
    (tmp_path / "ax.json").write_text(json.dumps({"papers": [ax("2611.hosted-early", "Collected before stamps were kept")]}))
    stamp = lambda minutes: formatdate(NOW - 30 * HOUR + minutes * 60, usegmt=True)
    report = "".join(f"<item><title>{t}</title><link>https://tank.example/research/{n}</link><pubDate>{stamp(n)}</pubDate></item>"
                     for n, t in enumerate(["Section one of the report", "Section two of the report", "The report: a call for action"]))
    web.routes.update({
        "/robots.txt": (404, {}, ""),
        "/tank.xml": (200, {}, f'<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>{report}</channel></rss>'),
        "/news": (200, {}, '<a href="/news/old"><h3>A model the lab shipped in September</h3><time>Sep 10, 2026</time></a>'),
        "/cloud": (200, {}, '<a href="/cloud/mq"><h3>A message queue for AI agents at scale</h3><time>Nov 25, 2026</time></a>'),
    })
    sources = [{"name": "Tank", "category": "Safety & policy", "url": base + "/tank.xml", "burst": 15},
               {"name": "Quiet lab", "category": "Labs", "url": base + "/news", "type": "html", "match": "/news/"},
               {"name": "Cloud", "category": "Labs", "url": base + "/cloud", "type": "html", "match": "/cloud/",
                "only": "Qwen", "only_note": "posts that name Qwen"},
               {"name": "alphaXiv", "category": "Research", "url": str(tmp_path / "ax.json"), "type": "alphaxiv", "kind": "paper"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json"),
                       ("PAPERS", "site/papers.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    for name, value in (("PAPERS_DAYS", 0), ("VOTE_READS", {})):
        monkeypatch.setattr(crawl, name, value)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    # What the last run left: a paper whose first-collected stamp is its publication time (from before stamps were
    # kept) and `listed` clamped to it, the report's sections as items of their own, and a cloud post the source's
    # filter no longer wants. All three are in the archive.
    paper = {**item("alphaXiv", "Collected before stamps were kept", url="https://www.alphaxiv.org/abs/2611.hosted-early", kind="paper",
                    score=5, score_at=first, field="AI and agents", cats=["cs.AI"], category="Research"),
             "date": published, "seen": published, "listed": published}
    section = {**item("Tank", "Section one of the report", url="https://tank.example/research/0", category="Safety & policy"),
               "date": NOW - 30 * HOUR, "seen": first}
    cloud = {**item("Cloud", "A message queue for AI agents at scale", url=base + "/cloud/mq", category="Labs", dated="day"),
             "date": utc(2026, 11, 25, 12, 0, 0), "seen": first}
    old = [paper, section, cloud]
    crawl.OUT.write_text(json.dumps({"generated": first, "since": since, "runs": [first], "items": old}))
    crawl.archive(tmp_path / "site" / "archive", old, [], None, 0, first, since)
    assert "Section one" in (tmp_path / "site" / "archive" / "2026-11-25.json").read_text()

    crawl.main()
    data, state = json.loads(crawl.OUT.read_text()), json.loads(crawl.STATE.read_text())
    items, status = {i["title"]: i for i in data["items"]}, {s["name"]: s for s in data["sources"]}
    # no paper is on a trending list the second it is published: it was first seen on the history's first run
    got = items["Collected before stamps were kept"]
    assert (got["date"], got["listed"], got["seen"]) == (published, first, published)
    assert state["posts"][got["url"]]["date"] == first
    # the report is one item that names its sections, and the sections have left the archive
    assert [t for t in items if "report" in t] == ["The report: a call for action"]
    assert [part["title"] for part in items["The report: a call for action"]["parts"]] == ["Section one of the report", "Section two of the report"]
    days = {path.stem: [i["title"] for i in json.loads(path.read_text())["items"]] for path in (tmp_path / "site" / "archive").glob("2026-*.json")}
    assert not any("Section one of the report" in titles for titles in days.values()) and "The report: a call for action" in days["2026-11-25"]
    # a post the subject filter no longer wants goes, from the archive too, and the source says what it is read for
    assert "A message queue for AI agents at scale" not in items and not any("A message queue for AI agents at scale" in titles for titles in days.values())
    assert status["Cloud"]["only"] == "posts that name Qwen" and status["Cloud"]["count"] == 0
    # a source with nothing in the window says how old its newest post is: quiet, not unread
    assert (status["Quiet lab"]["count"], status["Quiet lab"]["found"], status["Quiet lab"]["latest"]) == (0, 1, utc(2026, 9, 10, 12, 0, 0))
    assert status["Quiet lab"]["newest"] is None and "latest" not in status["Cloud"]

    # A source last read before `latest` was kept is read in full once, though its server would say "unchanged".
    web.routes["/news"] = lambda h: (304, {}, "") if h.headers.get("If-None-Match") else (
        200, {"ETag": '"v1"'}, '<a href="/news/old"><h3>A model the lab shipped in September</h3><time>Sep 10, 2026</time></a>')
    state["http"][base + "/news"] = {"etag": '"v1"'}
    del state["health"]["Quiet lab"]["latest"], state["health"]["Quiet lab"]["found"]  # as a run from before either was kept left it
    crawl.STATE.write_text(json.dumps(state))
    crawl.main()  # and again: nothing flips back
    data = json.loads(crawl.OUT.read_text())
    assert next(s for s in data["sources"] if s["name"] == "Quiet lab")["latest"] == utc(2026, 9, 10, 12, 0, 0)
    crawl.main()  # now the server's "unchanged" is taken, and what was learned stays
    assert next(s for s in json.loads(crawl.OUT.read_text())["sources"] if s["name"] == "Quiet lab")["latest"] == utc(2026, 9, 10, 12, 0, 0)
    assert [h[1].get("If-None-Match") for h in web.hits if h[0] == "/news"][-2:] == [None, '"v1"']
    again = {i["title"]: i for i in data["items"]}
    assert again["Collected before stamps were kept"]["listed"] == first
    assert [t for t in again if "report" in t or "queue" in t] == ["The report: a call for action"]
    assert len(again["The report: a call for action"]["parts"]) == 2


def test_a_rolling_review_is_not_a_meeting_and_official_dates_settle_the_lists():
    # P61 and the ARR entry: checked on the official sites on 2 December 2026
    hand = crawl.hand_events(json.loads((crawl.ROOT / "conferences.json").read_text(encoding="utf-8")))
    by = {(e["title"], e["year"]): e for e in hand["events"]}
    assert by["ARR", 2026]["kind"] == "review" and not by["ARR", 2026]["start"] and [e["title"] for e in hand["events"] if "kind" in e] == ["ARR"]
    spans = {("CIKM", 2026): ("2026-11-07", "2026-11-11"), ("ACM MM", 2026): ("2026-11-10", "2026-11-14"),
             ("ICDM", 2026): ("2026-11-12", "2026-11-15"), ("WSDM", 2027): ("2027-02-15", "2027-02-19"), ("HICSS", 2027): ("2027-01-05", "2027-01-08")}
    assert {key: (by[key]["start"], by[key]["end"]) for key in spans} == spans
    assert all(by[key]["deadlines"] is None for key in spans)  # the lists' deadlines stay
    event = lambda title, year, start, end, text, place, **more: {
        "key": crawl.conf_key(title), "title": title, "year": year, "full_name": "", "link": "https://c.example/", "start": start, "end": end,
        "date_text": text, "place": place, "tags": ["data-mining"], "rank": {}, "deadlines": [], **more}
    kept = {"ccf-deadlines": {"fetched": NOW, "events": [event("CIKM", 2026, "2026-11-09", "2026-11-11", "November 9-11, 2026", "Rome, Italy"),
                                                         event("HICSS", 2027, "2027-01-05", "2027-01-08", "January 5-8, 2027", "Big Island, Hawaii, USA")]},
            "ai-deadlines": {"fetched": NOW, "events": [event("CIKM", 2026, "2026-11-07", "2026-11-11", "November 7 - 11, 2026", "Rome, Italy", city="Rome"),
                                                        event("HICSS", 2027, "2027-01-05", "2027-01-08", "January 5-8, 2027", "Waikoloa, USA", city="Waikoloa")]}}
    bare = {e["title"]: e for e in crawl.conferences(kept, NOW)["events"]}
    assert [c["field"] for c in bare["CIKM"]["conflicts"]] == ["dates"] and [c["field"] for c in bare["HICSS"]["conflicts"]] == ["place"]
    out = {e["title"]: e for e in crawl.conferences(kept, NOW, hand)["events"]}
    assert (out["CIKM"]["start"], out["CIKM"]["date_text"], out["CIKM"]["conflicts"]) == ("2026-11-07", "November 7-11, 2026", [])
    assert "main conference November 9 to 11" in out["CIKM"]["note"] and out["CIKM"]["from"][-1] == "hand-checked"
    assert out["HICSS"]["place"] == "Hilton Waikoloa Village, Big Island, Hawaii, USA" and out["HICSS"]["conflicts"] == []
    arr = out["ARR"]
    assert arr["kind"] == "review" and (arr["start"], arr["end"], arr["date_text"], arr["place"]) == (None, None, "", "") and arr["deadlines"]
    assert "kind" not in out["CIKM"]


def test_a_source_that_moved_to_another_host_does_not_list_its_posts_twice(web, tmp_path, monkeypatch):
    # Goodfire moved from goodfire.ai to goodfire.com: correcting the address must not double the posts already held
    base = web.base
    web.routes.update({"/robots.txt": (404, {}, ""),
                       "/research": (200, {}, '<a href="/research/neurons"><h3>Neurons as an interpretable basis</h3><time>Nov 24, 2026</time></a>')})
    sources = [{"name": "Lab", "category": "Labs", "url": base + "/research", "type": "html", "match": "/research/"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json"),
                       ("PAPERS", "site/papers.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    for name, value in (("PAPERS_DAYS", 0), ("VOTE_READS", {}), ("PAPER_MAP_DAYS", 0), ("CONF_EVERY_HOURS", 0)):
        monkeypatch.setattr(crawl, name, value)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    first = NOW - 20 * HOUR
    held = {**item("Lab", "Neurons as an interpretable basis", url="https://old-home.example/research/neurons", category="Labs", dated="day"),
            "date": utc(2026, 11, 24, 12, 0, 0), "seen": first}
    other = {**item("Lab", "A post the new site no longer lists", url="https://old-home.example/research/gone", category="Labs"), "seen": first}
    # the last run read the source at its old address: that is how the change of host is known
    was = [{"name": "Lab", "url": "https://old-home.example/research"}]
    crawl.OUT.write_text(json.dumps({"generated": first, "since": first, "runs": [first], "items": [held, other], "sources": was}))
    crawl.archive(tmp_path / "site" / "archive", [held, other], [], None, 0, first, first)
    crawl.main()
    items = json.loads(crawl.OUT.read_text())["items"]
    assert sorted((i["url"], i["seen"]) for i in items) == [(base + "/research/neurons", first), ("https://old-home.example/research/gone", first)]
    day = json.loads((tmp_path / "site" / "archive" / "2026-11-24.json").read_text())["items"]
    assert [i["url"] for i in day] == [base + "/research/neurons"]
    state = json.loads(crawl.STATE.read_text())
    assert list(state["moved"]) == ["Lab"] and state["hosts"] == {"Lab": crawl.url_key(base)}


def test_one_path_on_two_hosts_is_two_articles_when_the_source_did_not_move(web, tmp_path, monkeypatch):
    # a source that links out to several sites: /research/neurons on another host is another article
    base = web.base
    web.routes.update({"/robots.txt": (404, {}, ""),
                       "/research": (200, {}, '<a href="/research/neurons"><h3>Neurons as an interpretable basis</h3><time>Nov 24, 2026</time></a>')})
    sources = [{"name": "Lab", "category": "Labs", "url": base + "/research", "type": "html", "match": "/research/"}]
    (tmp_path / "feeds.json").write_text(json.dumps(sources))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json"),
                       ("PAPERS", "site/papers.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    for name, value in (("PAPERS_DAYS", 0), ("VOTE_READS", {}), ("PAPER_MAP_DAYS", 0), ("CONF_EVERY_HOURS", 0)):
        monkeypatch.setattr(crawl, name, value)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    first = NOW - 20 * HOUR
    held = {**item("Lab", "A different article with the same path", url="https://elsewhere.example/research/neurons", category="Labs"), "seen": first}
    same = [{"name": "Lab", "url": base + "/research"}]
    crawl.OUT.write_text(json.dumps({"generated": first, "since": first, "runs": [first], "items": [held], "sources": same}))
    crawl.main()
    items = json.loads(crawl.OUT.read_text())["items"]
    assert sorted(i["url"] for i in items) == sorted([base + "/research/neurons", "https://elsewhere.example/research/neurons"])
    assert json.loads(crawl.STATE.read_text())["moved"] == {}
    # a change of host is remembered for as long as the old posts can be held, and no longer
    state = {"hosts": {"Lab": "old.example"}, "moved": {"Other": NOW - 15 * 86400, "Third": NOW - 86400}}
    assert crawl.moved_hosts([{"name": "Lab", "url": "https://new.example/feed"}, {"name": "New", "url": "https://n.example/"}], state, {}, NOW) == {"Lab", "Third"}
    assert state["hosts"] == {"Lab": "new.example", "New": "n.example"} and state["moved"] == {"Lab": NOW, "Third": NOW - 86400}


# ---------- round 4 of the trial fixes ----------

def test_the_wider_of_two_date_ranges_is_shown_and_the_lists_still_differ():
    event = lambda start, end, text, **more: {
        "key": "ecir", "title": "ECIR", "year": 2027, "full_name": "", "link": "https://c.example/", "start": start, "end": end,
        "date_text": text, "place": "Southampton, UK", "tags": ["data-mining"], "rank": {}, "deadlines": [], **more}
    lists = lambda ours, theirs: {"ccf-deadlines": {"fetched": NOW, "events": [ours]}, "ai-deadlines": {"fetched": NOW, "events": [theirs]}}
    main, whole = event("2027-03-22", "2027-03-24", "March 22-24, 2027"), event("2027-03-21", "2027-03-25", "", city="Southampton")
    (e,) = crawl.conferences(lists(main, whole), NOW)["events"]
    # the second list holds the first's days and more: the whole meeting, as the official site announces it
    assert (e["start"], e["end"], e["date_text"]) == ("2027-03-21", "2027-03-25", "2027-03-21 to 2027-03-25")
    assert [c["field"] for c in e["conflicts"]] == ["dates"] and e["conflicts"][0]["values"]["ccf-deadlines"] == "March 22-24, 2027"
    # the first list is the wider: it stays, and a last day that differs is a conflict too
    (e,) = crawl.conferences(lists({**whole, "date_text": "March 21-25, 2027"}, {**main, "start": "2027-03-21", "city": "Southampton"}), NOW)["events"]
    assert (e["start"], e["end"], e["date_text"]) == ("2027-03-21", "2027-03-25", "March 21-25, 2027") and [c["field"] for c in e["conflicts"]] == ["dates"]
    # neither holds the other: the first list's dates, as for every other field
    (e,) = crawl.conferences(lists(main, event("2027-03-23", "2027-03-26", "March 23-26, 2027", city="Southampton")), NOW)["events"]
    assert (e["start"], e["end"]) == ("2027-03-22", "2027-03-24") and [c["field"] for c in e["conflicts"]] == ["dates"]
    # the same days in both: no conflict, and a hand-checked entry settles one
    assert crawl.conferences(lists(main, {**main, "city": "Southampton"}), NOW)["events"][0]["conflicts"] == []
    hand = crawl.hand_events({"events": [{"title": "ECIR", "year": 2027, "official": "https://ecir2027.co.uk/", "checked": "2026-12-02",
                                          "date_text": "March 21-25, 2027", "note": "Main conference March 22 to 24."}]})
    (e,) = crawl.conferences(lists(main, event("2027-03-23", "2027-03-26", "", city="Southampton")), NOW, hand)["events"]
    assert (e["start"], e["end"], e["date_text"], e["conflicts"]) == ("2027-03-21", "2027-03-25", "March 21-25, 2027", [])


CCF_COMMENTS = """
- title: ICRA
  description: IEEE International Conference on Robotics and Automation
  sub: AI
  rank: {ccf: B, core: A*, thcpl: A}
  confs:
  - year: 2027
    id: icra27
    link: https://2027.ieee-icra.org/
    timeline:
    - deadline: '2026-09-16 23:59:59'
      decision_deadline: '2027-02-01 03:59:59'
      comment: Extended submission deadline
    timezone: UTC-8
    date: May 24-28, 2027
    place: Seoul, Republic of Korea
- title: IJCAI
  description: International Joint Conference on Artificial Intelligence
  sub: AI
  rank: {ccf: A, core: A*, thcpl: A}
  confs:
  - year: 2027
    id: ijcai27
    link: https://2027.ijcai.org/
    timeline:
    - abstract_deadline: '2027-01-04 23:59:59'
      deadline: '2027-01-11 23:59:59'
      rebuttal_deadline: '2027-04-02 23:59:59'
      decision_deadline: '2027-04-21 23:59:59'
      comment: 'Separate satellite event: August 15-17, 2027, Hengqin, China'
    timezone: AoE
    date: August 7-13, 2027
    place: Kyoto, Japan
- title: WACV
  description: Winter Conference on Applications of Computer Vision
  sub: AI
  rank: {ccf: N, core: A, thcpl: N}
  confs:
  - year: 2027
    id: wacv27
    link: https://wacv.thecvf.com/
    timeline:
    - deadline: '2026-06-26 23:59:59'
      rebuttal_deadline: '2026-08-28 23:59:59'
      comment: First round
    - deadline: '2026-08-28 23:59:59'
      decision_deadline: '2026-10-14 23:59:59'
      comment: Second round
    timezone: AoE
    date: Jan 6 - 8, 2027
    place: Disney Springs, Buena Vista, FL, USA
- title: HICSS
  description: Hawaii International Conference on System Sciences
  sub: AI
  rank: {ccf: N, core: A, thcpl: N}
  confs:
  - year: 2027
    id: hicss27
    link: https://hicss.hawaii.edu/
    timeline:
    - deadline: '2026-06-15 23:59:59'
      decision_deadline: '2026-09-11 23:59:59'
      comment: Paper Submission Deadline
    timezone: UTC-10
    date: January 5-8, 2027
    place: Hawaii, USA
"""


def test_a_lists_comment_goes_with_the_date_it_describes_or_with_the_event():
    events = {e["title"]: e for e in crawl.ccf_events(CCF_COMMENTS.encode())}
    told = lambda title: [(d["type"], d["label"], d.get("note")) for d in events[title]["deadlines"]]
    # a short comment about the submission is in the paper deadline's label and nowhere else
    assert told("ICRA") == [("paper", "Paper submission deadline: Extended submission deadline", None), ("notification", "Notification", None)]
    # one that only repeats the label is dropped
    assert told("HICSS") == [("paper", "Paper submission deadline", None), ("notification", "Notification", None)]
    # the name of a round holds for every date of its step
    assert told("WACV") == [("paper", "Paper submission deadline: First round", None), ("rebuttal", "Rebuttal deadline", "First round"),
                            ("paper", "Paper submission deadline: Second round", None), ("notification", "Notification", "Second round")]
    # a long remark on a step with several dates is the event's, said once
    assert [d.get("note") for d in events["IJCAI"]["deadlines"]] == [None] * 4
    assert events["IJCAI"]["note"] == "Separate satellite event: August 15-17, 2027, Hengqin, China" and events["ICRA"]["note"] == ""
    lists = {"ccf-deadlines": {"fetched": NOW, "events": list(events.values())}, "ai-deadlines": {"fetched": NOW, "events": []}}
    out = {e["title"]: e for e in crawl.conferences(lists, NOW)["events"]}
    assert out["IJCAI"]["note"] == "From ccf-deadlines: Separate satellite event: August 15-17, 2027, Hengqin, China" and "note" not in out["ICRA"]
    # a hand-checked note, or a hand-checked timeline, stands in its place
    entry = {"title": "IJCAI", "year": 2027, "official": "https://2027.ijcai.org/", "checked": "2026-12-02"}
    noted = crawl.hand_events({"events": [{**entry, "note": "Checked."}]})
    timed = crawl.hand_events({"events": [{**entry, "deadlines": [{"type": "paper", "label": "Paper deadline", "date": "2027-01-11", "tz": "AoE"}]}]})
    by = lambda hand: {e["title"]: e for e in crawl.conferences(lists, NOW, hand)["events"]}["IJCAI"]
    assert by(noted)["note"] == "Checked." and "note" not in by(timed)


def test_an_end_of_day_anywhere_on_earth_is_labelled_aoe():
    # ICRA's notification is January 31 on the official site; the list writes its end anywhere on Earth in UTC-8
    icra = crawl.deadline("notification", "Notification", "2027-02-01 03:59:59", "UTC-8")
    assert icra["at"] == utc(2027, 2, 1, 11, 59, 59) and icra["tz"] == "AoE"
    # ECIR's is December 7, written as noon UTC the day after
    assert crawl.deadline("notification", "Notification", "2026-12-08 11:59:59", "UTC+0")["tz"] == "AoE"
    assert crawl.deadline("notification", "Notification", "2026-12-08 11:59", "UTC")["tz"] == "AoE"
    # a paper deadline keeps the list's own words beside the new label
    paper = crawl.deadline("paper", "Paper submission deadline", "2026-05-07 11:59:59", "UTC+0")
    assert (paper["tz"], paper["said"]) == ("AoE", "2026-05-07 11:59:59 UTC+0")
    # the end of a day in its own zone stays in that zone, even where that is the same moment
    assert crawl.deadline("paper", "Paper", "2026-12-07 23:59:59", "UTC+12")["tz"] == "UTC+12"
    assert crawl.deadline("paper", "Paper", "2026-12-07", "UTC-12")["tz"] == "UTC-12" and crawl.deadline("paper", "Paper", "2026-12-07", "AoE")["tz"] == "AoE"
    # and any other time of day is what the source says it is
    assert crawl.deadline("paper", "Paper", "2026-09-16 23:59:59", "UTC-8")["tz"] == "UTC-8"
    assert crawl.deadline("notification", "Decision", "2026-12-23 02:00", "UTC")["tz"] == "UTC"


def test_the_real_entities_are_listed_with_their_other_names():
    listing = crawl.entity_listing(crawl.load_entities(crawl.ROOT / "entities.json"))
    assert all(set(e) == {"name", "type", "aliases"} and all(isinstance(a, str) and a for a in e["aliases"]) for e in listing)
    google = next(e for e in listing if e["name"] == "Google DeepMind")
    assert "DeepMind" in google["aliases"] and "Google DeepMind" not in google["aliases"]
    assert crawl.entity_listing([{"name": "GPT", "type": "model", "aliases": ["GPT-*", "GPT", "ChatGPT*"]}]) == [
        {"name": "GPT", "type": "model", "aliases": ["ChatGPT"]}]


def test_a_feed_that_dates_an_old_article_today_is_checked_against_the_page(web, monkeypatch):
    # Institute for Progress: an article of December 2024 came through the feed dated 23 November 2026
    old = '<html><head><meta property="article:published_time" content="2024-12-18T10:00:00+00:00"></head><h1>Old</h1></html>'
    new = f'<html><head><meta property="article:published_time" content="{time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(NOW - 2 * HOUR))}"></head></html>'
    web.routes.update({"/robots.txt": (404, {}, ""), "/old": (200, {}, old), "/new": (200, {}, new), "/bare": (200, {}, "<h1>No date</h1>"),
                       "/feed": (200, {}, rss(("An old article about AI", web.base + "/old", ""), ("A new article about AI", web.base + "/new", ""),
                                               ("An article about AI with no date on its page", web.base + "/bare", "")))})
    src = {"name": "Tank", "category": "Safety & policy", "url": web.base + "/feed", "page_dates": True}
    _, got, err, memory, _ = crawl.crawl(src, {"posts": {}, "http": {}, "feeds": {}}, NOW)
    dates = {i["title"]: (i["date"], i.get("dated")) for i in got}
    assert err is None and dates == {"An old article about AI": (utc(2024, 12, 18, 10, 0, 0), None),
                                     "A new article about AI": (NOW - HOUR, None),  # within a few days: the feed's time stays
                                     "An article about AI with no date on its page": (NOW - HOUR, None)}
    assert memory[web.base + "/old"] == {"date": utc(2024, 12, 18, 10, 0, 0)} and memory[web.base + "/new"] == {"date": NOW - HOUR}
    # each page is asked once: what was learned is remembered
    hits = len(web.hits)
    _, again, *_ = crawl.crawl(src, {"posts": memory, "http": {}, "feeds": {}}, NOW)
    assert again == got and [path for path, _ in web.hits[hits:]] == ["/feed"]
    # a source without the setting asks no page
    hits = len(web.hits)
    _, plain, *_ = crawl.crawl({k: v for k, v in src.items() if k != "page_dates"}, {"posts": {}, "http": {}, "feeds": {}}, NOW)
    assert [i["date"] for i in plain] == [NOW - HOUR] * 3 and [path for path, _ in web.hits[hits:]] == ["/feed"]
    assert crawl.page_dated(NOW, NOW - 2 * 86400, "day") == {"date": NOW} and crawl.page_dated(NOW, None) == {"date": NOW}
    assert crawl.page_dated(NOW, NOW - 4 * 86400, "day") == {"date": NOW - 4 * 86400, "dated": "day"}
    real = {s["name"]: s for s in json.loads((crawl.ROOT / "feeds.json").read_text())}
    assert real["Institute for Progress"]["page_dates"] is True and real["GiveWell Blog"]["only_ai"] is True


def test_a_kept_post_of_such_a_feed_is_dated_by_its_page_and_leaves_when_old(web, tmp_path, monkeypatch):
    now = NOW  # the clock the tests hold still, not the real one: a real "last week" is in the future to it
    page = lambda day: f'<html><head><meta property="article:published_time" content="{day}T10:00:00+00:00"></head></html>'
    recent = time.strftime("%Y-%m-%d", time.gmtime(now - 6 * 86400))
    web.routes.update({"/robots.txt": (404, {}, ""), "/feed": (200, {}, rss(("Today's post about AI", web.base + "/today", ""))),
                       "/today": (200, {}, ""), "/old": (200, {}, page("2024-12-18")), "/recent": (200, {}, page(recent))})
    (tmp_path / "feeds.json").write_text(json.dumps([{"name": "Tank", "category": "Safety & policy", "url": web.base + "/feed", "page_dates": True}]))
    (tmp_path / "site").mkdir()
    for name, path in (("OUT", "site/data.json"), ("STATE", "state.json"), ("SEEN", "seen.json"), ("ENTITIES", "entities.json"),
                       ("PAPERS", "site/papers.json")):
        monkeypatch.setattr(crawl, name, tmp_path / path)
    for name, value in (("PAPERS_DAYS", 0), ("VOTE_READS", {}), ("PAPER_MAP_DAYS", 0), ("CONF_EVERY_HOURS", 0)):
        monkeypatch.setattr(crawl, name, value)
    monkeypatch.setattr(crawl.sys, "argv", ["crawl.py", str(tmp_path / "feeds.json")])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    first = now - 20 * HOUR
    keep = lambda title, path: {"id": crawl.uid(web.base + path), "title": title, "url": web.base + path, "summary": "", "date": now - 2 * 86400,
                                "source": "Tank", "category": "Safety & policy", "seen": first}
    held = [keep("An article of 2024 the feed dated this week", "/old"), keep("An article of last week the feed dated later", "/recent")]
    crawl.OUT.write_text(json.dumps({"generated": first, "since": first, "runs": [first], "items": held}))
    folder = tmp_path / "site" / "archive"
    crawl.archive(folder, held, [], None, 0, first, first)
    crawl.main()
    items = {i["url"].rsplit("/", 1)[1]: i for i in json.loads(crawl.OUT.read_text())["items"]}
    assert sorted(items) == ["recent", "today"]  # the article of 2024 is outside the window and gone
    assert items["recent"]["date"] == crawl.iso(recent + "T10:00:00+00:00") and items["recent"]["seen"] == first
    archived = [i["url"] for path in folder.glob(crawl.DAY_FILE) for i in json.loads(path.read_text())["items"]]
    assert sorted(archived) == sorted([web.base + "/recent", web.base + "/today"])
    hits = len(web.hits)
    crawl.main()  # asked once: the second run reads only the feed
    assert sorted(path for path, _ in web.hits[hits:]) == ["/feed"]


def test_a_word_a_page_puts_before_every_title_is_left_off(web):
    # Apollo Research: the link's label reads "Read <title>"
    web.routes["/robots.txt"] = (404, {}, "")
    web.routes["/blog"] = (200, {}, '<a href="/blog/a" aria-label="Read Towards embedded evaluations for AI monitoring"></a>'
                                    '<a href="/blog/b"><h3>Reading the model\'s mind</h3></a>')
    src = {"name": "Apollo", "category": "Safety & policy", "url": web.base + "/blog", "type": "html", "match": "/blog/", "strip_start": "Read "}
    _, got, err, _, _ = crawl.crawl(src, {"posts": {web.base + "/blog/a": {"date": NOW}, web.base + "/blog/b": {"date": NOW}}, "http": {}, "feeds": {}}, NOW)
    assert err is None and sorted(i["title"] for i in got) == ["Reading the model's mind", "Towards embedded evaluations for AI monitoring"]
    real = next(s for s in json.loads((crawl.ROOT / "feeds.json").read_text()) if s["name"] == "Apollo Research")
    assert real["strip_start"] == "Read "


def test_a_lab_is_not_also_its_parent_company():
    who = crawl.entity_matchers([{"name": "Google DeepMind", "type": "lab", "aliases": ["Google DeepMind", "DeepMind"]},
                                 {"name": "Google", "type": "company", "aliases": ["Google", "Alphabet"]},
                                 {"name": "UCL", "type": "institute", "aliases": ["University College London"]}])
    paper = lambda orgs, **more: item("alphaXiv", "A paper", kind="paper", orgs=orgs, **more)
    affil = lambda *orgs: crawl.tag([paper(list(orgs))], [], who=who)[0].get("affil")
    assert affil("Google DeepMind") == ["Google DeepMind"]  # the alias "Google" does not match inside the lab's name
    # alphaXiv names the parent as an organisation of its own: the paper still counts once
    assert affil("Google DeepMind", "Google", "University College London") == ["Google DeepMind", "UCL"]
    assert affil("Google", "University College London") == ["Google", "UCL"] and affil("Alphabet", "DeepMind") == ["Google DeepMind"]
    # the other site's copy of the same paper gets the same names
    both = crawl.tag([paper(["Google", "Google DeepMind"], arxiv="2611.00001"),
                      item("Hugging Face Papers", "A paper", kind="paper", arxiv="2611.00001")], [], who=who)
    assert [i["affil"] for i in both] == [["Google DeepMind"], ["Google DeepMind"]]


def test_papers_the_collector_dropped_leave_the_archive(tmp_path):
    cutoff = NOW - crawl.KEEP_DAYS * 86400
    paper = lambda source, title, days_ago, **more: {**item(source, title, hours_ago=24 * days_ago, kind="paper"), "listed": NOW - days_ago * 86400, **more}
    kept, physics = paper("alphaXiv", "A paper about agents", 2), paper("alphaXiv", "An algebraic quantization of gravity", 2)
    aged, post = paper("alphaXiv", "A paper that grew old", 15), item("Wire", "A post no longer listed", hours_ago=48)
    crawl.archive(tmp_path, [kept, physics, aged, post], [], None, 0, NOW - 3600, NOW - 30 * 86400)
    kinds = {"alphaXiv": "alphaxiv", "Hugging Face Papers": "hf_papers"}
    stale = crawl.stale_papers(tmp_path, {crawl.url_key(kept["url"])}, kinds, cutoff)
    # only the paper inside the window that is no longer held: not one that aged out, and never a post
    assert stale == {crawl.url_key(physics["url"]): crawl.day_of(NOW - 2 * 86400)}
    crawl.archive(tmp_path, [kept], [], None, 0, NOW, NOW - 30 * 86400, set(stale.values()), None, set(stale))
    day = json.loads((tmp_path / f"{crawl.day_of(NOW - 2 * 86400)}.json").read_text())["items"]
    assert sorted(i["title"] for i in day) == ["A paper about agents", "A post no longer listed"]
    assert crawl.stale_papers(tmp_path, {crawl.url_key(kept["url"])}, kinds, cutoff) == {}


def test_an_overview_that_has_its_parts_joins_no_new_group():
    post = lambda title, minutes: item("IAPS", title, hours_ago=48 - minutes / 60)
    a, b, c, e, f = (post(t, n) for n, t in enumerate(["Section one", "Section two", "The overview", "A later post", "Another later post"]))
    out, left = crawl.bursts([a, b, c], {"IAPS": 15})
    assert left == [a, b] and out[0]["parts"] == [{"title": p["title"], "url": p["url"]} for p in (a, b)]
    # two more posts within the span: the overview keeps its parts and is nobody's section
    had = {crawl.url_key(c["url"]): out[0]["parts"]}
    out, left = crawl.bursts([c, e, f], {"IAPS": 15}, had)
    assert left == [] and [(i["title"], i.get("parts")) for i in out] == [("The overview", had[crawl.url_key(c["url"])]), ("A later post", None),
                                                                           ("Another later post", None)]


def test_the_release_guess_on_real_headlines():
    yes = ["Introducing Gemini 4 Neon", "Genie 4 is now available", "Qwen4 Max is live on Together AI", "Heron 2 is here",
           "Heron 2 is out!", "OpenAI and Cisco introduce Shirudo", "Granite Docling V2: Compact Vision-Language Models",
           "Depth Pro 2: Sharp and Temporally Consistent Metric Monocular Depth", "Welcome Inkling 2 Mini, Cutting-edge Performance for your Local Setup",
           "Voxtral Transcribe 3: Under the hood.", "New model on Hugging Face: Qwen/Qwen-Image-2.1", "We're rolling out GPT-6 to everyone"]
    no = ["Introducing the Sakana AI Applied Research Lab", "Introducing Sakana AI's Security Research Group", "AI is here to stay",
          "What is out there for small labs", "Meta ads is now available in AWS Quick",
          "We're rolling out a new model training control for Search Services History.", "State of Open Source on Hugging Face: Fall 2026",
          "Top 10: the year in review", "How we evaluate agents", "Announcing our 2027 fellowship program"]
    assert [t for t in yes if not crawl.is_release(t)] == [] and [t for t in no if crawl.is_release(t)] == []


def test_items_dropped_on_purpose_leave_the_archive_and_other_absences_stay(tmp_path):
    cutoff = NOW - crawl.KEEP_DAYS * 86400
    post = lambda source, title, url=None, **more: item(source, title, hours_ago=48, url=url, **more)
    overview = {**post("Tank", "The overview of a report on AI"), "parts": [{"title": "Section one", "url": "https://tank.example/report/one"}]}
    archived = {
        "not AI": post("Tank", "Building better clinical trials"),
        "skipped": post("Tank", "A chapter of an AI report", "https://tank.example/reports/x/chapter"),
        "section": post("Tank", "Section one about AI", "https://tank.example/report/one"),
        "old page": post("Tank", "An AI article of 2024 the feed dated this week", "https://tank.example/old"),
        "off subject": post("Cloud", "A database product update"),
        "won by another": post("Gone", "An AI post another source also had", also=["Tank"], url="https://tank.example/reports/y/part"),
        "just absent": post("Tank", "An AI post that is absent for no reason the item shows"),
        "source deleted": post("Gone", "A post about knitting"),
        "aged": {**post("Tank", "Gardening, long ago"), "date": cutoff - 86400},
        "held": overview}
    crawl.archive(tmp_path, list(archived.values()), [], None, 0, NOW - 3600, NOW - 30 * 86400)
    sources = [{"name": "Tank", "category": "Safety & policy", "url": "https://tank.example/feed", "only_ai": True, "skip": "/reports/[^/]+/.",
                "page_dates": True, "burst": 15},
               {"name": "Cloud", "category": "Labs", "url": "https://cloud.example/blog", "only": "Qwen"}]
    posts = {"https://tank.example/old": {"date": calendar.timegm((2024, 12, 18, 10, 0, 0)), "dated": "day"},
             archived["just absent"]["url"]: {"date": NOW - 48 * HOUR}}
    gone = crawl.dropped_items(tmp_path, [overview], sources, posts, cutoff)
    key = lambda name: crawl.url_key(archived[name]["url"])
    # the filters of the first source still listed decide, as in a run: the post Gone had is Tank's now, and skipped
    assert set(gone) == {key(n) for n in ("not AI", "skipped", "section", "old page", "off subject", "won by another")}
    assert set(gone.values()) == {crawl.day_of(NOW - 48 * HOUR)}
    # with no source listed nothing is touched: a deleted source's days are history
    assert crawl.dropped_items(tmp_path, [overview], [], posts, cutoff) == {}
    crawl.archive(tmp_path, [overview], [], None, 0, NOW, NOW - 30 * 86400, set(gone.values()), None, set(gone))
    left = {i["title"] for path in tmp_path.glob(crawl.DAY_FILE) for i in json.loads(path.read_text())["items"]}
    assert left == {archived[n]["title"] for n in ("just absent", "source deleted", "aged", "held")}


@pytest.fixture(autouse=True)
def _local_test_server_allowed(monkeypatch):
    """The tests serve pages from this machine, which a real run refuses to ask."""
    monkeypatch.setattr(crawl, "TEST_HOSTS", {"127.0.0.1"})


def test_only_public_hosts_are_asked(monkeypatch):
    """A link in somebody's feed cannot send the crawler to this machine or its network, also not by a redirect."""
    answers = {"good.example": ["93.184.216.34"], "inside.example": ["10.0.0.5"], "meta.example": ["169.254.169.254"],
               "me.example": ["127.0.0.1"], "127.0.0.1": ["127.0.0.1"], "mixed.example": ["93.184.216.34", "10.0.0.5"]}

    def lookup(host, port=None, **more):
        if host not in answers:
            raise OSError("no such host")
        return [(2, 1, 6, "", (a, port or 0)) for a in answers[host]]
    monkeypatch.setattr(crawl.socket, "getaddrinfo", lookup)
    monkeypatch.setattr(crawl, "TEST_HOSTS", set())
    assert crawl.public_host("good.example")
    for host in ("inside.example", "meta.example", "me.example", "127.0.0.1", "mixed.example", "nowhere.example"):
        assert not crawl.public_host(host)  # one private answer among public ones, or no answer at all, is a no
        with pytest.raises(requests.ConnectionError):
            crawl.PublicOnly().get(f"http://{host}/latest/meta-data")


def test_the_socket_goes_to_the_address_that_was_checked(monkeypatch):
    """A name that answers public when asked and private when connected to (rebinding) is connected to by the checked
    address, and a name whose answer turned private is refused at the socket even when the first check let it by."""
    monkeypatch.setattr(crawl, "TEST_HOSTS", set())
    opened = []
    monkeypatch.setattr(crawl, "_connect", lambda address, *a, **k: opened.append(address) or "socket")
    monkeypatch.setattr(crawl.socket, "getaddrinfo", lambda host, port=None, **k: [(2, 1, 6, "", ("93.184.216.34", port))])
    assert crawl.connect_public(("turn.example", 443)) == "socket" and opened == [("93.184.216.34", 443)]
    monkeypatch.setattr(crawl.socket, "getaddrinfo", lambda host, port=None, **k: [(2, 1, 6, "", ("127.0.0.1", port))])
    with pytest.raises(OSError):
        crawl.connect_public(("turn.example", 443))
    assert len(opened) == 1


def test_an_article_lookup_never_reads_a_local_file(tmp_path):
    secret = tmp_path / "secret.html"
    secret.write_text('<meta property="article:published_time" content="2026-01-01T00:00:00Z">')
    assert crawl.lookup(str(secret), 1796000000) == (None, "", None)
