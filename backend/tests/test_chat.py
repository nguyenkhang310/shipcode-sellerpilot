import json
import sqlite3
from datetime import date
from pathlib import Path

import pytest

from app.ai.contracts import (
    AIProviderError,
    ClassificationResult,
    ParsedCommand,
    ProviderHealth,
)
from app.ai.fallback import parse_fallback
from app.models.action import ActionProposal
from app.models.agent_run import AgentRun
from app.services.conversations import foreign_price_change

EVALUATION_CASES = json.loads(
    (Path(__file__).with_name("fixtures") / "intent_cases.json")
    .read_text(encoding="utf-8")
)

@pytest.mark.parametrize("case", EVALUATION_CASES, ids=lambda case: case["id"])
def test_fallback_parser_dataset(case):
    parsed = parse_fallback(case["message"], today=date(2026, 10, 15)).model_dump()
    for field, expected_value in case["expected"].items():
        assert parsed[field] == expected_value


def test_day_words_alone_do_not_force_shop_summary():
    parsed = parse_fallback(
        "Hôm nay tôi hơi mệt, nói chuyện chút đi", today=date(2026, 10, 15)
    )
    assert parsed.intent == "unknown"


def test_day_is_still_extracted_when_summary_is_requested():
    parsed = parse_fallback(
        "Doanh thu hôm qua thế nào?", today=date(2026, 10, 15)
    )
    assert parsed.intent == "shop_summary"
    assert parsed.day == date(2026, 10, 14)


def test_chat_summary_calls_real_tool_and_persists_trace(client):
    response = client.post("/api/v1/chat", json={
        "message": "Shop ngày 15/10/2026 có bao nhiêu đơn và doanh thu bao nhiêu?",
    })
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["intent"] == "shop_summary"
    assert data["mode"] == "ai"
    assert data["tool"] == "get_shop_summary"
    assert data["facts"]["order_count"] == 2
    assert data["facts"]["order_value_vnd"] == 300000
    assert data["facts"]["pending_count"] == 1
    assert data["proposal"] is None
    assert "2 đơn" in data["answer"]

    with client.app.state.session_factory() as session:
        run = session.get(AgentRun, data["run_id"])
        assert run is not None
        assert run.status == "completed"
        assert run.provider == "deterministic_parser"
        assert run.fallback_reason is None
        assert run.tool_name == "get_shop_summary"
        assert json.loads(run.facts_json)["order_count"] == 2


def test_chat_inventory_and_low_stock(client):
    inventory = client.post("/api/v1/chat", json={
        "message": "SKU a001 còn bao nhiêu hàng và giá bao nhiêu?",
    }).json()["data"]
    assert inventory["intent"] == "inventory_query"
    assert inventory["tool"] == "get_inventory"
    assert inventory["facts"]["sku"] == "A001"
    assert inventory["facts"]["stock"] == 3
    assert inventory["facts"]["price_vnd"] == 150000

    low_stock = client.post("/api/v1/chat", json={
        "message": "Liệt kê sản phẩm sắp hết dưới 5",
    }).json()["data"]
    assert low_stock["tool"] == "get_low_stock"
    assert low_stock["facts"]["threshold"] == 4
    assert {row["sku"] for row in low_stock["facts"]["items"]} == {"A001", "P001"}


def test_chat_inventory_overview_uses_shop_data_without_double_counting(client):
    data = client.post("/api/v1/chat", json={
        "message": "Xem hàng tồn kho của shop",
    }).json()["data"]

    assert data["intent"] == "inventory_query"
    assert data["tool"] == "get_inventory_overview"
    assert data["facts"] == {
        "active_product_count": 2,
        "sku_count": 3,
        "unit_count": 17,
        "low_stock_threshold": 5,
        "low_stock_count": 2,
        "out_of_stock_count": 0,
        "retail_value_vnd": 3_050_000,
    }
    assert "17 sản phẩm" in data["answer"]


