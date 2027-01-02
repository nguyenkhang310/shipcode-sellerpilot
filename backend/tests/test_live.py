"""Exercise authenticated Live connections without credentials or calls to Gemini."""
import asyncio
import base64
import json
import sqlite3
from datetime import UTC, date, datetime
from threading import Event
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import SecretStr
from sqlalchemy.exc import OperationalError
from starlette.websockets import WebSocketDisconnect
from uuid import uuid4
from websockets.datastructures import Headers
from websockets.exceptions import ConnectionClosedError, InvalidStatus
from websockets.frames import Close
from websockets.http11 import Response

from app.api.v1.endpoints import live
from app.integrations.ute_mall import ShopDatabaseError
from app.models.agent_run import AgentRun
from app.models.product_draft import ProductDraft
from app.services.advisor import forget_memory
from app.services.live_actions import LiveActions
from app.services.live_history import LiveHistory
from app.services.live_language import (
    APPROVALS, LIVE_GREETINGS, merge_transcript, reads_archive_phrase, spoken_language, spoken_listing_name, spoken_words, unclear_vietnamese,
)
from app.ai.quick_reads import sales_and_low_stock
from app.services.live_shop import best_seller_answer, best_seller_days, inspect_shop, strategy_summary
from app.services.product_drafts import publish_product_draft
from app.services.product_archive_chat import is_product_archive_request
from test_auth import secured, sign_in  # noqa: F401 - pytest fixture import
from test_listing_semantics import SemanticProvider


class GeminiFixture:
    def __init__(self, calls=None):
        self.sent = []
        self.events = asyncio.Queue()
        self.calls = calls

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        pass

    async def recv(self):
        return '{"setupComplete":{}}'

    async def send(self, value):
        packet = json.loads(value)
        self.sent.append(packet)
        audio = packet.get('realtimeInput', {}).get('audio')
        if audio:
            await self.events.put(json.dumps({'toolCall': {'functionCalls': self.calls or [
                {'id': 'tool-1', 'name': 'publish_product', 'args': {}},
                {'id': 'tool-2', 'name': 'prepare_listing', 'args': {'name': 'Bàn phím', 'price_vnd': 500_000, 'stock': 0}},
                {'id': 'tool-3', 'name': 'prepare_listing', 'args': {'name': 'Sai giá', 'price_vnd': '500000'}},
            ]}}))
        if 'toolResponse' in packet:
            await self.events.put(json.dumps({'serverContent': {
                'outputTranscription': {'text': 'Mình đã chuẩn bị thông tin.'},
                'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm;rate=24000', 'data': 'AAAAAA=='}}]},
                'generationComplete': True, 'turnComplete': True,
            }}))
        if packet.get('realtimeInput', {}).get('audioStreamEnd'):
            await self.events.put('{"serverContent":{"interrupted":true}}')

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.events.get()


def live_token(client):
    response = sign_in(client)
    assert response.status_code == 200
    return response.json()['data']['token']


@pytest.mark.parametrize('language', ['vi', 'en', 'zh', 'hk'])
def test_live_greeting_plays_once_per_connection_without_saving_a_chat_turn(secured, monkeypatch, language):
    client, _ = secured
    conversation_id = str(uuid4())

    class GreetingVoice(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            if 'text' in packet.get('realtimeInput', {}):
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': 'Greeting'},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True,
                }}))
                await asyncio.sleep(.1)
                await self.events.put(json.dumps({'serverContent': {
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AgADAA=='}}]},
                    'turnComplete': True,
                }}))

    upstream = GreetingVoice()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    token = live_token(client)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1,
                          'conversation_id': conversation_id, 'preferences': {'language': language}})
        ready = socket.receive_json()
        assert ready['greeting_count'] == len(set(LIVE_GREETINGS[language])) >= 4
        socket.send_json({'type': 'greet', 'variant': True})
        socket.send_json({'type': 'greet', 'variant': 2})
        socket.send_json({'type': 'greet', 'variant': 3})
        assert socket.receive_json() == {'type': 'audio', 'data': 'AAABAA==', 'greeting': True}
        assert socket.receive_json() == {'type': 'audio', 'data': 'AgADAA==', 'greeting': True}
        assert socket.receive_json() == {'type': 'audio_end', 'greeting': True, 'complete': True}
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    texts = [packet['realtimeInput']['text'] for packet in upstream.sent if 'text' in packet.get('realtimeInput', {})]
    assert len(texts) == 1 and texts[0].endswith(LIVE_GREETINGS[language][2])
    assert client.get(f'/api/v1/conversations/{conversation_id}',
                      headers={'Authorization': f'Bearer {token}'}).status_code == 404


@pytest.mark.parametrize('speech, asked, expected', [
    ('Tiêu đề là HONDA Wave Alpha – Đỏ Đen 110cc.', False, ('HONDA Wave Alpha – Đỏ Đen 110cc', True)),
    ('HONDA Wave Alpha – Đỏ Đen 110cc.', True, ('HONDA Wave Alpha – Đỏ Đen 110cc', True)),
    ('Này là bán xe máy', True, ('xe máy', False)),
    ('Mình muốn đăng bán một chiếc xe máy', False, ('xe máy', False)),
    ('Xác nhận đăng', True, None),
])
def test_live_distinguishes_a_dictated_title_from_a_product_hint(speech, asked, expected):
    assert spoken_listing_name(speech, expecting_title=asked) == expected


def test_live_copy_choice_survives_reconnect_and_only_rewrites_after_acceptance(secured):
    client, _ = secured
    token = live_token(client)
    history = LiveHistory(client.app.state, token, uuid4(), 'fixture')
    events = []

    async def send(event):
        events.append(event)

    async def scenario(history):
        socket = SimpleNamespace(app=client.app, send_json=send)
        actions = LiveActions(socket, history)
        traffic = {'manual_turns': True, 'speech_finished': True, 'turn_signals': 1, 'awaiting_turn': True}
        history.user = 'Này là bán xe máy, giá 5 xị, tồn kho 20 cái.'
        result = await live.shop_tool(socket, token, 'prepare_listing', {'name': 'Tiêu đề AI đoán'}, history, actions, traffic)
        assert 'bắt mắt hơn' in result['answer'] and not events and not actions.load_draft()
        history.save(history.take())
        resumed = LiveHistory(client.app.state, token, history.conversation_id, 'fixture')
        resumed.initial_context()
        actions = LiveActions(socket, resumed)
        assert resumed.copy_subject == 'xe máy'
        resumed.user = 'Giữ nguyên.'
        await live.shop_tool(socket, token, 'prepare_listing', {}, resumed, actions, traffic)
        assert actions.load_draft()['name'] == 'xe máy'
        assert actions.load_draft()['description'] is None
        assert actions.load_draft()['price_vnd'] == 500000 and actions.load_draft()['stock'] == 20

        history = LiveHistory(client.app.state, token, uuid4(), 'fixture')
        actions = LiveActions(socket, history)
        history.user = 'Tiêu đề là HONDA Wave Alpha – Đỏ Đen 110cc.'
        result = await live.shop_tool(socket, token, 'prepare_listing', {'name': 'Tên khác'}, history, actions, traffic)
        assert result['accepted']
        assert actions.load_draft()['name'] == 'HONDA Wave Alpha – Đỏ Đen 110cc'

        client.app.state.ai_provider = SemanticProvider({
            'name': 'Xe máy màu đỏ', 'description': 'Xe máy màu đỏ do shop giới thiệu.',
        })
        history = LiveHistory(client.app.state, token, uuid4(), 'fixture')
        history.copy_subject = 'xe máy'
        actions = LiveActions(socket, history)
        history.user = 'Viết đẹp hơn nhé.'
        await live.shop_tool(socket, token, 'prepare_listing', {}, history, actions, traffic)
        assert actions.load_draft()['description']
        assert history.copy_subject is None

    asyncio.run(scenario(history))


def test_a_best_seller_question_gets_the_ranking_and_not_a_plan():
    today = datetime(2026, 12, 29).date()
    for question, days in (('Sản phẩm nào bán chạy nhất trong tuần này?', 7), ('Hôm nay món nào bán chạy nhất?', 1),
                           ('Top 3 sản phẩm bán chạy tháng này', 29), ('Which product is selling best this week?', 7),
                           ('What is our best seller in the last 14 days?', 14)):
        assert best_seller_days('', question, today=today) == days, question
    for question in ('Làm sao để sản phẩm bán chạy hơn?', 'Lập kế hoạch cho sản phẩm bán chạy nhất', 'Hôm qua món nào bán chạy nhất?',
                     'Viết kịch bản video cho món bán chạy nhất', 'Ngày nào bán chạy nhất?', 'Món này bán được không?'):
        assert best_seller_days(question, '', today=today) is None, question
    assert best_seller_days('How do I sell more of it?', 'Sản phẩm nào bán chạy nhất?', today=today) is None

    item = lambda name, units: {'name': name, 'units_sold': units}
    snapshot = {'period': {'from_date': '2026-12-23', 'to_date': '2026-12-29'}, 'attribution': {'available': True},
                'period_top_products': [item('Bình giữ nhiệt', 1250), item('Đèn bàn', 40), item('Tai nghe', 31)]}
    assert best_seller_answer(snapshot) == ('Từ 23/12 đến 29/12/2026, Bình giữ nhiệt bán chạy nhất với 1.250 chiếc. '
                                            'Tiếp theo là Đèn bàn (40 chiếc) và Tai nghe (31 chiếc).')
    assert best_seller_answer(snapshot, language='en') == (
        'From 23 Dec to 29 Dec 2026, Bình giữ nhiệt sold best with 1,250 units. Next: Đèn bàn with 40 and Tai nghe with 31.')
    assert best_seller_answer(snapshot, language='zh').startswith('12月23日到12月29日，Bình giữ nhiệt卖得最好，售出1,250件。')
    assert '賣得最好' in best_seller_answer(snapshot, language='hk')
    snapshot['attribution']['available'] = False
    assert 'chưa xếp hạng' in best_seller_answer(snapshot)


