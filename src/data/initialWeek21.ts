import { FilterConfig, MatchItem, YouTubeChannel } from '../types/toto';

export const INITIAL_WEEK_NO = 21;

export const INITIAL_MATCHES: MatchItem[] = [
  {
    id: 1,
    league: 'EU',
    date: '08.12 23:00',
    home: 'AEK Athens',
    away: 'Galatasaray',
    pct: { '1': 19, 'X': 21, '2': 60 },
    standings: { home: 'Avrupa Kupası • İç saha', away: 'Avrupa Kupası • Deplasman' },
    form: { home: ['G', 'B', 'G', 'M', 'G'], away: ['G', 'G', 'G', 'B', 'G'] },
    highlights: [
      'Galatasaray %60 halkoyu ile deplasmanda favori konumda.',
      'AEK Athens iç sahada tempolu baskı kurabilen bir ekip (%19 / %21).'
    ],
    missing: { home: 'Güncel maç önü kadrosu kontrol edilmeli.', away: 'Avrupa deplasmanı kadro durumu.' },
    note: 'Zorlu Atina deplasmanında Galatasaray favori görünse de X2 veya 1-2 çifte değerlendirilebilir.'
  },
  {
    id: 2,
    league: 'EU',
    date: '08.12 23:00',
    home: 'AS Roma',
    away: 'Sporting Lizbon',
    pct: { '1': 70, 'X': 18, '2': 12 },
    standings: { home: 'Avrupa • İç saha güçlü', away: 'Portekiz • Deplasman' },
    form: { home: ['G', 'G', 'B', 'G', 'M'], away: ['G', 'B', 'G', 'G', 'M'] },
    highlights: [
      'Roma iç sahada %70 oynanma oranıyla haftanın öne çıkan favorilerinden.',
      'Sporting geçiş hücumlarında tehlikeli olsa da Olimpico atmosferi ağır basıyor.'
    ],
    missing: { home: 'Maç önü eksikler takip edilmeli.', away: 'Maç önü eksikler takip edilmeli.' },
    note: 'Roma iç saha avantajı ve kadro kalitesiyle banko 1 adayları arasında.'
  },
  {
    id: 3,
    league: 'EU',
    date: '08.12 23:00',
    home: 'Aston Villa',
    away: 'Paris Saint Germain',
    pct: { '1': 13, 'X': 15, '2': 72 },
    standings: { home: 'Premier League • Villa Park', away: 'Ligue 1 • Zirve' },
    form: { home: ['G', 'M', 'G', 'B', 'G'], away: ['G', 'G', 'G', 'B', 'G'] },
    highlights: [
      'PSG %72 ile deplasmanda güçlü favori olarak görülüyor.',
      'Aston Villa iç sahada açık futbol oynuyor; gollü ve taraf bahsine yatkın.'
    ],
    missing: { home: 'Kadro durumu maç günü netleşecek.', away: 'Kadro durumu maç günü netleşecek.' },
    note: 'Villa Park’ta PSG favori olsa da sürpriz arayanlar 1-2 seçeneğini düşünebilir.'
  },
  {
    id: 4,
    league: 'EU',
    date: '08.12 23:00',
    home: 'Barcelona',
    away: 'Manchester City',
    pct: { '1': 71, 'X': 17, '2': 12 },
    standings: { home: 'La Liga • Liderlik yarışı', away: 'Premier League • Zirve takibi' },
    form: { home: ['G', 'G', 'G', 'G', 'B'], away: ['G', 'B', 'G', 'M', 'G'] },
    highlights: [
      'Barcelona %71 ile halkoyunda önde; ancak dev eşleşme her sonuca açık.',
      'Manchester City deplasmanda topa sahip olma gücüyle ters sonuç üretebilir.'
    ],
    missing: { home: 'Kritik kilit oyuncuların durumu izleniyor.', away: 'Kritik rotasyon kararları.' },
    note: 'Haftanın dev maçı; tek banko riskli olabilir, 1-2 veya kapalı tercih güvenliği artırır.'
  },
  {
    id: 5,
    league: 'EU',
    date: '08.12 23:00',
    home: 'Manchester United',
    away: 'Leipzig',
    pct: { '1': 51, 'X': 20, '2': 29 },
    standings: { home: 'Premier League • Old Trafford', away: 'Bundesliga • Üst sıra' },
    form: { home: ['B', 'G', 'M', 'G', 'B'], away: ['G', 'B', 'G', 'M', 'G'] },
    highlights: [
      'Old Trafford’da ev sahibi %51 ile ufak bir üstünlüğe sahip.',
      'Leipzig geçiş oyununda hızlı; %29 deplasman ihtimali yabana atılmamalı.'
    ],
    missing: { home: 'Savunma hattı kontrolleri.', away: 'Hücum hattı kontrolleri.' },
    note: 'İki takımın da savunma zaafiyeti nedeniyle 1-2 veya 1X2 seçenekleri öne çıkıyor.'
  },
  {
    id: 6,
    league: 'EU',
    date: '08.12 23:00',
    home: 'Napoli',
    away: 'Club Brugge',
    pct: { '1': 67, 'X': 19, '2': 14 },
    standings: { home: 'Serie A • Üst sıra', away: 'Belçika • Zirve' },
    form: { home: ['G', 'B', 'G', 'G', 'M'], away: ['G', 'G', 'B', 'G', 'G'] },
    highlights: [
      'Napoli iç sahada %67 ile favori; Club Brugge formda hücum hattıyla tehlike yaratabilir.',
      'Sürpriz oranı %33 toplamıyla çifte şans için cazip.'
    ],
    missing: { home: 'Maç önü eksikler kontrol edilmeli.', away: 'Maç önü eksikler kontrol edilmeli.' },
    note: 'Napoli favori olsa da Club Brugge formda; bütçeye göre 1X veya kapalı düşünülebilir.'
  },
  {
    id: 7,
    league: 'EU',
    date: '09.12 20:45',
    home: 'Real Betis',
    away: 'Como 1907',
    pct: { '1': 41, 'X': 26, '2': 33 },
    standings: { home: 'La Liga • Orta-üst sıra', away: 'Serie A • Formda çıkış' },
    form: { home: ['B', 'G', 'B', 'M', 'G'], away: ['G', 'B', 'G', 'B', 'G'] },
    highlights: [
      'Bültenin en dengeli maçlarından (%41 / %26 / %33).',
      'İki takım da yüksek beraberlik (%26) potansiyeline sahip.'
    ],
    missing: { home: 'Resmi eksik listesi bekleniyor.', away: 'Resmi eksik listesi bekleniyor.' },
    note: 'Dengeli güçler; X veya 1X / kapalı tercih için en doğal adaylardan biri.'
  },
  {
    id: 8,
    league: 'EU',
    date: '09.12 23:00',
    home: 'Arsenal',
    away: 'Real Madrid',
    pct: { '1': 26, 'X': 28, '2': 46 },
    standings: { home: 'Premier League • Şampiyonluk yarışı', away: 'La Liga • Şampiyonluk yarışı' },
    form: { home: ['G', 'G', 'B', 'G', 'G'], away: ['G', 'M', 'G', 'G', 'B'] },
    highlights: [
      'Real Madrid %46 ile hafif önde; Arsenal %26 ve beraberlik %28 ile tamamen ortada.',
      'Erken tur veya dev eşleşme dengesi nedeniyle her sonuç mümkün.'
    ],
    missing: { home: 'Sakat/cezalı durumu kontrol edilmeli.', away: 'Sakat/cezalı durumu kontrol edilmeli.' },
    note: 'Üç ihtimale de yakın dev maç; 1-2 veya X2 ile korunmalı.'
  },
  {
    id: 9,
    league: 'EU',
    date: '09.12 23:00',
    home: 'B. Dortmund',
    away: 'Inter',
    pct: { '1': 41, 'X': 29, '2': 30 },
    standings: { home: 'Bundesliga • Sarı Duvar', away: 'Serie A • Zirve' },
    form: { home: ['G', 'M', 'G', 'B', 'G'], away: ['G', 'G', 'B', 'G', 'G'] },
    highlights: [
      'Oran dağılımı %41 / %29 / %30 ile neredeyse eşit.',
      'Inter deplasmanda kontrollü oyunla puan almaya yatkın.'
    ],
    missing: { home: 'Kadro güncellemeleri izleniyor.', away: 'Kadro güncellemeleri izleniyor.' },
    note: 'Yüksek beraberlik ihtimali (%29) ile kapalı veya X2 adayı.'
  },
  {
    id: 10,
    league: 'EU',
    date: '09.12 23:00',
    home: 'LASK',
    away: 'Fenerbahçe',
    pct: { '1': 27, 'X': 21, '2': 52 },
    standings: { home: 'Avusturya • İç saha', away: 'Süper Lig / Avrupa • Zirve' },
    form: { home: ['G', 'B', 'M', 'G', 'B'], away: ['G', 'G', 'B', 'G', 'G'] },
    highlights: [
      'Fenerbahçe %52 ile favori olsa da soğuk Avusturya deplasmanında sürpriz riski mevcut.',
      'YouTube yorumlarında 1X ve 1-2 değerlendirmeleri öne çıkıyor.'
    ],
    missing: { home: 'Maç günü kadro listesi.', away: 'Rotasyon ve kart sınırları izlenmeli.' },
    note: 'Fenerbahçe favori ancak tek başına bırakmak istemeyenler X2 veya 1-2 ile destekleyebilir.'
  },
  {
    id: 11,
    league: 'EU',
    date: '09.12 23:00',
    home: 'PSV',
    away: 'Atletico Madrid',
    pct: { '1': 15, 'X': 15, '2': 70 },
    standings: { home: 'Eredivisie • Üst sıra', away: 'La Liga • Zirve takibi' },
    form: { home: ['G', 'B', 'M', 'G', 'B'], away: ['G', 'G', 'G', 'B', 'G'] },
    highlights: [
      'Atletico Madrid %70 halkoyu ile net deplasman favorisi.',
      'Savunma disiplini yüksek Atletico deplasmanda hata yapmıyor.'
    ],
    missing: { home: 'Kadro kontrolü önerilir.', away: 'Kadro kontrolü önerilir.' },
    note: 'Atletico Madrid (2) haftanın en net deplasman banko adaylarından.'
  },
  {
    id: 12,
    league: 'EU',
    date: '09.12 23:00',
    home: 'RC Lens',
    away: 'Bodo Glimt',
    pct: { '1': 26, 'X': 24, '2': 50 },
    standings: { home: 'Ligue 1 • Orta-üst sıra', away: 'Norveç • Hücum gücü yüksek' },
    form: { home: ['B', 'M', 'G', 'B', 'M'], away: ['G', 'G', 'G', 'B', 'G'] },
    highlights: [
      'Bodo Glimt hızlı geçiş oyunuyla %50 oynanma oranına ulaşmış durumda.',
      'Lens iç sahada fizik gücüyle reaksiyon verebilir.'
    ],
    missing: { home: 'Maç önü güncellemeler.', away: 'Maç önü güncellemeler.' },
    note: 'Bodo Glimt önde görünse de Lens iç saha reaksiyonu için 1-2 veya X2 düşünülebilir.'
  },
  {
    id: 13,
    league: 'EU',
    date: '09.12 23:00',
    home: 'Stuttgart',
    away: 'Lille',
    pct: { '1': 64, 'X': 22, '2': 14 },
    standings: { home: 'Bundesliga • İç saha tempolu', away: 'Ligue 1 • Savunma direnci' },
    form: { home: ['G', 'G', 'B', 'G', 'M'], away: ['B', 'G', 'B', 'M', 'G'] },
    highlights: [
      'Stuttgart taraftar desteğiyle %64 favori.',
      'Lille deplasmanlarda beraberliği (%22) zorlayabilen disiplinli bir takım.'
    ],
    missing: { home: 'Sakat/cezalı kontrolü.', away: 'Sakat/cezalı kontrolü.' },
    note: 'Stuttgart iç sahada 1 adım önde; garanti arayanlar 1X yapabilir.'
  },
  {
    id: 14,
    league: 'EU',
    date: '10.12 23:00',
    home: 'B. Leverkusen',
    away: 'Beşiktaş',
    pct: { '1': 73, 'X': 15, '2': 12 },
    standings: { home: 'Bundesliga • BayArena', away: 'Süper Lig / Avrupa • Deplasman' },
    form: { home: ['G', 'G', 'G', 'B', 'G'], away: ['G', 'B', 'M', 'G', 'B'] },
    highlights: [
      'Leverkusen %73 oynanma oranıyla güçlü ev sahibi.',
      'Taktiksel sürpriz ihtimali için bazı kanallar kapalı değerlendirmeyi öneriyor.'
    ],
    missing: { home: 'Maç önü eksikler.', away: 'Deplasman kadrosu kontrol edilmeli.' },
    note: 'Leverkusen net favori; duygusal tercih veya sürpriz kovalamada X2 / kapalı alternatif.'
  },
  {
    id: 15,
    league: 'EU',
    date: '10.12 20:45',
    home: 'Trabzonspor',
    away: 'Jablonec',
    pct: { '1': 86, 'X': 8, '2': 6 },
    standings: { home: 'Süper Lig / Avrupa • Papara Park', away: 'Çekya • Deplasman' },
    form: { home: ['G', 'G', 'B', 'G', 'G'], away: ['M', 'B', 'M', 'G', 'M'] },
    highlights: [
      'Bültenin en yüksek oynanma oranlı favorisi (%86 Trabzonspor).',
      'Kupon maliyetini düşürmek için doğal Banko 1 adayı.'
    ],
    missing: { home: 'Maç önü güncellemeler.', away: 'Maç önü güncellemeler.' },
    note: 'Papara Park’ta Trabzonspor %86 ile haftanın en net bankosu.'
  }
];

