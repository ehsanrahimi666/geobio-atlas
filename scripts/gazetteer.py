"""Gazetteer of the GeoBio Atlas: the places that titles, keywords, descriptions and DataCite place names are matched
against, with their polygons.

Sources (downloaded by scripts/fetch_place_sources.sh; checksums in scripts/inputs/place_sources.json):
  Natural Earth 1:10m, public domain: admin_0_countries, admin_1_states_provinces, geography_regions_polys,
  geography_marine_polys; RESOLVE Ecoregions 2017 (Dinerstein et al. 2017), CC BY 4.0.
Place kinds: country, state (first-level division; for the United Kingdom its four nations, for France, Italy and
Spain their regions), physical (mountain ranges, deserts, plateaus, basins, islands and other named landforms),
marine (seas, gulfs, bays, straits and reefs) and ecoregion (named ecoregions and a few well-known groups of them).
Names are matched with their capitals and as whole words (also after a lower-case word without a space, as in flattened
tables). Rules that keep false matches out are in RULES below and are applied by scripts/build_places.py.
"""
import json
import re
import unicodedata

from english_words import get_english_words_set

from shapely.geometry import shape
from shapely.ops import unary_union


# Common English words (lower-case entries of Webster's Second International word list): alternative names of
# divisions that are such words ("Bone", "Canal", "Central") are not matched.
COMMON_WORDS = {w for w in get_english_words_set(["web2"], lower=False) if w.islower()}


def check_rules():
    """Stop if a dict literal of this module repeats a key: the later entry would silently replace a rule."""
    import ast
    for node in ast.walk(ast.parse(open(__file__, encoding="utf-8").read())):
        if isinstance(node, ast.Dict):
            keys = [k.value for k in node.keys if isinstance(k, ast.Constant)]
            repeated = sorted({k for k in keys if keys.count(k) > 1})
            if repeated:
                raise SystemExit(f"gazetteer.py repeats keys in one table: {repeated}")


