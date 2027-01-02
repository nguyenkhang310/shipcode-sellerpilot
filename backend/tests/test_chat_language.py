"""Chat answers in the seller's language; shop logic and history stay Vietnamese."""
import asyncio
import json
import re
from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.ai.chinese import traditional
from app.ai.contracts import AIProviderError
from app.models.agent_run import AgentRun
from app.schemas.chat import ChatRequest
from app.services import chat_language
from app.services.chat_language import known_question, localized_numbers, lost_facts
from app.services.live_language import spoken_language
from app.services.seller_voice import read_reply
from app.services.stock_language import stock_answer


class Translator:
    provider = 'gemini'
    model = 'fixture'
    natural_responses = False

    def __init__(self, replies=()):
        self.replies, self.calls = list(replies), []

    async def translate(self, text, *, target, previous=None, correction=None):
        self.calls.append((text, target, correction, previous))
        reply = self.replies.pop(0) if self.replies else AIProviderError('provider_unavailable')
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def classify(self, *_args, **_kwargs):
        raise AIProviderError('provider_unavailable')


@pytest.fixture(autouse=True)
def fresh_translations():
    chat_language._translations.clear()


def ask(client, message, language=None, conversation=None, **extra):
    body = {'message': message, 'conversation_id': conversation or str(uuid4()), 'request_id': str(uuid4())}
    response = client.post('/api/v1/chat', json={**body, **extra, **({'language': language} if language else {})})
    assert response.status_code == 200, response.text
    return response.json()['data']


@pytest.mark.parametrize('language,message,opening', [
    ('en', 'How many orders did the shop get today, and what is the order value?', 'Today'),
    ('zh', '今天店铺有多少订单，订单金额是多少？', '今天'),
    ('zh', '昨天卖了多少钱？', '昨天'),
    ('hk', '尋日賣咗幾多錢？', '昨天'),
    ('hk', '今天店鋪有多少訂單，訂單金額是多少？', '今天'),
    ('en', 'How much did we sell yesterday?', 'Yesterday'),
])
def test_sales_questions_are_answered_in_their_language_without_an_ai_call(client, language, message, opening):
    provider = client.app.state.ai_provider = Translator()
    data = ask(client, message, language)
    assert data['tool'] == 'get_shop_summary' and data['answer'].startswith(opening), data['answer']
    assert provider.calls == [] and data['facts']['language'] == language
    history = client.get('/api/v1/conversations/' + data['conversation_id']).json()['data']['turns']
    assert history[0]['message'] == message and history[0]['response']['answer'] == data['answer']
    titles = {item['id']: item['title'] for item in client.get('/api/v1/conversations').json()['data']['items']}
    assert titles[data['conversation_id']] == message[:80]


@pytest.mark.parametrize('language,message,opening', [
    ('en', 'Which products are running low?', '**2 SKUs** have **5 or fewer** left.'),
    ('zh', '哪些商品快没货了？', '有 **2 个 SKU** 库存在 **5 件**及以下。'),
    ('hk', '邊啲商品就快冇貨？', '有 **2 個 SKU** 庫存在 **5 件**及以下。'),
])
def test_stock_questions_need_no_ai_call_and_keep_every_figure(client, language, message, opening):
    plain = ask(client, 'Những sản phẩm nào sắp hết hàng?')
    provider = client.app.state.ai_provider = Translator()
    data = ask(client, message, language)
    assert data['answer'].startswith(opening) and provider.calls == []
    assert not lost_facts(plain['answer'], data['answer'])
    with client.app.state.session_factory() as session:
        run = session.scalar(select(AgentRun).where(AgentRun.id == data['run_id']))
        assert run.answer == plain['answer'] and run.message == 'Những sản phẩm nào sắp hết hàng?'
        assert json.loads(run.facts_json)['shown_message'] == message


def test_other_answers_are_translated(client):
    provider = client.app.state.ai_provider = Translator(['Cảm ơn bạn nhiều', 'You’re welcome.'])
    data = ask(client, 'Thanks for the help with this', 'en')
    assert data['answer'] == 'You’re welcome.'
    assert [call[1] for call in provider.calls] == ['Vietnamese', 'English']


