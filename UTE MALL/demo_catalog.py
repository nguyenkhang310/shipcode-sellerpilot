"""Vietnamese display copy for the synthetic UTech storefront only."""
import re

PRODUCT_TYPES = {
    'Cellular Phone Case': 'Ốp điện thoại', 'Computer Component': 'Linh kiện máy tính',
    'Office Electronics': 'Thiết bị văn phòng', 'Computer Add On': 'Phụ kiện máy tính',
    'Flat Screen Display Mount': 'Giá đỡ màn hình', 'Keyboards': 'Bàn phím',
    'Computer Drive Or Storage': 'Thiết bị lưu trữ', 'Input Mouse': 'Chuột máy tính',
    'Personal Computer': 'Máy tính cá nhân', 'Portable Electronic Device Cover': 'Túi bảo vệ thiết bị',
    'Notebook Computer': 'Máy tính xách tay', 'Charging Adapter': 'Củ sạc',
    'Computer': 'Máy tính', 'Headphones': 'Tai nghe', 'Microphone': 'Micrô',
    'Computer Input Device': 'Thiết bị nhập liệu', 'Speakers': 'Loa',
    'Phone Accessory': 'Phụ kiện điện thoại', 'Screen Protector': 'Miếng dán màn hình',
    'Portable Electronic Device Stand': 'Giá đỡ thiết bị',
}


def localize_demo(catalog):
    shop_ids = {shop['id'] for shop in catalog['shop'] if shop['slug'] == 'utech-official'}
    for product in catalog['product']:
        if product['shop_id'] not in shop_ids or product['source'] != 'abo':
            continue
        kind = PRODUCT_TYPES.get(product['subcategory'])
        if not kind:
            continue
        brand = product['vendor'] or ''
        if brand.startswith('Amazon'):
            brand = 'Solimo' if 'Solimo' in brand else 'Amazon Basics'
        # Preserve explicit model and compatibility markers without inventing specs.
        specs = re.findall(r'\b(?:USB-C|HDMI|QWERTY|AZERTY|Bluetooth|SSD|HDD|\d+\s?(?:TB|GB)|'
                           r'iPhone\s?\d+|Galaxy [A-Z]\d+)\b', product['name'], re.I)
        code = product['sku'].split('-')[-1]
        product['name'] = ' '.join([kind, brand, *dict.fromkeys(specs), code])
        product['description'] = f"{product['name']}. Mã sản phẩm {product['sku']}. Vui lòng kiểm tra thông số và phân loại trước khi đặt hàng."
