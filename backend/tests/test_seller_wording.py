"""Everyday wording that once reached the wrong tool, price or field."""
import sqlite3
from datetime import date
from uuid import uuid4

import pytest

from app.ai.fallback import extract_sku, price_change
from app.ai.quick_reads import read_text, sales_period, sales_text
from app.services.chat_dispatch import listing_request
from app.services.order_assistant import is_order_question, order_reference
from app.services.product_archive_chat import is_product_archive_request
from app.services.product_edit_chat import local_changes

TODAY = date(2026, 12, 28)


def chat(client, message, conversation=None):
    response = client.post('/api/v1/chat', json={'message': message, 'conversation_id': conversation, 'request_id': str(uuid4())})
    assert response.status_code == 200, response.text
    return response.json()['data']


@pytest.mark.parametrize('message', [
    'Thống kê đơn 7 ngày qua', 'Tại sao đơn 7 ngày qua giảm?', 'đơn hàng 3 tháng gần đây', 'có mấy đơn 5 triệu trở lên?',
    'nên tặng gì cho đơn 1.000.000đ', 'đơn 500 nghìn được freeship không', 'đơn 15% giảm', 'đơn 28/12', 'đơn 3 món'])
def test_a_counted_period_or_amount_is_not_an_order_number(message):
    assert not is_order_question(message)


@pytest.mark.parametrize('message', ['đơn 12', 'đơn số 12 sao rồi', 'đơn hàng #12', 'đơn 12 giờ sao rồi', 'hủy đơn 12', 'đơn 12 ngày mai giao chưa', '#12'])
def test_order_numbers_are_still_read(message):
    assert order_reference(message) == 12


@pytest.mark.parametrize('today,message,expected', [
    (date(2027, 1, 5), 'doanh thu ngày 30/12', date(2026, 12, 30)),
    (date(2027, 1, 5), 'doanh thu ngày 4/1', date(2027, 1, 4)),
    (TODAY, 'doanh thu ngày 31/12', date(2026, 12, 31)),
    (date(2027, 1, 5), 'doanh thu ngày 30/12/2027', date(2027, 12, 30)),
])
def test_a_date_without_a_year_is_the_latest_one(today, message, expected):
    assert sales_period(sales_text(read_text(message)), today=today)['day'] == expected


@pytest.mark.parametrize('message,expected', [
    ('Sửa mô tả SKU P001 thành Áo có tên là Sói, giá rẻ', {'description': 'Áo có tên là Sói, giá rẻ'}),
    ('Sửa mô tả SKU P001 thành Kitten là loại mềm', {'description': 'Kitten là loại mềm'}),
    ('Đổi tên P001 thành Áo thun', {'name': 'Áo thun'}),
    ('Cập nhật giá P001 thành 120k, tồn kho 20', {'price_vnd': 120000, 'stock': 20}),
    ('Sửa mô tả SKU P001 thành: Giày êm chân', {'description': 'Giày êm chân'}),
    ('Đổi tên SKU P001 thành Áo thun mô tả: vải mát', {'name': 'Áo thun', 'description': 'vải mát'}),
    ('Sửa SKU P001, tiêu đề: Áo thun, mô tả: vải mát', {'name': 'Áo thun', 'description': 'vải mát'}),
    ('Cập nhật tồn kho SKU P001 là 20 và giá 150k', {'stock': 20, 'price_vnd': 150000}),
])
def test_only_the_named_fields_change(message, expected):
    assert local_changes(message) == expected


@pytest.mark.parametrize('message,stock', [
    ('sửa tồn kho P001 tăng thêm 5', 9), ('cập nhật tồn kho SKU P001 giảm 3 cái', 1), ('sửa tồn kho P001 giảm 50', 0), ('sửa tồn kho P001 giảm còn 2', 2)])
def test_stock_steps_start_from_the_current_stock(message, stock):
    assert local_changes(message, {'stock': 4}) == {'stock': stock}


@pytest.mark.parametrize('text,expected', [
    ('tăng giá sku p001 thêm 20k', (None, 20000)), ('giảm giá sku p001 bớt 20k', (None, -20000)), ('giảm giá sku p001 đi 20k', (None, -20000)),
    ('giảm giá sku p001 thêm 10k', (None, -10000)), ('giảm giá sku p001 20k', (None, None)), ('giảm giá sku p001 còn 120k', (120000, None)),
    ('tăng giá sku p001 lên 1tr2', (1200000, None)), ('đổi giá sku p001 199k', (199000, None)),
    ('đổi giá sku p001 từ 150k xuống 120k', (120000, None)),
])
def test_a_price_step_is_never_taken_as_the_new_price(text, expected):
    assert price_change(text, sku='P001') == expected


