"""
Membuat static/geo/indonesia.json untuk kartu Peta Penjualan (Report Customer).

Sumber (unduh dulu ke satu folder, lalu: python -I scripts/build-peta-indonesia.py <folder> static/geo/indonesia.json):
- Natural Earth 10m admin-1 (public domain):
  https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson  → admin1.geojson
- GeoNames (CC BY 4.0): https://download.geonames.org/export/dump/cities1000.zip  → cities1000.zip
                         https://download.geonames.org/export/dump/admin1CodesASCII.txt → admin1CodesASCII.txt

Isi file: proyeksi sederhana lon/lat → x/y (viewBox w×h), provinsi = [nama, path SVG], kota = {NAMA: [x, y, provinsi]}.
Nama kota & provinsi berupa kunci huruf besar (sama dengan normalisasi di src/lib/domain/peta.ts).
"""
import io
import json
import math
import re
import sys
import zipfile

dl, out = sys.argv[1], sys.argv[2]

LON0, LON1, LAT0, LAT1 = 94.6, 141.3, -11.2, 6.3
W = 1000
K = W / (LON1 - LON0)
H = round((LAT1 - LAT0) * K)


def xy(lon, lat):
    return (round((lon - LON0) * K, 1), round((LAT1 - lat) * K, 1))


def norm(s):
    s = s.upper()
    s = re.sub(r'[^A-Z ]', ' ', s)
    s = re.sub(r'^(KOTA|KAB|KABUPATEN|KOTAMADYA|KOTA ADM|KEC|KECAMATAN)\s+', '', s.strip())
    return re.sub(r'\s+', ' ', s).strip()


# ---------------- provinsi (Natural Earth) ----------------
def dp(points, eps):
    """Douglas–Peucker"""
    if len(points) < 3:
        return points
    (x1, y1), (x2, y2) = points[0], points[-1]
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy) or 1e-12
    imax, dmax = 0, 0.0
    for i in range(1, len(points) - 1):
        x, y = points[i]
        # cincin tertutup (awal = akhir): ukur jarak ke titik awal, bukan ke garis
        d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / L if L > 1e-9 else math.hypot(x - x1, y - y1)
        if d > dmax:
            imax, dmax = i, d
    if dmax > eps:
        return dp(points[: imax + 1], eps)[:-1] + dp(points[imax:], eps)
    return [points[0], points[-1]]


def ring_area(r):
    return abs(sum(r[i][0] * r[i - 1][1] - r[i - 1][0] * r[i][1] for i in range(len(r)))) / 2


g = json.load(open(dl + '/admin1.geojson', encoding='utf-8'))
prov = []
for f in g['features']:
    p = f['properties']
    if p.get('adm0_a3') != 'IDN':
        continue
    geom = f['geometry']
    polys = geom['coordinates'] if geom['type'] == 'MultiPolygon' else [geom['coordinates']]
    parts = []
    for poly in polys:
        ring = poly[0]  # lubang (danau) diabaikan
        if ring_area(ring) < 0.004:  # pulau sangat kecil (< ±50 km²)
            continue
        s = dp(ring, 0.025)
        if len(s) < 4:
            continue
        pts = [xy(lon, lat) for lon, lat in s[:-1]]
        parts.append('M' + 'L'.join(f'{x:g},{y:g}' for x, y in pts) + 'Z')
    prov.append([p['name'].upper(), ''.join(parts)])
prov.sort()