export const INITIAL_YOUTUBE_CHANNELS: YouTubeChannel[] = [
  {
    id: 1,
    name: 'Asistics',
    handle: '@atisticstv',
    url: 'https://www.youtube.com/@atisticstv',
    videoUrl: 'https://www.youtube.com/watch?v=xiAgRyI1IuU',
    summary: '20. Haftada da Hedef Aynı! Spor Toto Tahminleri (#StExtra)',
    picks: {
      10: ['1', 'X'],
      14: ['1', 'X', '2']
    },
    comments: {
      10: 'LASK, Fenerbahçe karşısında sürpriz yapabilecek bir takım ve form durumları onları evlerinde avantajlı kılıyor, en azından beraberlik çıkarabilirler.',
      14: 'B. Leverkusen ile Beşiktaş arasındaki mücadele taktiksel olarak tamamen ortada, her türlü sonuca açık görünüyor.'
    }
  },
  {
    id: 2,
    name: 'Bankobey',
    handle: '@bankobey',
    url: 'https://www.youtube.com/@bankobey',
    videoUrl: 'https://www.youtube.com/watch?v=_bpvYq1y0qg',
    summary: 'Spor Toto 21. Hafta Tahminleri — Sürprize Devam!',
    picks: {
      1: ['1', '2'],
      2: ['1'],
      3: ['1', '2'],
      4: ['1', '2'],
      5: ['1', '2'],
      6: ['X', '2'],
      7: ['X'],
      8: ['1', '2'],
      9: ['2'],
      10: ['1', '2'],
      11: ['2'],
      12: ['2'],
      13: ['1'],
      14: ['1'],
      15: ['1']
    },
    comments: {
      1: "Galatasaray'ın Avrupa'daki başarıları ortada olsa da AEK deplasmanı zor; 1-2 alındı.",
      2: 'Roma bu sezon çok farklı ve daha iyi bir kadro kurdu, kazanmalı.',
      3: "Unai Emery'nin eski takımına karşı ekstra motivasyonuyla 1-2 alındı.",
      4: 'Barcelona sistem takımı olsa da City karşısında son anda 1-2 tercih edildi.',
      5: "Manchester United'ın geçiş oyunundaki dalgalanmaları nedeniyle 1-2 alındı.",
      6: "Club Brugge'ün hücum hattı sebebiyle X-2 çifte şans alındı.",
      7: 'İki takım da dengeli puan topladı, beraberlik ihtimali çok yüksek.',
      8: 'Arsenal ve Real Madrid eşleşmesinde 1-2 seçeneği tercih edildi.',
      9: "Inter'in deplasman disiplini nedeniyle tercih 2 oldu.",
      10: "LASK'a puan lazım ve Fenerbahçe'den puan alabilirler; 1-2 seçildi.",
      11: "Atletico Madrid'in kazanması gerekiyor, tercih 2.",
      12: 'Bodo geçiş oyunuyla Lens deplasmanında kazanabilir.',
      13: 'Stuttgart dolu tribünler önünde 1-2 adım önde.',
      14: "Beşiktaş zorlasa da Leverkusen'in kazanacağı düşünülüyor.",
      15: 'Trabzonspor ilk 8 hedefi için bu maçı kazanmalı.'
    }
  },
  {
    id: 3,
    name: 'Sinan Serper',
    handle: '@sinanserpen',
    url: 'https://www.youtube.com/@sinanserpen',
    videoUrl: 'https://www.youtube.com/watch?v=dtxM3l9_IIU',
    summary: 'Spor Toto 20/21. Hafta Değerlendirmeleri',
    picks: {
      10: ['1', 'X', '2'],
      12: ['1'],
      14: ['1', 'X', '2'],
      15: ['1']
    },
    comments: {
      10: 'LASK - Fenerbahçe maçı yüksek riskli eşleşme olarak kapalı tutuldu.',
      12: 'RC Lens iç saha avantajıyla öne alındı.',
      14: 'B. Leverkusen - Beşiktaş karşılaşması sürprize açık görülerek kapatıldı.',
      15: 'Trabzonspor iç sahada net banko.'
    }
  },
  {
    id: 4,
    name: 'İddabilir TV',
    handle: '@iddaabilirtv',
    url: 'https://www.youtube.com/@iddaabilirtv',
    videoUrl: 'https://www.youtube.com/watch?v=5Y0rIuvJR1E',
    summary: 'Haftalık Spor Toto & İddaa Bülten Yorumu',
    picks: {},
    comments: {}
  }
];

