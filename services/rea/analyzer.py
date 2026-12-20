"""REA Video — reverse-engineering analysis for short-form video.

Turns a competitor video into structured creative intelligence:
metadata, transcript segments, the opening hook, pacing (scene cuts),
and reusable hook templates. No API keys required; transcript comes from
YouTube's own caption tracks and pacing from ffmpeg scene detection.
Includes faster-whisper local audio transcription fallback.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

YT_DLP = shutil.which("yt-dlp") or "yt-dlp"
FFMPEG = shutil.which("ffmpeg") or "ffmpeg"

POWER_WORDS = {
    "id": ["rahasia", "jangan", "ternyata", "kesalahan", "salah", "stop", "berhenti",
           "cara", "kenapa", "mengapa", "ini", "wajib", "gratis", "cepat", "mudah",
           "hasil", "buktinya", "padahal", "sebelum", "setelah", "baru"],
    "en": ["secret", "stop", "never", "how", "why", "mistake", "wrong", "nobody",
           "free", "fast", "easy", "before", "after", "actually", "truth", "hack"],
}


@dataclass
class Segment:
    start: float
    end: float
    text: str


@dataclass
class Analysis:
    url: str
    platform: str = "unknown"
    title: str = ""
    channel: str = ""
    duration: float = 0.0
    views: int = 0
    likes: int = 0
    upload_date: str = ""
    tags: list[str] = field(default_factory=list)
    thumbnail: str = ""
    transcript_source: str = "none"
    segments: list[Segment] = field(default_factory=list)
    hook: dict = field(default_factory=dict)
    pacing: dict = field(default_factory=dict)
    transcript_text: str = ""

    def to_dict(self) -> dict:
        return {
            "url": self.url,
            "platform": self.platform,
            "title": self.title,
            "channel": self.channel,
            "duration": self.duration,
            "views": self.views,
            "likes": self.likes,
            "upload_date": self.upload_date,
            "tags": self.tags,
            "thumbnail": self.thumbnail,
            "transcript_source": self.transcript_source,
            "transcript_text": self.transcript_text[:20000],
            "segments": [{"start": s.start, "end": s.end, "text": s.text} for s in self.segments[:400]],
            "hook": self.hook,
            "pacing": self.pacing,
        }


def _run(cmd: list[str], timeout: int = 90) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def _platform(url: str) -> str:
    u = url.lower()
    for name in ("youtube.com", "youtu.be", "tiktok.com", "instagram.com", "facebook.com"):
        if name in u:
            return name.split(".")[0]
    return "unknown"


def fetch_metadata(url: str) -> dict:
    proc = _run([YT_DLP, "-J", "--no-warnings", "--no-playlist", url], timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(f"yt-dlp metadata failed: {proc.stderr.strip()[:300]}")
    return json.loads(proc.stdout)


def _pick_caption(meta: dict) -> tuple[str, str] | None:
    for source, key in (("manual", "subtitles"), ("auto", "automatic_captions")):
        tracks = meta.get(key) or {}
        for lang in ("id", "en", "en-US", "en-GB"):
            entries = tracks.get(lang) or []
            for fmt in ("vtt", "json3", "srv1"):
                for e in entries:
                    if e.get("ext") == fmt:
                        return source, e["url"]
    return None


def _http_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "1ai-content/3.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", errors="replace")


def parse_vtt(text: str) -> list[Segment]:
    segs: list[Segment] = []
    for block in re.split(r"\n\s*\n", text):
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        ts = next((l for l in lines if "-->" in l), None)
        if not ts:
            continue
        m = re.match(r"(\d+):(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+):(\d+):(\d+)[.,](\d+)", ts)
        if not m:
            continue
        g = [int(x) for x in m.groups()]
        start = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        end = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        body = " ".join(l for l in lines if "-->" not in l and not l.isdigit())
        body = re.sub(r"<[^>]+>", "", body).strip()
        if body and (not segs or body != segs[-1].text):
            segs.append(Segment(start=round(start, 2), end=round(end, 2), text=body))
    return segs


def parse_json3(text: str) -> list[Segment]:
    data = json.loads(text)
    segs: list[Segment] = []
    for ev in data.get("events", []):
        body = "".join(s.get("utf8", "") for s in ev.get("segs", [])).strip()
        if not body:
            continue
        start = ev.get("tStartMs", 0) / 1000
        end = start + ev.get("dDurationMs", 0) / 1000
        segs.append(Segment(start=round(start, 2), end=round(end, 2), text=body))
    return segs


def transcribe_audio_whisper(url: str, language: str = "id") -> list[Segment]:
    """Fallback audio transcription using faster-whisper."""
    tmp = Path(tempfile.mkdtemp(prefix="rea-audio-"))
    audio_out = tmp / "audio.m4a"
    try:
        dl = _run([
            YT_DLP, "--no-warnings", "--no-playlist", "-q",
            "-f", "ba[ext=m4a]/bestaudio",
            "-o", str(tmp / "audio"), url,
        ], timeout=120)
        audio_file = next(tmp.glob("audio.*"), None)
        if not audio_file or not audio_file.exists():
            return []
        from faster_whisper import WhisperModel
        model = WhisperModel("tiny", device="cpu", compute_type="int8")
        segments, _ = model.transcribe(str(audio_file), language=language, beam_size=1)
        segs: list[Segment] = []
        for s in segments:
            text = s.text.strip()
            if text:
                segs.append(Segment(start=round(s.start, 2), end=round(s.end, 2), text=text))
        return segs
    except Exception:
        return []
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def fetch_transcript(meta: dict, url: str, language: str = "id") -> tuple[str, list[Segment]]:
    picked = _pick_caption(meta)
    if picked:
        source, caption_url = picked
        try:
            raw = _http_text(caption_url)
            segs = parse_json3(raw) if caption_url.split("?")[0].endswith(".json3") or raw.lstrip().startswith("{") else parse_vtt(raw)
            if segs:
                return source, segs
        except Exception:
            pass
    
    # Fallback to faster-whisper audio transcription
    whisper_segs = transcribe_audio_whisper(url, language)
    if whisper_segs:
        return "whisper-audio", whisper_segs

    return "none", []


def _words(text: str) -> list[str]:
    return re.findall(r"[a-zA-ZÀ-ÿ0-9']+", text.lower())


def build_hook(segments: list[Segment], language: str = "id") -> dict:
    if not segments:
        return {"text": "", "first_3s": "", "first_10s": "", "score": 0, "signals": [], "words_per_second": 0}

    first_3 = " ".join(s.text for s in segments if s.start < 3).strip()
    first_10 = " ".join(s.text for s in segments if s.start < 10).strip()
    head = first_10 or segments[0].text
    words = _words(head)
    powers = POWER_WORDS.get(language, POWER_WORDS["en"])
    signals: list[str] = []
    score = 0

    if "?" in head:
        score += 20
        signals.append("question")
    if re.search(r"\d", head):
        score += 15
        signals.append("number")
    hits = [w for w in powers if w in words]
    if hits:
        score += min(25, 5 * len(hits))
        signals.append("power_words:" + ",".join(hits[:4]))
    if re.search(r"\b(kamu|anda|you|kalian)\b", head, re.I):
        score += 15
        signals.append("direct_address")
    if re.match(r"^(stop|jangan|berhenti|never|don't|dont)\b", head, re.I):
        score += 20
        signals.append("pattern_interrupt")
    if len(words) <= 30:
        score += 5
        signals.append("short_hook")

    span = max((segments[0].end - segments[0].start), 0.5)
    wps = round(len(_words(segments[0].text)) / span, 2)
    return {
        "text": first_3 or head,
        "first_3s": first_3,
        "first_10s": first_10,
        "score": min(100, score),
        "signals": signals,
        "words_per_second": wps,
    }


def detect_pacing(url: str, max_seconds: int = 60) -> dict:
    tmp = Path(tempfile.mkdtemp(prefix="rea-"))
    out = tmp / "clip.mp4"
    try:
        dl = _run([
            YT_DLP, "--no-warnings", "--no-playlist", "-q",
            "-f", "bv*[height<=480][ext=mp4]+ba[ext=m4a]/b[height<=480]/b",
            "--download-sections", f"*0-{max_seconds}",
            "--force-keyframes-at-cuts", "-o", str(out), url,
        ], timeout=120)
        if dl.returncode != 0 or not out.exists():
            return {"available": False, "reason": "download failed"}

        proc = _run([FFMPEG, "-hide_banner", "-i", str(out),
                     "-vf", "select='gt(scene,0.35)',showinfo", "-f", "null", "-"], timeout=120)
        cuts = [round(float(m), 2) for m in re.findall(r"pts_time:([\d.]+)", proc.stderr)]
        cuts = sorted(set(cuts))
        span = min(max_seconds, 60)
        avg = round(span / (len(cuts) + 1), 2) if cuts else None
        return {
            "available": True,
            "window_seconds": span,
            "cuts": cuts[:80],
            "cut_count": len(cuts),
            "avg_shot_seconds": avg,
            "cuts_per_10s": round(len(cuts) / (span / 10), 2) if span else 0,
        }
    except Exception as e:
        return {"available": False, "reason": str(e)[:200]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def analyze(url: str, deep: bool = False, language: str = "id") -> dict:
    meta = fetch_metadata(url)
    source, segments = fetch_transcript(meta, url, language)
    a = Analysis(
        url=url,
        platform=_platform(url),
        title=meta.get("title") or "",
        channel=meta.get("channel") or meta.get("uploader") or "",
        duration=float(meta.get("duration") or 0),
        views=int(meta.get("view_count") or 0),
        likes=int(meta.get("like_count") or 0),
        upload_date=str(meta.get("upload_date") or ""),
        tags=list(meta.get("tags") or [])[:20],
        thumbnail=meta.get("thumbnail") or "",
        transcript_source=source,
        segments=segments,
    )
    a.transcript_text = " ".join(s.text for s in segments)
    a.hook = build_hook(segments, language)
    a.pacing = detect_pacing(url) if deep else {"available": False, "reason": "deep=false"}
    return a.to_dict()


HOOK_TEMPLATES = {
    "id": [
        "Stop lakukan {topic} kalau kamu masih begini.",
        "Ternyata {topic} itu salah sejak awal — ini buktinya.",
        "{n} kesalahan {topic} yang bikin hasil kamu mentok.",
        "Kenapa {topic} kamu tidak jalan? Jawabannya cuma satu.",
        "Rahasia {topic} yang tidak pernah dibahas orang.",
        "Aku coba {topic} 30 hari, ini yang terjadi.",
        "Jangan mulai {topic} sebelum lihat ini.",
        "Cara {topic} paling cepat yang benar-benar bekerja.",
        "{topic} dalam 60 detik — tanpa ribet.",
        "Kalau kamu pemula di {topic}, tonton sampai habis.",
    ],
    "en": [
        "Stop doing {topic} like this.",
        "{topic} was wrong from the start — here's proof.",
        "{n} {topic} mistakes keeping you stuck.",
        "Why your {topic} isn't working — one reason.",
        "The {topic} secret nobody talks about.",
        "I tried {topic} for 30 days, here's what happened.",
        "Don't start {topic} before watching this.",
        "The fastest correct way to do {topic}.",
        "{topic} in 60 seconds — no fluff.",
        "If you're new to {topic}, watch this to the end.",
    ],
}


def generate_ideas(topic: str, language: str = "id", hooks: list[str] | None = None, count: int = 10) -> list[dict]:
    lang = "id" if language.lower().startswith("id") else "en"
    out: list[dict] = []
    for i, tpl in enumerate(HOOK_TEMPLATES[lang][:count]):
        out.append({
            "hook": tpl.format(topic=topic.strip(), n=3 + i % 5),
            "angle": "mistake" if "kesalahan" in tpl or "mistake" in tpl else "curiosity",
            "source": "template",
        })
    for h in (hooks or [])[:5]:
        if h.strip():
            out.append({"hook": h.strip(), "angle": "competitor-derived", "source": "competitor"})
    return out[: count + 5]
