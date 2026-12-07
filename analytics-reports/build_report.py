"""Build analytics-reports/<date>/report.html from the data files saved in <date>/data/.

Usage: python3 analytics-reports/build_report.py analytics-reports/2026-11-16
Inputs (gitignored, see .gitignore): videos-combined.json (made from buffer-posts.json), prod-analytics.json.
"""
import collections as C
import datetime as D
import json
import statistics as S
import sys
from pathlib import Path

root = Path(sys.argv[1])
data = root / "data"
videos = json.loads((data / "videos-combined.json").read_text())
prod = json.loads((data / "prod-analytics.json").read_text())

# ---- site: classify visitors -------------------------------------------------------------------------------
events = C.defaultdict(list)
for e in prod["events"]:
    events[e["visitor_id"]].append(e)

BIO = {"ig", "ig-bio", "tt-bio", "yt-about"}


def source_group(v):
    s, r = v["source"], v["referrer"] or ""
    if s and s not in BIO and s != "share":
        return "video-link"  # per-video ?ref= links (scanned by link checkers, see report)
    if s in BIO or any(x in r for x in ("instagram", "facebook", "tiktok", "youtube")):
        return "Social"
    if any(x in r for x in ("google", "bing", "yahoo", "duckduckgo")):
        return "Search"
    if s == "share" or r:
        return "Other"
    return "Direct"


def stats(v):
    es = events[v["visitor_id"]]
    games = sum(e["name"] == "game_complete" for e in es)
    views = sum(e["name"] == "view" for e in es)
    days = len({e["day"] for e in es})
    return games, views, days


visitors = prod["visitors"]
for v in visitors:
    v["group"] = source_group(v)
    v["games"], v["views"], v["days"] = stats(v)
    v["engaged"] = v["views"] >= 2 or v["games"] > 0

link_visits = [v for v in visitors if v["group"] == "video-link"]
humans = [v for v in visitors if v["group"] != "video-link"]
players = [v for v in humans if v["games"] > 0]

# engaged new visitors per day by source
first = min(v["first_day"] for v in visitors)
days = []
d = D.date.fromisoformat(first)
while d <= D.date(2026, 11, 16):
    days.append(d.isoformat())
    d += D.timedelta(days=1)
GROUPS = ["Direct", "Search", "Social", "Other"]
daily = {day: {g: 0 for g in GROUPS} for day in days}
for v in humans:
    if v["engaged"]:
        daily[v["first_day"]][v["group"]] += 1
daily_rows = [{"day": day, **daily[day]} for day in days]

# source table
src_rows = []
for g in GROUPS + ["video-link"]:
    vs = [v for v in visitors if v["group"] == g]
    if not vs:
        continue
    src_rows.append(dict(
        source="Per-video ?ref= links" if g == "video-link" else g,
        visitors=len(vs),
        engaged=sum(v["engaged"] for v in vs),
        played=sum(v["games"] > 0 for v in vs),
        returned=sum(v["days"] >= 2 for v in vs),
        games=sum(v["games"] for v in vs),
    ))

dev_rows = []
for dv in ["desktop", "mobile", "tablet"]:
    vs = [v for v in humans if v["device"] == dv]
    dev_rows.append(dict(device=dv.capitalize(), visitors=len(vs), played=sum(v["games"] > 0 for v in vs)))

first_game = C.Counter()
for v in players:
    gs = sorted((e for e in events[v["visitor_id"]] if e["name"] == "game_complete"), key=lambda e: e["time"])
    first_game[gs[0]["game"]] += 1
games_by = C.Counter(e["game"] for e in prod["events"] if e["name"] == "game_complete")
signups = sum(1 for v in visitors if v["signed_up_at"])
shares = sum(1 for e in prod["events"] if e["name"] == "share" and e["detail"] == "shared")
returning_players = sum(v["days"] >= 2 for v in players)
landing_home = sum(1 for v in visitors if v["landing"] == "landing")

# ---- social -----------------------------------------------------------------------------------------------
PL = [("tt", "TikTok"), ("ig", "Instagram"), ("yt", "YouTube")]
tot = {p: sum(r[f"{p}_views"] or 0 for r in videos) for p, _ in PL}
all_views = sum(tot.values())
plat_rows = []
for p, name in PL:
    avg = [r[f"{p}_avg_s"] for r in videos if r[f"{p}_avg_s"]]
    plat_rows.append(dict(
        platform=name, views=tot[p], median=S.median(r[f"{p}_views"] or 0 for r in videos),
        best=max(r[f"{p}_views"] or 0 for r in videos), avg=(f"{S.median(avg):.1f} s" if avg else "not reported"),
        likes=sum(r[f"{p}_likes"] or 0 for r in videos), comments=sum(r[f"{p}_comments"] or 0 for r in videos),
        shares=(sum(r[f"{p}_shares"] or 0 for r in videos) if p != "yt" else None),
    ))