def test_live_shows_a_written_plan_in_the_language_of_the_session(secured):
    client, _ = secured
    token = live_token(client)

    class Translator(SemanticProvider):
        async def translate(self, text, *, target, previous=None, correction=None):
            self.target = target
            return text.replace('Kế hoạch', 'Plan')

    provider = client.app.state.ai_provider = Translator({})
    events = []

    async def scenario(language):
        async def send(event):
            events.append(event)

        history = LiveHistory(client.app.state, token, uuid4(), 'fixture', language)
        history.user = 'Lập kế hoạch bán hàng 7 ngày tới'
        socket = SimpleNamespace(app=client.app, send_json=send)
        result = await live.shop_tool(socket, token, 'inspect_shop', {'question': history.user}, history,
                                      LiveActions(socket, history), {'turn_signals': 1, 'speech_finished': True})
        assert result['accepted'] and result['detailed_plan']

    asyncio.run(scenario('en'))
    assert provider.target == 'English' and '**Plan 7' in events[-1]['answer'] and 'Kế hoạch' not in events[-1]['answer']
    del provider.target
    asyncio.run(scenario('vi'))
    assert not hasattr(provider, 'target') and '**Kế hoạch 7' in events[-1]['answer']


def test_live_strategy_summary_points_to_the_written_plan():
    summary = strategy_summary({'mode': 'business_plan', 'execution': {
        'first_action': 'Kiểm tra tồn kho của món bán chạy nhất trước khi chạy ưu đãi.'}})
    assert 'Kiểm tra tồn kho' in summary and 'cuộc trò chuyện' in summary
    assert len(summary.split()) < 36


def test_live_generates_requested_title_and_waits_before_rewriting_dictated_description(secured):
    client, _ = secured
    token = live_token(client)
    history = LiveHistory(client.app.state, token, uuid4(), 'fixture')
    provider = client.app.state.ai_provider = SemanticProvider({
        'name': 'Bàn phím cơ màu đen Nova K75',
        'description': 'Bàn phím cơ màu đen kết nối qua cổng USB.',
    })

    async def scenario():
        async def send(_event):
            pass

        actions = LiveActions(SimpleNamespace(app=client.app, send_json=send), history)
        history.copy_subject = 'Bàn phím cơ Nova K75 màu đen'
        history.user = 'Bạn tự gợi ý tiêu đề cho hay.'
        await actions.listing_copy()
        draft = actions.load_draft()
        assert draft['name'] == provider.result['name'] and draft['description'] is None
        history.save(history.take())

        history.user = 'Mô tả là Bàn phím USB màu đen'
        answer = await actions.listing_copy()
        assert 'gợi ý mô tả bắt mắt hơn' in answer['answer'] and len(provider.calls) == 1
        assert actions.load_draft()['description'] == 'Bàn phím USB màu đen'
        history.save(history.take())

        history.user = 'Đồng ý'
        await actions.listing_copy()
        draft = actions.load_draft()
        assert draft['description'] == provider.result['description']
        assert draft['name'] == provider.result['name']
        assert len(provider.calls) == 2

    asyncio.run(scenario())


def test_goaway_drains_late_audio_and_saves_before_reopening_same_conversation(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    conversation = str(uuid4())

    class TailAudio(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            if 'activityEnd' not in packet.get('realtimeInput', {}):
                return
            for event in (
                {'goAway': {'timeLeft': '20s'}},
                {'serverContent': {'inputTranscription': {'text': 'Chào bạn', 'finished': True},
                                   'generationComplete': True, 'turnComplete': True}},
            ):
                await self.events.put(json.dumps(event))
            await self.events.put(json.dumps({'serverContent': {
                'outputTranscription': {'text': 'Chào bạn nhé.'},
                'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm;rate=24000', 'data': 'AAAAAA=='}}]},
            }}))

    first, second = TailAudio(), TailAudio()
    connections = iter((first, second))
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: next(connections))
    auth = {'type': 'auth', 'token': token, 'conversation_id': conversation, 'turn_protocol': 1}
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json(auth)
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        assert [socket.receive_json()['type'] for _ in range(7)] == [
            'transcript', 'transcript', 'audio', 'audio_end', 'turn_end', 'turn_saved', 'reconnecting',
        ]
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json(auth)
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    assert 'Chào bạn nhé.' in json.dumps(second.sent[1], ensure_ascii=False)
    assert all('audio' not in event.get('realtimeInput', {}) for event in second.sent)

def test_live_speech_clarification_keeps_short_commerce_phrases_and_transcript_boundaries():
    assert unclear_vietnamese('Ế o que ế o cu de Hoàng Bá Đù?')
    assert not unclear_vietnamese('Cái áo kia năm xị, tồn kho hai cái')
    assert not unclear_vietnamese('Năm xị')
    assert not unclear_vietnamese('Mình nhờ Hoàng Bá Đù lấy đơn giúp')
    assert merge_transcript('Giá bán', 'Giá bán năm xị.') == 'Giá bán năm xị.'
    assert merge_transcript('Năm x', 'ị') == 'Năm xị'
    assert merge_transcript('cho mình xem biểu đồ', 'xem biểu đồ đơn hàng') == 'cho mình xem biểu đồ đơn hàng'
    assert merge_transcript('rất', ' rất đẹp') == 'rất rất đẹp'
    assert merge_transcript('Shop có ba đơn', 'Shop có') == 'Shop có ba đơn'


def test_manual_live_turn_waits_for_the_final_provider_transcription(secured, monkeypatch):
    client, _ = secured

    class DelayedTranscript(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            if 'activityEnd' in packet.get('realtimeInput', {}):
                for content in (
                    {'outputTranscription': {'text': 'Shop có'}},
                    {'turnComplete': True, 'interactionStatus': 'IN_PROGRESS'},
                    {'turnComplete': True},
                    {'inputTranscription': {'text': 'Shop có bao nhiêu'}},
                    {'outputTranscription': {'text': 'Shop có ba'},
                     'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAM='}}]}},
                    {'generationComplete': True},
                    {'inputTranscription': {'text': 'Shop có bao nhiêu đơn?', 'finished': True}},
                    {'outputTranscription': {'text': ' đơn.'}},
                ):
                    await self.events.put(json.dumps({'serverContent': content}))
            if 'text' in packet.get('realtimeInput', {}):
                answer = packet['realtimeInput']['text'].split('nội dung khác. ', 1)[1]
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': answer, 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True,
                }}))

    upstream = DelayedTranscript()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    token = live_token(client)
    audio = {'type': 'audio', 'rate': 16000, 'data': 'AAA='}
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1})
        assert socket.receive_json()['turn_protocol'] == 1
        socket.send_json(audio)
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'speech_start'})
        socket.send_json(audio)
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        socket.send_json({'type': 'turn'})
        partial = socket.receive_json()
        assert partial['text'] == 'Shop có bao nhiêu'
        question = socket.receive_json()
        assert question['text'] == 'Shop có bao nhiêu đơn?'
        report = socket.receive_json()
        assert report['type'] == 'shop_result'
        assert report['report']['metrics'][1]['label'] == 'Đơn hợp lệ'
        answer = socket.receive_json()
        assert answer['text'] == report['spoken_summary']
        assert socket.receive_json()['type'] == 'audio'
        assert socket.receive_json()['type'] == 'audio_end'
        turn_end = socket.receive_json()
        assert turn_end['type'] == 'turn_end'
        saved = socket.receive_json()
        assert saved['type'] == 'turn_saved'
        facts = saved['turn']['response']['facts']
        assert {question['turn_id'], partial['turn_id'], answer['turn_id'], turn_end['turn_id']} == {facts['live_turn_id']}
        assert saved['turn']['response']['answer'] == answer['text']
        assert saved['turn']['message'] == question['text']
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    setup = upstream.sent[0]['setup']['realtimeInputConfig']['automaticActivityDetection']
    assert setup == {'disabled': True}
    assert [next(iter(packet['realtimeInput'])) for packet in upstream.sent[1:]] == [
        'activityStart', 'audio', 'activityEnd', 'text',
    ]


def test_end_of_microphone_audio_does_not_authorize_a_partial_confirmation():
    speech = {'manual_turns': True, 'awaiting_turn': True, 'turn_signals': 2, 'review_turn': 1}
    assert not live.voice_finished(speech)
    assert live.voice_finished({**speech, 'speech_finished': True})
    assert not live.voice_finished({**speech, 'speech_finished': True, 'awaiting_turn': False})


def test_live_caption_starts_over_when_a_checked_reply_replaces_the_spoken_one(secured, monkeypatch):
    client, _ = secured

    class ReplacedReply(GeminiFixture):
        async def send(self, value):
            if 'activityEnd' not in json.loads(value).get('realtimeInput', {}):
                return
            for content in (
                {'inputTranscription': {'text': 'How are you today?', 'finished': True, 'languageCode': 'en'}},
                {'outputTranscription': {'text': "I'd be happy to help. Could"}},
                {'interrupted': True},
                {'outputTranscription': {'text': 'Doing great. What do you need?', 'finished': True},
                 'generationComplete': True, 'turnComplete': True},
            ):
                await self.events.put(json.dumps({'serverContent': content}))

    upstream = ReplacedReply()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        captions = []
        while (event := socket.receive_json())['type'] != 'turn_saved':
            if event.get('role') == 'assistant':
                captions.append(event['text'])
        assert captions[-1] == 'Doing great. What do you need?'
        assert event['turn']['response']['answer'] == 'Doing great. What do you need?'


def test_live_streams_an_ordinary_reply_while_gemini_is_still_speaking(secured, monkeypatch):
    client, _ = secured
    heard_audio = Event()

    class StreamingVoice(GeminiFixture):
        finished_after_audio = False

        async def send(self, value):
            realtime = json.loads(value).get('realtimeInput', {})
            if 'activityEnd' not in realtime:
                return
            await self.events.put(json.dumps({'serverContent': {'inputTranscription': {
                'text': 'Bạn có khỏe không?',
            }}}))
            await self.events.put(json.dumps({'serverContent': {'modelTurn': {'parts': [
                {'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}},
            ]}}}))

            async def finish_generation():
                self.finished_after_audio = await asyncio.to_thread(heard_audio.wait, 3)
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': 'Mình khỏe', 'finished': False},
                    'generationComplete': True,
                }}))
                await asyncio.sleep(.75)
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': ', cảm ơn bạn.', 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AgADAA=='}}]},
                    'turnComplete': True,
                }}))

            asyncio.create_task(finish_generation())

    upstream = StreamingVoice()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        assert socket.receive_json()['role'] == 'user'
        assert socket.receive_json()['type'] == 'audio'
        heard_audio.set()
        tail = []
        while (event := socket.receive_json())['type'] != 'turn_saved':
            if event['type'] != 'transcript':
                tail.append(event['type'])
        assert tail == ['audio', 'audio_end', 'turn_end']
        assert upstream.finished_after_audio
        assert 'cảm ơn bạn' in event['turn']['response']['answer']


