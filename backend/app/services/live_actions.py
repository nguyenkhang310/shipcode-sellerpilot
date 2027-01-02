"""Use the seller chat's tools and decisions inside an authenticated Live session."""
import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool

from app.ai.listing_text import _wants_ai_description, labelled_copy, listing_copy_choice
from app.ai.quick_reads import quick_read
from app.ai.small_talk import social_reply
from app.integrations.order_management import OrderConflictError, order_detail, update_order
from app.integrations.ute_mall import ShopItemNotFoundError
from app.models.agent_run import AgentRun
from app.schemas.chat import ChatRequest
from app.schemas.order_management import OrderUpdate
from app.services.advisor import forget_memory, is_forget_request
from app.services.auth import verify_seller
from app.services.chat_language import plan_in_language
from app.services.conversation_state import ensure_conversation_open
from app.services.conversations import foreign_price_change, name_to_sku, recent_runs
from app.services.live_language import (
    APPROVALS, REJECTIONS, copy_choice, listing_opening, say, spoken_listing_name, spoken_words,
)
from app.services.live_shop import strategy_summary
from app.services.product_archive_chat import archive_target_reply
from app.services.product_drafts import (
    SELLER_WRITES_COPY, ProductDraftConflictError, ProductDraftNotFoundError, cancel_product_draft,
    draft_stored_images, draft_to_dict, get_active_draft, get_product_draft, has_copy_offer, publish_product_draft,
    spoken_listing_amounts,
)
from app.services.product_edits import decide_product_edit, edit_to_dict
from app.services.seller_tools import (
    ProposalConflictError, ProposalNotFoundError, confirm_price_proposal, proposal_to_dict, reject_price_proposal,
)


@dataclass
class Review:
    kind: str
    value: dict
    message: str
    payload: OrderUpdate | None = None
    armed: bool = False