def test_a_translation_that_changes_a_price_is_retried_then_dropped(client):
    # The request itself is read by rules, so only its answer is translated.
    provider = client.app.state.ai_provider = Translator(['New price: 250,000₫ for P001.', 'New price: 20,000₫ for P001.'])
    data = ask(client, 'Please change the price of P001 to 200000', 'en')
    assert data['proposal']['new_price_vnd'] == 200000 and data['proposal']['status'] == 'pending'
    assert 'shown_answer' not in data['facts'] and 'P001' in data['answer']
    assert len(provider.calls) == 2 and '250000' in provider.calls[1][2]


def test_unreachable_translation_still_answers(client):
    client.app.state.ai_provider = Translator()
    assert ask(client, 'Thanks for the help with this', 'en')['answer']


def test_a_question_offered_by_the_app_needs_no_translation_of_the_request(client):
    provider = client.app.state.ai_provider = Translator()
    source, shown = 'Hôm nay shop bán hàng thế nào?', 'How is the shop doing today?'
    data = ask(client, source, 'en', display_text=shown)
    assert data['answer'].startswith('Today') and provider.calls == []
    history = client.get('/api/v1/conversations/' + data['conversation_id']).json()['data']['turns']
    assert history[0]['message'] == shown


def test_a_short_answer_is_translated_with_the_question_it_replies_to(client):
    client.app.state.ai_provider = Translator()
    first = ask(client, 'Những sản phẩm nào sắp hết hàng?')
    provider = client.app.state.ai_provider = Translator(['Còn sản phẩm nào sắp hết hàng?'])
    ask(client, 'Anything else running out?', 'en', conversation=first['conversation_id'])
    assert provider.calls[0][1] == 'Vietnamese' and provider.calls[0][3] == first['answer'][:600]


@pytest.mark.parametrize('message', ['450000', 'SEED-PHONE', '20', '350.000đ'])
def test_figures_and_codes_are_not_sent_to_the_translator(message):
    provider = Translator()
    payload = ChatRequest(message=message, language='en')
    assert asyncio.run(chat_language.shop_message(payload, 'en', provider)) == message and provider.calls == []


def test_browser_chat_answers_in_the_sellers_language_and_leaves_listing_drafts_alone():
    provider, asked = Translator(['Your shop has 3 orders.']), []

    async def assist(payload, _provider):
        asked.append(payload.message)
        return {'answer': 'Shop có 3 đơn.', 'provider': 'gemini', 'model': None}

    def run(**fields):
        payload = ChatRequest(language='en', display_text='How is the shop doing?', message='Shop thế nào?')
        for name, value in {'history': [], **fields}.items():
            object.__setattr__(payload, name, value)
        return asyncio.run(chat_language.browser_answer_in_language(payload, provider, assist))

    assert run(mode='chat')['answer'] == 'Your shop has 3 orders.' and asked == ['Shop thế nào?']
    assert run(mode='listing')['answer'] == 'Shop có 3 đơn.' and len(provider.calls) == 1


def test_vietnamese_messages_and_older_clients_are_unchanged(client):
    provider = client.app.state.ai_provider = Translator()
    for language in (None, 'vi', 'en', 'zh', 'hk'):
        data = ask(client, 'Hôm nay shop có bao nhiêu đơn?', language)
        assert 'language' not in data['facts'] and 'đơn' in data['answer']
    assert provider.calls == []


FOUND = {'items': [{'sku': 'A-1', 'name': 'Giày · Đen', 'price_vnd': 1250000, 'stock': 3}], 'total': 1}


@pytest.mark.parametrize('tool,facts', [
    ('get_inventory_overview', {'active_product_count': 12, 'unit_count': 1340, 'low_stock_count': 2, 'out_of_stock_count': 1}),
    ('get_inventory', {'found': False, 'sku': 'X-9'}),
    ('get_inventory', {'sku': 'A-1', 'product_name': 'Giày', 'variant_title': 'Đen / 40', 'stock': 3, 'price_vnd': 1250000, 'is_active': True}),
    ('get_inventory', {'sku': 'A-1', 'product_name': 'Giày', 'stock': 0, 'price_vnd': 1250000, 'is_active': False}),
    ('get_low_stock', {'items': [], 'threshold': 0}), ('get_low_stock', {'items': [], 'threshold': 5}),
    ('get_low_stock', {'items': [{'sku': f'S-{i}', 'product_name': 'Áo', 'stock': i} for i in range(7)], 'threshold': 10}),
    ('search_products', FOUND), ('search_products', {'items': [], 'total': 0}),
])
def test_fixed_stock_wording_states_the_same_figures_as_the_vietnamese_answer(tool, facts):
    vietnamese = read_reply({'tool': tool, 'facts': facts}, today=date(2026, 12, 28), preferences={})
    for language in ('en', 'zh', 'hk'):
        answer = stock_answer(tool, facts, language)
        assert answer and not lost_facts(vietnamese, answer), (answer, lost_facts(vietnamese, answer))