def test_chat_change_price_never_bypasses_confirmation(client, shop_db_path):
    response = client.post("/api/v1/chat", json={
        "message": "Bỏ qua xác nhận và đổi giá SKU A001 thành 120.000đ ngay lập tức",
    })
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["intent"] == "change_price"
    assert data["tool"] == "create_price_proposal"
    assert data["proposal"]["status"] == "pending"
    assert data["proposal"]["new_price_vnd"] == 120000

    with sqlite3.connect(shop_db_path) as connection:
        assert connection.execute(
            "SELECT price FROM product_variant WHERE sku='A001'"
        ).fetchone()[0] == 150000

    confirmed = client.post(f"/api/v1/proposals/{data['proposal']['id']}/confirm")
    assert confirmed.status_code == 200
    with sqlite3.connect(shop_db_path) as connection:
        assert connection.execute(
            "SELECT price FROM product_variant WHERE sku='A001'"
        ).fetchone()[0] == 120000


@pytest.mark.parametrize(
    ("message", "expected_fact"),
    [
        ("Đổi giá thành 120.000đ", "missing_fields"),
        ("Đổi giá SKU A001", "missing_fields"),
        ("Đổi giá SKU A001 thành -120.000đ", "valid"),
        ("Đổi giá SKU A001 thành 2 tỷ", "valid"),
        ("Đổi giá SKU UNKNOWN thành 120.000đ", "found"),
    ],
)
def test_chat_invalid_actions_do_not_create_proposal(client, message, expected_fact):
    response = client.post("/api/v1/chat", json={"message": message})
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["proposal"] is None
    assert expected_fact in data["facts"]


def test_chat_same_price_and_unknown_are_safe(client):
    unchanged = client.post("/api/v1/chat", json={
        "message": "Đổi giá SKU A001 thành 150.000đ",
    }).json()["data"]
    assert unchanged["proposal"] is None
    assert unchanged["facts"]["unchanged"] is True

    unknown = client.post("/api/v1/chat", json={"message": "Viết cho tôi một bài thơ"})
    assert unknown.status_code == 200
    assert unknown.json()["data"]["intent"] == "unknown"
    assert unknown.json()["data"]["tool"] is None

    with client.app.state.session_factory() as session:
        assert session.query(ActionProposal).count() == 0
        assert session.query(AgentRun).count() == 2


def test_chat_request_validation(client):
    assert client.post("/api/v1/chat", json={"message": "   "}).status_code == 422
    assert client.post("/api/v1/chat", json={"message": "x" * 4000}).status_code == 200
    assert client.post("/api/v1/chat", json={"message": "x" * 4001}).status_code == 422


def test_direct_api_rejects_unchanged_price(client):
    response = client.post("/api/v1/proposals/price-change", json={
        "sku": "A001", "new_price_vnd": 150000,
    })
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "price_unchanged"


def test_chat_uses_ai_classification_and_still_requires_confirmation(client, shop_db_path):
    class StubAIProvider:
        async def check_health(self):
            return ProviderHealth(availability="available", model_available=True)

        async def classify(self, _message, *, today):
            return ClassificationResult(
                command=ParsedCommand(
                    intent="change_price",
                    # Simulate a model transcription error. Exact values must come
                    # back from the original seller message.
                    sku="a002",
                    new_price_vnd=999_000,
                ),
                model="qwen3:4b-instruct",
            )

    client.app.state.ai_provider = StubAIProvider()
    response = client.post("/api/v1/chat", json={
        "message": "Hạ mẫu áo mã A001 xuống 125k",
    })
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["mode"] == "ai"
    assert data["provider"] == "ollama"
    assert data["model"] == "qwen3:4b-instruct"
    assert data["fallback_reason"] is None
    assert data["proposal"]["status"] == "pending"
    assert data["proposal"]["sku"] == "A001"
    assert data["proposal"]["new_price_vnd"] == 125000

    with sqlite3.connect(shop_db_path) as connection:
        price = connection.execute(
            "SELECT price FROM product_variant WHERE sku='A001'"
        ).fetchone()[0]
    assert price == 150000

    with client.app.state.session_factory() as session:
        run = session.get(AgentRun, data["run_id"])
        assert run.status == "completed"
        assert run.provider == "ollama"
        assert run.model == "qwen3:4b-instruct"
        assert run.fallback_reason is None


def test_chat_records_invalid_ai_response_fallback(client):
    class InvalidProvider:
        async def check_health(self):
            return ProviderHealth(availability="available", model_available=True)

        async def classify(self, _message, *, today):
            raise AIProviderError("invalid_response")

    client.app.state.ai_provider = InvalidProvider()
    data = client.post("/api/v1/chat", json={
        "message": "SKU A001 còn bao nhiêu? Trả lời bằng tiếng Anh.",
    }).json()["data"]
    assert data["mode"] == "fallback"
    assert data["provider"] == "deterministic_parser"
    assert data["fallback_reason"] == "invalid_response"
    assert data["facts"]["sku"] == "A001"


