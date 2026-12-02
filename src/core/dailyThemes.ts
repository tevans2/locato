export interface DailyTheme {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly countryCodes: readonly string[];
  readonly mapTapTargetIds: readonly string[];
  readonly streetViewLatitudeRange?: readonly [min: number, max: number];
}

// Every new daily question stays within its theme, including both finales.
const legacyDailyThemes = [
  { id: "islands", title: "Island hopping", description: "Explore island nations through flags, cities, shapes and landscapes.", countryCodes: ["GB", "IE", "IS", "JP", "ID", "PH", "LK", "NZ", "AU", "CU", "JM", "HT", "DO", "FJ", "MG", "MU", "MT", "CY", "SG", "WS", "TO"], mapTapTargetIds: ["sydney", "singapore", "sydney-opera-house", "great-barrier-reef"] },
  { id: "mediterranean", title: "Around the Mediterranean", description: "Follow the countries and landmarks around the Mediterranean coast.", countryCodes: ["ES", "FR", "IT", "GR", "TR", "EG", "MA", "DZ", "TN", "LY", "HR", "ME", "AL", "MT", "CY", "IL", "LB", "SY", "BA"], mapTapTargetIds: ["istanbul", "sagrada-familia", "colosseum", "cairo", "suez-canal"] },
  { id: "africa", title: "Across Africa", description: "Travel across Africa through flags, cities, shapes and landscapes.", countryCodes: ["ZA", "EG", "MA", "KE", "NG", "ET", "GH", "SN", "CI", "CM", "CD", "AO", "ZW", "ZM", "MZ", "MG", "TZ", "UG", "RW", "NA", "BW", "TN", "DZ"], mapTapTargetIds: ["serengeti", "cape-town", "cairo", "mount-kilimanjaro"] },
  { id: "southern", title: "Southern hemisphere", description: "Explore countries with land south of the equator, from flags to landscapes.", streetViewLatitudeRange: [-90, 0], countryCodes: ["AU", "NZ", "ZA", "BR", "AR", "CL", "PE", "ID", "EC", "BO", "PY", "UY", "NA", "BW", "MZ", "MG", "TZ", "ZW", "ZM", "AO", "FJ", "PG"], mapTapTargetIds: ["buenos-aires", "great-barrier-reef", "machu-picchu", "rio-de-janeiro", "sydney"] },
  { id: "asia", title: "Across Asia", description: "Discover Asia's countries and places, from flags to landscapes.", countryCodes: ["JP", "CN", "IN", "KR", "TH", "ID", "SG", "VN", "PH", "MY", "KH", "LA", "MN", "NP", "LK", "BD", "KZ", "UZ", "PK", "AE", "JO", "OM"], mapTapTargetIds: ["seoul", "mumbai", "angkor-wat", "tokyo", "taj-mahal"] },
  { id: "americas", title: "The Americas", description: "Journey through countries and landmarks from North to South America.", countryCodes: ["US", "CA", "MX", "BR", "AR", "CL", "CO", "PE", "CU", "VE", "EC", "BO", "PY", "UY", "CR", "PA", "GT", "HN", "NI", "SV", "BZ", "JM", "DO", "HT"], mapTapTargetIds: ["mexico-city", "buenos-aires", "machu-picchu", "new-york-city", "rio-de-janeiro"] },
  { id: "europe", title: "A European journey", description: "Explore Europe's countries and landmarks, from flags to landscapes.", countryCodes: ["GB", "FR", "DE", "IT", "ES", "PT", "NL", "BE", "CH", "AT", "PL", "GR", "IE", "DK", "SE", "NO", "FI", "CZ", "HU", "RO", "HR", "RS", "BG", "IS", "EE", "LV", "LT"], mapTapTargetIds: ["sagrada-familia", "stonehenge", "eiffel-tower", "colosseum", "london"] },
] as const satisfies readonly DailyTheme[];

const [islands, mediterranean, africa, southern, asia, americas, europe] = legacyDailyThemes;