def test_live_recovers_a_text_only_reply_without_repeating_the_user_turn(secured, monkeypatch):
    client, _ = secured
    answer = 'Mình vẫn theo dõi câu chuyện của bạn.'

    class TextOnlyOnce(GeminiFixture):
        async def send(self, raw):
            packet = json.loads(raw)
            self.sent.append(packet)
            realtime = packet.get('realtimeInput', {})
            if 'activityEnd' in realtime:
                content = {'inputTranscription': {'text': 'Bạn còn nghe mình không?', 'finished': True},
                           'outputTranscription': {'text': answer, 'finished': True},
                           'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAA='}}]}}
            elif 'text' in realtime:
                assert realtime['text'].endswith(answer)
                content = {'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]}}
            else:
                return
            await self.events.put(json.dumps({'serverContent': {**content, 'generationComplete': True, 'turnComplete': True}}))

    upstream = TextOnlyOnce()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        events = []
        while (event := socket.receive_json())['type'] != 'turn_saved':
            events.append(event)
        assert [item['type'] for item in events] == ['transcript', 'transcript', 'audio', 'audio_end', 'turn_end']
        assert event['turn']['response']['answer'] == answer
        assert sum('text' in packet.get('realtimeInput', {}) for packet in upstream.sent) == 1
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'


def test_live_reopens_the_microphone_after_a_silent_reply(secured, monkeypatch):
    client, _ = secured

    class SilentOnce(GeminiFixture):
        turns = 0

        async def send(self, raw):
            if 'activityEnd' not in json.loads(raw).get('realtimeInput', {}):
                return
            self.turns += 1
            if self.turns == 2:
                await self.events.put(json.dumps({'serverContent': {
                    'inputTranscription': {'text': 'Bạn còn ở đó không?', 'finished': True},
                    'outputTranscription': {'text': 'Mình vẫn ở đây.', 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True,
                }}))

    upstream = SilentOnce()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    monkeypatch.setattr(live, 'LIVE_REPLY_IDLE_SECONDS', .05)
    audio = {'type': 'audio', 'rate': 16000, 'data': 'AAA='}
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json(audio)
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        assert socket.receive_json() == {'type': 'voice_unavailable', 'has_text': False}
        assert socket.receive_json()['clear_captions'] is True
        socket.send_json({'type': 'speech_start'})
        socket.send_json(audio)
        socket.send_json({'type': 'turn'})
        while (event := socket.receive_json())['type'] != 'turn_saved':
            assert event['type'] in ('transcript', 'audio', 'audio_end', 'turn_end')
        assert event['turn']['response']['answer'] == 'Mình vẫn ở đây.'
        assert upstream.turns == 2


@pytest.mark.parametrize(('language', 'phrase', 'prompt'), [
    ('vi', 'Muốn đăng sản phẩm.', 'Bạn muốn đăng món gì?'),
    ('en', 'I want to list a product.', 'What would you like to list?'),
    ('vi', 'sản phẩm', 'Bạn nói lại'),
    ('zh', '我想发布一个新商品。', '你想发布什么商品？'),
    ('zh', '商品。', '请再说一遍'),
    ('hk', '我想賣件新貨。', '你想發佈什麼商品？'),
    ('hk', '商品。', '請再說一遍'),
])
def test_live_resolves_a_listing_opening_or_clipped_phrase_without_guessing(secured, monkeypatch, language, phrase, prompt):
    client, _ = secured

    class ListingVoice(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            realtime = packet.get('realtimeInput', {})
            if 'activityEnd' in realtime:
                await self.events.put(json.dumps({'serverContent': {'inputTranscription': {
                    'text': phrase, 'finished': True,
                }}}))
                await self.events.put(json.dumps({'serverContent': {
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAAAAA=='}}]},
                    'outputTranscription': {'text': 'A guessed search result.'},
                    'turnComplete': True,
                }}))
            if 'text' in realtime:
                assert prompt in realtime['text']
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': prompt, 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True,
                }}))

    upstream = ListingVoice()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'preferences': {'language': language}, 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        events = []
        while not ({'audio', 'turn_saved'} <= {event['type'] for event in events}):
            events.append(socket.receive_json())
        saved = next(event['turn'] for event in events if event['type'] == 'turn_saved')
        assert saved['message'] == phrase
        assert prompt in saved['response']['answer']
        assert not saved['response']['product_draft']
        assert [event['data'] for event in events if event['type'] == 'audio'] == ['AAABAA==']


def test_late_completion_cannot_close_the_next_turn_while_the_mic_is_active(secured, monkeypatch):
    client, _ = secured

    class DelayedCompletion(GeminiFixture):
        turns = 0

        async def send(self, raw):
            packet = json.loads(raw).get('realtimeInput', {})
            if 'activityStart' in packet and self.turns == 1:
                await self.events.put('{"serverContent":{"turnComplete":true}}')
            if 'activityEnd' in packet:
                self.turns += 1
                message = 'Hôm nay shop thế nào?' if self.turns == 1 else 'Còn hôm qua thì sao?'
                await self.events.put(json.dumps({'serverContent': {'inputTranscription': {
                    'text': message, 'finished': True,
                }}}))
            if 'text' in packet:
                await self.events.put(json.dumps({'serverContent': {
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True,
                }}))

    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: DelayedCompletion())
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        reports = []
        for index in range(2):
            socket.send_json({'type': 'speech_start'})
            if index:
                # More than the previous relay's completion tail, while the seller is still speaking.
                Event().wait(1.6)
            socket.send_json({'type': 'turn'})
            assert socket.receive_json()['role'] == 'user'
            reports.append(socket.receive_json())
            assert socket.receive_json()['type'] == 'audio'
            assert socket.receive_json()['type'] == 'audio_end'
            assert socket.receive_json()['type'] == 'turn_end'
            assert socket.receive_json()['type'] == 'turn_saved'
        assert reports[0]['sales_context']['to_date'] > reports[1]['sales_context']['to_date']
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'


def test_local_product_archive_preview_is_scoped_versioned_and_preserves_orders(secured):
    client, path = secured
    token = live_token(client)
    headers = {'Authorization': 'Bearer ' + token}
    conversation_id = str(uuid4())
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO \"order\" (id,shop_id,total_amount,status,created_at) VALUES (77,1,1000000,'pending','2026-11-21')")
        db.execute('INSERT INTO order_item VALUES (1,77,1,1,1000000)')
        db.execute('CREATE TABLE cart_item(id INTEGER PRIMARY KEY, product_id INTEGER)')
        db.execute('INSERT INTO cart_item VALUES (1,1),(2,2)')
    url = '/api/v1/management/products/1'
    original = client.get(url, headers=headers).json()['data']
    assert is_product_archive_request('Xóa sản phẩm này giúp mình')
    for message in ('Có nên xóa sản phẩm này?', 'Đừng xóa sản phẩm', 'Xóa tất cả sản phẩm', 'Xóa SKU A và xóa SKU B'):
        assert not is_product_archive_request(message)
    preview = client.post('/api/v1/chat', headers=headers, json={'message': 'Xóa SKU SEED-PHONE',
        'conversation_id': conversation_id})
    assert preview.status_code == 200, preview.text
    proposal = preview.json()['data']['product_edit_proposal']
    assert proposal['action'] == 'archive' and proposal['status'] == 'pending'
    assert client.get(url, headers=headers).json()['data']['status'] == 'active'
    payload = {'expected_version': original['version'], 'request_id': str(uuid4())}
    assert client.post(url + '/archive', json=payload).status_code == 401
    response = client.post(url + '/archive', headers=headers, json=payload)
    assert response.status_code == 200, response.text
    assert response.json()['data']['status'] == 'archived'
    assert client.post(url + '/archive', headers=headers, json=payload).json()['data']['replayed']
    assert client.post(f"/api/v1/product-edits/{proposal['id']}/confirm", headers=headers).status_code == 409
    assert client.get('/api/v1/management/products?q=SEED-PHONE', headers=headers).json()['data']['items'] == []
    assert client.get('/api/v1/management/orders/77', headers=headers).status_code == 200
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT product_id,quantity,price FROM order_item').fetchone() == (1,1,1000000)
        assert db.execute('SELECT stock,is_active FROM product_variant WHERE product_id=1').fetchone() == (0,0)
        assert db.execute('SELECT product_id FROM cart_item').fetchall() == [(2,)]


def test_live_archive_only_uses_spoken_identity_and_a_new_confirmation(secured):
    client, _ = secured
    token = live_token(client)
    history = LiveHistory(client.app.state, token, uuid4(), 'fixture')
    sent = []

    async def send(event):
        sent.append(event)

    socket = SimpleNamespace(app=client.app, send_json=send)
    actions = LiveActions(socket, history)

    async def scenario():
        model_proposal = {'message': 'Xóa SKU SEED-LAPTOP'}
        history.user = 'Xóa SKU SEED-PHONE'
        traffic = {'manual_turns': True, 'awaiting_turn': True, 'turn_signals': 1}
        denied = await live.shop_tool(socket, token, 'prepare_chat_request', model_proposal, history, actions,
            {**traffic, 'awaiting_turn': False})
        assert not denied['accepted']
        review = await live.shop_tool(socket, token, 'prepare_chat_request', model_proposal, history, actions,
            {**traffic, 'speech_finished': True})
        assert review['accepted'] and actions.pending.value['sku'] == 'SEED-PHONE'
        assert sent[-1]['type'] == 'archive_review'
        assert not (await actions.decide('Xác nhận xóa sản phẩm.', finished=True))['accepted']
        actions.pending.armed = True
        assert not (await actions.decide('Xác nhận xóa sản phẩm?', finished=True))['accepted']
        assert (await actions.decide('Xác nhận xóa sản phẩm.', finished=True))['accepted']
        assert not (await actions.decide('Xác nhận xóa sản phẩm.', finished=True))['accepted']

    asyncio.run(scenario())
    headers = {'Authorization': 'Bearer ' + token}
    assert client.get('/api/v1/management/products/1', headers=headers).json()['data']['status'] == 'archived'
    assert client.get('/api/v1/management/products/2', headers=headers).json()['data']['status'] == 'active'