export function createDefaultFilters(matches: MatchItem[]): FilterConfig {
  const trCount = matches.filter((m) => m.league === 'TR').length;
  const euCount = matches.filter((m) => m.league === 'EU').length;

  return {
    totalSurpMin: 2,
    totalSurpMax: 8,
    drawMin: 1,
    drawMax: 5,
    upsetMin: 0,
    upsetMax: 4,
    homeMin: 3,
    homeMax: 11,
    awayMin: 1,
    awayMax: 8,
    trSurpMin: trCount > 0 ? Math.min(1, trCount) : 0,
    trSurpMax: trCount,
    trDrawMin: 0,
    trDrawMax: trCount,
    euSurpMin: euCount >= 4 ? 1 : 0,
    euSurpMax: euCount,
    euDrawMin: 0,
    euDrawMax: euCount,
    maxSeq1: 4,
    maxSeqX: 2,
    maxSeq2: 3,
    seqExcludeBanko: true,
    customMin: 0,
    customMax: matches.length,
    excludePlayedColumns: false
  };
}

const TR_TEAMS = [
  'galatasaray', 'fenerbahçe', 'fenerbahce', 'beşiktaş', 'besiktas', 'trabzonspor',
  'başakşehir', 'basaksehir', 'samsunspor', 'göztepe', 'goztepe', 'konyaspor',
  'antalyaspor', 'alanyaspor', 'kasımpaşa', 'kasimpasa', 'rizespor', 'gaziantep',
  'kayserispor', 'eyüpspor', 'eyupspor', 'kocaelispor', 'gençlerbirliği',
  'genclerbirligi', 'amed', 'erzurumspor', 'çorum', 'corum', 'bodrum', 'sivasspor',
  'hatayspor', 'adana demirspor', 'pendikspor', 'ankaragücü', 'ankaragucu'
];