// Scheduled in this order so similar regions and geography get space between appearances.
export const DAILY_THEMES: readonly DailyTheme[] = [
  {
    id: "east-africa", title: "Across East Africa",
    description: "Travel from the Rift Valley and Great Lakes to the Horn of Africa.",
    countryCodes: ["KE", "TZ", "UG", "RW", "BI", "ET", "ER", "DJ", "SO", "SS"],
    mapTapTargetIds: ["nairobi", "serengeti", "mount-kilimanjaro"],
  },
  {
    id: "alps", title: "Around the Alps",
    description: "Explore the countries of the Alps, from Alpine valleys to the Mediterranean foothills.",
    countryCodes: ["AT", "CH", "DE", "FR", "IT", "SI", "LI", "MC"],
    mapTapTargetIds: ["alps", "mont-blanc", "matterhorn"],
  },
  {
    id: "southeast-asia", title: "Southeast Asian crossroads",
    description: "Travel from mainland Southeast Asia to the Malay Archipelago.",
    countryCodes: ["MM", "TH", "LA", "KH", "VN", "MY", "SG", "ID", "PH", "BN", "TL"],
    mapTapTargetIds: ["bangkok", "jakarta", "angkor-wat", "south-china-sea"],
  },
  {
    id: "caribbean", title: "Around the Caribbean",
    description: "Explore the islands and mainland shores around the Caribbean Sea.",
    countryCodes: ["CU", "JM", "HT", "DO", "BS", "BB", "TT", "MX", "BZ", "GT", "HN", "NI", "CR", "PA", "CO", "VE"],
    mapTapTargetIds: ["caribbean-sea", "chichen-itza"],
  },
  {
    id: "silk-roads", title: "Along the Silk Roads",
    description: "Follow historic trade routes between East Asia, Central Asia and the Mediterranean.",
    countryCodes: ["CN", "MN", "KZ", "UZ", "KG", "TJ", "TM", "AF", "PK", "IN", "IR", "IQ", "SY", "TR", "GE", "AM", "AZ"],
    mapTapTargetIds: ["gobi-desert", "great-wall-china", "istanbul", "samarkand"],
  },
  islands,
  {
    id: "rhine-danube", title: "From the Rhine to the Danube",
    description: "Trace two rivers and their tributaries across Europe.",
    countryCodes: ["CH", "FR", "DE", "NL", "AT", "SK", "HU", "HR", "RS", "BG", "RO", "MD", "UA", "LU", "BE", "SI", "CZ", "LI"],
    mapTapTargetIds: ["alps", "carpathians", "danube-delta"],
  },
  {
    id: "andes-amazon", title: "Andes to Amazon",
    description: "Explore South America from its highest mountains to the Amazon basin.",
    countryCodes: ["AR", "BO", "CL", "CO", "EC", "PE", "VE", "BR"],
    mapTapTargetIds: ["andes-central", "machu-picchu", "lake-titicaca", "amazon-rainforest"],
  },
  {
    id: "west-africa", title: "West Africa and the Sahel",
    description: "Journey from the Atlantic coast through the grasslands south of the Sahara.",
    countryCodes: ["SN", "GH", "NG", "CI", "BJ", "TG", "BF", "ML", "NE", "MR", "GM", "GN", "SL", "LR", "GW", "TD"],
    mapTapTargetIds: ["sahel", "sahara", "lagos"],
  },
  {
    id: "arctic", title: "Around the Arctic",
    description: "Explore the eight countries with territory in the Arctic.",
    countryCodes: ["US", "CA", "IS", "NO", "SE", "FI", "RU", "DK"],
    mapTapTargetIds: ["arctic-ocean", "denali", "scandinavia"],
  },
  {
    id: "ancient-sites", title: "Ancient cities and monuments",
    description: "Explore the countries that hold some of the world's best-known ancient sites.",
    countryCodes: ["EG", "JO", "GR", "IT", "TR", "MX", "PE", "CN", "IN", "KH", "IR", "IQ", "GB"],
    mapTapTargetIds: ["pyramids-of-giza", "petra", "acropolis", "colosseum", "chichen-itza", "machu-picchu", "stonehenge", "angkor-wat"],
  },
  southern,
  {
    id: "river-capitals", title: "Capital cities on rivers",
    description: "Meet the countries whose capitals grew up alongside rivers.",
    countryCodes: ["GB", "FR", "PT", "AT", "SK", "HU", "RS", "EG", "TH", "KR", "LA", "BD", "CZ", "DE"],
    mapTapTargetIds: ["london", "paris", "cairo", "bangkok", "seoul", "berlin"],
  },
  {
    id: "mesoamerica", title: "Mexico to Panama",
    description: "Explore Mexico and the seven countries of Central America.",
    countryCodes: ["MX", "GT", "BZ", "SV", "HN", "NI", "CR", "PA"],
    mapTapTargetIds: ["mexico-city", "chichen-itza", "panama-canal"],
  },
  {
    id: "black-sea-caucasus", title: "Black Sea and Caucasus",
    description: "Travel around the Black Sea and across the South Caucasus.",
    countryCodes: ["TR", "BG", "RO", "UA", "GE", "RU", "AM", "AZ"],
    mapTapTargetIds: ["istanbul", "carpathians", "caucasus", "mount-elbrus"],
  },
  {
    id: "indian-ocean", title: "Indian Ocean shores",
    description: "Explore islands and coastal countries around the Indian Ocean.",
    countryCodes: ["ZA", "MZ", "TZ", "KE", "SO", "MG", "MU", "SC", "IN", "LK", "BD", "MM", "TH", "MY", "ID", "AU", "OM", "YE", "PK", "MV"],
    mapTapTargetIds: ["indian-ocean", "mumbai", "arabian-sea", "socotra"],
  },
  {
    id: "red-white-blue", title: "Flags in red, white and blue",
    description: "Explore countries whose flags feature red, white and blue.",
    countryCodes: ["US", "GB", "FR", "NL", "CZ", "SK", "SI", "HR", "RS", "NO", "IS", "AU", "NZ", "CL", "CR", "DO", "PA", "TH", "KH", "LA", "PY", "CU"],
    mapTapTargetIds: ["statue-of-liberty", "paris", "bangkok", "sydney-opera-house"],
  },
  mediterranean,
  {
    id: "americas-pacific", title: "Pacific coast of the Americas",
    description: "Follow the Pacific coast from Canada to southern Chile.",
    countryCodes: ["CA", "US", "MX", "GT", "SV", "HN", "NI", "CR", "PA", "CO", "EC", "PE", "CL"],
    mapTapTargetIds: ["golden-gate-bridge", "san-francisco", "lima", "pacific-ocean"],
  },
  {
    id: "prime-meridian", title: "Along the prime meridian",
    description: "Follow the line of zero longitude through Europe and West Africa.",
    countryCodes: ["GB", "FR", "ES", "DZ", "ML", "BF", "TG", "GH"],
    mapTapTargetIds: ["london", "stonehenge", "sahara"],
  },
  {
    id: "northeast-asia", title: "From the steppe to the Pacific",
    description: "Explore the countries between the Central Asian steppe and the Pacific coast of East Asia.",
    countryCodes: ["KZ", "KG", "UZ", "RU", "MN", "CN", "KP", "KR", "JP", "TW"],
    mapTapTargetIds: ["gobi-desert", "lake-baikal", "beijing", "seoul", "tokyo"],
  },
  {
    id: "landlocked", title: "Life without a coastline",
    description: "Explore landlocked countries from the Alps to the African interior.",
    countryCodes: ["CH", "AT", "CZ", "SK", "HU", "RS", "LU", "BW", "ZM", "ZW", "RW", "UG", "BO", "PY", "NP", "BT", "MN", "KZ", "UZ", "LA"],
    mapTapTargetIds: ["matterhorn", "okavango-delta", "lake-titicaca", "gobi-desert"],
  },
  {
    id: "trading-ports", title: "The world's trading ports",
    description: "Visit countries whose ports link major shipping routes.",
    countryCodes: ["US", "CA", "NL", "BE", "GB", "SG", "MY", "ZA", "AE", "FR", "TR", "EG", "JP", "KR", "PA", "MA"],
    mapTapTargetIds: ["cape-town", "singapore", "dubai", "istanbul", "suez-canal", "panama-canal"],
  },
  americas,
  {
    id: "nordic-baltic", title: "Nordic and Baltic countries",
    description: "Travel from Iceland and Scandinavia to the eastern shore of the Baltic Sea.",
    countryCodes: ["DK", "NO", "SE", "FI", "IS", "EE", "LV", "LT"],
    mapTapTargetIds: ["scandinavia", "arctic-ocean", "reykjavik"],
  },
  {
    id: "tropics", title: "Between the tropics",
    description: "Explore countries and locations between the Tropics of Cancer and Capricorn.",
    countryCodes: ["MX", "GT", "CR", "PA", "CO", "EC", "PE", "BR", "GH", "SN", "NG", "KE", "UG", "RW", "TZ", "ID", "LK", "TH", "MY", "PH", "SG", "AU"],
    mapTapTargetIds: ["chichen-itza", "rio-de-janeiro", "serengeti", "great-barrier-reef", "singapore"],
    streetViewLatitudeRange: [-23.44, 23.44],
  },
  {
    id: "francophone", title: "The French-speaking world",
    description: "Journey through countries where French is spoken across Europe, Africa and the Americas.",
    countryCodes: ["FR", "BE", "CH", "LU", "CA", "SN", "CI", "BJ", "TG", "BF", "CD", "CG", "CM", "GA", "DJ", "MG", "MU", "RW", "HT"],
    mapTapTargetIds: ["paris", "eiffel-tower", "mont-blanc", "niagara-falls"],
  },
  {
    id: "south-asia", title: "Across South Asia",
    description: "Travel from the Himalayas to the Indian Ocean islands.",
    countryCodes: ["AF", "PK", "IN", "NP", "BT", "BD", "LK", "MV"],
    mapTapTargetIds: ["mount-everest", "himalayas", "mumbai", "taj-mahal"],
  },
  {
    id: "lakes", title: "Great lakes of the world",
    description: "Explore countries on the shores of great lakes, from the Americas to East Africa.",
    countryCodes: ["US", "CA", "PE", "BO", "TZ", "UG", "KE", "RW", "BI", "CD", "RU", "CH", "AT", "DE", "FR", "IT"],
    mapTapTargetIds: ["lake-baikal", "lake-titicaca", "niagara-falls"],
  },
  africa,
  {
    id: "pacific-islands", title: "Islands across the Pacific",
    description: "Explore the island countries of the western and southern Pacific.",
    countryCodes: ["JP", "PH", "ID", "AU", "NZ", "PG", "FJ", "SB", "VU", "WS", "TO", "TV", "KI", "NR", "PW", "FM", "MH"],
    mapTapTargetIds: ["mount-fuji", "great-barrier-reef", "sydney-opera-house", "pacific-ocean"],
  },
  {
    id: "small-states", title: "Small countries of Europe",
    description: "Explore compact countries from the Pyrenees to the Balkans and Baltic.",
    countryCodes: ["AD", "LU", "CH", "BE", "NL", "AT", "CZ", "SK", "SI", "HR", "ME", "AL", "MK", "EE", "LV", "LT"],
    mapTapTargetIds: ["alps", "matterhorn", "balkans"],
  },
  {
    id: "spanish-americas", title: "The Spanish-speaking Americas",
    description: "Explore the countries of the Americas where Spanish is the main language.",
    countryCodes: ["MX", "GT", "SV", "HN", "NI", "CR", "PA", "CU", "DO", "CO", "VE", "EC", "PE", "BO", "CL", "AR", "PY", "UY"],
    mapTapTargetIds: ["buenos-aires", "chichen-itza", "lima", "machu-picchu"],
  },
  {
    id: "deserts", title: "Across the deserts",
    description: "Explore the countries of the Sahara, the Arabian deserts, the Outback and beyond.",
    countryCodes: ["EG", "MA", "DZ", "TN", "LY", "IL", "JO", "SA", "AE", "OM", "AU", "US", "MX", "CL", "PE", "BO", "NA", "BW"],
    mapTapTargetIds: ["sahara", "outback", "petra", "grand-canyon"],
  },
  {
    id: "atlantic-coasts", title: "Across the Atlantic",
    description: "Follow the Atlantic shores of the Americas, Europe and Africa.",
    countryCodes: ["CA", "US", "BR", "AR", "UY", "GB", "IE", "IS", "PT", "ES", "FR", "SN", "GH", "NG", "MA", "ZA", "NA"],
    mapTapTargetIds: ["atlantic-ocean", "new-york-city", "rio-de-janeiro", "cape-town"],
  },
  asia,
  {
    id: "waterfalls-gorges", title: "Waterfalls and gorges",
    description: "Travel through countries known for dramatic waterfalls and canyons.",
    countryCodes: ["US", "CA", "BR", "AR", "ZM", "ZW", "VE", "ET", "IS", "HR", "NO", "ZA"],
    mapTapTargetIds: ["niagara-falls", "victoria-falls", "grand-canyon", "angel-falls"],
  },
  {
    id: "balkans", title: "Through the Balkans",
    description: "Explore Southeast Europe between the Adriatic and the Black Sea.",
    countryCodes: ["AL", "BA", "BG", "GR", "HR", "ME", "MK", "RO", "RS", "SI", "TR"],
    mapTapTargetIds: ["balkans", "acropolis", "istanbul", "hagia-sophia"],
  },
  {
    id: "ring-of-fire", title: "Pacific Ring of Fire",
    description: "Circle the Pacific through countries along the Ring of Fire.",
    countryCodes: ["JP", "ID", "PH", "NZ", "US", "CA", "MX", "GT", "CR", "PA", "CO", "EC", "PE", "CL", "RU", "PG", "TW"],
    mapTapTargetIds: ["mount-fuji", "andes-central", "denali", "pacific-ocean"],
  },
  {
    id: "southern-africa", title: "Across Southern Africa",
    description: "Explore Southern Africa from the Kalahari to the Indian Ocean.",
    countryCodes: ["ZA", "NA", "BW", "ZW", "ZM", "MZ", "AO", "LS", "SZ", "MG"],
    mapTapTargetIds: ["cape-town", "table-mountain", "victoria-falls", "okavango-delta"],
  },
  {
    id: "summits", title: "Great mountain summits",
    description: "Explore countries home to iconic summits from Denali to Everest.",
    countryCodes: ["TZ", "NP", "CN", "IT", "FR", "CH", "CL", "AR", "JP", "US", "NZ", "KE", "RU"],
    mapTapTargetIds: ["denali", "mount-everest", "mount-kilimanjaro", "mont-blanc", "mount-fuji", "matterhorn"],
  },
  europe,
  {
    id: "two-oceans", title: "Coasts on two oceans",
    description: "Explore countries with shores facing more than one ocean.",
    countryCodes: ["CA", "US", "MX", "GT", "HN", "NI", "CR", "PA", "CO", "ZA", "AU", "RU"],
    mapTapTargetIds: ["golden-gate-bridge", "new-york-city", "cape-town", "panama-canal"],
  },
  {
    id: "volcanoes", title: "Volcanic landscapes",
    description: "Explore volcanic countries from Iceland to Indonesia.",
    countryCodes: ["IS", "IT", "JP", "ID", "NZ", "PH", "MX", "GT", "CR", "EC", "CL", "US"],
    mapTapTargetIds: ["mount-etna", "mount-fuji", "yellowstone"],
  },
  {
    id: "central-europe", title: "Across Central Europe",
    description: "Journey through Central Europe from the Alps to the Carpathians.",
    countryCodes: ["DE", "PL", "CZ", "SK", "HU", "AT", "CH", "SI", "LI"],
    mapTapTargetIds: ["alps", "carpathians", "berlin"],
  },
];

export const DAILY_THEME_ROTATION_START = "2026-11-25";
const DAY_MS = 86_400_000;
const rotationStartDay = Date.parse(DAILY_THEME_ROTATION_START) / DAY_MS;

export function dailyThemeForDay(day: number): DailyTheme {
  // Preserve the original schedule for archived dates.
  if (!Number.isFinite(day)) return islands;
  if (day < rotationStartDay) {
    const position = ((day % legacyDailyThemes.length) + legacyDailyThemes.length) % legacyDailyThemes.length;
    return legacyDailyThemes[position]!;
  }
  // Equal spacing also holds when the schedule wraps to its first theme.
  return DAILY_THEMES[(day - rotationStartDay) % DAILY_THEMES.length]!;
}

export function dailyThemeForDate(date: string): DailyTheme {
  return dailyThemeForDay(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}