comments = sum(r["comments"] for r in plat_rows)
likes = sum(r["likes"] for r in plat_rows)
shares_social = sum(r["shares"] or 0 for r in plat_rows)

main = [r for r in videos if r["posted_sast"] >= "2026-11-09"]
slot_rows = []
for hh, label in [("13", "13:00"), ("16", "16:00"), ("19", "19:00")]:
    rs = [r for r in main if r["posted_sast"][11:13] == hh]
    slot_rows.append(dict(slot=label, n=len(rs), **{p: round(S.median(r[f"{p}_views"] or 0 for r in rs)) for p, _ in PL}))

hooks = C.defaultdict(list)
for r in videos:
    if r["kind"] != "fact":
        hooks[r["caption_hook"]].append(r)
hook_rows = sorted(
    (dict(hook=h, n=len(rs), median=round(S.median(r["all_views"] for r in rs)),
          comments=sum((r[f"{p}_comments"] or 0) for r in rs for p, _ in PL)) for h, rs in hooks.items()),
    key=lambda x: -x["median"])

kind_rows = []
for k, label in [("quiz", "Quiz (9–16 Nov)"), ("fact", "Fact"), ("launch-test quiz", "Launch-day quiz tests (8 Nov)")]:
    rs = [r for r in videos if r["kind"] == k]
    kind_rows.append(dict(kind=label, n=len(rs), median=round(S.median(r["all_views"] for r in rs)),
                          ig_avg=round(S.mean(r["ig_avg_s"] for r in rs if r["ig_avg_s"]), 1)))

ig_hi = [r["ig_avg_s"] for r in videos if (r["ig_views"] or 0) >= 300]
ig_lo = [r["ig_avg_s"] for r in videos if (r["ig_views"] or 0) < 300]
tt_after = S.median(r["tt_avg_s"] for r in videos if r["posted_sast"] >= "2026-11-10")
top = sorted(videos, key=lambda r: -r["all_views"])[:5]

chart_videos = [dict(ref=r["ref"], posted=r["posted_sast"], kind=r["kind"],
                     tt=r["tt_views"] or 0, ig=r["ig_views"] or 0, yt=r["yt_views"] or 0,
                     tt_avg=r["tt_avg_s"], ig_avg=r["ig_avg_s"]) for r in videos]


def fmt(n):
    return f"{n:,}"


def pct(a, b):
    return f"{round(100 * a / b)}%" if b else "–"


