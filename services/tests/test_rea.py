"""Tests for REA video analyzer + routes (offline, no network)."""

import json

from services.rea.analyzer import build_hook, generate_ideas, parse_json3, parse_vtt, Segment


VTT = """WEBVTT

00:00:00.000 --> 00:00:02.500
Stop doing this if you want results

00:00:02.500 --> 00:00:05.000
99% of people get it wrong
"""

JSON3 = json.dumps({
    "events": [
        {"tStartMs": 0, "dDurationMs": 2500, "segs": [{"utf8": "Kenapa "}, {"utf8": "ini salah?"}]},
        {"tStartMs": 2500, "dDurationMs": 2000, "segs": [{"utf8": "Tonton sampai habis"}]},
    ]
})


def test_parse_vtt():
    segs = parse_vtt(VTT)
    assert len(segs) == 2
    assert segs[0].text == "Stop doing this if you want results"
    assert segs[0].start == 0.0
    assert segs[1].end == 5.0


def test_parse_json3():
    segs = parse_json3(JSON3)
    assert len(segs) == 2
    assert segs[0].text.startswith("Kenapa")
    assert segs[1].start == 2.5


def test_build_hook_scores_pattern_interrupt_and_number():
    segs = [
        Segment(0, 2.5, "Stop doing this if you want 99% results"),
        Segment(2.5, 5, "here is why"),
    ]
    hook = build_hook(segs, "en")
    assert hook["score"] >= 40
    assert "pattern_interrupt" in hook["signals"]
    assert "number" in hook["signals"]
    assert hook["first_3s"].startswith("Stop")


def test_build_hook_empty():
    hook = build_hook([], "id")
    assert hook["score"] == 0
    assert hook["text"] == ""


def test_generate_ideas_bilingual_and_competitor_hooks():
    ideas = generate_ideas("affiliate marketing", "id", ["Hook kompetitor"], 5)
    assert len(ideas) == 6  # 5 templates + 1 competitor hook
    assert any(i["source"] == "competitor" for i in ideas)
    assert all("affiliate marketing" in i["hook"] for i in ideas if i["source"] == "template")


def test_ideas_route(client):
    res = client.post("/rea/ideas", json={"topic": "resep viral", "language": "id", "count": 3})
    assert res.status_code == 200
    body = res.json()
    assert body["topic"] == "resep viral"
    assert len(body["ideas"]) == 3


def test_job_not_found(client):
    assert client.get("/rea/jobs/does-not-exist").status_code == 404


def test_jobs_list(client):
    res = client.get("/rea/jobs")
    assert res.status_code == 200
    assert "jobs" in res.json()
