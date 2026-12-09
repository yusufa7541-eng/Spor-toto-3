import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  Tv,
  Users
} from 'lucide-react';
import {
  findChannelCommentForMatch,
  findChannelPickForMatch,
  getDefaultFavorite,
  PICK_OPTIONS
} from '../engine/totoEngine';
import { MatchItem, PickOption, YouTubeChannel } from '../types/toto';
import { TeamCrest } from './TeamCrest';

interface YoutubeTabProps {
  weekNo: number;
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  isAdmin?: boolean;
  isUpdatingData?: boolean;
  onManualUpdateData?: () => void;
  onToggleYtPick: (channelId: number, matchId: number, opt: PickOption) => void;
  onUpdateYtUrl: (channelId: number, videoUrl: string) => void;
  onUpdateYtComment: (channelId: number, matchId: number, comment: string) => void;
  onLoadChannelToBulletin: (channelId: number) => void;
  onApplyYtConsensus?: () => void;
}

export const YoutubeTab: React.FC<YoutubeTabProps> = ({
  weekNo,
  matches,
  ytChannels,
  isAdmin = false,
  isUpdatingData = false,
  onManualUpdateData,
  onToggleYtPick,
  onUpdateYtUrl,
  onUpdateYtComment,
  onLoadChannelToBulletin,
  onApplyYtConsensus
}) => {
  const [activeId, setActiveId] = useState<number>(ytChannels[0]?.id ?? 1);
  const [expandedMatchId, setExpandedMatchId] = useState<number | null>(1);

  const channel = ytChannels.find((c) => c.id === activeId) ?? ytChannels[0];

  const consensus = useMemo(() => {
    let totalSyncedPicks = 0;
    const sharedBankos: {
      match: MatchItem;
      pick: PickOption;
      voters: number;
      totalVoters: number;
    }[] = [];
    const surpriseSplits: {
      match: MatchItem;
      counts: Record<PickOption, number>;
      voters: number;
      spreadScore: number;
    }[] = [];

    for (const m of matches) {
      const counts: Record<PickOption, number> = { '1': 0, X: 0, '2': 0 };
      let voters = 0;
      let strictBankoAgree: PickOption | null = null;
      let allSameBanko = true;

      for (const ch of ytChannels) {
        const arr = findChannelPickForMatch(ch, m, weekNo);
        if (arr.length > 0) {
          voters++;
          totalSyncedPicks++;
          arr.forEach((o) => {
            counts[o]++;
          });
          if (arr.length === 1) {
            if (strictBankoAgree === null) strictBankoAgree = arr[0];
            else if (strictBankoAgree !== arr[0]) allSameBanko = false;
          } else {
            allSameBanko = false;
          }
        }
      }

      if (voters === 0) continue;

      const sorted = PICK_OPTIONS.map((o) => [o, counts[o]] as [PickOption, number]).sort(
        (a, b) => b[1] - a[1]
      );
      const topPick = sorted[0][0];
      const topVotes = sorted[0][1];
      const fav = getDefaultFavorite(m);

      // Shared banko: >= 2 channels agree cleanly on the same pick as consensus banko
      if (voters >= 2 && ((allSameBanko && strictBankoAgree) || (topVotes === voters && sorted[1][1] === 0))) {
        sharedBankos.push({
          match: m,
          pick: topPick,
          voters: topVotes,
          totalVoters: ytChannels.length
        });
      }

      // Disagreement / surprise split: channels vote for >= 2 distinct outcomes or lean away from public favorite
      const distinctOutcomes = PICK_OPTIONS.filter((o) => counts[o] > 0).length;
      if (distinctOutcomes >= 2 || (counts[fav] < voters && voters >= 2)) {
        const nonFavVotes = PICK_OPTIONS.filter((o) => o !== fav).reduce((a, o) => a + counts[o], 0);
        const spreadScore = distinctOutcomes * 10 + nonFavVotes * 4 + counts.X * 2;
        surpriseSplits.push({
          match: m,
          counts,
          voters,
          spreadScore
        });
      }
    }

    surpriseSplits.sort((a, b) => b.spreadScore - a.spreadScore);

    return {
      totalSyncedPicks,
      sharedBankos: sharedBankos.slice(0, 6),
      surpriseSplits: surpriseSplits.slice(0, 6)
    };
  }, [matches, ytChannels, weekNo]);

  if (!channel) return null;

  const pickedMatchesCount = matches.filter(
    (m) => findChannelPickForMatch(channel, m, weekNo).length > 0
  ).length;
  const weekLabel = weekNo > 0 ? `${weekNo}. Hafta` : 'Güncel Hafta';

  return (
    <div className="space-y-5">
      {/* Yorumcu Konsensüsü & Week Isolation Banner */}
      <section className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-600" />
              <span>Yorumcu Konsensüsü · {weekLabel}</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Tahminler yalnızca aktif hafta videolarından Ev Sahibi – Deplasman takım adlarıyla eşleştirilir; eski hafta verileri gösterilmez.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {consensus.totalSyncedPicks > 0 && onApplyYtConsensus && (
              <button
                type="button"
                onClick={onApplyYtConsensus}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>Konsensüsü Bültene Aktar</span>
              </button>
            )}
            {isAdmin && onManualUpdateData && (
              <button
                type="button"
                disabled={isUpdatingData}
                onClick={onManualUpdateData}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isUpdatingData ? 'animate-spin' : ''}`} />
                <span>{isUpdatingData ? 'Taranıyor...' : 'Verileri Güncelle'}</span>
              </button>
            )}
          </div>
        </div>

        {consensus.totalSyncedPicks === 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Henüz {weekNo > 0 ? `${weekNo}. hafta` : 'bu hafta'} için YouTube analizi güncellenmedi. Yeni hafta videoları yayınlandığında “Verileri Güncelle” ile taranır veya aşağıdan elle girebilirsiniz.
              </span>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Shared Bankos */}
            <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-bold text-emerald-900">
                Ortak Bankolar ({consensus.sharedBankos.length})
              </div>
              {consensus.sharedBankos.length === 0 ? (
                <p className="text-xs text-slate-600">
                  Kanalların tek tercih üzerinde tam uzlaştığı ortak banko henüz oluşmadı.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {consensus.sharedBankos.map(({ match, pick, voters, totalVoters }) => (
                    <div
                      key={match.id}
                      className="flex items-center justify-between gap-2 text-xs bg-white border border-emerald-200/70 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 font-medium text-slate-900">
                        <span className="font-mono text-slate-400 shrink-0">{match.id}.</span>
                        <TeamCrest name={match.home} size="xs" />
                        <span className="truncate">{match.home} – {match.away}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 tabular-nums font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[11px]">
                          {pick}
                        </span>
                        <span className="text-[11px] text-emerald-800 font-semibold">
                          {voters}/{totalVoters}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Most Disagreed / Surprise Split Matches */}
            <div className="bg-amber-50/60 border border-amber-200/80 rounded-xl p-3.5 space-y-2">
              <div className="text-xs font-bold text-amber-900">
                En Çok Ayrışılan Sürpriz Maçlar ({consensus.surpriseSplits.length})
              </div>
              {consensus.surpriseSplits.length === 0 ? (
                <p className="text-xs text-slate-600">
                  Yorumcular arasında belirgin sürpriz ayrışması olan maç henüz tespit edilmedi.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {consensus.surpriseSplits.map(({ match, counts }) => (
                    <div
                      key={match.id}
                      className="flex items-center justify-between gap-2 text-xs bg-white border border-amber-200/70 rounded-lg px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 font-medium text-slate-900">
                        <span className="font-mono text-slate-400 shrink-0">{match.id}.</span>
                        <TeamCrest name={match.home} size="xs" />
                        <span className="truncate">{match.home} – {match.away}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0 tabular-nums font-mono text-[11px]">
                        <span className="text-emerald-700 font-bold">1:{counts['1']}</span>
                        <span className="text-amber-700 font-bold">X:{counts.X}</span>
                        <span className="text-blue-700 font-bold">2:{counts['2']}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Channel Selector */}
      <div className="bg-white border border-slate-200/90 shadow-xs rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {ytChannels.map((ch) => {
            const active = ch.id === channel.id;
            const count = matches.filter((m) => findChannelPickForMatch(ch, m, weekNo).length > 0).length;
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
                  {channel.name} · {weekLabel} Kuponu
                </span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {channel.summary || 'Bu hafta için henüz video başlığı yok'} · {pickedMatchesCount} maçta tercih girildi
                {channel.videoPublishedAt && (
                  <span className="tabular-nums text-slate-500">
                    {' '}
                    · Video:{' '}
                    {new Date(channel.videoPublishedAt).toLocaleDateString('tr-TR', {
                      day: '2-digit',
                      month: '2-digit'
                    })}
                  </span>
                )}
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
            const pArr = findChannelPickForMatch(channel, m, weekNo);
            const isOpen = expandedMatchId === m.id;
            const comment = findChannelCommentForMatch(channel, m, weekNo);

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
