import React, { useEffect, useState } from 'react';
import { apiFetch } from '../utils/api';

interface TeamCrestProps {
  name: string;
  size?: '2xs' | 'xs' | 'sm' | 'md' | 'lg';
}

function normalizeClubKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Verified official club IDs on ESPN CDN (https://a.espncdn.com/i/teamlogos/soccer/500/{id}.png)
const OFFICIAL_ESPN_TEAM_IDS: Array<[string[], string]> = [
  // Türkiye Süper Lig & 1. Lig
  [['galatasaray'], '432'],
  [['fenerbahce'], '436'],
  [['besiktas'], '1895'],
  [['trabzonspor', 'trabzon'], '997'],
  [['basaksehir', 'istanbul basaksehir'], '7914'],
  [['samsunspor', 'samsun'], '11429'],
  [['goztepe'], '789'],
  [['kocaelispor', 'kocaeli'], '995'],
  [['kasimpasa'], '6870'],
  [['konyaspor', 'konya'], '7648'],
  [['antalyaspor', 'antalya'], '3794'],
  [['alanyaspor', 'alanya'], '9078'],
  [['rizespor', 'caykur rizespor', 'rize'], '7656'],
  [['gaziantep'], '20070'],
  [['kayserispor', 'kayseri'], '3643'],
  [['eyupspor', 'eyup'], '20729'],
  [['genclerbirligi'], '996'],
  [['karagumruk', 'fatih karagumruk'], '20736'],
  [['sivasspor', 'sivas'], '3691'],
  [['hatayspor', 'hatay'], '20737'],
  [['adana demirspor'], '20765'],
  [['bodrum'], '22321'],
  [['pendikspor', 'pendik'], '9104'],
  [['ankaragucu'], '2429'],
  [['amed'], '132335'],

  // Premier League
  [['arsenal'], '359'],
  [['aston villa'], '362'],
  [['brighton'], '331'],
  [['chelsea'], '363'],
  [['everton'], '368'],
  [['liverpool'], '364'],
  [['manchester city', 'man city'], '382'],
  [['manchester united', 'man utd'], '360'],
  [['newcastle'], '361'],
  [['tottenham', 'spurs'], '367'],
  [['west ham'], '371'],
  [['nottingham'], '393'],
  [['fulham'], '370'],
  [['crystal palace'], '384'],
  [['brentford'], '337'],
  [['bournemouth'], '349'],
  [['wolves', 'wolverhampton'], '380'],
  [['leicester'], '375'],

  // La Liga
  [['barcelona'], '83'],
  [['real madrid'], '86'],
  [['atletico madrid', 'atletico de madrid', 'atletico'], '1068'],
  [['real betis', 'betis'], '244'],
  [['real sociedad', 'sociedad'], '89'],
  [['sevilla'], '243'],
  [['valencia'], '94'],
  [['villarreal'], '102'],
  [['athletic bilbao', 'athletic club'], '93'],
  [['girona'], '9812'],
  [['celta'], '85'],
  [['mallorca'], '84'],
  [['osasuna'], '97'],
  [['getafe'], '2922'],

  // Serie A
  [['ac milan', 'milan'], '103'],
  [['inter', 'internazionale'], '110'],
  [['juventus'], '111'],
  [['napoli'], '114'],
  [['as roma', 'roma'], '104'],
  [['lazio'], '112'],
  [['atalanta'], '105'],
  [['fiorentina'], '109'],
  [['bologna'], '107'],
  [['como'], '2572'],
  [['torino'], '239'],
  [['udinese'], '118'],
  [['genoa'], '3263'],

  // Bundesliga
  [['bayern', 'bayern munich', 'bayern munchen'], '132'],
  [['dortmund', 'b dortmund', 'borussia dortmund'], '124'],
  [['bayer leverkusen', 'leverkusen'], '131'],
  [['leipzig', 'rb leipzig'], '11420'],
  [['eintracht frankfurt', 'frankfurt'], '125'],
  [['stuttgart', 'vfb stuttgart'], '134'],
  [['freiburg', 'sc freiburg'], '126'],
  [['wolfsburg'], '138'],
  [['werder bremen', 'werder'], '137'],
  [['hoffenheim'], '7911'],
  [['borussia monchengladbach', 'gladbach'], '268'],

  // Ligue 1
  [['paris saint germain', 'psg', 'paris sg'], '160'],
  [['paris fc'], '6851'],
  [['monaco', 'as monaco'], '174'],
  [['marseille', 'marsilya'], '176'],
  [['lyon', 'olympique lyonnais'], '167'],
  [['lille'], '166'],
  [['nice'], '2502'],
  [['lens'], '175'],
  [['rennes'], '169'],
  [['strasbourg'], '180'],

  // Portekiz, Hollanda, Belçika, İskoçya, Yunanistan, Avusturya & Diğer Avrupa
  [['benfica'], '1929'],
  [['porto', 'fc porto'], '437'],
  [['sporting lizbon', 'sporting cp', 'sporting lisbon', 'sporting'], '2250'],
  [['braga'], '2994'],
  [['ajax'], '139'],
  [['feyenoord'], '142'],
  [['psv', 'psv eindhoven'], '148'],
  [['az alkmaar', 'alkmaar'], '140'],
  [['twente'], '152'],
  [['club brugge'], '570'],
  [['cercle brugge'], '3610'],
  [['anderlecht'], '441'],
  [['genk', 'racing genk'], '938'],
  [['union st gilloise', 'union saint gilloise'], '5807'],
  [['celtic'], '256'],
  [['rangers'], '257'],
  [['aek athens', 'aek'], '887'],
  [['olympiacos', 'olympiakos'], '435'],
  [['paok'], '605'],
  [['panathinaikos'], '443'],
  [['lask', 'lask linz'], '4411'],
  [['salzburg', 'rb salzburg'], '2790'],
  [['sturm graz'], '3746'],
  [['slavia prague', 'slavia prag'], '494'],
  [['sparta prague', 'sparta prag'], '497'],
  [['shakhtar', 'shakhtar donetsk'], '493'],
  [['dynamo kyiv', 'dinamo kiev'], '440'],
  [['dinamo zagreb'], '597'],
  [['bodo glimt', 'bodo'], '2986']
];

function resolveStaticLogoUrl(name: string): string | null {
  const norm = normalizeClubKey(name);
  if (!norm) return null;
  for (const [aliases, id] of OFFICIAL_ESPN_TEAM_IDS) {
    for (const alias of aliases) {
      if (norm === alias || norm.includes(alias)) {
        return `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png`;
      }
    }
  }
  return null;
}

const dynamicLogoMemory = new Map<string, string | null>();
const dynamicLogoInFlight = new Map<string, Promise<string | null>>();

function fetchDynamicLogo(name: string): Promise<string | null> {
  const key = normalizeClubKey(name);
  if (!key) return Promise.resolve(null);
  if (dynamicLogoMemory.has(key)) {
    return Promise.resolve(dynamicLogoMemory.get(key) ?? null);
  }
  const existing = dynamicLogoInFlight.get(key);
  if (existing) return existing;

  const p = apiFetch(`/api/team-logo?name=${encodeURIComponent(name)}`)
    .then(async (r) => {
      if (!r.ok) return null;
      const data = (await r.json()) as { logoUrl?: string | null };
      const url = typeof data?.logoUrl === 'string' && data.logoUrl ? data.logoUrl : null;
      dynamicLogoMemory.set(key, url);
      return url;
    })
    .catch(() => null)
    .finally(() => {
      dynamicLogoInFlight.delete(key);
    });

  dynamicLogoInFlight.set(key, p);
  return p;
}

function computeAbbr(name: string): string {
  const words = (name || 'TK')
    .replace(/[^\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(
      (w) =>
        w.length > 0 &&
        !['fc', 'sk', 'fk', 'as', 'ac', 'sc', 'rc', 'cf', 'sd', 'ud', 'cd'].includes(w.toLowerCase())
    );
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toLocaleUpperCase('tr-TR');
  }
  const clean = (words[0] || name || 'TK').replace(/[^\p{L}]/gu, '');
  return clean.slice(0, 2).toLocaleUpperCase('tr-TR') || 'TK';
}

export const TeamCrest: React.FC<TeamCrestProps> = ({ name, size = 'md' }) => {
  const staticUrl = resolveStaticLogoUrl(name);
  const [dynamicUrl, setDynamicUrl] = useState<string | null>(
    () => dynamicLogoMemory.get(normalizeClubKey(name)) ?? null
  );
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
    if (staticUrl) return;
    let active = true;
    fetchDynamicLogo(name).then((url) => {
      if (active && url) setDynamicUrl(url);
    });
    return () => {
      active = false;
    };
  }, [name, staticUrl]);

  const logoUrl = staticUrl || dynamicUrl;

  const dims =
    size === 'lg'
      ? 'w-10 h-10'
      : size === 'md'
        ? 'w-8 h-8'
        : size === 'sm'
          ? 'w-5 h-5'
          : size === 'xs'
            ? 'w-4 h-4'
            : 'w-3.5 h-3.5';

  if (logoUrl && !imgFailed) {
    return (
      <span
        title={name}
        className={`${dims} inline-flex items-center justify-center shrink-0 select-none`}
      >
        <img
          src={logoUrl}
          alt={`${name} arması`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain drop-shadow-2xs"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      title={name}
      className={`${dims} inline-flex items-center justify-center shrink-0 rounded-full bg-slate-100 border border-slate-300 ${
        size === '2xs' ? 'text-[7px]' : 'text-[9px]'
      } font-mono font-bold text-slate-700 select-none`}
    >
      {computeAbbr(name)}
    </span>
  );
};
