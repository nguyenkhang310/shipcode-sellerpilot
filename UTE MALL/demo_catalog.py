"""Vietnamese display copy for the synthetic UTech storefront only.

Source titles come in ten languages and their catalog type is often wrong (a
football goal filed under notebooks), so the item is read from its own title.
Nothing is added that the title does not say.
"""
import re

# The first match wins, so narrow items come before the words they contain.
_ITEMS = [(name, re.compile(pattern, re.I)) for name, pattern in (
    ('Khung thành bóng đá', r'soccer goal|fútbol'),
    ('Giấy bôi trơn máy hủy tài liệu', r'^(?!.*(?:cut paper|cut pape )).*(?:shredder sharpening|lubricant sheets)|fogli per affilare|hojas de papel para afilar'),
    ('Máy hủy tài liệu', r'shred|versnipper|シュレッダー|destructeur|destructora|aktenvernichter|niszczark|distruggi'),
    ('Tấm lọc chống nhìn trộm', r'privacy|pare-vue|privacidad|blickschutz|sekretess|プライバシー|gizlilik|confidentialité'),
    ('Hộp mực in', r'cartucho|cartouche|cartridge|toner|\bink\b|tinte|inkt|bläck'),
    ('Kính cường lực điện thoại', r'tempered glass'),
    ('Ốp điện thoại', r'mobile cover|phone case'),
    ('Ốp bảo vệ MacBook', r'(?:coque|carcasa|hard case).*macbook|macbook.*(?:coque|carcasa|hard case)'),
    ('Túi máy ảnh', r'kamera\w*(?:tasche|fodral)|camera (?:bag|case)'),
    ('Laptop', r'\b(?:notebook|laptop) and\b'),
    ('Hộp ổ cứng', r'carcasa para disco|custodia per hard disk|case external hard drive|hard drive case$'),
    ('Quạt tản nhiệt', r'case fan'),
    ('Đế tản nhiệt laptop', r'cooling pad'),
    ('Bàn đặt laptop', r'laptop table'),
    ('Giá đỡ máy tính bảng', r'stand .*tablets'),
    ('Kệ tivi', r'meuble tv'),
    ('Túi đựng laptop', r'laptop (?:case|sleeve|bag)|sacoche|laptoptasche|datorväska'),
    ('Giá treo tivi', r'wall mount(?! monitor)|tv mount|tv-montering|duvar ask|montaje en pared|soporte de pared|väggfäste|wandhalter|support mural|supporto a parete|muurbeugel|壁掛け'),
    ('Chân đế tivi', r'tv (?:stand|trolley|cart)|télé pied|tv piedestal|fernsehst'),
    ('Giá đỡ màn hình', r'monitor stand|monitor arm|arm mount|screen riser|monitorst|monitorarm|soporte.*monitor|support.*(?:écran|moniteur)'),
    ('Giá đỡ laptop', r'laptop\w*(?:stativ|ständer)|(?:laptop|notebook).{0,12}stand|soporte.*portátil'),
    ('Bộ bàn phím và chuột', r'keyboard and .*mouse|teclado.*(?:mouse|ratón)|tastiera e mouse'),
    ('Bàn phím', r'keyboard|teclado|clavier|tastatur|tangentbord|toetsenbord|tastiera|klawiatur|キーボード|klavye|azerty|qwert[yz]'),
    ('Lót chuột', r'^(?!.*mouse with).*mouse ?pad|alfombrilla|mauspad|tapis de souris'),
    ('Chuột máy tính', r'\bmouse\b|ratón|\bfare\b|\bmaus\b|souris|マウス|\bmus\b|mysz|\bmuis\b'),
    ('Sạc ô tô', r'car charger|chargeur (?:de )?voiture|cargador de coche'),
    ('Đế sạc không dây', r'wireless charging|qi certified'),
    ('Tai nghe', r'headphone|headset|earbud|auricular|écouteurs|kopfhörer'),
    ('Micro thu âm', r'microphone'),
    ('Loa', r'speaker|altavoz|enceinte|lautsprecher'),
    ('Đế mở rộng cổng', r'docking station'),
    ('Bộ chuyển đổi', r'(?:multiport monitor|displayport) adapter'),
    ('Hub USB', r'\bhub\b'),
    ('Củ sạc', r'wall charger|charger(?! cable)|chargeur|cargador|ladegerät|lader\b'),
    ('Ổ cứng di động', r'hard drive|festplatte|disque dur|disco duro|\bhdd\b'),
    ('Ổ SSD', r'\bssd\b'),
    ('Ổ đĩa', r'\bdvd\b|\bcd-?r|blu-?ray|flash drive|usb-stick|memory card|memory stick'),
    ('Cáp', r'cable|\bcâble|\bcavo|kabel|ケーブル|kablo|\bcord\b'),
)]
_FALLBACK = {
    'Computer Component': 'Phụ kiện máy tính', 'Office Electronics': 'Thiết bị văn phòng', 'Computer Add On': 'Phụ kiện máy tính',
    'Flat Screen Display Mount': 'Giá đỡ màn hình', 'Keyboards': 'Bàn phím', 'Computer Drive Or Storage': 'Thiết bị lưu trữ',
    'Input Mouse': 'Chuột máy tính', 'Headphones': 'Tai nghe', 'Speakers': 'Loa', 'Microphone': 'Micro thu âm',
    'Cellular Phone Case': 'Ốp điện thoại', 'Charging Adapter': 'Củ sạc', 'Portable Electronic Device Cover': 'Túi bảo vệ thiết bị',
}
_TRAITS = (('không dây', r'wireless|inalámbric|bluetooth|sans fil|kabellos|trådlös|kablosuz|draadloos|ワイヤレス'),
           ('có dây', r'\bwired\b|con cable|filaire|kabelgebunden|con cavo'), ('gaming', r'gaming|gamer'))