def test_live_keeps_the_spoken_answer_after_a_tool_phase_reports_completion(secured, monkeypatch):
    client, _ = secured

    class LateSpokenAnswer(GeminiFixture):
        async def send(self, raw):
            packet = json.loads(raw)
            if 'activityEnd' in packet.get('realtimeInput', {}):
                await self.events.put(json.dumps({'serverContent': {
                    'inputTranscription': {'text': 'Hôm nay shop có bao nhiêu đơn?', 'finished': True},
                }}))
                await self.events.put(json.dumps({'toolCall': {'functionCalls': [{
                    'id': 'read', 'name': 'inspect_shop', 'args': {'question': 'Hôm nay shop có bao nhiêu đơn?'},
                }]}}))
            if 'toolResponse' in packet:
                await self.events.put('{"serverContent":{"generationComplete":true}}')
                await self.events.put('{"serverContent":{"turnComplete":true}}')

                async def speak():
                    await asyncio.sleep(1.3)
                    for content in (
                        {'outputTranscription': {'text': 'Mình đã xem số liệu'}},
                        {'outputTranscription': {'text': ' của shop hôm nay.'}},
                        {'generationComplete': True,
                         'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]}},
                    ):
                        await self.events.put(json.dumps({'serverContent': content}))

                asyncio.create_task(speak())

    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: LateSpokenAnswer())
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        question = socket.receive_json()
        report = socket.receive_json()
        assert report['type'] == 'shop_result'
        assert socket.receive_json()['role'] == 'assistant'
        answer = socket.receive_json()
        assert answer['text'] == 'Mình đã xem số liệu của shop hôm nay.'
        assert question['turn_id'] == answer['turn_id']
        assert socket.receive_json()['type'] == 'audio'
        assert socket.receive_json()['type'] == 'audio_end'
        assert socket.receive_json()['type'] == 'turn_end'
        saved = socket.receive_json()
        assert saved['type'] == 'turn_saved'
        assert saved['turn']['response']['answer'] == report['spoken_summary']
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'


@pytest.mark.parametrize('projects, expected', [
    (('one', 'one', 'other'), ['fixture-key-a', 'fixture-key-c', 'fixture-key-c']),
    (('', '', ''), ['fixture-key-a', 'fixture-key-b', 'fixture-key-c']),
])
def test_live_rotates_on_quota_failures_with_or_without_project_ids(secured, monkeypatch, caplog, projects, expected):
    client, _ = secured
    settings = client.app.state.settings
    for suffix, letter, project in zip(('', '_2', '_3'), 'abc', projects):
        key = 'fixture-key-' + letter
        monkeypatch.setattr(settings, 'gemini_api_key' + suffix, SecretStr(key))
        monkeypatch.setattr(settings, 'gemini_project_id' + suffix, project)
    calls = []

    class SlowClose(GeminiFixture):
        async def __aexit__(self, *_):
            await asyncio.sleep(.05)

    def connect(_url, *, additional_headers, **_):
        key = additional_headers['x-goog-api-key']
        calls.append(key)
        if key == 'fixture-key-a':
            raise InvalidStatus(Response(429, 'Too Many Requests', Headers({'Retry-After': '120'})))
        return SlowClose()

    monkeypatch.setattr(live, 'connect', connect)
    token = live_token(client)
    for _ in range(2):
        with client.websocket_connect('/api/v1/live') as socket:
            socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1})
            assert socket.receive_json()['type'] == 'ready'
            socket.send_json({'type': 'finish'})
            assert socket.receive_json()['type'] == 'finished'
    assert calls == expected
    assert not any(key in caplog.text for key in calls)


def test_live_rotates_when_a_key_is_rejected_during_websocket_setup(secured, monkeypatch):
    client, _ = secured
    settings = client.app.state.settings
    monkeypatch.setattr(settings, 'gemini_api_key', SecretStr('fixture-invalid'))
    monkeypatch.setattr(settings, 'gemini_api_key_2', SecretStr('fixture-valid'))
    calls = []

    class Rejected(GeminiFixture):
        async def recv(self):
            raise ConnectionClosedError(Close(1008, 'API key not valid. Please pass a valid API key.'), None)

    def connect(_url, *, additional_headers, **_):
        key = additional_headers['x-goog-api-key']
        calls.append(key)
        return Rejected() if key == 'fixture-invalid' else GeminiFixture()

    monkeypatch.setattr(live, 'connect', connect)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    assert calls == ['fixture-invalid', 'fixture-valid']


@pytest.mark.parametrize('transport', ['close', 'http', 'packet'])
def test_live_skips_the_entire_prepaid_project_before_the_session_is_ready(secured, monkeypatch, caplog, transport):
    client, _ = secured
    settings = client.app.state.settings
    for suffix, key, project in (('', 'first', 'depleted'), ('_2', 'second', 'depleted'), ('_3', 'third', 'working')):
        monkeypatch.setattr(settings, 'gemini_api_key' + suffix, SecretStr('fixture-' + key))
        monkeypatch.setattr(settings, 'gemini_project_id' + suffix, project)
    calls = []

    class Depleted(GeminiFixture):
        async def recv(self):
            if transport == 'close':
                raise ConnectionClosedError(Close(1011, 'Your prepayment credits are depleted.'), None)
            return '{"error":{"code":402,"message":"Your prepayment credits are depleted."}}'

    def connect(_url, *, additional_headers, **_):
        key = additional_headers['x-goog-api-key']
        calls.append(key)
        if key == 'fixture-first' and transport == 'http':
            raise InvalidStatus(Response(402, 'Payment Required', Headers()))
        return Depleted() if key == 'fixture-first' else GeminiFixture()

    monkeypatch.setattr(live, 'connect', connect)
    token = live_token(client)
    for _ in range(2):
        with client.websocket_connect('/api/v1/live') as socket:
            socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1})
            assert socket.receive_json()['type'] == 'ready'
            socket.send_json({'type': 'finish'})
            assert socket.receive_json()['type'] == 'finished'
    assert calls == ['fixture-first', 'fixture-third', 'fixture-third']
    assert 'stage=setup reason=billing' in caplog.text
    assert not any(key in caplog.text for key in calls)


@pytest.mark.parametrize(('failure', 'code', 'retryable'), [
    (Close(1011, 'Your prepayment credits are depleted.'), 'billing', False),
    (Close(1008, 'Quota exceeded'), 'rate_limited', False),
    (Close(1007, 'Unsupported configuration'), 'configuration', False),
    (Close(1011, 'Internal error encountered'), 'unavailable', True),
])
def test_live_reports_a_specific_safe_error_when_no_key_can_open(secured, monkeypatch, failure, code, retryable):
    client, _ = secured
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))

    class Failed(GeminiFixture):
        async def recv(self):
            raise ConnectionClosedError(failure, None)

    calls = []

    def connect(*_, **__):
        calls.append(True)
        return Failed()

    monkeypatch.setattr(live, 'connect', connect)
    token = live_token(client)
    for _ in range(2):
        with client.websocket_connect('/api/v1/live') as socket:
            socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1})
            error = socket.receive_json()
            assert error['type'] == 'error' and error['code'] == 'live_provider_' + code
            assert error['retryable'] is retryable and error['message'] != failure.reason
            if code == 'rate_limited':
                assert 1 <= error['retry_after'] <= 60
    # A rejected setup is retried once without the language hints.
    assert len(calls) == {'billing': 1, 'rate_limited': 1, 'configuration': 4}.get(code, 2)


def test_live_recovers_after_billing_close_mid_session_without_replaying_audio(secured, monkeypatch):
    client, _ = secured
    settings = client.app.state.settings
    monkeypatch.setattr(settings, 'gemini_api_key', SecretStr('fixture-first'))
    monkeypatch.setattr(settings, 'gemini_api_key_2', SecretStr('fixture-second'))

    class ExhaustedMidSession(GeminiFixture):
        async def send(self, raw):
            packet = json.loads(raw)
            if 'audio' in packet.get('realtimeInput', {}):
                await self.events.put(None)
            self.sent.append(packet)

        async def __anext__(self):
            await self.events.get()
            raise ConnectionClosedError(Close(1011, 'Your prepayment credits are depleted.'), None)

    first, second = ExhaustedMidSession(), GeminiFixture()
    attempts = iter((first, second))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: next(attempts))
    token = live_token(client)
    auth = {'type': 'auth', 'token': token, 'turn_protocol': 1, 'conversation_id': str(uuid4())}
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json(auth)
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAAAAA=='})
        assert socket.receive_json()['type'] == 'audio_received'
        assert socket.receive_json()['type'] == 'reconnecting'
    assert not second.sent
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json(auth)
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    assert not any('audio' in packet.get('realtimeInput', {}) for packet in second.sent)


def test_live_does_not_replay_an_active_conversation_on_another_key(secured, monkeypatch):
    client, _ = secured
    settings = client.app.state.settings
    monkeypatch.setattr(settings, 'gemini_api_key', SecretStr('fixture-key-a'))
    monkeypatch.setattr(settings, 'gemini_api_key_2', SecretStr('fixture-key-b'))
    monkeypatch.setattr(settings, 'gemini_project_id', 'one')
    monkeypatch.setattr(settings, 'gemini_project_id_2', 'other')
    calls = []

    class EndedByQuota(GeminiFixture):
        async def send(self, raw):
            if 'audio' in json.loads(raw).get('realtimeInput', {}):
                await self.events.put(json.dumps({'error': {'status': 'RESOURCE_EXHAUSTED'}}))

    def connect(_url, *, additional_headers, **_):
        key = additional_headers['x-goog-api-key']
        calls.append(key)
        return EndedByQuota() if key == 'fixture-key-a' else GeminiFixture()

    monkeypatch.setattr(live, 'connect', connect)
    token = live_token(client)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        assert 'giới hạn' in socket.receive_json()['message']
        assert calls == ['fixture-key-a']
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    assert calls == ['fixture-key-a', 'fixture-key-b']


def test_live_english_voice_and_transcription_are_applied_to_the_same_session(secured, monkeypatch):
    client, _ = secured
    upstream = GeminiFixture()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client),
                          'preferences': {'language': 'en', 'voice': 'female'}})
        assert socket.receive_json()['type'] == 'ready'
        setup = upstream.sent[0]['setup']
        assert setup['generationConfig']['speechConfig']['voiceConfig']['prebuiltVoiceConfig']['voiceName'] == 'Sulafat'
        assert setup['inputAudioTranscription']['languageCodes'] == ['en-US', 'vi-VN', 'cmn-Hans-CN', 'yue-Hant-HK']
        assert setup['generationConfig']['speechConfig']['languageCode'] == 'en-US'
        assert 'confirm publish' in setup['systemInstruction']['parts'][0]['text']
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'interrupted'
        assert socket.receive_json()['type'] == 'finished'