def strip_accents(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def title_case(s):
    """NAME IN CAPITALS -> Name in Capitals (Natural Earth writes larger features in capitals)."""
    small = {"of", "and", "the", "de", "del", "da", "do", "du", "la", "le", "des", "y", "e", "al", "el", "en"}
    words = re.split(r"(\s+|-)", s.lower())
    out = []
    for k, w in enumerate(words):
        out.append(w if (w in small and k) else w[:1].upper() + w[1:])
    return "".join(out)


ABBR = [(r"\bMts\.", "Mountains"), (r"\bMt\.", "Mount"), (r"\bRa\.", "Range"), (r"\bPen\.", "Peninsula"),
        (r"\bPlat\.", "Plateau"), (r"\bIs\.", "Islands"), (r"\bI\.", "Island"), (r"\bArch\.", "Archipelago"),
        (r"\bS\.", "South"), (r"\bN\.", "North")]


def expand(name):
    for a, b in ABBR:
        name = re.sub(a, b, name)
    return re.sub(r"\s+", " ", name).strip()


# ---------------------------------------------------------------- countries
# Further names of countries (Natural Earth ADM0_A3 codes). Names that are also common words, species names or
# personal names are left to RULES.
COUNTRY_ALIASES = {
    "USA": ["United States", "United States of America", "USA", "U.S.A."],
    "GBR": ["United Kingdom", "UK", "U.K.", "Great Britain", "Britain"],
    "RUS": ["Russia", "Russian Federation"], "IRN": ["Iran", "Islamic Republic of Iran", "Persia"],
    "KOR": ["South Korea", "Republic of Korea", "Korea"], "PRK": ["North Korea", "DPRK"],
    "CHN": ["China", "People's Republic of China", "PR China", "P.R. China", "P. R. China"],
    "CZE": ["Czech Republic", "Czechia"], "CIV": ["Ivory Coast", "Côte d'Ivoire", "Cote d'Ivoire", "Côte d’Ivoire"],
    "COD": ["Democratic Republic of the Congo", "Democratic Republic of Congo", "DR Congo", "D.R. Congo", "DRC", "Zaire"],
    "COG": ["Republic of the Congo", "Republic of Congo", "Congo-Brazzaville"],
    "MMR": ["Myanmar", "Burma"], "SWZ": ["Eswatini", "Swaziland"], "MKD": ["North Macedonia", "Macedonia"],
    "TLS": ["Timor-Leste", "East Timor"], "CPV": ["Cape Verde", "Cabo Verde"], "TUR": ["Türkiye", "Turkiye", "Turkey"],
    "VNM": ["Vietnam", "Viet Nam"], "LAO": ["Laos", "Lao PDR"], "TZA": ["Tanzania", "United Republic of Tanzania"],
    "SYR": ["Syria"], "MDA": ["Moldova"], "NLD": ["Netherlands", "The Netherlands", "Holland"],
    "BOL": ["Bolivia"], "VEN": ["Venezuela"], "FSM": ["Federated States of Micronesia"], "BRN": ["Brunei"],
    "PSX": ["Palestine"], "KAZ": ["Kazakhstan"], "KGZ": ["Kyrgyzstan"], "TWN": ["Taiwan"],
    "HKG": ["Hong Kong"], "MAC": ["Macau", "Macao"], "BIH": ["Bosnia and Herzegovina", "Bosnia"],
    "TTO": ["Trinidad and Tobago", "Trinidad", "Tobago"], "VCT": ["Saint Vincent and the Grenadines"],
    "KNA": ["Saint Kitts and Nevis"], "STP": ["São Tomé and Príncipe", "Sao Tome and Principe"],
    "GNB": ["Guinea-Bissau", "Guinea Bissau"], "GNQ": ["Equatorial Guinea"], "PNG": ["Papua New Guinea", "Papua-New Guinea", "Papua New-Guinea"],
    "SLB": ["Solomon Islands"], "FLK": ["Falkland Islands", "Falklands", "Malvinas"], "REU": ["Réunion", "La Réunion"],
    "SGS": ["South Georgia"], "ATF": ["French Southern and Antarctic Lands"], "VAT": ["Vatican"],
}
# Natural Earth names left out of matching: too short, common words, breeds or species names.
COUNTRY_NAME_SKIP = {"Jersey", "Guernsey", "Man", "Congo", "Georgia", "Anguilla", "Reunion", "Dominica", "Niue",
                     "Chad", "Jordan", "Guinea", "Micronesia", "Turkey", "Korea", "Sudan", "Samoa", "Ireland",
                     "Mexico", "Niger", "Panama", "Cuba", "Malta", "Peru", "Chile", "Togo", "Mali", "Oman",
                     "Lebanon", "Israel", "Namibia"}
# ...of which these are matched, under the rules of RULES (context or the next word decides):
COUNTRY_GUARDED = {"Chad": "CHAD", "Jordan": "JOR", "Guinea": "GIN", "Turkey": "TUR", "Sudan": "SDN",
                   "Samoa": "WSM", "Ireland": "IRL", "Mexico": "MEX", "Niger": "NER", "Panama": "PAN",
                   "Cuba": "CUB", "Malta": "MLT", "Peru": "PER", "Chile": "CHL", "Togo": "TGO", "Mali": "MLI",
                   "Oman": "OMN", "Lebanon": "LBN", "Israel": "ISR", "Namibia": "NAM"}

# Country adjectives, matched in titles and keywords only (descriptions use them for funders and languages too).
ADJECTIVES = {
    "Chilean": "CHL", "Brazilian": "BRA", "Argentinian": "ARG", "Argentinean": "ARG", "Peruvian": "PER",
    "Colombian": "COL", "Ecuadorian": "ECU", "Bolivian": "BOL", "Venezuelan": "VEN", "Uruguayan": "URY",
    "Paraguayan": "PRY", "Mexican": "MEX", "Guatemalan": "GTM", "Honduran": "HND", "Nicaraguan": "NIC",
    "Costa Rican": "CRI", "Panamanian": "PAN", "Cuban": "CUB", "Jamaican": "JAM", "Haitian": "HTI",
    "Puerto Rican": "PRI", "Canadian": "CAN", "Australian": "AUS", "Iranian": "IRN", "Iraqi": "IRQ",
    "Afghan": "AFG", "Pakistani": "PAK", "Nepalese": "NPL", "Nepali": "NPL", "Bhutanese": "BTN",
    "Bangladeshi": "BGD", "Sri Lankan": "LKA", "Burmese": "MMR", "Thai": "THA", "Vietnamese": "VNM",
    "Cambodian": "KHM", "Laotian": "LAO", "Malaysian": "MYS", "Indonesian": "IDN", "Philippine": "PHL",
    "Filipino": "PHL", "Taiwanese": "TWN", "Korean": "KOR", "Japanese": "JPN", "Chinese": "CHN",
    "Mongolian": "MNG", "Kazakh": "KAZ", "Uzbek": "UZB", "Kyrgyz": "KGZ", "Tajik": "TJK", "Turkmen": "TKM",
    "Turkish": "TUR", "Armenian": "ARM", "Azerbaijani": "AZE", "Russian": "RUS", "Ukrainian": "UKR",
    "Belarusian": "BLR", "Polish": "POL", "Czech": "CZE", "Slovak": "SVK", "Hungarian": "HUN",
    "Romanian": "ROU", "Bulgarian": "BGR", "Serbian": "SRB", "Croatian": "HRV", "Slovenian": "SVN",
    "Bosnian": "BIH", "Albanian": "ALB", "Greek": "GRC", "Italian": "ITA", "Spanish": "ESP",
    "Portuguese": "PRT", "French": "FRA", "German": "DEU", "Austrian": "AUT", "Swiss": "CHE", "Dutch": "NLD",
    "Belgian": "BEL", "Danish": "DNK", "Swedish": "SWE", "Norwegian": "NOR", "Finnish": "FIN",
    "Icelandic": "ISL", "Irish": "IRL", "British": "GBR", "Estonian": "EST", "Latvian": "LVA",
    "Lithuanian": "LTU", "Moroccan": "MAR", "Algerian": "DZA", "Tunisian": "TUN", "Libyan": "LBY",
    "Egyptian": "EGY", "Sudanese": "SDN", "Ethiopian": "ETH", "Kenyan": "KEN", "Ugandan": "UGA",
    "Tanzanian": "TZA", "Rwandan": "RWA", "Malawian": "MWI", "Zambian": "ZMB", "Zimbabwean": "ZWE",
    "Mozambican": "MOZ", "Namibian": "NAM", "Malagasy": "MDG", "Nigerian": "NGA", "Ghanaian": "GHA",
    "Senegalese": "SEN", "Cameroonian": "CMR", "Ivorian": "CIV", "Beninese": "BEN", "Malian": "MLI",
    "Saudi": "SAU", "Emirati": "ARE", "Omani": "OMN", "Yemeni": "YEM", "Israeli": "ISR", "Jordanian": "JOR",
    "Lebanese": "LBN", "Syrian": "SYR", "Cypriot": "CYP", "Maltese": "MLT", "Indian": "IND",
    "South African": "ZAF", "New Zealand": "NZL", "Scottish": "@Scotland", "Welsh": "@Wales",
}

# ---------------------------------------------------------------- first-level divisions
# Divisions are matched when their country is named in the same text, except the distinctive names below, which are
# matched on their own. Generic names (directions, "Central", "Capital") are never matched.
DISTINCTIVE_STATES = {
    "US": "all-but:Georgia,Washington",
    "CA": "all", "AU": "all-but:Victoria", "CN": "all", "IN": "all-but:Punjab,Goa,Delhi",
    "BR": "all-but:Acre,Pará,Amazonas,Paraná,Distrito Federal,Espírito Santo,Bahia,Santa Catarina",
    "MX": "Chiapas,Oaxaca,Yucatán,Veracruz,Jalisco,Sonora,Sinaloa,Quintana Roo,Campeche,Baja California,Baja California Sur,Tamaulipas,Michoacán,Guanajuato,Querétaro,Zacatecas,Aguascalientes,Coahuila,Nuevo León,Nayarit,Tlaxcala",
    "GB": "all", "DE": "all-but:Berlin,Hamburg,Bremen", "EC": "Galápagos", "AT": "Tyrol,Tirol,Carinthia,Styria,Vorarlberg,Burgenland",
    "IR": "Khuzestan,Mazandaran,Gilan,Golestan,Lorestan,Kermanshah,Hormozgan,Sistan and Baluchestan,Kohgiluyeh and Buyer Ahmad,Chaharmahal and Bakhtiari,Razavi Khorasan,North Khorasan,South Khorasan,Ardabil,Fars,Bushehr,Semnan,Zanjan,Qazvin",
}
GENERIC = {"Central", "Centre", "Center", "North", "South", "East", "West", "Northern", "Southern", "Eastern",
           "Western", "Northeast", "Northwest", "Southeast", "Southwest", "Northeastern", "Northwestern",
           "Southeastern", "Southwestern", "Midwest", "Midlands", "Canal", "Port", "Delta", "Highland", "Lowland", "North East", "North West", "South East",
           "South West", "Capital", "Coast", "Lakes", "Islands", "Upper", "Lower", "Distrito Federal",
           "Federal District", "Federal Capital Territory", "City", "Metropolitan", "Interior", "Plateau", "Mountain",
           "Valley", "River", "Lake", "Highlands", "Lowlands", "Atlantic", "Pacific", "Gulf", "Bay", "Sea",
           "National Capital", "Free State", "North West", "Littoral", "Maritime", "Savanes", "Plateaux", "Mid-West"}

# ---------------------------------------------------------------- physical and marine regions
# Natural Earth classes kept, and names left out (they repeat a country or state, or are common words).
PHYS_CLASSES = {"Range/mtn", "Desert", "Plateau", "Pen/cape", "Geoarea", "Plain", "Delta", "Peninsula", "Basin",
                "Valley", "Lowland", "Tundra", "Isthmus", "Wetlands", "Gorge", "Foothills", "Island", "Island group"}
PHYS_SKIP = {"India", "Florida", "Korea", "Alaska", "Punjab", "Japan", "Philippines", "New Zealand", "Fiji",
             "Kiribati", "Seychelles", "Coastal Plain", "Central Lowland", "Central Highlands", "Western Plateau",
             "Western Desert", "Eastern Desert", "Big Bend", "White Sands", "Sea Islands", "Central Valley",
             "Mesopotamia", "Falkland Islands", "Iceland", "Greenland", "Madagascar", "Sri Lanka", "Ireland", "Great Britain", "Taiwan",
             "Cyprus", "Jamaica", "Puerto Rico", "Trinidad", "Cuba", "Hispaniola", "Tasmania", "Bahama Islands",
             "Pantanal", "Caatingas", "Llanos", "Yungas", "Sundarbans", "Piedmont", "Selvas", "Entre Rios",
             "Isabela", "Santa Cruz", "San Cristobal", "Santa Isabel", "Victoria Island", "Banks Island", "Java",
             "Flores", "Pico", "Sal", "Fogo", "Santa Maria", "Andros", "Negros", "Samar", "Panay", "Leyte",
             "Trinidad", "Atlas Saharien", "Haut Atlas", "Atlas Mountains", "Null Island", "Coast Ranges",
             "Coast Mountains", "Central America", "Siwalik Hills", "Great Plains", "Great Lakes", "Superior Upland",
             "Saint Matthew Island", "Prince Edward Island", "Nova Scotia", "Labrador", "Hawai'i", "Hawai‘i",
             "Corse", "Sardegna", "Sicilia", "Hainan", "Baja California", "Riverina", "Normandie", "Bretagne",
             "Crown Prince Christian Land", "Victoria Land", "Gold Coast", "Ivory Coast", "Grain Coast",
             "Slave Coast", "Wild Coast", "Riviera", "Lapland", "Karelia", "Baluchistan", "El Gezira", "Tihāmah",
             "Is. de Panamá", "Istmo de Tehuantepec", "Isthmus of Kra", "Polar Plateau", "American Highland",
             "Barren Grounds", "Canadian Shield", "Pen. de Osa", "Coromandel", "Akchâr", "Trarza", "Tagant",
             "Aoukâr", "Rigestan", "Danakil", "Margo Desert", "Mu Us Desert", "Kavir Desert", "Lut Desert"}
# Shorter forms that also name the feature (core words of ranges, deserts and basins).
PHYS_ALIASES = {
    "Zagros Mountains": ["Zagros"], "Elburz Mountains": ["Alborz", "Elburz", "Alborz Mountains"], "Andes": ["Andean"],
    "Alps": ["European Alps"], "Himalayas": ["Himalaya", "Himalayan"], "Pyrenees": ["Pyrenean"],
    "Carpathian Mountains": ["Carpathians"], "Caucasus Mountains": ["Caucasus"], "Ural Mountains": ["Urals"],
    "Rocky Mountains": ["Rockies"], "Appalachian Mountains": ["Appalachians"], "Tian Shan": ["Tien Shan"],
    "Pamirs": ["Pamir"], "Karakoram Range": ["Karakoram"], "Kunlun Mountains": ["Kunlun"],
    "Hindu Kush": [], "Ethiopian Highlands": [], "Western Ghats": [], "Eastern Ghats": [], "Drakensberg": [],
    "Sahara": ["Saharan"], "Gobi Desert": ["Gobi"], "Kalahari Desert": ["Kalahari"], "Namib Desert": ["Namib"],
    "Desierto de Atacama": ["Atacama Desert"], "Thar Desert": [], "Taklimakan Desert": ["Taklamakan"],
    "Sonoran Desert": [], "Chihuahuan Desert": [], "Mojave Desert": [], "Great Basin": [],
    "Plateau of Tibet": ["Tibetan Plateau", "Qinghai-Tibet Plateau", "Qinghai–Tibet Plateau"], "Patagonia": ["Patagonian"],
    "Siberia": ["Siberian"], "Amazon Basin": ["Amazon", "Amazonia", "Amazonian", "Amazon rainforest"],
    "Congo Basin": [], "Sahel": [], "Gran Chaco": ["Chaco"], "Pampas": [], "Altiplano": [],
    "Serengeti Plains": ["Serengeti"], "Great Rift Valley": ["Rift Valley"], "Scandinavia": ["Scandinavian"],
    "Anatolia": ["Anatolian"], "Balkan Peninsula": ["Balkans", "Balkan"], "Península Ibérica": ["Iberian Peninsula", "Iberia"],
    "Crimea": ["Crimean"], "Kamchatka Peninsula": ["Kamchatka"], "Arabian Peninsula": ["Arabia"],
    "Malay Peninsula": [], "Peninsula de Yucatán": ["Yucatán Peninsula", "Yucatan Peninsula"], "Tierra del Fuego": [], "Borneo": ["Bornean"],
    "Sumatra": [], "Sulawesi": [], "New Guinea": [], "Mindanao": [], "Luzon": [], "Honshu": [], "Hokkaido": [],
    "Galápagos Islands": ["Galápagos", "Galapagos"], "Hawaiian Islands": ["Hawaiian archipelago"],
    "Canary Islands": ["Canaries", "Islas Canarias"], "Açores": ["Azores"], "Balearic Islands": ["Baleares"],
    "Svalbard": [], "Antarctic Peninsula": [], "West Antarctica": [], "East Antarctica": [],
    "Great Barrier Reef": [], "Wallacea": [], "Mesoamerica": [], "Brazilian Highlands": [],
    "Deccan Plateau": ["Deccan"], "Loess Plateau": [], "Mongolian Plateau": [], "Colorado Plateau": [],
    "Guiana Shield": [], "Massif Central": [], "Nile Delta": [], "Mekong Delta": [], "Niger Delta": [],
    "Danube Delta": [], "Mississippi Delta": [], "Ganges Delta": [], "Okavango Delta": [], "Murray-Darling Basin": [],
    "Sichuan Basin": [], "Tarim Basin": [], "Qaidam Basin": [], "Junggar Basin": [], "Fergana Valley": [],
    "Kashmir": [], "Vale of Kashmir": [], "Rub' al Khali": ["Rub al Khali"], "Negev Desert": ["Negev"],
    "Sinai": [], "Lesser Antilles": [], "Greater Antilles": [], "West Indies": [], "Malay Archipelago": [],
    "Lesser Sunda Islands": [], "Moluccas": ["Maluku Islands"], "Bismarck Archipelago": [], "Polynesia": ["Polynesian"],
    "Melanesia": ["Melanesian"], "Micronesia": ["Micronesian"], "British Isles": [], "Kuril Islands": ["Kurils"],
    "Aleutian Islands": ["Aleutians"], "Ryukyu Islands": ["Ryukyus", "Ryukyu"], "Andaman Islands": [],
    "Nicobar Islands": [], "Mascarene Islands": ["Mascarenes"], "Falkland Islands": [], "Franz Josef Land": [],
    "Novaya Zemlya": [], "Severnaya Zemlya": [], "Arctic Archipelago": ["Canadian Arctic Archipelago"],
}
MARINE_CLASSES = {"sea", "gulf", "bay", "strait", "sound", "channel", "lagoon", "fjord", "reef", "inlet"}
# Seas that are already biodiversity regions of the catalogue (kept as regions there, not as places here).
MARINE_IS_REGION = {"Mediterranean Sea", "North Sea", "Baltic Sea", "Caribbean Sea", "Red Sea", "Bering Sea",
                    "South China Sea", "Coral Sea", "Gulf of Mexico", "Arctic Ocean", "Southern Ocean", "Indian Ocean"}

# ---------------------------------------------------------------- ecoregions
# Ecoregion names are matched whole (any capitals) when they have two or more words; these groups and single-word
# ecoregions are matched by the names in the key.
ECO_GROUPS = {
    "Cerrado": ["Cerrado"], "Caatinga": ["Caatinga"], "Pantanal": ["Pantanal"], "Fynbos": ["Fynbos shrubland"],
    "Atlantic Forest": ["Alto Paraná Atlantic forests", "Atlantic Coast restingas", "Bahia coastal forests",
                        "Bahia interior forests", "Pernambuco coastal forests", "Pernambuco interior forests",
                        "Serra do Mar coastal forests", "Araucaria moist forests", "Northeast Brazil restingas"],
    "Mata Atlântica": "@Atlantic Forest", "Mata Atlantica": "@Atlantic Forest", "Brazilian Atlantic Forest": "@Atlantic Forest",
    "Puna": ["Central Andean dry puna", "Central Andean puna", "Central Andean wet puna"],
    "Páramo": ["Cordillera Central páramo", "Cordillera de Merida páramo", "Northern Andean páramo", "Santa Marta páramo"],
    "Paramo": "@Páramo", "Páramos": "@Páramo", "Paramos": "@Páramo",
    "Miombo": ["Angolan wet miombo woodlands", "Central Zambezian wet miombo woodlands", "Dry miombo woodlands"],
    "Karoo": ["Gariep Karoo", "Nama Karoo shrublands", "Succulent Karoo xeric shrublands"],
    "Succulent Karoo": ["Succulent Karoo xeric shrublands"], "Nama Karoo": ["Nama Karoo shrublands"],
    "Terai": ["Terai-Duar savanna and grasslands"], "Llanos": ["Llanos"],
    "Yungas": ["Bolivian Yungas", "Peruvian Yungas", "Southern Andean Yungas"],
    "Mopane": ["Angolan mopane woodlands", "Zambezian mopane woodlands"],
    "Restinga": ["Atlantic Coast restingas", "Northeast Brazil restingas"], "Restingas": "@Restinga",
    "Sundarbans": ["Sundarbans freshwater swamp forests", "Sundarbans mangroves"],
}

# ---------------------------------------------------------------- rules against false matches
RULES = {
    # the place name is not used when one of these words follows it (common names of species, languages, products); a
    # word joined to the next by a hyphen counts by its first part (China Lake-Ridgecrest)
    "not_before": {
        "*adjective*": ["language", "languages", "speech", "speakers", "text", "texts", "corpus", "corpora",
                        "translation", "version", "wikipedia", "words", "dictionary", "literature", "poetry",
                        "cuisine", "recipes", "names", "alphabet", "script", "sign", "antarctic", "basin", "current",
                        "trench", "rise", "abyssal"],
        # after any country or state name: features of the sea floor and currents named after it lie offshore (Peru
        # Current, Ceara Rise, Mississippi Canyon); after a country name also basins, which are ocean basins or cross
        # borders (Brazil Basin, Angola Basin, Canada Basin); rivers and deltas are handled name by name below, since
        # many lie mainly in the place they are named after (Kansas River, Sichuan Basin)
        "*place*": ["rise", "abyssal", "trench", "fracture", "seamount", "seamounts", "current", "canyon"],
        "*country*": ["basin", "basins"],
        "Yukon": ["river", "rivers", "delta", "basin"], "Delaware": ["river", "rivers", "basin"],
        "Tennessee": ["river", "rivers"], "Arkansas": ["river", "rivers"], "Newfoundland": ["basin"],
        "Benin": ["river"], "Xinjiang": ["river"], "Volta": ["river", "rivers", "basin", "delta", "lake"],
        "Japanese": ["beetle", "beetles", "knotweed", "honeysuckle", "barberry", "stiltgrass", "hop", "hops", "brome",
                     "privet", "wisteria", "climbing", "dodder", "spiraea", "eelgrass", "oyster", "stilt", "quail",
                     "encephalitis", "arctic"],
        "Chinese": ["mitten", "tallow", "privet", "wisteria", "hamster", "pond", "sleeper", "lantern", "arctic"],
        "Korean": ["arctic"], "Polish": ["arctic"],
        "China": ["lake", "wash", "wall", "camp", "creek", "hat", "peak", "ridge", "beach", "rose", "aster"],
        "Niger": ["river", "delta", "basin", "bend", "inland"], "Saharan": ["dust", "air", "aerosol", "aerosols"],
        "UK": ["met"],
        "Brazilian": ["pepper", "peppertree", "pepper-tree", "elodea", "waterweed"],
        "Russian": ["olive", "thistle", "wheat", "knapweed", "river"], "Spanish": ["slug", "moss", "flu", "broom", "river"],
        "Egyptian": ["goose", "geese"], "German": ["cockroach", "cockroaches", "wasp", "ivy", "arctic"], "Dutch": ["elm", "cessna", "harbor", "harbour"],
        "Burmese": ["python", "pythons"], "Indian": ["ocean", "mynah", "myna", "peafowl", "mongoose", "ricegrass", "ridge",
                                                     "sector", "summer", "corn", "paintbrush", "river", "head", "creek", "lake",
                                                     "reservation", "reservations", "tribe", "tribes", "nation", "nations",
                                                     "country", "springs", "point", "arctic"],
        "Mexican": ["free-tailed", "petunia", "sunflower", "bean"], "Cuban": ["treefrog", "tree", "brown"],
        "Canadian": ["thistle", "goose", "river"], "Australian": ["pine", "redclaw"], "Siberian": ["elm", "husky", "peashrub"],
        "Himalayan": ["balsam", "blackberry", "knotweed"], "Turkey": ["vulture", "vultures", "oak", "tail", "tails", "lakes",
                                                                       "lake", "creek", "point", "run", "hill", "hollow"],
        "Guinea": ["pig", "pigs", "fowl", "fowls", "worm", "worms", "grass", "hen", "hens", "savanna", "savannah",
                   "baboon", "baboons", "yam", "yams"], "Brazil": ["nut", "nuts"],
        "Mississippi": ["river", "rivers", "delta", "basin", "flyway"], "Missouri": ["river", "rivers", "basin"],
        "Ohio": ["river", "rivers", "valley", "basin"],
        "Colorado": ["river", "rivers", "delta", "basin"], "Chile": ["pepper", "peppers"], "Norway": ["spruce", "maple", "rat", "rats", "lobster", "lobsters"],
        "Canada": ["goose", "geese", "lynx", "thistle", "warbler", "jay", "yew", "anemone", "lily", "wildrye", "bluegrass", "mayflower", "glacier"], "Panama": ["disease", "hat", "hats", "city"], "Amazon": ["web", "mechanical", "review",
        "reviews", "product", "products", "alexa", "sagemaker", "s3"], "Amazonian": ["web"], "Sahara": ["dust"],
        "Irish": ["sea"], "British": ["columbia", "isles"], "French": ["guiana", "polynesia", "southern", "frigate"],
        "Jordan": ["river", "creek", "lake"], "Wyoming": ["king", "kingair", "cloud"], "Virginia": ["key"],
        "Jamaica": ["bay", "bays"], "Sudan": ["savanna", "savannah"], "Texas": ["electronics", "instruments"],
        "Patagonian": ["toothfish"],
    },
    # the place name is not used when the text before it ends with one of these words (accents removed, any capitals):
    # New Guinea is an island, and the inner delta and the bend of the Niger lie in Mali
    "not_after": {
        "Guinea": ["new"], "Colorado": ["barro"], "Wales": ["prince of"], "Wyoming": ["university of"], "Canberra": ["hmas"],
        "Jordan": ["starr", "west"], "Morelos": ["puerto"], "Sofia": ["lake"], "Volta": ["white", "black", "red", "lake"],
        # names of institutions, projects and codes written together with the place name
        "France": ["meteo"], "Norway": ["phylo", "biospec"], "Nevada": ["highresolclim"], "Rockies": ["natlab"],
        "UK": ["pc", "us-x"], "Indian": ["paleo"],
        "Niger": ["delta du", "central du", "interieur du", "bassin du", "boucle du", "office du", "vallee du", "fleuve",
                  "riviere"],
    },
    # the place is not used when one of these words is in the text of the entry (Marion Island and Prince Edward
    # Island form the Prince Edward Islands of South Africa)
    "not_with": {"Prince Edward Island": ["Prince Edward Islands", "Marion Island", "South Africa", "sub-Antarctic",
                                          "subantarctic", "Southern Ocean"]},
    # these names count only if one of the words is also in the text (any capitals)
    "needs_context": {
        "Georgia": {"GEO": ["Caucasus", "Tbilisi", "Armenia", "Azerbaijan", "Black Sea", "Georgian"],
                    "US-GA": ["USA", "United States", "U.S.", "Atlanta", "Alabama", "Florida", "Carolina", "Tennessee", "Okefenokee"]},
        "Washington": {"US-WA": ["Seattle", "Olympic", "Cascade", "Puget", "Oregon", "Idaho", "Pacific Northwest", "Spokane"]},
        "Victoria": {"AU-VIC": ["Australia", "Melbourne", "Gippsland"]},
        "Mexico": {"MEX": ["*"]},
    },
    # names that are also personal names: not used when the next word starts with a capital (unless it names a feature)
    "person_like": ["Chad", "Jordan", "Israel", "Kenya", "Alberta", "Virginia", "Carolina", "Georgia", "Victoria",
                    "Santiago", "Florida", "Montana", "Nevada", "Indiana", "Lima", "Paris", "Valencia", "Murcia",
                    "Sofia", "Andorra", "Monaco", "Salta", "Mendoza", "Sucre", "Bolívar", "Caldas", "Hidalgo",
                    "Morelos", "Guerrero", "Durango", "Colima", "Maule", "Lorestan", "Fars", "Semnan", "Ilam"],
    "feature_words": ["Mountains", "Mountain", "Mts", "Range", "River", "Valley", "Lake", "Island", "Islands",
                      "Province", "State", "Region", "Basin", "Coast", "Sea", "Bay", "Gulf", "National", "Park",
                      "Forest", "Forests", "Desert", "Plateau", "Highlands", "Lowlands", "Delta", "Peninsula",
                      "Reserve", "Rift", "Canal", "Strait", "Department", "County", "Territory", "Municipality"],
}
# Sentences of descriptions about funding and affiliations are not searched for places.
FUNDING = re.compile(r"\b(fund|funded|funding|grant|grants|supported by|support from|acknowledg|universit|institut|"
                     r"foundation|fundaç|fundacion|ministry|ministerio|council|academy|academia|agency|award|"
                     r"programme|program |project no|contract|fellowship|scholarship|e-mail|email|@)", re.I)


def load_geojson(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)["features"]


def geom(feature):
    g = shape(feature["geometry"])
    return g if g.is_valid else g.buffer(0)


def countries(path):
    """Natural Earth admin-0 countries: [{key, name, names, iso2, geom, label}]"""
    out = []
    for f in load_geojson(path):
        p = f["properties"]
        a3 = p["ADM0_A3"]
        names = {p["NAME"], p["NAME_LONG"], p["ADMIN"], p["BRK_NAME"], p.get("NAME_EN") or p["NAME"]}
        names |= set(COUNTRY_ALIASES.get(a3, []))
        names = {n for n in names if n and n not in COUNTRY_NAME_SKIP}
        guarded = [n for n, c in COUNTRY_GUARDED.items() if c == a3]
        out.append({"key": "c:" + a3, "kind": "country", "name": p["NAME_LONG"] or p["NAME"], "a3": a3,
                    "iso2": p["ISO_A2_EH"] if p["ISO_A2_EH"] != "-99" else "", "names": sorted(names),
                    "guarded": guarded, "geom": geom(f), "label": (p["LABEL_X"], p["LABEL_Y"])})
    return out


def _distinctive(iso2, name):
    rule = DISTINCTIVE_STATES.get(iso2)
    if not rule:
        return False
    if rule == "all":
        return True
    if rule.startswith("all-but:"):
        return name not in rule[8:].split(",")
    return name in rule.split(",")


def states(path, a3_of_iso2):
    """First-level divisions. GB by nation, FR, IT and ES by region (dissolved), elsewhere as in Natural Earth."""
    feats = load_geojson(path)
    # an alternative name (English, WOE, GeoNames or alternate) that several units of one country carry, such as the old
    # district name that Natural Earth gives to each of its municipalities, names none of them; a unit's own name stays
    fold = lambda x: strip_accents(x).lower().strip()
    holders = {}
    for f in feats:
        p = f["properties"]
        for x in [p.get("name_en"), p.get("woe_name"), p.get("gn_name"), *(p.get("name_alt") or "").split("|")]:
            if x and x.strip():
                holders.setdefault((p["iso_a2"] or "", fold(x)), set()).add(p["adm1_code"])
    groups = {}
    for f in feats:
        p = f["properties"]
        iso2 = p["iso_a2"] or ""
        if iso2 in ("GB",):
            k, nm, alts = f"s:GB:{p['geonunit']}", p["geonunit"], []
        elif iso2 in ("FR", "IT", "ES") and p.get("region"):
            k, nm, alts = f"s:{iso2}:{p['region']}", p["region"], []
        else:
            k = "s:" + (p["adm1_code"] or p["name"])
            nm = p["name"]
            alts = [x for x in [p.get("name_en"), p.get("woe_name"), p.get("gn_name"), *(p.get("name_alt") or "").split("|")]
                    if x and (fold(x) == fold(nm or "") or len(holders.get((iso2, fold(x)), ())) <= 1)]
        g = groups.setdefault(k, {"key": k, "kind": "state", "name": nm or "", "iso2": iso2, "a3": a3_of_iso2.get(iso2, ""),
                                  "alts": set(), "geoms": [], "label": None})
        g["alts"] |= {a.strip() for a in alts if a and a.strip()}
        g["geoms"].append(geom(f))
        if g["label"] is None and p.get("longitude") is not None and len(g["geoms"]) == 1:
            g["label"] = (p["longitude"], p["latitude"])
    extra = {"s:FR:Bretagne": ["Brittany"], "s:FR:Normandie": ["Normandy"],
             "s:FR:Occitanie": ["Occitania"], "s:FR:Corse": ["Corsica"], "s:FR:Provence-Alpes-Côte-d'Azur": ["Provence"],
             "s:FR:Nouvelle-Aquitaine": ["Aquitaine"], "s:IT:Sicily": ["Sicilia"], "s:IT:Sardegna": ["Sardinia"],
             "s:IT:Toscana": ["Tuscany"], "s:IT:Lombardia": ["Lombardy"], "s:IT:Piemonte": ["Piedmont"],
             "s:IT:Apulia": ["Puglia"], "s:IT:Trentino-Alto Adige": ["Trentino", "South Tyrol", "Alto Adige"],
             "s:IT:Valle d'Aosta": ["Aosta Valley"], "s:ES:Andalucía": ["Andalusia"], "s:ES:Cataluña": ["Catalonia", "Catalunya"],
             "s:ES:Islas Baleares": ["Balearic Islands"], "s:ES:Canary Is.": ["Canary Islands", "Canaries", "Islas Canarias"],
             "s:ES:Castilla y León": ["Castile and León"], "s:ES:Castilla-La Mancha": ["Castile-La Mancha"],
             "s:ES:País Vasco": ["Basque Country"], "s:ES:Foral de Navarra": ["Navarre", "Navarra"],
             "s:ES:Valenciana": ["Valencian Community", "Comunidad Valenciana"], "s:ES:Aragón": ["Aragon"]}
    out = []
    for k, g in groups.items():
        if not g["name"].strip():          # a few small islands without a division name: their country stands for them
            continue
        shp = unary_union(g["geoms"]) if len(g["geoms"]) > 1 else g["geoms"][0]
        alts = {a for a in g["alts"] if strip_accents(a).lower() not in COMMON_WORDS}
        names = {g["name"], *alts, *extra.get(k, [])}
        names = {n for n in names if n and len(n) >= 4 and n not in GENERIC and not re.fullmatch(r"[A-Z]{2,3}", n)
                 and (strip_accents(n).lower() not in COMMON_WORDS or _distinctive(g["iso2"], n))}
        label = shp.representative_point().coords[0] if (g["label"] is None or len(g["geoms"]) > 1) else g["label"]
        out.append({"key": k, "kind": "state", "name": g["name"], "iso2": g["iso2"], "a3": g["a3"], "names": sorted(names),
                    "distinctive": sorted(n for n in names if _distinctive(g["iso2"], n) or _distinctive(g["iso2"], g["name"])),
                    "geom": shp, "label": tuple(label)})
    return out


def physical(path):
    out = []
    for f in load_geojson(path):
        p = f["properties"]
        if p["FEATURECLA"] not in PHYS_CLASSES:
            continue
        raw = p["NAME"]
        nm = expand(title_case(raw) if raw.isupper() else raw)
        nm = {"Kyüshü": "Kyushu", "Honshü": "Honshu", "Hokkaidö": "Hokkaido", "Ryükyü Islands": "Ryukyu Islands",
              "Solomon Isands": "Solomon Islands", "Elburz Mountains": "Elburz Mountains"}.get(nm, nm)
        if nm in PHYS_SKIP or raw in PHYS_SKIP or len(nm) < 5:
            continue
        # islands: only named, larger ones (scalerank up to 4) unless curated
        if p["FEATURECLA"] in ("Island", "Island group") and p["SCALERANK"] > 4 and nm not in PHYS_ALIASES:
            continue
        names = {nm, *PHYS_ALIASES.get(nm, [])}
        g = geom(f)
        out.append({"key": "p:" + strip_accents(nm), "kind": "physical", "name": nm, "class": p["FEATURECLA"],
                    "names": sorted(names), "geom": g, "label": g.representative_point().coords[0]})
    # one entry per name (Natural Earth splits a few features)
    merged = {}
    for x in out:
        if x["key"] in merged:
            merged[x["key"]]["geom"] = unary_union([merged[x["key"]]["geom"], x["geom"]])
        else:
            merged[x["key"]] = x
    return list(merged.values())


def marine(path):
    out = {}
    for f in load_geojson(path):
        p = f["properties"]
        if p["featurecla"] not in MARINE_CLASSES or not p.get("name"):
            continue
        nm = expand(title_case(p["name"]) if p["name"].isupper() else p["name"])
        if nm in MARINE_IS_REGION or len(nm.split()) < 2:
            continue
        # the English name too, where Natural Earth gives another (Golfo de California, Gulf of California)
        en = p.get("name_en") or ""
        names = [nm] + ([en] if en and en != nm and len(en.split()) >= 2 and en not in MARINE_IS_REGION else [])
        g = geom(f)
        k = "m:" + strip_accents(nm)
        if k in out:
            out[k]["geom"] = unary_union([out[k]["geom"], g])
            out[k]["names"] += [x for x in names if x not in out[k]["names"]]
            continue
        out[k] = {"key": k, "kind": "marine", "name": nm, "class": p["featurecla"], "names": names, "geom": g,
                  "label": g.representative_point().coords[0]}
    return list(out.values())


def ecoregions(shp_path):
    """RESOLVE Ecoregions 2017, read with pyshp: [{eco_id, name, biome, realm, nnh, color, geom}]; color is the
    biome colour of the source (field COLOR_BIO)."""
    import shapefile
    r = shapefile.Reader(shp_path, encoding="latin-1")
    fields = [f[0] for f in r.fields[1:]]
    out = []
    for sr in r.iterShapeRecords():
        rec = dict(zip(fields, sr.record))
        if rec["ECO_NAME"] == "Rock and Ice" or rec["ECO_ID"] == 0:
            continue
        g = shape(sr.shape.__geo_interface__).simplify(0.01, preserve_topology=True)
        out.append({"eco_id": int(rec["ECO_ID"]), "name": rec["ECO_NAME"], "biome": rec["BIOME_NAME"],
                    "realm": rec["REALM"], "nnh": rec["NNH_NAME"], "color": rec["COLOR_BIO"],
                    "geom": g if g.is_valid else g.buffer(0)})
    return out