# ---------------- kota (GeoNames) ----------------
GN_PROV = {
    'Aceh': 'ACEH', 'Bali': 'BALI', 'Bangka–Belitung Islands': 'BANGKA-BELITUNG', 'Banten': 'BANTEN', 'Bengkulu': 'BENGKULU',
    'Gorontalo': 'GORONTALO', 'Jakarta': 'JAKARTA RAYA', 'Jambi': 'JAMBI', 'West Java': 'JAWA BARAT', 'Central Java': 'JAWA TENGAH',
    'East Java': 'JAWA TIMUR', 'West Kalimantan': 'KALIMANTAN BARAT', 'South Kalimantan': 'KALIMANTAN SELATAN',
    'Central Kalimantan': 'KALIMANTAN TENGAH', 'East Kalimantan': 'KALIMANTAN TIMUR', 'North Kalimantan': 'KALIMANTAN TIMUR',
    'Riau Islands': 'KEPULAUAN RIAU', 'Lampung': 'LAMPUNG', 'Maluku': 'MALUKU', 'North Maluku': 'MALUKU UTARA',
    'West Nusa Tenggara': 'NUSA TENGGARA BARAT', 'East Nusa Tenggara': 'NUSA TENGGARA TIMUR', 'Papua': 'PAPUA',
    'Central Papua': 'PAPUA', 'Highland Papua': 'PAPUA', 'South Papua': 'PAPUA', 'West Papua': 'PAPUA BARAT',
    'Southwest Papua': 'PAPUA BARAT', 'Riau': 'RIAU', 'West Sulawesi': 'SULAWESI BARAT', 'South Sulawesi': 'SULAWESI SELATAN',
    'Central Sulawesi': 'SULAWESI TENGAH', 'Southeast Sulawesi': 'SULAWESI TENGGARA', 'North Sulawesi': 'SULAWESI UTARA',
    'West Sumatra': 'SUMATERA BARAT', 'South Sumatra': 'SUMATERA SELATAN', 'North Sumatra': 'SUMATERA UTARA', 'Yogyakarta': 'YOGYAKARTA'
}
admin1 = {}
for line in open(dl + '/admin1CodesASCII.txt', encoding='utf-8'):
    c = line.split('\t')
    if c[0].startswith('ID.'):
        admin1[c[0][3:]] = GN_PROV.get(c[1])
prov_names = {n for n, _ in prov}
assert all(v in prov_names for v in GN_PROV.values()), 'nama provinsi GeoNames → Natural Earth tidak cocok'

best = {}
z = zipfile.ZipFile(dl + '/cities1000.zip')
for line in io.TextIOWrapper(z.open('cities1000.txt'), encoding='utf-8'):
    r = line.rstrip('\n').split('\t')
    if r[8] != 'ID':
        continue
    pop = int(r[14] or 0)
    lat, lon = float(r[4]), float(r[5])
    pv = admin1.get(r[10])
    for n in {r[1], r[2]} | {a for a in r[3].split(',') if a and len(a) < 30}:
        k = norm(n)
        if k and (k not in best or pop > best[k][0]):
            best[k] = (pop, lon, lat, pv)

kota = {k: [*xy(lon, lat), pv] for k, (pop, lon, lat, pv) in best.items() if pv}