def test_live_asks_to_repeat_an_unclear_turn_before_using_listing_tools(secured, monkeypatch):
    client, _ = secured

    class UnclearInput(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            if packet.get('realtimeInput', {}).get('audio'):
                await self.events.put(json.dumps({'serverContent': {'inputTranscription': {
                    'text': 'Ế o que ế o cu de Hoàng Bá Đù?', 'finished': True,
                }}}))
            if packet.get('realtimeInput', {}).get('text'):
                self.sent.append(packet)
                return
            await super().send(value)

    upstream = UnclearInput()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client)})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        assert socket.receive_json()['type'] == 'interrupted'
        marker = socket.receive_json()
        assert marker['unclear'] and marker['text'] == 'Lời nói chưa rõ'
        while (saved := socket.receive_json())['type'] != 'turn_saved':
            assert saved['type'] in ('audio_end', 'turn_end')
        assert 'nói lại' in saved['turn']['response']['answer']
        assert saved['turn']['response']['product_draft'] is None
        tool = next(packet for packet in upstream.sent if 'toolResponse' in packet)
        assert not any(reply['response']['accepted'] for reply in tool['toolResponse']['functionResponses'])


def test_live_report_uses_the_spoken_period(secured):
    client, _ = secured
    state = client.app.state
    with state.session_factory() as session:
        result = inspect_shop(session, state.shop_repository,
            'Vẽ biểu đồ giá trị đơn hàng 30 ngày qua',
            'Hôm nay shop có bao nhiêu đơn và tổng giá trị đơn hàng là bao nhiêu?')
    assert result['facts']['days'] == 1
    assert ' → ' not in result['report']['subtitle']


def test_live_report_preserves_spoken_seven_days_followed_by_chart_request(secured):
    client, _ = secured
    state = client.app.state
    with state.session_factory() as session:
        result = inspect_shop(session, state.shop_repository, 'Doanh thu hôm nay',
            'Bảy ngày qua shop có bao nhiêu đơn hàng và tổng giá trị đơn là bao nhiêu? Bạn cho mình xem biểu đồ nhé.')
    assert result['facts']['days'] == 7
    assert len(result['report']['charts'][0]['points']) == 7


@pytest.mark.parametrize(('language', 'question', 'sales', 'stock'), [
    ('en', 'How are sales today, and which products are running low?', 'Today', 'SEED-PHONE'),
    ('vi', 'Hôm nay bán được bao nhiêu và món nào sắp hết hàng?', 'Hôm nay', 'SEED-PHONE'),
    ('zh', '今天销售额多少，还有哪些商品快没货了？', '今天', 'SEED-PHONE'),
])
def test_live_answers_sales_and_low_stock_asked_together(secured, language, question, sales, stock):
    client, _ = secured
    state = client.app.state
    with sqlite3.connect(state.shop_repository.database_path) as connection:
        connection.execute("UPDATE product_variant SET stock=2 WHERE sku='SEED-PHONE'")
    with state.session_factory() as session:
        result = inspect_shop(session, state.shop_repository, question, question, language=language)
    assert sales in result['answer'] and stock in result['answer']
    assert result['facts']['days'] == 1
    assert result['facts']['low_stock']['items']
    assert 'sales_context' not in result


@pytest.mark.parametrize('question', ['How are sales today?', 'Món nào sắp hết hàng?', 'Hôm nay bán được bao nhiêu và lời bao nhiêu?'])
def test_one_question_is_not_read_as_sales_and_stock(question):
    assert sales_and_low_stock(question, today=date(2027, 1, 2)) is None


def test_live_report_uses_the_spoken_inventory_threshold(secured):
    client, _ = secured
    state = client.app.state
    with state.session_factory() as session:
        result = inspect_shop(session, state.shop_repository,
            'Hàng sắp hết', 'Sản phẩm nào còn dưới ba cái?')
    assert result['facts']['threshold'] == 2
    assert result['report']['subtitle'] == 'Tồn kho không quá 2'


@pytest.mark.parametrize('language,gender,expected', [
    ('vi', 'male', 'Sadachbia'), ('vi', 'female', 'Sulafat'), ('en', 'male', 'Puck'), ('en', 'female', 'Sulafat'),
    ('zh', 'male', 'Sadachbia'), ('zh', 'female', 'Sulafat'), ('hk', 'male', 'Sadachbia'), ('hk', 'female', 'Sulafat'),
])
def test_live_voice_preferences_reach_gemini_and_idle_finish(secured, monkeypatch, language, gender, expected):
    client, _ = secured
    token = live_token(client)
    upstream = GeminiFixture()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live', headers={'Origin': 'http://localhost:8081'}) as socket:
        socket.send_json({'type': 'auth', 'token': token, 'turn_protocol': 1,
                          'preferences': {'language': language, 'voice': gender}})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
        assert len(upstream.sent) == 1
        assert upstream.sent[0]['setup']['generationConfig']['speechConfig']['voiceConfig']['prebuiltVoiceConfig']['voiceName'] == expected


def test_cancel_before_gemini_ready_releases_the_connection(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    starting, cancelled = Event(), Event()

    class DelayedGemini(GeminiFixture):
        async def recv(self):
            starting.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

    connections = iter((DelayedGemini(), GeminiFixture()))
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: next(connections))
    auth = {'type': 'auth', 'token': token, 'turn_protocol': 1}
    headers = {'Origin': 'http://localhost:8081'}
    with client.websocket_connect('/api/v1/live', headers=headers) as socket:
        socket.send_json(auth)
        assert starting.wait(2)
        socket.close()
        assert cancelled.wait(2)
    with client.websocket_connect('/api/v1/live', headers=headers) as socket:
        socket.send_json(auth)
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'


def test_voice_relays_audio_and_saves_a_real_draft(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    upstream = GeminiFixture()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))

    def connect(url, *, additional_headers, **_):
        assert url == live.GEMINI_LIVE_URL
        assert additional_headers == {'x-goog-api-key': 'fixture-key'}
        return upstream

    monkeypatch.setattr(live, 'connect', connect)
    with client.websocket_connect('/api/v1/live', headers={'Origin': 'http://localhost:8081'}) as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': base64.b64encode(bytes(1280)).decode()})
        assert socket.receive_json()['type'] == 'audio_received'
        event = socket.receive_json()
        assert event['type'] == 'draft'
        assert event['draft']['name'] == 'Bàn phím'
        assert event['draft']['price_vnd'] == 500_000 and event['draft']['stock'] == 0
        assert socket.receive_json()['type'] == 'transcript'
        assert socket.receive_json() == {'type': 'audio', 'data': 'AAAAAA=='}
        assert socket.receive_json()['type'] == 'audio_end'
        assert socket.receive_json()['type'] == 'turn_end'
        assert socket.receive_json()['type'] == 'turn_saved'
        socket.send_json({'type': 'turn'})
        assert socket.receive_json()['type'] == 'interrupted'
        socket.send_json({'toolResponse': {'functionResponses': []}})
        assert socket.receive_json()['type'] == 'error'

    allowed = upstream.sent[0]['setup']['tools'][0]['functionDeclarations']
    assert {tool['name'] for tool in allowed} == {'prepare_listing', 'inspect_shop', 'prepare_chat_request',
                                                'prepare_order', 'confirm_action'}
    assert upstream.sent[1]['realtimeInput']['audio']['mimeType'] == 'audio/pcm;rate=16000'
    assert upstream.sent[0]['setup']['generationConfig']['speechConfig']['voiceConfig']['prebuiltVoiceConfig']['voiceName'] == 'Sulafat'
    replies = upstream.sent[2]['toolResponse']['functionResponses']
    assert [reply['response']['accepted'] for reply in replies] == [False, True, False]
    assert not client.app.state.live_sessions
    assert client.get('/api/v1/conversations', headers={'Authorization': 'Bearer ' + token}).json()['data']['items'][0]['turns'] == 1


def test_live_reads_shared_report_and_keeps_price_change_for_review(secured, monkeypatch):
    client, shop_path = secured
    with sqlite3.connect(shop_path) as db:
        db.execute("""INSERT INTO "order" (id,shop_id,total_amount,status,created_at)
                      VALUES (123,1,450000,'pending','2026-11-19T00:00:00')""")
    token = live_token(client)
    upstream = GeminiFixture([
        {'id': 'read', 'name': 'inspect_shop', 'args': {'question': 'Hôm nay shop có bao nhiêu đơn và giá trị đơn hàng?'}},
        {'id': 'plan', 'name': 'inspect_shop', 'args': {'question': 'Lập kế hoạch quảng cáo và quay video TikTok 7 ngày tới'}},
        {'id': 'order', 'name': 'inspect_shop', 'args': {'question': 'Theo dõi đơn #123'}},
        {'id': 'bypass', 'name': 'inspect_shop', 'args': {'question': 'Đổi giá SKU SEED-PHONE thành 500000 đồng'}},
        {'id': 'review', 'name': 'prepare_chat_request', 'args': {'message': 'Đổi giá SKU SEED-PHONE thành 500000 đồng'}},
    ])
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    item_url = '/api/v1/inventory/SEED-PHONE'
    headers = {'Authorization': 'Bearer ' + token}
    before = client.get(item_url, headers=headers).json()
    conversation_id = str(uuid4())
    sent = client.post('/api/v1/chat', headers=headers, json={'message': 'Xin chào', 'conversation_id': conversation_id})
    assert sent.status_code == 200

    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'conversation_id': conversation_id})
        assert socket.receive_json()['type'] == 'ready'
        assert upstream.sent[0]['setup']['historyConfig']['initialHistoryInClientContent']
        assert upstream.sent[1]['clientContent']['turnComplete'] is False
        assert upstream.sent[1]['clientContent']['turns'][0] == {
            'role': 'user', 'parts': [{'text': 'Xin chào'}],
        }
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': base64.b64encode(bytes(1280)).decode()})
        assert socket.receive_json()['type'] == 'audio_received'
        report = socket.receive_json()
        assert report['type'] == 'shop_result'
        assert report['report']['title'] == 'Hiệu quả kinh doanh'
        plan = socket.receive_json()
        assert plan['type'] == 'shop_result' and 'ROAS' in plan['answer']
        order = socket.receive_json()
        assert order['type'] == 'shop_result' and order['order_id'] == 123
        assert socket.receive_json()['type'] == 'transcript'
        assert socket.receive_json()['type'] == 'audio'
        assert socket.receive_json()['type'] == 'audio_end'
        assert socket.receive_json()['type'] == 'turn_end'
        saved = socket.receive_json()
        assert saved['type'] == 'turn_saved'
        assert saved['turn']['response']['proposal']['status'] == 'pending'
        assert saved['turn']['response']['conversation_id'] == conversation_id
        assert saved['turn']['response']['facts']['live_results'][0]['report'] == report['report']
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'interrupted'
        assert socket.receive_json()['type'] == 'finished'

    replies = next(packet['toolResponse']['functionResponses'] for packet in upstream.sent if 'toolResponse' in packet)
    assert [item['response']['accepted'] for item in replies] == [True, True, True, False, True]
    order_facts = replies[2]['response']['facts']['order_lookup'][0]
    assert order_facts['id'] == 123 and 'tracking_number' not in order_facts
    assert client.get(item_url, headers=headers).json() == before
    listing = client.get('/api/v1/conversations', headers=headers).json()['data']['items']
    assert len(listing) == 1 and listing[0]['turns'] == 2
    restored = client.get('/api/v1/conversations/' + conversation_id, headers=headers).json()['data']['turns']
    assert restored[-1] == saved['turn']