def test_a_price_step_is_added_to_the_current_price_and_waits_for_confirmation(client):
    raised = chat(client, 'Tăng giá SKU A001 thêm 20k')['proposal']
    assert raised['new_price_vnd'] == raised['old_price_vnd'] + 20000 and raised['status'] == 'pending'
    first = chat(client, 'Giảm giá SKU A001 20k')
    assert first['proposal'] is None and 'giá mới bao nhiêu' in first['answer']
    second = chat(client, '130k', first['conversation_id'])
    assert second['proposal']['new_price_vnd'] == 130000
    asked = chat(client, 'Tăng giá thêm 20k')
    later = chat(client, 'SKU A001', asked['conversation_id'])['proposal']
    assert later['new_price_vnd'] == later['old_price_vnd'] + 20000


def test_prices_below_the_shop_minimum_are_not_proposed(client):
    data = chat(client, 'Đổi giá SKU A001 thành 199')
    assert data['proposal'] is None and '1.000đ' in data['answer']


def test_a_parent_price_needs_one_variant_and_a_removed_product_cannot_change(client, shop_db_path):
    data = chat(client, 'Đổi giá SKU P002 thành 199k')
    assert data['proposal'] is None and 'phân loại' in data['answer']
    refused = client.post('/api/v1/proposals/price-change', json={'sku': 'P002', 'new_price_vnd': 199000})
    assert refused.status_code == 409 and 'phân loại' in refused.json()['detail']['message']

    proposal = chat(client, 'Đổi giá SKU A001 thành 199k')['proposal']
    with sqlite3.connect(shop_db_path) as connection:
        connection.execute("UPDATE product SET status='archived' WHERE id=2")
    response = client.post(f"/api/v1/proposals/{proposal['id']}/confirm")
    assert response.status_code == 409 and response.json()['detail']['message'] == 'Sản phẩm đã được xóa khỏi gian hàng.'
    again = client.post(f"/api/v1/proposals/{proposal['id']}/confirm")
    assert again.status_code == 409 and again.json()['detail']['message'] == 'Đề xuất này đã được xử lý trước đó.'


@pytest.mark.parametrize('text,sku', [('sku nao ban chay', None), ('sku trong kho', None), ('sku p001', 'P001'), ('sku nao ban chay hon sku ao-do', 'AO-DO')])
def test_question_words_are_not_product_codes(text, sku):
    assert extract_sku(text) == sku


@pytest.mark.parametrize('message,listing', [
    ('đăng nhập không được', False), ('đăng xuất giúp mình', False), ('đăng ký tài khoản', False), ('đăng tin tuyển dụng', False),
    ('đăng tinh dầu tràm 100k', True), ('đăng áo thun 100k', True)])
def test_account_words_do_not_start_a_product_draft(message, listing):
    assert listing_request(message) is listing


def test_an_unexpected_error_is_readable_in_the_browser(shop_db_path, tmp_path):
    from fastapi.testclient import TestClient
    from app.core.config import Settings
    from app.main import create_app
    app = create_app(Settings(_env_file=None, database_url=f'sqlite:///{tmp_path}/errors.db', shop_database_path=shop_db_path))

    @app.get('/api/v1/broken')
    def broken():
        raise RuntimeError('private detail')

    origin = app.state.settings.cors_origins[0]
    response = TestClient(app).get('/api/v1/broken', headers={'Origin': origin})
    assert response.status_code == 500 and response.headers['access-control-allow-origin'] == origin
    assert response.json()['detail']['code'] == 'internal_error' and 'private' not in response.text


def test_removal_wording():
    assert is_product_archive_request('gỡ sản phẩm Áo thun khỏi shop') and is_product_archive_request('xóa sản phẩm Áo thun')
    assert not is_product_archive_request('gỡ sản phẩm Áo thun xuống giá rẻ') and not is_product_archive_request('đừng xóa sản phẩm này')


def test_a_new_topic_does_not_inherit_the_last_product(client):
    first = chat(client, 'SKU A001 còn bao nhiêu?')
    assert first['facts']['sku'] == 'A001'
    other = chat(client, 'Cách giao hàng nhanh hơn', first['conversation_id'])
    assert other['facts'].get('sku') is None
    assert chat(client, 'Đổi giá thành 120k', first['conversation_id'])['proposal']['sku'] == 'A001'