def table(head, rows, num=()):
    th = "".join(f'<th class="{"num" if i in num else ""}">{h}</th>' for i, h in enumerate(head))
    body = "".join("<tr>" + "".join(f'<td class="{"num" if i in num else ""}">{c}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f'<div class="tw"><table><thead><tr>{th}</tr></thead><tbody>{body}</tbody></table></div>'


html = (Path(__file__).parent / "report_template.html").read_text()
fill = {
    "ALL_VIEWS": fmt(all_views),
    "N_VIDEOS": str(len(videos)),
    "IG_SHARE": pct(tot["ig"], all_views),
    "YT_SHARE": pct(tot["yt"], all_views),
    "TT_SHARE": pct(tot["tt"], all_views),
    "LINK_VISITS": str(len(link_visits)),
    "LINK_ENGAGED": str(sum(v["engaged"] for v in link_visits)),
    "HUMANS": str(len(humans)),
    "PLAYERS": str(len(players)),
    "SIGNUPS": str(signups),
    "SHARES": str(shares),
    "RETURNING": str(returning_players),
    "RETURN_PCT": pct(returning_players, len(players)),
    "DAILY_FIRST": str(first_game["daily"]),
    "LANDING_HOME": str(landing_home),
    "N_VISITORS": str(len(visitors)),
    "COMMENTS": str(comments),
    "LIKES": fmt(likes),
    "SOC_SHARES": str(shares_social),
    "IG_HI": f"{S.median(ig_hi):.1f}",
    "IG_LO": f"{S.median(ig_lo):.1f}",
    "IG_HI_N": str(len(ig_hi)),
    "IG_LO_N": str(len(ig_lo)),
    "TT_AFTER": f"{tt_after:.1f}",
    "MOB_PCT": pct(dev_rows[1]["played"], dev_rows[1]["visitors"]),
    "DESK_PCT": pct(dev_rows[0]["played"], dev_rows[0]["visitors"]),
    "TABLE_PLATFORMS": table(
        ["Platform", "Views", "Median per video", "Best video", "Median avg. watch", "Likes", "Comments", "Shares"],
        [[r["platform"], fmt(r["views"]), fmt(round(r["median"])), fmt(r["best"]), r["avg"], r["likes"], r["comments"],
          "not reported" if r["shares"] is None else r["shares"]] for r in plat_rows], num=(1, 2, 3, 5, 6, 7)),
    "TABLE_TOP": table(["Video", "Type", "Posted (SAST)", "TikTok", "Instagram", "YouTube", "Total"],
                       [[r["ref"], r["kind"], r["posted_sast"], fmt(r["tt_views"] or 0), fmt(r["ig_views"] or 0),
                         fmt(r["yt_views"] or 0), fmt(r["all_views"])] for r in top], num=(3, 4, 5, 6)),
    "TABLE_KIND": table(["Type", "Videos", "Median total views", "Instagram avg. watch"],
                        [[r["kind"], r["n"], fmt(r["median"]), f'{r["ig_avg"]} s'] for r in kind_rows], num=(1, 2, 3)),
    "TABLE_HOOKS": table(["Caption hook (quiz videos)", "Videos", "Median total views", "Comments"],
                         [[r["hook"], r["n"], fmt(r["median"]), r["comments"]] for r in hook_rows], num=(1, 2, 3)),
    "TABLE_SLOTS": table(["Slot (SAST)", "Videos", "TikTok median", "Instagram median", "YouTube median"],
                         [[r["slot"], r["n"], r["tt"], r["ig"], r["yt"]] for r in slot_rows], num=(1, 2, 3, 4)),
    "TABLE_SOURCES": table(["First touch", "Visitors", "Engaged", "Played a game", "Came back another day", "Games"],
                           [[r["source"], r["visitors"], f'{r["engaged"]} ({pct(r["engaged"], r["visitors"])})',
                             f'{r["played"]} ({pct(r["played"], r["visitors"])})', r["returned"], r["games"]] for r in src_rows],
                           num=(1, 2, 3, 4, 5)),
    "TABLE_DEVICES": table(["Device", "Visitors", "Played a game"],
                           [[r["device"], r["visitors"], f'{r["played"]} ({pct(r["played"], r["visitors"])})'] for r in dev_rows],
                           num=(1, 2)),
    "TABLE_GAMES": table(["Game", "Completed games", "Players who started here"],
                         [[g, n, first_game.get(g, 0)] for g, n in games_by.most_common(8)], num=(1, 2)),
    "TABLE_KPIS": table(
        ["Metric", "This week", "Target next week", "Where"],
        [["Engaged visitors from social (Instagram, TikTok, YouTube, short addresses)", "2", "15+", "Admin → Growth (after the bot filter)"],
         ["Profile link taps", "unknown", "track it", "TikTok Studio / Instagram Insights"],
         ["Instagram median avg. watch", f"{S.median(r['ig_avg_s'] for r in videos if r['ig_avg_s']):.1f} s", "11 s+", "Buffer metrics"],
         ["TikTok median avg. watch", f"{tt_after:.1f} s", "8 s+", "Buffer metrics"],
         ["Mobile visitors who play", fill_mob := pct(dev_rows[1]["played"], dev_rows[1]["visitors"]), "50%", "Production analytics"],
         ["Players who return on another day", pct(returning_players, len(players)), "30%", "Production analytics"],
         ["Engaged visitors from search", str(sum(v["engaged"] for v in humans if v["group"] == "Search")) + " (since 28 Oct)", "+50% per week", "Production analytics"]],
        num=()),
    "DATA_VIDEOS": json.dumps(chart_videos),
    "DATA_DAILY": json.dumps(daily_rows),
}
for k, val in fill.items():
    html = html.replace("{{" + k + "}}", val)
assert "{{" not in html, html[html.index("{{"): html.index("{{") + 40]
(root / "report.html").write_text(html)
print("wrote", root / "report.html")