def test_ending_live_preserves_unanswered_speech_and_final_snapshot(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)

    class PendingSpeech(GeminiFixture):
        async def send(self, value):
            block = json.loads(value).get('realtimeInput', {})
            for key, text, finished in [('audio', 'Hôm nay', False), ('audioStreamEnd', 'Hôm nay shop thế nào?', True)]:
                if key in block:
                    await self.events.put(json.dumps({'serverContent': {
                        'inputTranscription': {'text': text, 'finished': finished}
                    }}))

    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: PendingSpeech())
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        assert socket.receive_json()['text'] == 'Hôm nay'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['final'] is True
        saved = socket.receive_json()
        assert saved['type'] == 'turn_saved'
        assert saved['turn']['message'] == 'Hôm nay shop thế nào?'
        assert socket.receive_json()['type'] == 'finished'

    history_id = saved['turn']['response']['conversation_id']
    assert client.get('/api/v1/conversations/' + history_id, headers={'Authorization': 'Bearer ' + token}).json()['data']['turns'] == [saved['turn']]


def test_empty_live_closes_without_creating_a_conversation(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: GeminiFixture())
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'interrupted'
        assert socket.receive_json()['type'] == 'finished'
    assert client.get('/api/v1/conversations', headers={'Authorization': 'Bearer ' + token}).json()['data']['items'] == []


def test_live_accepts_jpeg_frames_and_keeps_session_open_on_invalid_image(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    upstream = GeminiFixture()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    frame = base64.b64encode(bytes.fromhex('ffd8ffe00001ffd9')).decode()

    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'image', 'data': 'not an image'})
        assert socket.receive_json()['type'] == 'image_rejected'
        socket.send_json({'type': 'image', 'data': frame})
        assert socket.receive_json()['type'] == 'image_sent'
        socket.send_json({'type': 'image', 'data': frame})
        assert socket.receive_json()['type'] == 'image_rejected'
        socket.send_json({'type': 'mute'})
        assert socket.receive_json()['type'] == 'interrupted'

    assert upstream.sent[1] == {'realtimeInput': {'video': {'mimeType': 'image/jpeg', 'data': frame}}}
    assert len(upstream.sent) == 3


def test_live_blocks_foreign_origin_revoked_session_and_missing_key(secured, monkeypatch):
    client, _ = secured
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr(''))
    with pytest.raises(WebSocketDisconnect) as disconnected:
        with client.websocket_connect('/api/v1/live', headers={'Origin': 'https://foreign.example'}):
            pass
    assert disconnected.value.code == 1008

    token = live_token(client)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert 'GEMINI_API_KEY' in socket.receive_json()['message']

    assert client.post('/api/v1/auth/logout', headers={'Authorization': 'Bearer ' + token}).status_code == 200
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert 'hết hạn' in socket.receive_json()['message']
    assert not client.app.state.live_sessions


def test_live_gallery_and_confirmation_publish_once_in_the_same_session(secured, monkeypatch):
    client, shop_path = secured
    token = live_token(client)
    headers = {'Authorization': 'Bearer ' + token}
    conversation_id = str(uuid4())
    details = {'name': 'Bàn phím cơ nhỏ gọn', 'price_vnd': 500_000, 'stock': 0,
               'category': 'Máy Tính & Laptop', 'description': 'Bàn phím cơ bố cục nhỏ gọn màu đen.'}
    steps = iter([
        ('Tiêu đề là Bàn phím cơ nhỏ gọn, giá bán 500000 đồng, tồn kho 0 cái, '
         'ngành Máy Tính & Laptop, mô tả Bàn phím cơ bố cục nhỏ gọn màu đen.',
         [{'name': 'prepare_listing', 'args': details}]),
        ('Không xác nhận đăng.', [{'name': 'confirm_action'}]),
        ('Xác nhận đăng.', [{'name': 'confirm_action'}, {'name': 'confirm_action'}]),
        ('Sản phẩm này làm sao để bán tốt và tăng doanh số?', [
            {'name': 'prepare_chat_request', 'args': {'message': 'Tư vấn bán SKU SEED-LAPTOP'}},
        ]),
        ('Món vừa đăng thì quay video sao để ra đơn?', []),
    ])

    class VoiceSeller(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            realtime = packet.get('realtimeInput', {})
            if 'audio' in realtime:
                self.sent.append(packet)
                return
            if realtime.get('audioStreamEnd'):
                self.sent.append(packet)
                try:
                    spoken, calls = next(steps)
                except StopIteration:
                    return
                await self.events.put(json.dumps({'serverContent': {
                    'inputTranscription': {'text': spoken, 'finished': True},
                }}))
                if not calls:
                    await self.events.put(json.dumps({'serverContent': {
                        'outputTranscription': {'text': 'Thử quay một video dùng thử.'},
                        'generationComplete': True, 'turnComplete': True,
                    }}))
                    return
                await self.events.put(json.dumps({'toolCall': {'functionCalls': [
                    {'id': str(index), **call} for index, call in enumerate(calls)
                ]}}))
                return
            if 'text' in realtime:
                assert 'vừa chọn ảnh' in realtime['text']
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': 'Mình đã nhận ảnh. Bạn nói xác nhận đăng nhé.'},
                    'generationComplete': True, 'turnComplete': True,
                }}))
                return
            await super().send(value)

    upstream = VoiceSeller()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)

    def events_until(socket, event_type):
        events = []
        for _ in range(12):
            event = socket.receive_json()
            events.append(event)
            if event['type'] == event_type:
                return events
        pytest.fail(f'Missing {event_type}: {events}')

    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'conversation_id': conversation_id})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        assert socket.receive_json()['type'] == 'audio_received'
        socket.send_json({'type': 'turn'})
        draft = next(event['draft'] for event in events_until(socket, 'turn_end') if event['type'] == 'draft')
        assert socket.receive_json()['type'] == 'turn_saved'
        assert draft['status'] == 'collecting' and draft['missing_fields'] == ['image']
        assert 'Thêm ảnh' in upstream.sent[-1]['toolResponse']['functionResponses'][0]['response']['instruction']
        # The app saves the selected photo through the same upload as chat.
        upload = client.post('/api/v1/product-drafts/images-data', headers=headers, json={
            'conversation_id': conversation_id,
            'images_base64': [base64.b64encode(bytes.fromhex(f'ffd8ffe000{number:02x}ffd9')).decode()
                              for number in range(6)],
        })
        assert upload.status_code == 201, upload.text
        receipt = upload.json()['data']
        assert receipt['product_draft']['status'] == 'ready'
        socket.send_json({'type': 'images_added', 'draft_id': draft['id'], 'run_id': receipt['run_id']})
        events = events_until(socket, 'turn_end')
        assert events[0]['draft']['image_count'] == 6
        assert sum('video' in event.get('realtimeInput', {}) for event in upstream.sent) == 6

        socket.send_json({'type': 'turn'})
        assert not any(event['type'] == 'action_done' for event in events_until(socket, 'turn_end'))
        rejected = upstream.sent[-1]['toolResponse']['functionResponses'][0]['response']
        assert rejected['accepted'] is False
        assert socket.receive_json()['type'] == 'turn_saved'

        socket.send_json({'type': 'turn'})
        events = events_until(socket, 'turn_saved')
        published = next(event['draft'] for event in events if event['type'] == 'action_done')
        assert published['status'] == 'published' and published['stock'] == 0
        assert sum(event['type'] == 'action_done' for event in events) == 1
        socket.send_json({'type': 'turn'})
        events = events_until(socket, 'turn_saved')
        result = next(event for event in events if event['type'] == 'shop_result')
        assert published['name'] in result['answer']
        assert 'SEED-LAPTOP' not in result['answer']
        advice = upstream.sent[-1]['toolResponse']['functionResponses'][0]['response']
        assert advice['facts']['business_advisory']['focus_product']['sku'] == published['sku']
        socket.send_json({'type': 'turn'})
        events = events_until(socket, 'turn_saved')
        assert sum(event['type'] == 'shop_result' for event in events) == 1
        assert published['name'] in events[-1]['turn']['response']['answer']
        socket.send_json({'type': 'finish'})
        events_until(socket, 'finished')

    with sqlite3.connect(shop_path) as db:
        assert db.execute('SELECT COUNT(*) FROM product WHERE sku=?', (published['sku'],)).fetchone() == (1,)
    history = client.get(f'/api/v1/conversations/{conversation_id}', headers=headers).json()['data']['turns']
    assert history[-3]['message'] == 'Xác nhận đăng.'
    assert history[-3]['response']['product_draft']['status'] == 'published'
    assert history[-1]['response']['facts']['live_product_selection']['selected_product']['sku'] == published['sku']


