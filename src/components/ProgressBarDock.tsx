import React, { useState } from 'react';
import { ChevronUp, ChevronDown, X, CheckCircle2, AlertCircle, Download, Trash2, Loader2 } from 'lucide-react';
import type { JobState } from '../types';
import { apiFetch, formatBytes, formatEta, formatSpeed } from '../lib/api';

interface ProgressBarDockProps {
  jobs: JobState[];
  onRefreshJobs: () => void;
  onInstallAppUpdate: (installerPath: string) => void;
}

export default function ProgressBarDock({ jobs, onRefreshJobs, onInstallAppUpdate }: ProgressBarDockProps) {
  const [expanded, setExpanded] = useState(false);

  if (jobs.length === 0) return null;

  const running = jobs.filter((j) => j.status === 'running');
  const primary = running[0] || jobs[0];
  const readyUpdate = jobs.find(
    (j) => j.kind === 'app-update' && j.status === 'done' && j.meta?.readyToInstall && j.meta?.installerPath
  );

  const handleCancel = async (id: string) => {
    try {
      await apiFetch(`/api/jobs/${id}/cancel`, { method: 'POST' });
      onRefreshJobs();
    } catch {}
  };

  const handleClear = async () => {
    try {
      await apiFetch('/api/jobs/clear', { method: 'POST' });
      onRefreshJobs();
      setExpanded(false);
    } catch {}
  };

  return (
    <div className="sticky bottom-0 z-30 border-t border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7]/95 dark:bg-[#10161f]/95 backdrop-blur-md">
      {/* Expanded Activity List */}
      {expanded && (
        <div className="max-h-72 overflow-y-auto border-b border-[#d6d0c4] dark:border-white/10 px-4 sm:px-6 py-3 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
              Background tasks ({jobs.length})
            </span>
            {running.length === 0 && (
              <button
                onClick={handleClear}
                className="inline-flex items-center gap-1 text-xs text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear finished
              </button>
            )}
          </div>
          {jobs.map((job) => (
            <div
              key={job.id}
              className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] p-3 space-y-2"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  {job.status === 'running' && <Loader2 className="w-4 h-4 text-emerald-500 animate-spin shrink-0" />}
                  {job.status === 'done' && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
                  {(job.status === 'error' || job.status === 'cancelled') && (
                    <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                  )}
                  <span className="text-sm font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
                    {job.title}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-xs tabular-nums text-[#586058] dark:text-[#8b98a9]">
                    {Math.round(job.percent)}%
                  </span>
                  {job.status === 'running' && (
                    <button
                      onClick={() => handleCancel(job.id)}
                      className="p-1 text-[#586058] hover:text-rose-500 cursor-pointer"
                      aria-label="Cancel task"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-150 ${
                    job.status === 'error' || job.status === 'cancelled'
                      ? 'bg-rose-500'
                      : job.kind === 'server-stop' && job.status === 'running'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.max(0, Math.min(100, job.percent))}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#586058] dark:text-[#8b98a9]">
                <span className="truncate">{job.error || job.phase}</span>
                <span className="font-mono tabular-nums shrink-0">
                  {job.bytesTotal > 0 ? `${formatBytes(job.bytesDone)} / ${formatBytes(job.bytesTotal)}` : ''}
                  {job.speedBps > 0 ? ` · ${formatSpeed(job.speedBps)}` : ''}
                  {job.etaSeconds ? ` · ${formatEta(job.etaSeconds)}` : ''}
                </span>
              </div>
              {job.currentItem && job.status === 'running' && (
                <p className="font-mono text-[11px] text-[#586058] dark:text-[#6f7e91] truncate">
                  {job.currentItem}
                </p>
              )}
              {job.status === 'done' && job.meta?.readyToInstall && job.meta?.installerPath && (
                <button
                  onClick={() => onInstallAppUpdate(job.meta.installerPath)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Install &amp; restart now
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Compact Always-Visible Bar */}
      <div className="px-4 sm:px-6 h-11 flex items-center justify-between gap-4">
        <button
          onClick={() => setExpanded((e) => !e)}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          {primary.status === 'running' ? (
            <Loader2 className="w-4 h-4 text-emerald-500 animate-spin shrink-0" />
          ) : primary.status === 'done' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
          )}
          <span className="text-xs font-medium text-[#151b17] dark:text-[#e8edf3] truncate">
            {running.length > 1
              ? `${primary.title} (+${running.length - 1} more)`
              : primary.title}
          </span>
          <span className="hidden md:inline text-xs text-[#586058] dark:text-[#8b98a9] truncate">
            {primary.error || primary.phase}
          </span>
        </button>

        <div className="flex items-center gap-3 shrink-0">
          {primary.status === 'running' && (
            <div className="hidden sm:flex items-center gap-2">
              <div className="w-32 h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-[width] duration-150"
                  style={{ width: `${Math.max(0, Math.min(100, primary.percent))}%` }}
                />
              </div>
              <span className="font-mono text-xs tabular-nums text-[#586058] dark:text-[#8b98a9] w-10 text-right">
                {Math.round(primary.percent)}%
              </span>
            </div>
          )}

          {readyUpdate && (
            <button
              onClick={() => onInstallAppUpdate(readyUpdate.meta.installerPath)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
            >
              Install v{readyUpdate.meta.version}
            </button>
          )}

          {running.length === 0 && (
            <button
              onClick={handleClear}
              className="text-xs text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          )}

          <button
            onClick={() => setExpanded((e) => !e)}
            className="p-1 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
            aria-label={expanded ? 'Collapse progress drawer' : 'Expand progress drawer'}
          >
            {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