class LiveActions:
    def __init__(self, socket, history):
        self.socket = socket
        self.history = history
        self.state = socket.app.state
        self.shop = self.state.shop_repository
        self.tenant = self.shop.seller_shop_slug or 'local'
        self.manager = self.state.chat_requests
        self.pending: Review | None = None

    def say(self, vi, en, zh):
        return say(self.history.language, vi, en, zh)

    def amount(self, value):
        grouped = f'{value:,}'
        return grouped.replace(',', '.') if self.history.language == 'vi' else grouped

    def authenticate(self, session):
        verify_seller(self.shop, session, self.history.token)
        ensure_conversation_open(session, self.tenant, self.history.conversation_id)

    def follows_archive_request(self, speech):
        with self.state.session_factory() as session:
            self.authenticate(session)
            return archive_target_reply(speech, recent_runs(session, self.shop, self.history.conversation_id, limit=1))

    def load_draft(self, draft_id=None):
        with self.state.session_factory() as session:
            self.authenticate(session)
            if draft_id:
                draft = get_product_draft(session, self.shop, draft_id)
                if draft.conversation_id != self.history.conversation_id or draft.status not in ('collecting', 'ready'):
                    raise ValueError('Ảnh này không thuộc bản nháp đang soạn trong phiên Live.')
            else:
                draft = get_active_draft(session, self.shop, self.history.conversation_id)
                self.history.draft_copy_offer = bool(draft and has_copy_offer(session, draft))
            return draft_to_dict(draft) if draft else None

    async def set_draft(self, draft, *, offer_copy=False):
        if not draft or self.pending and self.pending.kind in ('publish', 'cancel_draft'):
            self.pending = None
        await self.socket.send_json({'type': 'draft', 'draft': jsonable_encoder(draft), 'language': self.history.language})
        if draft and draft['status'] == 'ready' and not offer_copy:
            self.pending = Review('publish', draft,
                self.say(f"Mình chuẩn bị đăng {draft['name']}, giá {self.amount(draft['price_vnd'])} đồng, "
                         f"tồn kho {draft['stock']}, có {draft['image_count']} ảnh. Bạn nói «xác nhận đăng» để mình đăng ngay.",
                         f"Ready to list {draft['name']} at {self.amount(draft['price_vnd'])} VND, with {draft['stock']} in stock and "
                         f"{draft['image_count']} photo{'' if draft['image_count'] == 1 else 's'}. Say “confirm publish” to list it.",
                         f"准备发布{draft['name']}，价格{self.amount(draft['price_vnd'])}越南盾，库存{draft['stock']}件，有{draft['image_count']}张照片。"
                         "请说“确认发布”，我就上架。"))
        return self.pending.message if self.pending and self.pending.kind == 'publish' else None

    async def clear_review(self):
        if self.pending and self.pending.kind == 'archive':
            await self.socket.send_json({'type': 'archive_review', 'name': ''})
        self.pending = None

    async def listing_copy(self, proposed_message=None):
        """Separate the seller's title from Gemini's interpretation of the item."""
        if not self.history.user:
            return None
        if self.history.listing_reply:
            return self.history.listing_reply
        speech = self.history.user
        if listing_opening(speech):
            self.history.expecting_title = True
            self.history.copy_choice_touched = True
            self.history.listing_reply = {'accepted': True, 'answer': self.say(
                'Được. Bạn muốn đăng món gì? Bạn có thể nói tên sản phẩm hoặc gửi ảnh nhé.',
                'Sure. What would you like to list? You can tell me the product name or send a photo.',
                '好的。你想发布什么商品？可以说商品名称，也可以发一张照片。')}
            return self.history.listing_reply
        if self.history.draft_copy_offer and listing_copy_choice(speech) is not None:
            self.history.listing_reply = await self.ask_chat(speech)
            return self.history.listing_reply
        if _wants_ai_description(speech) or labelled_copy(speech):
            dictated = spoken_listing_name(speech)
            if dictated and dictated[1] and speech.endswith(dictated[0] + '.'):
                speech = speech.removesuffix('.')
            if proposed_message:
                details = [line for line in proposed_message.splitlines()
                           if line.startswith(('Mô tả: ', 'Ngành hàng: ')) and line.partition(': ')[2].casefold() in speech.casefold()]
                if details:
                    speech += '\n' + '\n'.join(details)
            draft = await run_in_threadpool(self.load_draft)
            if _wants_ai_description(speech) and self.history.copy_subject:
                request = '\n'.join(['Đăng sản phẩm lên shop.', speech,
                                     f'Tên sản phẩm: {self.history.copy_subject}', *self.history.copy_amounts])
                self.history.copy_subject = None
                self.history.copy_amounts = []
                self.history.copy_choice_touched = True
            elif draft:
                request = speech
            elif labelled_copy(speech):
                request = 'Đăng sản phẩm lên shop.\n' + speech
            else:
                self.history.expecting_title = True
                self.history.copy_choice_touched = True
                self.history.listing_reply = {'accepted': True, 'answer': self.say(
                    'Bạn cho mình biết món cần đăng hoặc thêm một ảnh nhé, mình sẽ tự gợi ý nội dung.',
                    'Tell me what you’re selling or add a photo, and I’ll suggest the listing copy.',
                    '告诉我要卖什么，或者加一张照片，我来帮你写标题和描述。')}
                return self.history.listing_reply
            self.history.expecting_title = False
            self.history.copy_choice_touched = True
            self.history.listing_reply = await self.ask_chat(request)
            return self.history.listing_reply
        if self.history.language != 'vi':
            return None
        if (self.history.copy_subject or self.history.expecting_title) and cancel_draft_words(speech):
            self.history.copy_subject = None
            self.history.copy_amounts = []
            self.history.expecting_title = False
            self.history.copy_choice_touched = True
            if await run_in_threadpool(self.load_draft):
                return await self.ask_chat(speech)
            self.history.listing_reply = {'accepted': True, 'answer': 'Ừ, mình dừng việc soạn sản phẩm ở đây nhé.'}
            return self.history.listing_reply
        choice = copy_choice(speech) if self.history.copy_subject else None
        if not choice and (social_reply(speech) or quick_read(speech, today=datetime.now(self.shop.timezone).date())):
            return None
        spoken = spoken_listing_name(speech, expecting_title=self.history.expecting_title)
        if choice:
            name = self.history.copy_subject
            amounts = self.history.copy_amounts
            self.history.copy_subject = None
            self.history.copy_amounts = []
            self.history.copy_choice_touched = True
            direction = ('AI tự viết lại tiêu đề và mô tả cho bắt mắt, dùng đúng thông tin đã có.'
                         if choice == 'polish' else SELLER_WRITES_COPY)
            request = '\n'.join(['Đăng sản phẩm lên shop.', direction, f'Tên sản phẩm: {name}', *amounts])
            reply = await self.ask_chat(request)
        elif spoken:
            name, exact = spoken
            self.history.expecting_title = False
            self.history.copy_subject = None if exact else name
            amounts = spoken_listing_amounts(speech.replace(name, '', 1))
            if exact:
                labels = {line.partition(':')[0] for line in amounts}
                amounts += [line for line in self.history.copy_amounts if line.partition(':')[0] not in labels]
            self.history.copy_amounts = [] if exact else amounts
            self.history.copy_choice_touched = True
            if exact:
                extra = amounts.copy()
                if proposed_message:
                    for line in proposed_message.splitlines()[1:]:
                        label, _, value = line.partition(': ')
                        if label in {'Mô tả', 'Ngành hàng'} and value.casefold() in speech.casefold():
                            extra.append(line)
                reply = await self.ask_chat('\n'.join(['Đăng sản phẩm lên shop.', f'Tên sản phẩm: {name}', *extra]))
                if not reply.get('review'):
                    question = reply['answer'].split('\n\n')[-1]
                    reply['answer'] = f'Mình giữ nguyên tiêu đề “{name}”. ' + question
            else:
                reply = {'accepted': True, 'answer':
                         f'Mình hiểu bạn đang bán {name}. Bạn muốn mình viết tiêu đề và mô tả bắt mắt hơn, hay giữ tên này?'}
        elif proposed_message is None:
            return None
        elif self.history.copy_subject:
            reply = {'accepted': True, 'answer': 'Bạn muốn giữ tên đang nói hay để mình viết tiêu đề và mô tả bắt mắt hơn?'}
        elif (draft := await run_in_threadpool(self.load_draft)) and draft.get('name'):
            reply = await self.ask_chat(speech)
        else:
            self.history.expecting_title = True
            self.history.copy_choice_touched = True
            reply = {'accepted': True, 'answer':
                     'Bạn muốn đặt tiêu đề gì? Bạn có thể đọc đúng tiêu đề, hoặc nói món hàng bạn muốn bán.'}
        self.history.listing_reply = reply
        return reply

    async def ask_chat(self, message):
        if self.history.delegated:
            return {'accepted': False, 'message': self.say('Mình đã xử lý yêu cầu này. Dùng kết quả của công cụ trước.',
                                                           'Use the previous result for this turn.',
                                                           '这一轮已经处理过了，请先用上一个结果。')}
        if is_forget_request(message):
            await self.clear_review()
            self.pending = Review('memory', {'id': 0},
                self.say('Bạn muốn xóa những điều mình ghi nhớ về shop. Nói «xác nhận xóa ghi nhớ» để thực hiện.',
                         'You want me to clear what I remember about your shop. Say “confirm memory reset” to do it.',
                         '你想清除我记住的店铺信息。请说“确认清除记忆”。'))
            return {'accepted': True, 'review': self.pending.message}
        with self.state.session_factory() as session:
            self.authenticate(session)
        await self.clear_review()
        message = ((await run_in_threadpool(foreign_price_change, self.shop, self.history.user) if self.history.language != 'vi' else None)
                   or await run_in_threadpool(name_to_sku, self.shop, message, self.history.user, today=datetime.now(self.shop.timezone).date()))
        request = ChatRequest(message=message[:4000], conversation_id=UUID(self.history.conversation_id), request_id=uuid4())
        key = self.manager.submit(request, self.shop, review_only=True, copy_language=self.history.language)
        await self.manager.wait(key)
        data = self.manager.result(key).data.model_dump()
        self.history.delegated = data['run_id']
        draft = data.get('product_draft')
        if brief := data['facts'].get('business_advisory'):
            summary = strategy_summary(brief, language=self.history.language)
            plan = await plan_in_language(self.state.ai_provider, data['answer'], self.history.language)
            display = {'id': str(uuid4()), 'turn_id': self.history.turn_id, 'language': self.history.language,
                       'question': message, 'answer': plan, 'report': data.get('report'),
                       'order_id': None, 'spoken_summary': summary}
            self.history.result(display, data['facts'])
            await self.socket.send_json({'type': 'shop_result', **display})
            return {'accepted': True, 'answer': summary, 'detailed_plan': True}
        if draft and not draft['name'] and 'name' in draft['missing_fields'] and self.history.language == 'vi':
            self.history.expecting_title = self.history.copy_choice_touched = True
            data['answer'] = 'Bạn muốn đọc nguyên văn tiêu đề, hay nói món hàng để mình gợi ý tên và mô tả?'
        self.history.draft_copy_offer = bool(draft and data['facts'].get('copy_offer'))
        review_message = await self.set_draft(draft, offer_copy=self.history.draft_copy_offer) if draft else None
        if draft and (cancel_draft_words(message) or cancel_draft_words(self.history.user)):
            self.pending = Review('cancel_draft', draft, self.say(
                f"Bạn muốn hủy bản nháp {draft['name'] or 'sản phẩm này'}. Nói «xác nhận hủy bản nháp» để tiếp tục.",
                f"You want to cancel the draft for {draft['name'] or 'this product'}. Say “confirm draft cancellation”.",
                f"你想取消{draft['name'] or '这个商品'}的草稿。请说“确认取消草稿”。"))
            review_message = self.pending.message
        if (price := data.get('proposal')) and price['status'] == 'pending':
            self.pending = Review('price', price, self.say(
                f"Đổi giá {price['product_name']}, mã {price['sku']}, từ {self.amount(price['old_price_vnd'])} thành {self.amount(price['new_price_vnd'])} đồng. "
                "Bạn nói «xác nhận cập nhật sản phẩm» để lưu.",
                f"Change the price of {price['product_name']}, SKU {price['sku']}, from {self.amount(price['old_price_vnd'])} to "
                f"{self.amount(price['new_price_vnd'])} VND. Say “confirm product update” to save it.",
                f"把{price['product_name']}（SKU {price['sku']}）的价格从{self.amount(price['old_price_vnd'])}改为{self.amount(price['new_price_vnd'])}越南盾。"
                "请说“确认更新商品”来保存。"))
            review_message = self.pending.message
        if (edit := data.get('product_edit_proposal')) and edit['status'] == 'pending':
            if edit['action'] == 'archive':
                self.pending = Review('archive', edit, self.say(
                    f"Bạn muốn xóa {edit['product_name']} khỏi gian hàng. Các đơn cũ vẫn được giữ. Bạn nói «xác nhận xóa sản phẩm» nhé.",
                    f"You asked to remove {edit['product_name']} from your shop. Past orders will be kept. Say “confirm product removal”.",
                    f"你想把{edit['product_name']}从店铺下架，过去的订单会保留。请说“确认删除商品”。"))
            else:
                fields = self.say({'name': 'tên', 'description': 'mô tả', 'price_vnd': 'giá', 'stock': 'tồn kho'},
                                  {'name': 'name', 'description': 'description', 'price_vnd': 'price', 'stock': 'stock'},
                                  {'name': '名称', 'description': '描述', 'price_vnd': '价格', 'stock': '库存'})
                pattern = self.say('{} từ {} thành {}', '{} from {} to {}', '{}从{}改为{}')
                changes = '; '.join(pattern.format(fields[item['field']], item['before'], item['after']) for item in edit['changes'])
                self.pending = Review('edit', edit, self.say(
                    f"Sửa {edit['product_name']}, mã {edit['sku']}. {changes}. Bạn nói «xác nhận cập nhật sản phẩm» để lưu.",
                    f"Edit {edit['product_name']}, SKU {edit['sku']}: {changes}. Say “confirm product update” to save it.",
                    f"修改{edit['product_name']}（SKU {edit['sku']}）：{changes}。请说“确认更新商品”来保存。"))
            review_message = self.pending.message
        if review_message:
            if self.pending and self.pending.kind == 'archive':
                await self.socket.send_json({'type': 'archive_review', 'name': self.pending.value['product_name'],
                                             'language': self.history.language})
            return {'accepted': True, 'review': review_message}
        instruction = (' Hướng dẫn bạn bấm nút Thêm ảnh trong Live. Ảnh được lưu ngay sau khi chọn.'
                       if draft and 'image' in draft['missing_fields'] else '')
        if draft and draft['image_count'] and not draft['name']:
            instruction += ' Bạn có thể dùng ảnh nếu đã nhìn thấy và hỏi tên sản phẩm để xác nhận.'
        return {'accepted': True, 'answer': data['answer'][:3500], 'instruction': instruction}

    async def accept_gallery(self, draft_id, run_id):
        draft, photos = await run_in_threadpool(self.gallery, draft_id, run_id)
        await self.clear_review()
        review = await self.set_draft(draft)
        missing = {'name': 'tên sản phẩm', 'price_vnd': 'giá bán', 'stock': 'tồn kho', 'category_id': 'ngành hàng',
                   'description': 'mô tả'}
        labels = ', '.join(missing[field] for field in draft['missing_fields'] if field in missing)
        return review or self.say(f"Mình đã lưu {draft['image_count']} ảnh trong bản nháp. "
                                  f"Phần còn thiếu: {labels}. Chỉ hỏi dữ kiện cần thiết tiếp theo.",
                                  f"I saved {draft['image_count']} photo{'' if draft['image_count'] == 1 else 's'} in the draft. "
                                  f"Ask for the next missing field in English. Missing fields: {labels}.",
                                  f"草稿里已保存{draft['image_count']}张照片。请用中文询问下一项缺少的信息。还缺：{labels}。"), photos

    def gallery(self, draft_id, run_id):
        with self.state.session_factory() as session:
            self.authenticate(session)
            run = session.get(AgentRun, run_id)
            if not run or run.shop_slug != self.tenant or run.conversation_id != self.history.conversation_id \
                    or run.tool_name != 'create_product_draft' or run.product_draft_id != draft_id:
                raise ValueError('Không tìm thấy lượt thêm ảnh trong phiên.')
            draft = get_product_draft(session, self.shop, draft_id)
            if draft.status not in ('collecting', 'ready'):
                raise ValueError('Bản nháp đã đóng.')
            images = draft_stored_images(draft)
            facts = json.loads(run.facts_json)
            photos = []
            for index in facts.get('image_indices', list(range(len(images)))):
                if type(index) is not int or not 0 <= index < len(images):
                    continue
                image = images[index]
                if image['mime'] == 'image/jpeg' and image['bytes'] <= 510_000:
                    path = self.state.settings.shop_product_upload_dir / Path(image['filename']).name
                    if path.is_file():
                        photos.append(path.read_bytes())
            return draft_to_dict(draft), photos

    async def prepare_order(self, order_id, changes):
        detail = await run_in_threadpool(self.order, order_id)
        if changes.keys() - ({'status'} | set(detail['editable_fields'])):
            raise ValueError('Những trường này hiện chưa chỉnh sửa được trên đơn hàng.')
        if 'status' in changes and changes['status'] not in detail['allowed_statuses']:
            raise ValueError('Đơn này chưa thể chuyển sang trạng thái yêu cầu.')
        payload = OrderUpdate(**changes, request_id=uuid4(), expected_version=detail['version'])
        fields = self.say(
            {'shipping_name': 'người nhận', 'shipping_phone': 'số điện thoại', 'shipping_address': 'địa chỉ',
             'shipping_carrier': 'đơn vị vận chuyển', 'tracking_number': 'mã vận đơn', 'note': 'ghi chú', 'status': 'trạng thái'},
            {'shipping_name': 'recipient', 'shipping_phone': 'phone number', 'shipping_address': 'address',
             'shipping_carrier': 'carrier', 'tracking_number': 'tracking number', 'note': 'note', 'status': 'status'},
            {'shipping_name': '收件人', 'shipping_phone': '电话', 'shipping_address': '地址',
             'shipping_carrier': '快递公司', 'tracking_number': '快递单号', 'note': '备注', 'status': '状态'})
        statuses = self.say(
            {'paid': 'chờ lấy hàng', 'shipped': 'đang giao', 'delivered': 'đã giao', 'cancelled': 'đã hủy'},
            {'paid': 'awaiting pickup', 'shipped': 'in transit', 'delivered': 'delivered', 'cancelled': 'cancelled'},
            {'paid': '待取货', 'shipped': '运输中', 'delivered': '已送达', 'cancelled': '已取消'})
        pattern, empty = self.say(('{} thành {}', 'để trống'), ('{} to {}', 'blank'), ('{}改为{}', '空'))
        summary = '; '.join(pattern.format(fields[key], (statuses.get(value, value) if key == 'status' else value) or empty)
                            for key, value in changes.items())
        await self.clear_review()
        self.pending = Review('order', {'id': order_id}, self.say(
            f"Cập nhật đơn {order_id}, {summary}. Bạn nói «xác nhận cập nhật đơn» để lưu.",
            f"Update order {order_id}: {summary}. Say “confirm order update” to save it.",
            f"更新订单{order_id}：{summary}。请说“确认更新订单”来保存。"), payload)
        return {'accepted': True, 'review': self.pending.message}

    def order(self, order_id):
        with self.state.session_factory() as session:
            self.authenticate(session)
        return order_detail(self.shop, order_id)

    def decision_for(self, speech, *, finished):
        pending = self.pending
        if not pending or not pending.armed or not finished or self.history.unclear:
            return None
        words = spoken_words(speech)
        reject = words in REJECTIONS
        return (pending, reject) if reject or words in APPROVALS[pending.kind] else None

    async def decide(self, speech, *, finished):
        decision = self.decision_for(speech, finished=finished)
        if not decision:
            return {'accepted': False, 'message': self.pending.message if self.pending else
                    self.say('Mình cần đọc lại yêu cầu trước và nghe bạn xác nhận ở lượt tiếp theo.',
                             'I need to read the change back first, then hear you confirm it.',
                             '我需要先复述一遍，再听你确认。')}
        pending, reject = decision
        self.pending = None
        try:
            async with self.manager.execution:
                self.manager.ensure_conversation_idle(self.tenant, self.history.conversation_id)
                result, message, changed = await run_in_threadpool(self.apply, pending, reject)
        except (ProductDraftConflictError, ProductDraftNotFoundError, ProposalConflictError,
                ProposalNotFoundError, OrderConflictError, ShopItemNotFoundError):
            if pending.kind == 'archive':
                await self.socket.send_json({'type': 'archive_review', 'name': ''})
            return {'accepted': False, 'message': self.say(
                'Thông tin vừa thay đổi hoặc thao tác không còn hợp lệ. Mình cần đọc lại trước khi bạn xác nhận.',
                'Something changed, so that action is no longer valid. I need to read it back before you confirm.',
                '信息刚刚有变化，这个操作已经失效。我需要重新复述后你再确认。')}
        self.history.decision = (pending.kind, pending.value['id'], message)
        await self.socket.send_json({'type': 'action_done', 'changed': changed, 'message': message,
                                     'draft': jsonable_encoder(result) if pending.kind in ('publish', 'cancel_draft') else None})
        return {'accepted': True, 'answer': message}

    def apply(self, pending, reject):
        kind, data = pending.kind, pending.value
        identifier = data['id']
        with self.state.session_factory() as session:
            self.authenticate(session)
            if kind in ('publish', 'cancel_draft'):
                draft = get_product_draft(session, self.shop, identifier)
                if draft.conversation_id != self.history.conversation_id or draft_to_dict(draft) != data:
                    raise ProductDraftConflictError('Bản nháp đã thay đổi.')
                if reject:
                    return data, self.say('Mình giữ nguyên bản nháp để bạn làm tiếp khi cần.', 'I kept the draft for later.',
                                          '草稿已保留，需要时可以继续。'), False
                if kind == 'cancel_draft':
                    result = cancel_product_draft(session, self.shop, identifier, self.state.settings.shop_product_upload_dir)
                    return draft_to_dict(result), self.say('Mình đã hủy bản nháp.', 'I cancelled the draft.', '草稿已取消。'), False
                result = publish_product_draft(session, self.shop, identifier)
                return draft_to_dict(result), self.say(f'Mình đã đăng {result.name} lên shop. Mã sản phẩm là {result.sku}.',
                                                      f'I listed {result.name} in your shop. Its SKU is {result.sku}.',
                                                      f'{result.name}已经上架，SKU 是{result.sku}。'), True
            if kind == 'order':
                if reject:
                    return None, self.say('Mình đã bỏ yêu cầu cập nhật đơn.', 'I discarded the order update.', '已放弃这次订单修改。'), False
                update_order(self.shop, identifier, pending.payload)
                return None, self.say(f'Mình đã cập nhật đơn {identifier}.', f'I updated order {identifier}.', f'订单{identifier}已更新。'), True
            if kind == 'memory':
                if reject:
                    return None, self.say('Mình giữ nguyên ghi nhớ hiện tại.', 'I kept your shop memory.', '店铺记忆保持不变。'), False
                forget_memory(session, self.shop)
                session.commit()
                return None, self.say('Mình đã xóa ghi nhớ về shop.', 'I cleared your shop memory.', '店铺记忆已清除。'), False
            if kind == 'price':
                decide = reject_price_proposal if reject else confirm_price_proposal
                result, replayed = decide(session, self.shop, identifier)
                result = proposal_to_dict(result, idempotent=replayed)
            else:
                result, replayed = decide_product_edit(session, self.shop, identifier, approve=not reject)
                result = edit_to_dict(result, idempotent=replayed)
            if kind == 'archive' and not reject:
                return result, self.say(f"Mình đã xóa {result['product_name']} khỏi gian hàng.",
                                        f"I removed {result['product_name']} from your shop.",
                                        f"{result['product_name']}已从店铺下架。"), not replayed
            return result, (self.say('Mình đã bỏ đề xuất cập nhật.', 'I discarded the proposed update.', '已放弃这次修改。') if reject else
                            self.say('Mình đã cập nhật sản phẩm trong shop.', 'I updated the product in your shop.', '店铺里的商品已更新。')), not reject


def cancel_draft_words(value):
    return spoken_words(value) in {'huy ban nhap', 'bo ban nhap', 'huy ban nhap nay', 'cancel the draft', 'cancel this draft', '取消草稿', '取消这个草稿'}