_PLUGS = (('USB-C', r'usb[- ]?(?:type[- ]?|typu |tipo |typ[- ]?)?c\b'), ('Lightning', r'lightning'), ('DisplayPort', r'display ?port'), ('HDMI', r'hdmi'), ('VGA', r'\bvga\b'),
          ('DVI', r'\bdvi\b'), ('Micro-B', r'micro[- ]?(?:usb|b)\b'), ('Mini-B', r'mini[- ]?b\b'), ('Ethernet', r'ethernet|rj45|cat ?\d'),
          ('âm thanh', r'audio|3\.5 ?mm|stereo'), ('USB 3.1', r'usb 3\.1'), ('USB 3.0', r'usb 3\.0'), ('USB 2.0', r'usb 2\.0'))
_COLOURS = (('đen', r'black|negro|noir\b|schwarz|svart|zwart|nero|ブラック|czarn'), ('trắng', r'white|blanco|blanc\b|weiß|vit\b|ホワイト|bianco'),
            ('bạc', r'silver|plata|argent'), ('xám', r'gr[ae]y|grijze|grau|gris'), ('xanh dương', r'\bblue\b|\bazul\b|\bbleu\b|\bblau\b|\bblå\b'),
            ('đỏ', r'\bred\b(?!mi)|rojo|rouge'), ('hồng', r'\bpink|rosa\b'), ('tím', r'purple|morado|lila'), ('xanh lá', r'green|verde'), ('vàng', r'yellow|amarillo(?!,)'))


_MAKERS = re.compile(r'^\W*(ASUS|Lenovo|Logitech|Seagate|Toshiba|Transcend|Western Digital|Maxtor|Intenso|Eono|Movian)\b')


def _found(table, title):
    return [name for name, pattern in table if re.search(pattern, title, re.I)]