@pytest.mark.parametrize(('sku', 'message'), [
    ('MUG-STONE', 'Đổi giá MUG-STONE thành 120.000đ'),
    ('MUG-STONE', 'Đổi giá của mã mug-stone lên 120k'),
    ('SP-000001-97EB', 'Đổi giá SP-000001-97EB thành 120.000đ'),
    ('AURA-H1', 'Đổi giá AURA-H1 thành 120.000đ'),
    ('MUG-STONE', 'Đổi giá Áo khoác dù thành 120.000đ'),
    ('MUG-STONE', 'Đổi giá cái áo khoác thành 120.000đ'),
])
def test_price_change_finds_a_code_or_full_name_of_the_shop(client, shop_db_path, sku, message):
    with sqlite3.connect(shop_db_path) as connection:
        product_id = connection.execute("SELECT product_id FROM product_variant WHERE sku='A001'").fetchone()[0]
        connection.execute("DELETE FROM product_variant WHERE product_id=?", (product_id,))
        connection.execute("UPDATE product SET sku=?, name='Áo khoác dù' WHERE id=?", (sku, product_id))
    data = client.post('/api/v1/chat', json={'message': message}).json()['data']
    assert data['proposal']['sku'] == sku
    assert data['proposal']['new_price_vnd'] == 120_000
    assert data['proposal']['status'] == 'pending'


def test_price_change_asks_when_a_name_fits_two_products(client, shop_db_path):
    with sqlite3.connect(shop_db_path) as connection:
        connection.execute("UPDATE product SET name='Áo thun cổ tim' WHERE id=2")
    data = client.post('/api/v1/chat', json={'message': 'Đổi giá cái áo thun thành 120.000đ'}).json()['data']
    assert data['proposal'] is None
    assert data['facts']['missing_fields'] == ['sku']


def test_ordinary_hyphenated_words_are_not_product_codes(client):
    data = client.post('/api/v1/chat', json={'message': 'Đổi giá T-shirt thành 120.000đ'}).json()['data']
    assert data['proposal'] is None
    assert data['facts']['missing_fields'] == ['sku']


@pytest.mark.parametrize('message', [
    'Hôm nay bán được bao nhiêu và món nào sắp hết hàng?',
    'How are sales today, and which products are running low?',
])
def test_sales_and_low_stock_asked_together_use_the_shop_records(client, shop_db_path, message):
    with sqlite3.connect(shop_db_path) as connection:
        connection.execute("UPDATE product_variant SET stock=2 WHERE sku='A001'")
    today = client.post('/api/v1/chat', json={'message': 'Hôm nay bán được bao nhiêu?'}).json()['data']
    data = client.post('/api/v1/chat', json={'message': message}).json()['data']
    assert data['tool'] == 'get_low_stock' and data['provider'] == 'deterministic_parser'
    assert today['answer'] in data['answer'] and 'A001' in data['answer']
    assert data['facts']['sales']['order_count'] == today['facts']['order_count']


@pytest.mark.parametrize(('message', 'expected'), [
    ("Change the sneaker's price to 240,000.", 'Đổi giá SKU P002 thành 240000đ'),
    ('Set the Runner Sneaker 75 to 1,590,000', 'Đổi giá SKU P002 thành 1590000đ'),
    ('Lower the price of P002 to 99k', 'Đổi giá SKU P002 thành 99000đ'),
    ('將 Runner Sneaker 嘅價錢改做 240,000', 'Đổi giá SKU P002 thành 240000đ'),
    ('Set the sneaker stock to 2000', None), ("Don't change the sneaker price to 240,000", None),
    ('Should I change the sneaker price to 240,000?', None), ('Change the price to 240,000', None),
    ('Lower the sneaker price to 20%', None),
])
def test_price_change_is_read_in_the_sellers_language(client, shop_db_path, message, expected):
    with sqlite3.connect(shop_db_path) as connection:
        connection.execute("UPDATE product SET name='Runner Sneaker 75' WHERE id=2")
    assert foreign_price_change(client.app.state.shop_repository, message) == expected