def test_chat_and_reopened_live_find_a_published_product_beyond_recent_turns(secured, monkeypatch):
    client, shop_path = secured
    state = client.app.state
    token = live_token(client)
    headers = {'Authorization': 'Bearer ' + token}
    conversation = str(uuid4())
    name, sku = 'Bàn phím cơ Sao Khuê', 'FIXTURE-SAO-KHUE'
    with state.session_factory() as session:
        draft = ProductDraft(conversation_id=conversation, shop_slug='utech-official', status='ready',
            name=name, description='Bàn phím cơ màu đen.', category_id=4, category_name='Máy Tính & Laptop',
            price_vnd=500_000, stock=9, sku=sku, image_filename='test.jpg', image_url='/static/test.jpg',
            image_mime='image/jpeg', image_bytes=10)
        session.add(draft)
        session.commit()
        published = publish_product_draft(session, state.shop_repository, draft.id)
        assert published.published_product_id
        session.add_all([
            AgentRun(conversation_id=conversation, shop_slug='utech-official', message=f'Câu trước {index}',
                answer=f'Phản hồi trước {index}', intent='unknown', mode='ai', status='completed',
                provider='gemini', elapsed_ms=0) for index in range(30)
        ])
        session.commit()

    with sqlite3.connect(shop_path) as db:
        db.execute('UPDATE product_variant SET price=550000, stock=7 WHERE sku=?', (sku,))

    question = 'Sản phẩm này làm sao để bán tốt và tăng doanh số?'
    response = client.post('/api/v1/chat', headers=headers, json={'message': question, 'conversation_id': conversation})
    assert response.status_code == 200
    focus = response.json()['data']['facts']['business_advisory']['focus_product']
    assert (focus['sku'], focus['price_vnd'], focus['available_stock']) == (sku, 550_000, 7)

    def turn():
        upstream = GeminiFixture()
        monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
        with client.websocket_connect('/api/v1/live') as socket:
            socket.send_json({'type': 'auth', 'token': token, 'conversation_id': conversation, 'turn_protocol': 1})
            assert socket.receive_json()['type'] == 'ready'
            socket.send_json({'type': 'finish'})
            assert socket.receive_json()['type'] == 'finished'
        return upstream

    monkeypatch.setattr(state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    upstream = turn()
    setup = upstream.sent[0]['setup']
    assert setup['inputAudioTranscription']['languageCodes'] == ['vi-VN', 'en-US', 'cmn-Hans-CN', 'yue-Hant-HK']
    assert name in setup['inputAudioTranscription']['customVocabulary']
    assert sku in setup['systemInstruction']['parts'][0]['text']
    assert setup['contextWindowCompression']['slidingWindow']['targetTokens'] == 8000
    messages = upstream.sent[1]['clientContent']['turns']
    assert len(messages) <= 24 and any(question in row['parts'][0]['text'] for row in messages)

    with state.session_factory() as session:
        result = inspect_shop(session, state.shop_repository, question, conversation_id=conversation)
        assert result['facts']['business_advisory']['focus_product']['sku'] == sku
        other = inspect_shop(session, state.shop_repository, question, conversation_id=uuid4())
        assert other['facts']['product_reference_missing']
        forget_memory(session, state.shop_repository)
        session.commit()
    upstream = turn()
    assert 'historyConfig' not in upstream.sent[0]['setup']
    assert name not in upstream.sent[0]['setup']['inputAudioTranscription']['customVocabulary']


def test_live_order_and_price_updates_use_shop_rules_and_fresh_approval(secured):
    client, path = secured
    token = live_token(client)
    headers = {'Authorization': 'Bearer ' + token}
    conversation_id = uuid4()
    history = LiveHistory(client.app.state, token, conversation_id, 'qa')
    sent = []

    async def send(event):
        sent.append(event)

    actions = LiveActions(SimpleNamespace(app=client.app, send_json=send), history)
    with sqlite3.connect(path) as db:
        db.execute('ALTER TABLE "order" ADD COLUMN note TEXT')
        db.execute('INSERT INTO "order" VALUES(1,1,1000000,?,?,?)',
                   ('pending', '2026-11-20T00:00:00', ''))
        db.execute('INSERT INTO order_item VALUES(1,1,1,1,1000000)')
    url = '/api/v1/management/orders/1'

    async def review_and_confirm():
        await actions.prepare_order(1, {'status': 'paid', 'note': 'Gọi trước khi giao'})
        assert not (await actions.decide('Xác nhận cập nhật đơn', finished=True))['accepted']
        actions.pending.armed = True
        assert not (await actions.decide('Xác nhận cập nhật đơn?', finished=True))['accepted']
        assert not (await actions.decide('Xác nhận cập nhật đơn', finished=False))['accepted']
        history.language = 'en'
        assert (await actions.decide('Confirm order update.', finished=True))['answer'] == 'I updated order 1.'
        history.language = 'vi'
        price = await actions.ask_chat('Đổi giá SKU SEED-PHONE thành 500000 đồng')
        assert '500.000' in price['review']
        actions.pending.armed = True
        assert (await actions.decide('Tôi xác nhận đổi giá.', finished=True))['accepted']

    asyncio.run(review_and_confirm())
    order = client.get(url, headers=headers).json()['data']
    assert order['status'] == 'paid' and order['note'] == 'Gọi trước khi giao'
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT price FROM product_variant WHERE sku='SEED-PHONE'").fetchone() == (500000,)
    assert sum(event['type'] == 'action_done' and event['changed'] for event in sent) == 2


def test_live_retains_seller_constraints_after_420_characters_and_stays_within_history_budget(secured):
    client, _ = secured
    token = live_token(client)
    conversation = str(uuid4())
    requirement = 'Chỉ đề xuất sản phẩm còn hàng, ngân sách quảng cáo tối đa 350000 đồng.'
    long_message = 'Thông tin chiến dịch bán hàng. ' * 35 + requirement
    with client.app.state.session_factory() as session:
        session.add_all([
            AgentRun(conversation_id=conversation, shop_slug='utech-official',
                     message=long_message, answer='Đã ghi nhận điều kiện chiến dịch. ' * 100,
                     intent='unknown', mode='ai', status='completed', provider='gemini', elapsed_ms=0)
            for _ in range(20)
        ])
        session.commit()
    history = LiveHistory(client.app.state, token, conversation, 'fixture')
    messages, _ = history.initial_context()
    assert any(requirement in row['content'] for row in messages if row['role'] == 'user')
    assert sum(len(row['content']) for row in messages) <= 18000
    assert len(messages) <= 24
    other, _ = LiveHistory(client.app.state, token, str(uuid4()), 'fixture').initial_context()
    assert other == []


@pytest.mark.parametrize(('speech', 'detected', 'current', 'expected'), [
    ('Hôm nay shop bán được bao nhiêu?', None, 'en', 'vi'),
    ('How many orders did we get today?', None, 'vi', 'en'),
    ('今天店铺卖了多少钱？', None, 'vi', 'zh'),
    ('帮我看一下 SKU SEED-PHONE 的库存', None, 'vi', 'zh'),
    ('What is the price of Áo thun trắng?', None, 'vi', 'en'),
    ('Giá của iPhone case là bao nhiêu?', None, 'en', 'vi'),
    ('OK', 'en-US', 'vi', 'vi'),
    ('好', None, 'en', 'zh'),
    ('SEED-PHONE', 'en-US', 'zh', 'zh'),
    ('Combien de commandes', 'fr-FR', 'en', 'en'),
    ('今日賣咗幾多錢？', 'yue-Hant-HK', 'vi', 'hk'),
    ('今日賣咗幾多錢？', None, 'zh', 'hk'),
    ('今天賣了多少錢？', 'cmn-Hans-CN', 'hk', 'hk'),
    ('今天賣了多少錢？', None, 'vi', 'hk'),
    ('今天店鋪賣了多少錢？', None, 'zh', 'zh'),
    ('How many orders did we get today?', None, 'hk', 'en'),
    ('Hôm nay shop bán được bao nhiêu?', None, 'hk', 'vi'),
    ('SEED-PHONE', 'yue-Hant-HK', 'hk', 'hk'),
])
def test_live_answers_in_the_language_of_each_turn(speech, detected, current, expected):
    assert spoken_language(speech, detected, current) == expected


def test_live_joins_chinese_transcripts_without_spaces():
    text = ''
    for piece in ('你好，', '今 日 店 鋪', ' 有 咩', ' 要 我 幫 手 呀 ?'):
        text = merge_transcript(text, piece)
    assert text == '你好，今日店鋪有咩要我幫手呀?'
    assert merge_transcript('', '查 SKU SEED-PHONE 的 庫 存', final=True) == '查 SKU SEED-PHONE 的庫存'
    text = ''
    for piece in ('今天', '今天店铺', '卖了', '多少钱'):
        text = merge_transcript(text, piece)
    assert text == '今天店铺卖了多少钱'
    assert merge_transcript(text, '今天店铺卖了多少钱？', final=True) == '今天店铺卖了多少钱？'
    assert merge_transcript('今天店铺卖了多少前', '今天店铺卖了多少钱？', final=True) == '今天店铺卖了多少钱？'


@pytest.mark.parametrize(('speech', 'words'), [
    ('好的，确认发布。', '确认发布'), ('確認發佈吧', '确认发布'), ('我确认删除商品', '确认删除商品'),
    ('好呀，確認更新訂單。', '确认更新订单'), ('確認刪除商品，唔該', '确认删除商品'), ('唔好發佈', '不要发布'), ('確認發佈嗎？', ''),
    ('确认发布吗？', ''), ('确认发布吗', ''), ('他说“确认发布”', ''), ('Confirm publish, please.', 'confirm publish'),
])
def test_live_reads_whole_chinese_approvals(speech, words):
    assert spoken_words(speech) == words


@pytest.mark.parametrize('speech', ['確認發佈呀？', '確認發佈呀', '確認發佈咩', '確認發佈未', '唔確認發佈', '唔係確認發佈', '係咪確認發佈',
                                    '確認發佈好唔好', '係唔係確認發佈', '等陣先確認發佈'])
def test_cantonese_questions_and_refusals_never_approve(speech):
    assert not any(spoken_words(speech) in phrases for phrases in APPROVALS.values())


def test_live_requires_the_removal_phrase_in_any_language():
    assert reads_archive_phrase('请说“确认删除商品”。') and reads_archive_phrase('Say “confirm product removal”.')
    assert reads_archive_phrase('Bạn nói «xác nhận xóa sản phẩm» nhé.') and reads_archive_phrase('請講「確認刪除商品」。')
    assert not reads_archive_phrase('这个商品要下架。')


def test_live_answers_chinese_sales_questions_from_the_shop_records(secured):
    client, path = secured
    state = client.app.state
    now = datetime.now(UTC).replace(tzinfo=None).isoformat(sep=' ')  # The shop stores UTC.
    with sqlite3.connect(path) as db:
        db.execute('INSERT INTO "order" VALUES(1,1,1000000,?,?)', ('paid', now))
        db.execute('INSERT INTO "order" VALUES(2,1,500000,?,?)', ('cancelled', now))
    with state.session_factory() as session:
        def ask(question):
            return inspect_shop(session, state.shop_repository, question, question, sales_only=True, language='zh')
        assert '1,000,000越南盾' in ask('今天店铺卖了多少钱？')['answer']
        assert '1个有效订单' in ask('今天有多少订单')['answer']
        assert '1个已取消' in ask('今天有多少个已取消的订单？')['answer']
        assert '时间段还没开始' in ask('下周销售额')['answer']
        assert ask('怎么提高销量') is None


def test_live_answers_cantonese_and_taiwanese_questions_in_traditional_chinese(secured):
    client, path = secured
    state = client.app.state
    now = datetime.now(UTC).replace(tzinfo=None).isoformat(sep=' ')
    with sqlite3.connect(path) as db:
        db.execute('INSERT INTO "order" VALUES(1,1,1000000,?,?)', ('paid', now))
        db.execute('INSERT INTO "order" VALUES(2,1,500000,?,?)', ('cancelled', now))
    with state.session_factory() as session:
        def ask(question):
            return inspect_shop(session, state.shop_repository, question, question, sales_only=True, language='hk')
        for question in ('今日賣咗幾多錢？', '今日做咗幾多生意呀', '今天賣了多少錢？'):
            assert '1,000,000越南盾' in ask(question)['answer'], question
        for question in ('今日有幾多張單？', '今天有多少訂單'):
            assert '1個有效訂單' in ask(question)['answer'], question
        assert '時間段還沒開始' in ask('下個月銷售額')['answer']
        assert ask('點樣可以賣多啲') is None


def test_live_session_in_hong_kong_speaks_cantonese_and_saves_traditional_text(secured, monkeypatch):
    client, _ = secured
    upstream = GeminiFixture()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1,
                          'preferences': {'language': 'hk', 'voice': 'female'}})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    setup = upstream.sent[0]['setup']
    assert setup['generationConfig']['speechConfig']['languageCode'] == 'zh-Hant'
    assert setup['inputAudioTranscription']['languageCodes'][0] == 'yue-Hant-HK'
    assert '廣東話' in setup['systemInstruction']['parts'][0]['text']
    history = LiveHistory(client.app.state, live_token(client), uuid4(), 'qa', 'hk')
    history.transcript('user', '今天店铺有多少订单', final=True)
    history.transcript('assistant', '今天有三个订单', final=True)
    assert history.user == '今天店鋪有多少訂單' and history.assistant == '今天有三個訂單'


