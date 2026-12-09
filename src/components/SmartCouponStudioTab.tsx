import React from 'react';
import { Bot, Cpu, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import {
  AiCouponData,
  AiFilterProfile,
  FilterConfig,
  GeminiCouponData,
  MatchItem,
  PickOption,
  SystemMode,
  YouTubeChannel
} from '../types/toto';
import { AiCouponTab } from './AiCouponTab';
import { GeminiCouponTab } from './GeminiCouponTab';

export type StudioEngineMode = 'local' | 'gemini';

interface SmartCouponStudioTabProps {
  studioMode: StudioEngineMode;
  onChangeStudioMode: (mode: StudioEngineMode) => void;
  isAdmin: boolean;
  onRequestAdminLogin: () => void;
  lastManualUpdateISO: string | null;
  isUpdatingData: boolean;
  onManualUpdateData: () => void;

  // Local statistical engine props
  matches: MatchItem[];
  ytChannels: YouTubeChannel[];
  userSelections: Record<number, PickOption[]>;
  aiCoupon: AiCouponData;
  unitPrice: number;
  onGenerateAi: (
    minTL: number,
    maxTL: number,
    strategy: 'balanced' | 'safe' | 'contrarian',
    preferredProfile?: AiFilterProfile
  ) => void;
  onSelectProfile: (profile: AiFilterProfile) => void;
  onUpdateAiFilters: (nextFilters: FilterConfig, nextSystemMode?: SystemMode) => void;
  onResetAiFilters: () => void;
  onLoadAiToBulletin: () => void;
  onSaveAiCoupon: (customName: string) => void;
  onApplyYtConsensus: () => void;

  // Gemini Live Analysis props
  geminiCoupon: GeminiCouponData | null;
  onUpdateGeminiCoupon: (data: GeminiCouponData | null) => void;
  onSaveGeminiToPool: (name: string, columns: PickOption[][]) => void;
  onLoadGeminiToBulletin: (data: {
    matches: MatchItem[];
    selections: Record<number, PickOption[]>;
    filters: FilterConfig;
    systemMode: SystemMode;
  }) => void;
  onShowToast: (msg: string) => void;
}

export const SmartCouponStudioTab: React.FC<SmartCouponStudioTabProps> = ({
  studioMode,
  onChangeStudioMode,
  isAdmin,
  onRequestAdminLogin,
  lastManualUpdateISO,
  isUpdatingData,
  onManualUpdateData,
  matches,
  ytChannels,
  userSelections,
  aiCoupon,
  unitPrice,
  onGenerateAi,
  onSelectProfile,
  onUpdateAiFilters,
  onResetAiFilters,
  onLoadAiToBulletin,
  onSaveAiCoupon,
  onApplyYtConsensus,
  geminiCoupon,
  onUpdateGeminiCoupon,
  onSaveGeminiToPool,
  onLoadGeminiToBulletin,
  onShowToast
}) => {
  return (
    <div className="space-y-4">
      {/* Unified Akıllı Kupon Stüdyosu Mode Switcher */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-3 sm:p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-emerald-600" />
            <span>Akıllı Kupon Stüdyosu</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Kotasız yerel istatistik motoru ile anında kupon üretin veya Yetkili modunda Gemini analizine geçin.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => onChangeStudioMode('local')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              studioMode === 'local'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-slate-900 hover:bg-white/70'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>Hızlı İstatistik Motoru (Kota Harcamaz)</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeStudioMode('gemini')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              studioMode === 'gemini'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-700 hover:text-slate-900 hover:bg-white/70'
            }`}
          >
            {isAdmin || geminiCoupon ? (
              <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-amber-500" />
            )}
            <span>
              {isAdmin
                ? 'Gemini Canlı Analiz (Yetkili)'
                : geminiCoupon
                  ? 'Haftanın Vitrin YZ Kuponu'
                  : 'Gemini Canlı Analiz (Yetkili)'}
            </span>
          </button>
        </div>
      </div>

      {studioMode === 'local' ? (
        <AiCouponTab
          matches={matches}
          ytChannels={ytChannels}
          geminiCoupon={geminiCoupon}
          userSelections={userSelections}
          aiCoupon={aiCoupon}
          unitPrice={unitPrice}
          onGenerateAi={onGenerateAi}
          onSelectProfile={onSelectProfile}
          onUpdateAiFilters={onUpdateAiFilters}
          onResetAiFilters={onResetAiFilters}
          onLoadAiToBulletin={onLoadAiToBulletin}
          onSaveAiCoupon={onSaveAiCoupon}
          onApplyYtConsensus={onApplyYtConsensus}
          onShowToast={onShowToast}
        />
      ) : isAdmin || geminiCoupon ? (
        <GeminiCouponTab
          isAdmin={isAdmin}
          onRequestAdminLogin={onRequestAdminLogin}
          currentMatches={matches}
          ytChannels={ytChannels}
          geminiCoupon={geminiCoupon}
          unitPrice={unitPrice}
          onUpdateGeminiCoupon={onUpdateGeminiCoupon}
          onSaveToPool={onSaveGeminiToPool}
          onLoadToBulletin={onLoadGeminiToBulletin}
          onShowToast={onShowToast}
          lastManualUpdateISO={lastManualUpdateISO}
          isUpdatingData={isUpdatingData}
          onManualUpdateData={onManualUpdateData}
        />
      ) : (
        <section className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 shadow-xs text-center max-w-2xl mx-auto space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-base sm:text-lg font-bold text-slate-900">
              Canlı YZ analizi yalnızca Yetkili modunda aktiftir
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Bu hafta için henüz kayıtlı bir Vitrin YZ Kuponu bulunmuyor. Misafir modunda{' '}
              <strong>Hızlı İstatistik Motorunu (Kota Harcamaz)</strong> sınırsız kullanabilir veya
              Yetkili Girişi yaparak yeni Gemini kuponu oluşturabilirsiniz.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onRequestAdminLogin}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shadow-xs transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Yetkili Girişi Yap</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeStudioMode('local')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors cursor-pointer"
            >
              <Bot className="w-4 h-4 text-emerald-600" />
              <span>Hızlı İstatistik Motoruna Geç</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