# alias nama di master customer: salah ketik / nama kabupaten → kota (ibu kota kabupaten) yang ada, atau koordinat langsung
ALIAS = {
    'BANDNG': 'BANDUNG', 'BANJAR MASIN': 'BANJARMASIN', 'BANJAR NEGARA': 'BANJARNEGARA', 'BEREBES': 'BREBES',
    'CIKARANG BEKASI': 'CIKARANG', 'KERAWANG': 'KARAWANG', 'LHOKSEMAWE': 'LHOKSEUMAWE', 'MELABOH': 'MEULABOH',
    'MENGGAR': 'MANGGAR', 'PADANG SIDIMPUAN': 'PADANGSIDEMPUAN', 'PANDEGLANG BANTEN': 'PANDEGLANG',
    'PANGKAL PINANG': 'PANGKALPINANG', 'PAYAKUMBU': 'PAYAKUMBUH', 'PAYAKUMBUAH': 'PAYAKUMBUH', 'RABTAU PRAPAT': 'RANTAUPRAPAT',
    'RANTAUPERAPAT': 'RANTAUPRAPAT', 'RANGKAS': 'RANGKASBITUNG', 'RANGKAS BELITUNG': 'RANGKASBITUNG', 'SANGATA': 'SANGATTA',
    'SIDOHARJO': 'SIDOARJO', 'TANGGERANG': 'TANGERANG', 'TUNGKAL': 'KUALA TUNGKAL',
    'SABAK': 'MUARA SABAK', 'BELITUNG': 'TANJUNG PANDAN',
    'BANGKA': 'SUNGAILIAT', 'KONAWE': 'UNAAHA', 'MANDAILING NATAL': 'PANYABUNGAN', 'ROKAN HULU': 'PASIR PENGARAIAN',
    'PASAMAN': 'LUBUK SIKAPING', 'SERDANG': 'LUBUK PAKAM', 'TANAH BUMBU': 'BATULICIN', 'PANGKEP': 'PANGKAJENE',
    'MOROWALI': 'BUNGKU', 'LOMBOK': 'MATARAM',
    'MADURA': 'PAMEKASAN', 'KUBU RAYA': 'SUNGAI RAYA', 'REULEUT': 'LHOKSEUMAWE', 'KUBURAYA': 'SUNGAI RAYA',
}
COORD = {
    # nama: (lon, lat, provinsi)
    'TOBOALI': (106.46, -3.01, 'BANGKA-BELITUNG'),
    # ejaan baku setelah perbaikan master customer 2026-12-16
    'ACEH TAMIANG': (98.06, 4.28, 'ACEH'),
    'COT GIREK': (97.32, 5.05, 'ACEH'),
    'MOROTAI': (128.29, 2.05, 'MALUKU UTARA'),
    # nama sama dengan tempat lain di GeoNames → dipastikan sesuai provinsi customer di database
    'BATAM': (104.03, 1.13, 'KEPULAUAN RIAU'),
    'KERINCI': (101.39, -2.06, 'JAMBI'),
    'BARU': (116.23, -3.24, 'KALIMANTAN SELATAN'),  # "KOTA BARU" (awalan KOTA dibuang normalisasi)
    'KOTABARU': (116.23, -3.24, 'KALIMANTAN SELATAN'),
    'SAWANG': (96.98, 5.12, 'ACEH'),
    'SIMPANG EMPAT': (115.99, -3.43, 'KALIMANTAN SELATAN'),
    'TEDE ANYER': (105.92, -6.06, 'BANTEN'),
    'KUTAI': (116.99, -0.42, 'KALIMANTAN TIMUR'),
    'PASER': (116.20, -1.91, 'KALIMANTAN TIMUR'),
    'BERAU': (117.49, 2.15, 'KALIMANTAN TIMUR'),
    'LABUHAN BATU SELATAN': (100.08, 1.90, 'SUMATERA UTARA'),
    'ACEH SELATAN': (97.18, 3.26, 'ACEH'),
    'COTGIREK': (97.32, 5.05, 'ACEH'),
    'JENE PONTO': (119.74, -5.68, 'SULAWESI SELATAN'),
    'LUWU': (120.37, -3.39, 'SULAWESI SELATAN'),
    'MUROTAI': (128.29, 2.05, 'MALUKU UTARA'),
    'PASANGKAYU': (119.36, -1.17, 'SULAWESI BARAT'),
    'PONDOK BARU': (96.84, 4.73, 'ACEH'),
    'SELAYAR': (120.46, -6.12, 'SULAWESI SELATAN'),
    'SERAM BAGIAN TIMUR': (130.49, -3.10, 'MALUKU'),
    'SIDRAP': (119.80, -3.93, 'SULAWESI SELATAN'),
    'TAMIYANG': (98.06, 4.28, 'ACEH'),
    'TANRU TEDONG': (120.02, -3.98, 'SULAWESI SELATAN'),
}
missing = []
for a, t in ALIAS.items():
    if t in kota:
        kota[a] = kota[t]
    else:
        missing.append(f'{a}→{t}')
for a, (lon, lat, pv) in COORD.items():
    kota[a] = [*xy(lon, lat), pv]
if missing:
    print('alias tanpa tujuan:', ', '.join(missing))

data = {'w': W, 'h': H, 'prov': prov, 'kota': dict(sorted(kota.items()))}
json.dump(data, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
size = len(json.dumps(data, separators=(',', ':')))
print(f'provinsi {len(prov)}, kota {len(kota)}, {size // 1024} KB, viewBox {W}x{H}')
