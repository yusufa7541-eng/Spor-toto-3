import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, ExternalLink, QrCode, Share2, Smartphone, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { copyToClipboard } from '../utils/clipboard';

interface PWAInstallButtonProps {
  onShowToast?: (msg: string) => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ onShowToast }) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const shareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/` : '/';

  useEffect(() => {
    if (!modalOpen || !shareUrl) return;
    let cancelled = false;
    QRCode.toDataURL(shareUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: '#064e3b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalOpen, shareUrl]);

  const handleCopy = async () => {
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopied(true);
      onShowToast?.('Mobil uygulama bağlantısı kopyalandı.');
      setTimeout(() => setCopied(false), 2000);
    } else {
      onShowToast?.('Bağlantı kopyalanamadı, lütfen adres kutusundan seçip kopyalayın.');
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      await handleCopy();
      return;
    }
    try {
      await navigator.share({
        title: 'Spor Toto Analiz & Kupon',
        text: 'Spor Toto analiz ve kupon uygulamasını telefonuna indir:',
        url: shareUrl,
      });
    } catch {
      // User cancelled native share sheet
    }
  };

  // Already running in standalone installed PWA mode -> suppress install prompt
  if (isInstalled) {
    return null;
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {isInstallable ? (
          <button
            type="button"
            onClick={() => {
              void install().then((accepted) => {
                if (accepted) {
                  onShowToast?.('Uygulama ana ekranınıza kuruldu.');
                }
              });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Uygulamayı İndir</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 border border-emerald-300/40 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{isIOS ? 'iPhone’a İndir' : 'Telefona İndir'}</span>
          </button>
        )}

        {isInstallable && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Mobil Bağlantı ve QR Kod"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mobil Link</span>
          </button>
        )}
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobil Uygulama Kurulumu"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 bg-emerald-950 text-white">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="Spor Toto Analiz"
                  className="w-9 h-9 rounded-xl border border-white/20"
                />
                <div>
                  <h3 className="text-sm font-display font-bold">
                    Mobil Uygulamayı İndir &amp; Aç
                  </h3>
                  <p className="text-[11px] text-emerald-200">
                    Ana ekrana kurularak tam ekran uygulama gibi çalışır
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-emerald-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {isInIframe && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2 text-xs text-amber-900">
                  <p className="font-semibold">
                    Uygulama şu an önizleme penceresi içinde açıldığı için tarayıcı indirme butonunu gizliyor olabilir.
                  </p>
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Doğrudan Tarayıcıda Aç &amp; İndir</span>
                  </a>
                </div>
              )}

              {qrDataUrl && (
                <div className="flex flex-col items-center justify-center bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-4">
                  <img
                    src={qrDataUrl}
                    alt="Mobil Uygulama QR Kodu"
                    className="w-44 h-44 rounded-lg shadow-xs bg-white p-1.5"
                  />
                  <p className="mt-2 text-xs text-slate-600 text-center">
                    Telefonunuzun kamerasıyla QR kodu okutup doğrudan açabilirsiniz.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Mobil Açılış Bağlantısı
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopy();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shrink-0 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
                  </button>
                </div>
              </div>

              {isInstallable && (
                <button
                  type="button"
                  onClick={() => {
                    void install().then((ok) => {
                      if (ok) {
                        onShowToast?.('Uygulama ana ekranınıza kuruldu.');
                        setModalOpen(false);
                      }
                    });
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Bu Cihaza Uygulama Olarak Kur</span>
                </button>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs text-slate-700">
                {isIOS ? (
                  <>
                    <p className="font-bold text-slate-900">iPhone / iPad (Safari) Kurulumu:</p>
                    <ol className="list-decimal list-inside space-y-1 text-slate-600">
                      <li>Alt menüdeki <strong>Paylaş</strong> simgesine dokunun.</li>
                      <li>Aşağı kaydırıp <strong>Ana Ekrana Ekle</strong> seçeneğine dokunun.</li>
                      <li>Sağ üstten <strong>Ekle</strong> diyerek uygulamayı açın.</li>
                    </ol>
                  </>
                ) : (
                  <>
                    <p className="font-bold text-slate-900">Android / iOS Kurulum Adımları:</p>
                    <ol className="list-decimal list-inside space-y-1 text-slate-600">
                      <li>Bağlantıyı telefonunuzda Chrome (Android) veya Safari (iPhone) ile açın.</li>
                      <li>
                        <strong>Android:</strong> Sağ üst menüden (⋮) <strong>Ana ekrana ekle → Uygulamayı yükle</strong> seçin. (Eğer oturum korumalı geliştirici önizlemesi yerine yayınlanmış/paylaşılmış genel bağlantıdan açarsanız doğrudan uygulama ikonuyla kurulur.)
                      </li>
                      <li>
                        <strong>iPhone:</strong> Safari alt menüden <strong>Paylaş → Ana Ekrana Ekle</strong> seçin.
                      </li>
                    </ol>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      void handleNativeShare();
                    }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-colors cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Bağlantıyı Paylaş</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                >
                  Kapat
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      Çevrimdışı Mod — Kayıtlı veriler kullanılıyor.
    </div>
  );
};