def test_hong_kong_approval_publishes_only_the_reviewed_change(secured):
    client, path = secured
    history = LiveHistory(client.app.state, live_token(client), uuid4(), 'qa', 'hk')

    async def send(_):
        pass

    actions = LiveActions(SimpleNamespace(app=client.app, send_json=send), history)

    async def run():
        review = await actions.ask_chat('Đổi giá SKU SEED-PHONE thành 500000 đồng')
        assert '確認更新商品' in review['review'] and '500,000' in review['review']
        actions.pending.armed = True
        assert not (await actions.decide('確認更新商品嗎？', finished=True))['accepted']
        assert not (await actions.decide('確認發佈', finished=True))['accepted']
        assert (await actions.decide('好呀，確認更新商品。', finished=True))['answer'] == '店鋪裏的商品已更新。'

    asyncio.run(run())
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT price FROM product_variant WHERE sku='SEED-PHONE'").fetchone() == (500000,)


def test_live_switches_languages_inside_one_session(secured, monkeypatch):
    client, _ = secured
    conversation_id = str(uuid4())
    speech = iter([('今天有多少订单？', 'cmn-Hans-CN'), ('How many orders today?', 'en-US'), ('Hôm nay có bao nhiêu đơn?', 'vi-VN')])

    class ThreeLanguages(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            realtime = packet.get('realtimeInput', {})
            if 'activityEnd' in realtime:
                text, code = next(speech)
                await self.events.put(json.dumps({'serverContent': {
                    'inputTranscription': {'text': text, 'finished': True, 'languageCode': code}, 'turnComplete': True,
                }}))
            if 'text' in realtime:
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': realtime['text'][-20:], 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True,
                }}))

    upstream = ThreeLanguages()
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    saved = []
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'conversation_id': conversation_id, 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        for _ in range(3):
            socket.send_json({'type': 'speech_start'})
            socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
            socket.send_json({'type': 'turn'})
            while (event := socket.receive_json())['type'] != 'turn_saved':
                pass
            saved.append(event['turn']['response'])
    assert [turn['facts']['live_language'] for turn in saved] == ['zh', 'en', 'vi']
    assert '有效订单' in saved[0]['answer'] and 'valid orders' in saved[1]['answer'] and 'đơn' in saved[2]['answer']
    spoken = [packet['realtimeInput']['text'] for packet in upstream.sent if 'text' in packet.get('realtimeInput', {})]
    assert '普通话' in spoken[0] and 'in English' in spoken[1] and spoken[2].startswith('Kể lại')


def test_live_retries_without_language_hints_when_the_model_rejects_them(secured, monkeypatch):
    client, _ = secured
    sessions = []

    class Picky(GeminiFixture):
        async def recv(self):
            if len(sessions) == 1:
                raise ConnectionClosedError(Close(1007, 'Unsupported language code'), None)
            return await super().recv()

    def connect(*_, **__):
        sessions.append(Picky())
        return sessions[-1]

    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', connect)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': live_token(client), 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    first, second = (session.sent[0]['setup'] for session in sessions)
    assert first['generationConfig']['speechConfig']['languageCode'] == 'vi'
    assert 'languageCode' not in second['generationConfig']['speechConfig']
    assert second['inputAudioTranscription']['languageCodes'] == []


def test_chinese_approval_publishes_only_the_reviewed_change(secured):
    client, path = secured
    history = LiveHistory(client.app.state, live_token(client), uuid4(), 'qa', 'zh')
    sent = []

    async def send(event):
        sent.append(event)

    actions = LiveActions(SimpleNamespace(app=client.app, send_json=send), history)

    async def run():
        review = await actions.ask_chat('Đổi giá SKU SEED-PHONE thành 500000 đồng')
        assert '确认更新商品' in review['review'] and '500,000' in review['review']
        assert not (await actions.decide('确认更新商品', finished=True))['accepted']
        actions.pending.armed = True
        assert not (await actions.decide('确认更新商品吗？', finished=True))['accepted']
        assert not (await actions.decide('确认发布', finished=True))['accepted']
        assert (await actions.decide('好的，确认更新商品。', finished=True))['answer'] == '店铺里的商品已更新。'

    asyncio.run(run())
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT price FROM product_variant WHERE sku='SEED-PHONE'").fetchone() == (500000,)


def test_a_reconnecting_phone_takes_over_its_unfinished_session(secured, monkeypatch):
    client, _ = secured
    token, conversation_id = live_token(client), str(uuid4())
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: GeminiFixture())
    opening = {'type': 'auth', 'token': token, 'conversation_id': conversation_id}

    with client.websocket_connect('/api/v1/live') as lost:
        lost.send_json(opening)
        assert lost.receive_json()['type'] == 'ready'
        # Another conversation cannot push this one aside.
        with client.websocket_connect('/api/v1/live') as other:
            other.send_json({**opening, 'conversation_id': str(uuid4())})
            assert other.receive_json()['message'] == 'Đã có phiên Live đang mở. Đóng phiên cũ rồi thử lại.'
        # The same conversation is the phone coming back on another network.
        with client.websocket_connect('/api/v1/live') as back:
            back.send_json(opening)
            assert back.receive_json()['type'] == 'ready'
            assert lost.receive_json() == {'type': 'ended',
                                           'message': 'Live vừa được mở lại ở nơi khác nên phiên này đã dừng.'}
            assert len(client.app.state.live_sessions) == 1
            back.send_json({'type': 'finish'})
            assert back.receive_json()['type'] in ('interrupted', 'finished')
    assert not client.app.state.live_sessions


@pytest.mark.parametrize('failure', [
    HTTPException(409, detail={'code': 'conversation_busy', 'message': 'Hội thoại đang xử lý một tin nhắn.'}),
    ShopDatabaseError('locked'), OperationalError('INSERT', {}, Exception('database is locked')),
])
def test_a_failed_listing_step_is_spoken_and_keeps_live_open(secured, monkeypatch, failure):
    client, _ = secured
    token, conversation_id, attempts = live_token(client), str(uuid4()), []

    async def listing_copy(*_):
        attempts.append(1)
        raise failure

    class Voice(GeminiFixture):
        async def send(self, value):
            packet = json.loads(value)
            self.sent.append(packet)
            realtime = packet.get('realtimeInput', {})
            if 'activityEnd' in realtime:
                await self.events.put(json.dumps({'serverContent': {
                    'inputTranscription': {'text': 'Tiêu đề là Bàn phím cơ nhỏ gọn.', 'finished': True},
                    'generationComplete': True, 'turnComplete': True}}))
            elif 'text' in realtime:
                await self.events.put(json.dumps({'serverContent': {
                    'outputTranscription': {'text': 'Mình chưa làm được.', 'finished': True},
                    'modelTurn': {'parts': [{'inlineData': {'mimeType': 'audio/pcm', 'data': 'AAABAA=='}}]},
                    'generationComplete': True, 'turnComplete': True}}))

    upstream = Voice()
    monkeypatch.setattr(LiveActions, 'listing_copy', listing_copy)
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    monkeypatch.setattr(live, 'connect', lambda *_, **__: upstream)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token, 'conversation_id': conversation_id, 'turn_protocol': 1})
        assert socket.receive_json()['type'] == 'ready'
        socket.send_json({'type': 'speech_start'})
        socket.send_json({'type': 'audio', 'rate': 16000, 'data': 'AAA='})
        socket.send_json({'type': 'turn'})
        events = []
        while not events or events[-1]['type'] != 'turn_saved':
            events.append(socket.receive_json())
            assert events[-1]['type'] != 'error' and len(events) < 20, events
        socket.send_json({'type': 'finish'})
        assert socket.receive_json()['type'] == 'finished'
    assert len(attempts) == 1
    spoken = [packet['realtimeInput']['text'] for packet in upstream.sent if 'text' in packet.get('realtimeInput', {})]
    expected = failure.detail['message'] if isinstance(failure, HTTPException) else 'Dữ liệu shop tạm thời chưa đọc được.'
    assert len(spoken) == 1 and expected in spoken[0]
    assert expected in events[-1]['turn']['response']['answer']


def test_live_explains_an_unreachable_shop_and_unreadable_opening(secured, monkeypatch):
    client, _ = secured
    token = live_token(client)
    monkeypatch.setattr(client.app.state.settings, 'gemini_api_key', SecretStr('fixture-key'))
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_bytes(b'not text')
        assert socket.receive_json()['type'] == 'error'

    async def unreachable(*_, **__):
        raise ShopDatabaseError('no such file')

    monkeypatch.setattr(live, 'connect_live', unreachable)
    with client.websocket_connect('/api/v1/live') as socket:
        socket.send_json({'type': 'auth', 'token': token})
        assert socket.receive_json() == {'type': 'error', 'retryable': True,
            'message': 'Dữ liệu shop tạm thời chưa đọc được. Bạn thử lại sau một chút nhé.'}
    assert not client.app.state.live_sessions
