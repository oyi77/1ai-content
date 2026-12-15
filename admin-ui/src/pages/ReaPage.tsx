import { useState, useEffect, useCallback, useRef } from "react";
import { Button, Input, Select, Spinner, Toast } from "../components/UI";
import {
  startReaAnalysis,
  fetchReaJob,
  fetchReaJobs,
  fetchReaIdeas,
  type ReaAnalysis,
  type ReaJob,
  type ReaIdea,
} from "../api/client";

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export default function ReaPage() {
  const [url, setUrl] = useState("");
  const [deep, setDeep] = useState(false);
  const [language, setLanguage] = useState("id");
  const [job, setJob] = useState<ReaJob | null>(null);
  const [result, setResult] = useState<ReaAnalysis | null>(null);
  const [recent, setRecent] = useState<ReaJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [topic, setTopic] = useState("");
  const [ideas, setIdeas] = useState<ReaIdea[]>([]);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const pollRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, type: "success" | "error" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const loadRecent = useCallback(async () => {
    try {
      const data = await fetchReaJobs();
      setRecent(data.jobs);
    } catch {
      /* recent list is optional */
    }
  }, []);

  useEffect(() => {
    loadRecent();
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [loadRecent]);

  const pollJob = useCallback((id: string) => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      try {
        const j = await fetchReaJob(id);
        setJob(j);
        if (j.status === "done") {
          setResult(j.result ?? null);
          setBusy(false);
          loadRecent();
          if (pollRef.current) window.clearInterval(pollRef.current);
        } else if (j.status === "error") {
          setBusy(false);
          showToast(j.error || "Analysis failed", "error");
          if (pollRef.current) window.clearInterval(pollRef.current);
        }
      } catch {
        setBusy(false);
        showToast("Lost connection to analysis job", "error");
        if (pollRef.current) window.clearInterval(pollRef.current);
      }
    }, 2000);
  }, [loadRecent, showToast]);

  const handleAnalyze = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setResult(null);
    setJob(null);
    try {
      const { job_id } = await startReaAnalysis(url.trim(), deep, language);
      setJob({ id: job_id, status: "queued", url, created_at: Date.now() / 1000 });
      pollJob(job_id);
      showToast("Analysis queued");
    } catch {
      setBusy(false);
      showToast("Could not start analysis", "error");
    }
  };

  const handleOpenRecent = async (id: string) => {
    try {
      const j = await fetchReaJob(id);
      setJob(j);
      if (j.status === "done" && j.result) setResult(j.result);
      if (j.status === "running" || j.status === "queued") {
        setBusy(true);
        pollJob(id);
      }
    } catch {
      showToast("Could not load job", "error");
    }
  };

  const handleIdeas = async () => {
    if (!topic.trim()) return;
    setIdeasBusy(true);
    try {
      const hooks = result?.hook?.text ? [result.hook.text] : [];
      const data = await fetchReaIdeas(topic.trim(), language, hooks, 10);
      setIdeas(data.ideas);
    } catch {
      showToast("Could not generate ideas", "error");
    } finally {
      setIdeasBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied");
    } catch {
      showToast("Copy failed", "error");
    }
  };

  return (
    <div>
      <Toast message={toast?.message ?? null} type={toast?.type} visible={!!toast} />

      <div className="mb-6">
        <h1 className="text-xl font-bold text-slate-100">REA Video Lab</h1>
        <p className="text-sm text-slate-400">
          Reverse-engineer a competitor video: hook, transcript, pacing, then derive your own hooks.
        </p>
      </div>

      {/* Input bar */}
      <div className="bg-slate-800 rounded-xl p-5 mb-5">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[280px]">
            <label className="text-xs text-slate-500 uppercase tracking-wide">Video URL</label>
            <Input value={url} onChange={setUrl} placeholder="https://www.youtube.com/watch?v=..." />
          </div>
          <div>
            <label className="text-xs text-slate-500 uppercase tracking-wide">Language</label>
            <Select value={language} onChange={setLanguage}>
              <option value="id">Indonesian</option>
              <option value="en">English</option>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300 pb-2">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
            Deep pacing (downloads first 60s)
          </label>
          <Button onClick={handleAnalyze} disabled={busy || !url.trim()}>
            {busy ? "Analyzing..." : "Analyze"}
          </Button>
        </div>
        {job && (
          <div className="mt-3 text-xs text-slate-400">
            Job {job.id} &middot; status:{" "}
            <span className={job.status === "done" ? "text-green-400" : job.status === "error" ? "text-red-400" : "text-yellow-400"}>
              {job.status}
            </span>
          </div>
        )}
      </div>

      {busy && !result && (
        <div className="text-center py-10 text-slate-400">
          <Spinner size={32} />
          <div className="mt-2">Fetching metadata and transcript...</div>
        </div>
      )}

      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
          {/* Meta */}
          <div className="bg-slate-800 rounded-xl p-5 lg:col-span-1">
            {result.thumbnail && (
              <img src={result.thumbnail} alt="" className="w-full rounded-lg mb-3 object-cover" />
            )}
            <div className="text-base font-semibold text-slate-100">{result.title || "Untitled"}</div>
            <div className="text-sm text-slate-400 mt-1">{result.channel}</div>
            <div className="grid grid-cols-2 gap-2 mt-4 text-sm">
              <div><span className="text-slate-500">Platform</span><div className="text-slate-200">{result.platform}</div></div>
              <div><span className="text-slate-500">Duration</span><div className="text-slate-200">{fmtTime(result.duration)}</div></div>
              <div><span className="text-slate-500">Views</span><div className="text-slate-200">{fmtNum(result.views)}</div></div>
              <div><span className="text-slate-500">Likes</span><div className="text-slate-200">{fmtNum(result.likes)}</div></div>
            </div>
            {result.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
                {result.tags.slice(0, 8).map((t) => (
                  <span key={t} className="text-xs bg-slate-700 text-slate-300 rounded px-2 py-0.5">#{t}</span>
                ))}
              </div>
            )}
          </div>

          {/* Hook + pacing */}
          <div className="bg-slate-800 rounded-xl p-5 lg:col-span-2">
            <div className="flex justify-between items-center mb-2">
              <div className="text-sm font-semibold text-slate-200">Opening Hook</div>
              <div className="text-xs text-slate-500">transcript: {result.transcript_source}</div>
            </div>
            <div className="text-slate-100 text-lg mb-2">
              {result.hook?.first_3s || result.hook?.text || "No transcript available"}
            </div>
            <div className="h-2 bg-slate-700 rounded mb-1">
              <div
                className="h-2 rounded bg-gradient-to-r from-yellow-500 to-green-500"
                style={{ width: `${Math.max(2, result.hook?.score ?? 0)}%` }}
              />
            </div>
            <div className="flex justify-between text-xs text-slate-400 mb-3">
              <span>hook score {result.hook?.score ?? 0}/100</span>
              <span>{result.hook?.words_per_second ?? 0} words/sec</span>
            </div>
            <div className="flex flex-wrap gap-1 mb-4">
              {(result.hook?.signals ?? []).map((s) => (
                <span key={s} className="text-xs bg-slate-700 text-slate-300 rounded px-2 py-0.5">{s}</span>
              ))}
            </div>

            <div className="text-sm font-semibold text-slate-200 mb-1">Pacing</div>
            {result.pacing?.available ? (
              <div className="text-sm text-slate-300">
                {result.pacing.cut_count} cuts in {result.pacing.window_seconds}s &middot;{" "}
                avg shot {result.pacing.avg_shot_seconds ?? "—"}s &middot;{" "}
                {result.pacing.cuts_per_10s} cuts/10s
              </div>
            ) : (
              <div className="text-sm text-slate-500">
                Not measured ({result.pacing?.reason || "enable deep pacing"})
              </div>
            )}
          </div>
        </div>
      )}

      {result && result.segments.length > 0 && (
        <div className="bg-slate-800 rounded-xl p-5 mb-5">
          <div className="text-sm font-semibold text-slate-200 mb-3">
            Transcript ({result.segments.length} segments)
          </div>
          <div className="max-h-64 overflow-y-auto text-sm">
            {result.segments.slice(0, 120).map((s, i) => (
              <div key={i} className="flex gap-3 py-1 border-b border-slate-700/50 last:border-0">
                <span className="text-slate-500 shrink-0 w-12">{fmtTime(s.start)}</span>
                <span className="text-slate-200">{s.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ideas */}
      <div className="bg-slate-800 rounded-xl p-5 mb-5">
        <div className="text-sm font-semibold text-slate-200 mb-3">Hook Ideas</div>
        <div className="flex flex-wrap gap-3 items-end mb-3">
          <div className="flex-1 min-w-[240px]">
            <Input value={topic} onChange={setTopic} placeholder="Topic, e.g. affiliate marketing untuk pemula" />
          </div>
          <Button onClick={handleIdeas} disabled={ideasBusy || !topic.trim()}>
            {ideasBusy ? "Generating..." : "Generate"}
          </Button>
        </div>
        {ideas.length > 0 && (
          <div className="space-y-2">
            {ideas.map((idea, i) => (
              <div key={i} className="flex items-start gap-3 bg-slate-900/60 rounded-lg px-3 py-2">
                <span className="text-xs text-slate-500 mt-1 w-16 shrink-0">{idea.angle}</span>
                <span className="text-sm text-slate-100 flex-1">{idea.hook}</span>
                <button className="text-xs text-blue-400 hover:underline" onClick={() => copy(idea.hook)}>
                  copy
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent */}
      <div className="bg-slate-800 rounded-xl p-5">
        <div className="flex justify-between items-center mb-3">
          <div className="text-sm font-semibold text-slate-200">Recent Analyses</div>
          <Button variant="ghost" onClick={loadRecent}>Refresh</Button>
        </div>
        {recent.length === 0 ? (
          <div className="text-sm text-slate-500">No analyses yet.</div>
        ) : (
          <div className="text-sm">
            {recent.slice(0, 10).map((j) => (
              <div key={j.id} className="flex gap-3 py-1.5 border-b border-slate-700/50 last:border-0">
                <span className={`w-16 shrink-0 ${j.status === "done" ? "text-green-400" : j.status === "error" ? "text-red-400" : "text-yellow-400"}`}>
                  {j.status}
                </span>
                <button className="text-slate-200 truncate flex-1 text-left hover:underline" onClick={() => handleOpenRecent(j.id)}>
                  {j.title || j.url}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
