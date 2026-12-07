import React, { useState } from 'react';
import { ArrowRight, ExternalLink, MessageSquare, Tv } from 'lucide-react';
import { PICK_OPTIONS } from '../engine/totoEngine';
import { MatchItem, PickOption, YouTubeChannel } from '../types/toto';
import { TeamCrest } from './TeamCrest';

interface YoutubeTabProps {
  weekNo: number;
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  onToggleYtPick: (channelId: number, matchId: number, opt: PickOption) => void;
  onUpdateYtUrl: (channelId: number, videoUrl: string) => void;
  onUpdateYtComment: (channelId: number, matchId: number, comment: string) => void;
  onLoadChannelToBulletin: (channelId: number) => void;
}

export const YoutubeTab: React.FC<YoutubeTabProps> = ({
  weekNo,
  matches,
  ytChannels,
  onToggleYtPick,
  onUpdateYtUrl,
  onUpdateYtComment,
  onLoadChannelToBulletin
}) => {
  const [activeId, setActiveId] = useState<number>(ytChannels[0]?.id ?? 1);
  const [expandedMatchId, setExpandedMatchId] = useState<number | null>(1);

  const channel = ytChannels.find((c) => c.id === activeId) ?? ytChannels[0];
  if (!channel) return null;

  const pickedMatchesCount = matches.filter((m) => (channel.picks[m.id] ?? []).length > 0).length;

  return (
    <div className="space-y-5">
      {/* Channel Selector */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ytChannels.map((ch) => {
            const active = ch.id === channel.id;
            const count = matches.filter((m) => (ch.picks[m.id] ?? []).length > 0).length;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveId(ch.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                {ch.name} ({count}/15)
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => onLoadChannelToBulletin(channel.id)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>Bu Kuponu Bültene Yükle</span>
        </button>
      </div>

      {/* Active Channel Details & 15-Match Picks */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 bg-slate-50/60 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Tv className="w-4 h-4 text-rose-600" />
                <span>
                  {channel.name} · {weekNo}. Hafta Kuponu
                </span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {channel.summary} · {pickedMatchesCount} maçta tercih girildi
              </p>
            </div>

            <a
              href={channel.videoUrl || channel.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              <span>Kanal / Video</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={`yt-url-${channel.id}`} className="text-xs font-medium text-slate-600">
              Video Linki:
            </label>
            <input
              id={`yt-url-${channel.id}`}
              type="url"
              value={channel.videoUrl}
              onChange={(e) => onUpdateYtUrl(channel.id, e.target.value)}
              placeholder="Haftalık YouTube video bağlantısını yapıştırın..."
              className="flex-1 min-w-[240px] text-xs bg-white border border-slate-300 focus:border-emerald-600 focus:outline-none rounded-lg px-3 py-1.5 text-slate-900 placeholder-slate-400"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-200/80">
          {matches.map((m) => {
            const pArr = channel.picks[m.id] ?? [];
            const isOpen = expandedMatchId === m.id;
            const comment = channel.comments[m.id] ?? '';

            return (
              <div key={m.id} className={isOpen ? 'bg-emerald-50/40' : ''}>
                <div className="px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-slate-50/90 transition-colors">
                  <button
                    type="button"
                    onClick={() => setExpandedMatchId(isOpen ? null : m.id)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <span className="w-7 h-7 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono font-bold text-slate-700 flex items-center justify-center shrink-0">
                      {m.id}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0 text-sm font-semibold text-slate-900">
                        <TeamCrest name={m.home} size="xs" />
                        <span className="truncate">{m.home}</span>
                        <span className="text-slate-400 font-normal shrink-0">–</span>
                        <TeamCrest name={m.away} size="xs" />
                        <span className="truncate">{m.away}</span>
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-2 mt-0.5">
                        <span className="tabular-nums">{m.date}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <MessageSquare className="w-3 h-3" />
                          <span>{isOpen ? 'Yorumu Gizle' : comment ? 'Yorumu Gör' : 'Yorum Ekle'}</span>
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {PICK_OPTIONS.map((opt) => {
                      const active = pArr.includes(opt);
                      const activeCls =
                        opt === '1'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : opt === 'X'
                            ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                            : 'bg-blue-600 text-white border-blue-600 shadow-xs';
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => onToggleYtPick(channel.id, m.id, opt)}
                          className={`w-9 h-9 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                            active
                              ? activeCls
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {isOpen && (
                  <div className="px-4 pb-4 pt-1">
                    <textarea
                      rows={2}
                      value={comment}
                      onChange={(e) => onUpdateYtComment(channel.id, m.id, e.target.value)}
                      placeholder={`${channel.name} kanalının ${m.home} – ${m.away} maçı hakkındaki yorumunu girin...`}
                      className="w-full text-xs bg-white border border-slate-300 focus:border-emerald-600 focus:outline-none rounded-xl p-3 text-slate-900 placeholder-slate-400"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