export function detectLeague(home: string, away: string, index: number): 'TR' | 'EU' {
  const h = home.toLowerCase();
  const a = away.toLowerCase();
  const hTr = TR_TEAMS.some((t) => h.includes(t));
  const aTr = TR_TEAMS.some((t) => a.includes(t));
  if (hTr && aTr) return 'TR';
  if (hTr || aTr) return 'EU'; // Turkish team against foreign club = European competition
  return index < 9 && hTr ? 'TR' : 'EU';
}

export function parseBulletinText(raw: string): MatchItem[] | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 15) return null;

  const parsed: MatchItem[] = [];
  for (let i = 0; i < 15; i++) {
    let line = lines[i].replace(/^\d+[.)\-:\s]+/, '').trim();

    // Extract percentages if present at end like "45 30 25" or "%45 %30 %25"
    let pct = { '1': 40, X: 28, '2': 32 };
    const pctMatch = line.match(/(?:%?\s*(\d{1,2}))\s+(?:%?\s*(\d{1,2}))\s+(?:%?\s*(\d{1,2}))\s*$/);
    if (pctMatch) {
      const p1 = parseInt(pctMatch[1], 10);
      const px = parseInt(pctMatch[2], 10);
      const p2 = parseInt(pctMatch[3], 10);
      if (p1 + px + p2 >= 95 && p1 + px + p2 <= 105) {
        pct = { '1': p1, X: px, '2': p2 };
        line = line.slice(0, pctMatch.index).trim();
      }
    }

    // Extract optional date/time like "08.12 23:00"
    let dateStr = 'Hafta Sonu';
    const dtMatch = line.match(/(\d{1,2}\.\d{1,2}(?:\s+\d{1,2}:\d{2})?)\s*$/);
    if (dtMatch) {
      dateStr = dtMatch[1];
      line = line.slice(0, dtMatch.index).trim();
    }

    const parts = line.split(/\s*[-–—]\s*|\s+vs\.?\s+/i);
    if (parts.length < 2) return null;

    const home = parts[0].trim();
    const away = parts.slice(1).join(' - ').trim();
    if (!home || !away) return null;

    parsed.push({
      id: i + 1,
      league: detectLeague(home, away, i),
      date: dateStr,
      home,
      away,
      pct,
      standings: { home: 'Güncel bülten', away: 'Güncel bülten' },
      form: { home: ['G', 'B', 'G', 'M', 'B'], away: ['B', 'M', 'G', 'B', 'G'] },
      highlights: [`${home} – ${away} karşılaşması özel bültenden eklendi.`],
      missing: { home: 'Kadro durumu maç önü güncellenir.', away: 'Kadro durumu maç önü güncellenir.' },
      note: `${home} ile ${away} arasındaki karşılaşma için oran ve form dağılımı.`
    });
  }

  return parsed;
}
