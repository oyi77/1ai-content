# REA Video Lab

Reverse-engineering analysis for competitor short-form video. Given a YouTube
(or any yt-dlp-supported) URL, the service extracts the metadata, transcript,
opening hook, and — optionally — pacing, then produces hook ideas for original
content.

## Where it lives

| Layer | Path | Port |
|---|---|---|
| Analyzer (Python) | `services/rea/analyzer.py` | — |
| Routes (FastAPI) | `services/routers/rea.py` | `:8767` |
| Proxy | `/api/py/rea/*` via `src/index-pm2.ts` | `:3002` |
| Admin UI | `admin-ui/src/pages/ReaPage.tsx` → `/admin/analytics/rea` | — |

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/rea/analyze` | Queue analysis. Body: `{url, deep?, language?}` → `{job_id}` |
| GET | `/rea/jobs` | Recent jobs (max 50, in-memory) |
| GET | `/rea/jobs/{id}` | Job status + result when `done` |
| POST | `/rea/ideas` | Hook ideas. Body: `{topic, language?, hooks?, count?}` |

Jobs run in a daemon thread; the UI polls every 2 s. Results are in-memory and
lost on service restart (intentional — analysis is cheap to re-run).

## What is measured

- **Metadata** — title, channel, duration, views, likes, upload date, tags.
- **Transcript** — manual captions preferred, then auto-generated
  (`id`/`en`), parsed from `vtt`/`json3`. No captions → `transcript_source: none`.
- **Hook** — first 3 s / 10 s text, heuristic 0–100 score from question,
  numbers, power words, direct address, pattern interrupt, and hook length.
- **Pacing** (`deep: true` only) — downloads the first 60 s at ≤480p and counts
  ffmpeg scene cuts (`scene > 0.35`). Returns `available: false` with a reason
  when download or ffmpeg fails.

## Requirements

`yt-dlp` and `ffmpeg` must be on PATH (both installed via apt on this host).
No API keys are required. Whisper transcription is not wired — captions only.

Ponytail: add audio transcription (Whisper API or local faster-whisper) when a
provider key exists; the analyzer already reports `transcript_source: none` so
callers can detect the gap.

## Tests

```bash
cd services && python3 -m pytest tests/test_rea.py -q
```