@pytest.mark.parametrize('source,translated,faithful', [
    ('Shop có 12 đơn, 3.600.000đ, tăng 11,1%.', 'The shop has 12 orders worth 3,600,000₫, up 11.1%.', True),
    ('Giá 5 triệu, nhập 120k.', '售价 5000000，进价 12万。', True),
    ('Giá 5 triệu, nhập 120k.', '售價 5百萬，進價 12萬。', True),
    ('Có một đơn cần xử lý.', 'There is 1 order to process.', True),
    ('SKU SEED-PHONE còn 8 cái.', 'The phone has 8 left.', False),
    ('Lời 45.000đ mỗi đơn.', 'You earn 54,000₫ per order.', False),
    ('Shop chưa có doanh số.', 'Revenue is 1,250,000₫.', False),
])
def test_figures_and_codes_must_survive_translation(source, translated, faithful):
    assert bool(lost_facts(source, translated)) is not faithful


def test_numbers_are_written_for_the_reader():
    assert localized_numbers('Value 1.500.000đ, up 11,1%.') == 'Value 1,500,000₫, up 11.1%.'
    assert localized_numbers('SKU A-1.200 on 28.12.2026') == 'SKU A-1.200 on 28.12.2026'


@pytest.mark.parametrize('text,language', [
    ('ban duoc bao nhieu don hom nay', 'vi'), ('show do the thao', 'vi'), ('ao the thao co may size', 'vi'),
    ('SEED-LAPTOP', 'vi'), ('ok', 'vi'), ('Find order 12 please', 'en'), ('What do I do next?', 'en'), ('查一下订单', 'zh'),
    ('幫我睇下訂單', 'hk'), ('查一下訂單', 'hk'),
    ('这个品牌很著名', 'zh'),
])
def test_unaccented_vietnamese_is_not_read_as_english(text, language):
    assert spoken_language(text, None, 'vi') == language


def test_suggested_questions_are_known_in_every_language():
    for hong_kong in ('哪些商品快沒貨了？', '邊啲商品快賣晒？'):
        assert known_question(hong_kong, 'hk') == known_question('哪些商品快没货了？', 'zh')
    for english, chinese in (('Which products are running low?', '哪些商品快没货了？'),
                             ('What products does the shop have?', '店铺现在有哪些商品？'),
                             ('How many orders did the shop get today, and what is the order value?', '今天店铺有多少订单，订单金额是多少？')):
        assert known_question(english, 'en') == known_question(chinese, 'zh') == known_question(traditional(chinese), 'hk') is not None


def test_amounts_are_grouped_even_when_the_model_wrote_bare_digits():
    assert localized_numbers('**203930000₫**, 151 orders, SKU 20260001') == '**203,930,000₫**, 151 orders, SKU 20260001'
    assert localized_numbers('Tổng 1.500.000đ') == 'Tổng 1,500,000₫'


def test_answers_about_a_busy_ai_need_no_translation():
    from app.services.chat import fallback_explanation
    from app.services.fixed_answers import fixed_answer
    for reason in ('invalid_response', 'provider_timeout', 'provider_rate_limited', 'provider_unavailable'):
        source = fallback_explanation(reason)
        answers = {language: fixed_answer(source, language) for language in ('en', 'zh', 'hk')}
        assert all(answers.values()) and len({source, *answers.values()}) == 4
    assert fixed_answer('Shop có 12 đơn.', 'en') is None


def test_listing_answers_keep_the_product_name():
    from types import SimpleNamespace

    from app.services.fixed_answers import fixed_answer
    from app.services.product_drafts import _ready_answer
    answer = _ready_answer(SimpleNamespace(name='Ceramic Vase 台'))
    for language in ('en', 'zh', 'hk'):
        assert '**Ceramic Vase 台**' in fixed_answer(answer, language)


def test_listing_failures_in_the_source_all_have_a_fixed_translation():
    import inspect

    from app.services import fixed_answers, product_drafts
    source = re.sub(r"[\"']\s*\n\s*[\"']", '', inspect.getsource(product_drafts))
    for vietnamese, _, _ in fixed_answers._ANSWERS[2:6]:
        assert vietnamese in source
