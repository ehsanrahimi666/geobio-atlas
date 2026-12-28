"""Parameters of the build, in one place. The Python scripts read them from here; scripts/build_footprints.py writes
the ones the website needs into data/map/fp_meta.json, and the test checks that assets/js/fp.js counts squares with
SQUARE_CAP. A change to a value changes the data; the tests and the numbers of the README follow from a rebuild with
scripts/run_all.sh. Display settings of the website (colours, zoom levels, sizes of map symbols) are in assets/.
"""

# Map cells of the labels and regions layers (common.py, build_map_data.py)
MAP_CELL = 2                # degrees

# Footprints (common.py, build_footprints.py, check_squares.py)
WIDE_CROSSING = 300         # degrees of longitude: a box that crosses the antimeridian and is at least this wide has its
                            # west and east edges written the wrong way round, and is not drawn (narrower boxes that
                            # are reversed are flagged one by one in scripts/inputs/known_issues.csv)
NEAR_FULL_WIDTH = 300       # a box that does not cross the antimeridian, is at least this wide, has both edges beyond
ANTIMERIDIAN_EDGE = 150     # this longitude (west of -150, east of 150) and leaves out at least ANTIMERIDIAN_GAP
ANTIMERIDIAN_GAP = 5        # degrees at the antimeridian may have its edges the wrong way round too; it is not drawn
                            # (other near-global boxes are mostly worldwide or circumpolar data and are drawn; reversed
                            # ones are flagged one by one in scripts/inputs/known_issues.csv)
MAX_PARTS = 30              # most points and boxes kept for one biodiversity entry; more are merged by MERGE_CELL
MERGE_CELL = 1              # degrees: the cell by which points and small boxes of one entry are merged
PLACEHOLDER_VALUES = {-1.0, 0.0, 1.0}   # a DataCite box or point whose four values all lie in this set is a placeholder
FULL_WIDTH_LON = 179.9      # degrees: a DataCite box from at most -FULL_WIDTH_LON to at least FULL_WIDTH_LON covers all
GLOBAL_BOX_LAT = 80         # longitudes; if it also reaches GLOBAL_BOX_LAT degrees south and north it is global, not drawn
SIZE_STEPS = [0, 0.01, 0.1, 1, 10, 90]   # degrees: classes of the largest side of a footprint, for the counts in fp_meta
SQUARE_CAP = (16, 10)       # the squares of the map count footprints of at most 16 squares and at most 10 degrees a side
                            # (capSide in assets/js/fp.js; check_squares.py recounts with the same rule)

# Field sites (build_extra_sites.py)
SITE_CELL = 0.5             # degrees: fields of an entry are grouped by cell of this size, each group drawn as one box

# Places (build_places.py, build_location_stats.py)
PLACE_RES = 0.05            # degrees: cell of the grid that tells the places at a point
PLACE_TILE = 10             # degrees: side of one file of that grid
CENTRE_MAX_SIDE = 2         # degrees: a footprint up to this size counts for the country, state and landform at its centre
AGREEMENT_NEAR = 1          # degrees: a footprint that misses every country its entry names but lies this close to one
                            # counts as near in the agreement of coordinates and named countries
VIEW_MIN_SHARE = 0.001      # the zoom box of a place leaves out parts smaller than this share of its area,
VIEW_LINK = 10              # and keeps the parts within this many degrees of its main group (from the largest part),
VIEW_MAIN_SHARE = 0.5       # unless that group holds less than this share of its area (build_places.view_bounds)

# Suggestions while typing (build_search_index.py)
SUGGEST_MIN = {1: 3, 2: 5, 3: 8}            # least number of titles for a word, a pair and a triple of words
SUGGEST_MAX = {1: 60000, 2: 30000, 3: 10000}

# Screen of the drawn coordinates against the most specific places that entries name: states, landforms, seas and
# ecoregions, or countries if an entry names none of these (check_coordinates.py)
SCREEN_NEAR = 1             # degrees: a footprint this close to a named place is not tested
SCREEN_MAX_SIDE = 30        # degrees: larger boxes are not tested
SCREEN_MARGIN = 0.1         # degrees: margin of a swapped or sign-changed footprint when it is matched to a place

# Check of the place names matched in the text of entries (check_place_precision.py)
PRECISION_SAMPLE = 150      # matches drawn at random for reading
PRECISION_SEED = 20261229   # seed of that draw