def _details(item, title):
    if item in ('Ốp điện thoại', 'Kính cường lực điện thoại'):
        shell = {'hard': 'cứng', 'soft': 'dẻo'}.get(next(iter(re.findall(r'\b(hard|soft) back', title, re.I)), '').lower())
        phone = re.search(r'\bfor (?:mi (?=redmi))?(.+?)\s*(?:\([A-Z]?\d+\))?$', title, re.I)
        print_name = re.search(r'Designer (.+?) (?:3D |UV )?Printed', title)
        return ([shell] if shell else []) + ([f'họa tiết {print_name[1]}'] if print_name else []) + ([f'cho {phone[1].strip()}'] if phone else [])
    details = _found(_TRAITS, title) if item in ('Bàn phím', 'Bộ bàn phím và chuột', 'Chuột máy tính', 'Tai nghe', 'Loa', 'Micro thu âm') else []
    if item in ('Cáp', 'Bộ chuyển đổi'):
        plugs = _found(_PLUGS, title)
        details += [' – '.join(plugs[:2])] if plugs else []
    if item in ('Hub USB', 'Củ sạc') and (ports := re.search(r'(\d+|dual|four)[- ]port', title, re.I)):
        details.append({'dual': '2', 'four': '4'}.get(ports[1].lower(), ports[1]) + ' cổng')
    if 'àn phím' in item:
        details += re.findall(r'\b(?:QWERTY|AZERTY|QWERTZ)\b', title.upper())[:1]
    if item in ('Củ sạc', 'Sạc ô tô', 'Đế sạc không dây', 'Loa') and (power := re.search(r'\b(\d+) ?W\b', title)):
        details.append(power[1] + 'W')
    if capacity := re.search(r'\b(\d+(?:\.\d)?) ?(TB|GB)\b', title):
        details.append(capacity[1] + capacity[2])
    unit = r'(?: ?["”]|[ -]?(?:inch(?:es)?\b|pouces?|pulgadas|zoll|tum\b))'
    if size := re.search(rf'\b(\d{{1,3}}(?:[.,]\d)?)(?:{unit})?(?:(?:[-–]| to | till | à | a )(\d{{2,3}}))?{unit}', title, re.I):
        details.append('-'.join(filter(None, size.groups())).replace(',', '.') + ' inch')
    if item != 'Hộp mực in':
        colours = _found(_COLOURS, title)
        details += ['màu ' + colours[0]] if len(colours) == 1 else []
    if sheets := re.search(r'(\d+)[- ]?(?:sheet|feuilles|枚)', title, re.I):
        details.append(sheets[1] + ' tờ')
    if made_for := re.search(r'\((?:equivalente a|equivalent to) ([^)]+)\)|correspondiente a un cartucho ([\w -]+)', title, re.I):
        details.append('tương thích ' + (made_for[1] or made_for[2]).strip())
    # A shredder's "pack of 24" counts the oil sheets in the bundle, not the machines.
    if item != 'Máy hủy tài liệu' and (pack := re.search(r'(\d+)[- ]pack\b|pack(?:aquete)? (?:of|de) (\d+)|(\d+) unidades|paquete de (\d+)', title, re.I)):
        quantity = next(value for value in pack.groups() if value)
        details += ['bộ ' + quantity] if quantity != '1' else []
    return details


def localize_demo(catalog):
    shop_ids = {shop['id'] for shop in catalog['shop'] if shop['slug'] == 'utech-official'}
    products = [item for item in catalog['product'] if item['shop_id'] in shop_ids and item['source'] == 'abo']
    names = {}
    for product in products:
        title = re.sub(r'^(?:Ốp / túi bảo vệ|Cáp kết nối|Laptop|Giá đỡ thiết bị|Bàn phím|Chuột máy tính|Hub kết nối|Bộ sạc|Tai nghe|Loa máy tính|Micro thu âm) ', '', product['name'])
        item = next((name for name, pattern in _ITEMS if pattern.search(title)), _FALLBACK.get(product['subcategory']))
        if not item:
            continue
        brand = product['vendor'] or ''
        if 'Solimo' in brand:
            brand = 'Solimo'
        elif maker := _MAKERS.search(title):
            brand = maker[1]
        elif 'amazon' in brand.lower():
            brand = 'Amazon Basics'
        names[product['id']] = ' '.join(' '.join([item, brand, *_details(item, title)]).split())
    repeated = list(names.values())
    for product in products:
        if name := names.get(product['id']):
            # Buyers and chat still need to tell equal items apart.
            code = product['sku'].split('-')[-1]
            product['name'] = f'{name} ({code})' if repeated.count(name) > 1 else name
            product['description'] = f"{product['name']}. Mã sản phẩm {product['sku']}. Vui lòng kiểm tra thông số và phân loại trước khi đặt hàng."
