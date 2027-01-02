"""Answers with a fixed wording, already written in English and Chinese.

They need no translation call. That matters most for the ones that tell a seller
the AI is busy, because then the translation would fail as well.
"""
import re

from app.ai.chinese import written

# Vietnamese as the shop logic writes it; `{name}` is the product.
_ANSWERS = (
    ('Mình đã chuẩn bị xong bản nháp. Bạn xem lại **{name}** trong thẻ, rồi bấm **Đăng sản phẩm** khi sẵn sàng nhé.',
     'Your draft is ready. Check **{name}** in the card, then tap **Publish** when you are happy with it.',
     '草稿已准备好。请在卡片中核对 **{name}**，确认后点击 **发布商品**。'),
    ('Mình đã cập nhật bản nháp. Bạn xem lại **{name}** trong thẻ, rồi bấm **Đăng sản phẩm** khi sẵn sàng nhé.',
     'I’ve updated the draft. Check **{name}** in the card, then tap **Publish** when you are happy with it.',
     '草稿已更新。请在卡片中核对 **{name}**，确认后点击 **发布商品**。'),
    ('Mình chưa đọc được ảnh ở lượt này. Ảnh và thông tin bạn gửi vẫn còn trong bản nháp. Bạn cho mình tên hoặc vài đặc điểm để mình viết tiêu đề nhé.',
     'I couldn’t read the photo this time. Your photo and details are still in the draft. Tell me the product name or a few features and I’ll write the title.',
     '这次没能读取图片。您的图片和信息仍保存在草稿中。请告诉我商品名称或几个特点，我来写标题。'),
    ('Mình chưa viết xong phần mô tả. Bạn vẫn có thể gửi nội dung sẵn có hoặc nhắn **viết lại nội dung**.',
     'The description isn’t finished yet. Send me your own text, or ask me to **rewrite the content**.',
     '商品描述还没写好。您可以发送现成的文字，或让我 **重写内容**。'),
    ('Mình chưa soạn được nội dung đủ tin cậy. Ảnh và thông tin bạn gửi vẫn còn trong bản nháp. Bạn nhắn **soạn lại bản nháp** để mình thử lại nhé.',
     'I couldn’t write reliable content this time. Your photo and details are still in the draft. Ask me to **rewrite the draft** and I’ll try again.',
     '这次没能写出足够可靠的内容。您的图片和信息仍保存在草稿中。请让我 **重写草稿**，我会再试一次。'),
    ('Mình chưa sửa được bản nháp ở lượt này. Nội dung bạn đã có vẫn còn. Bạn thử lại nhé.',
     'I couldn’t edit the draft this time. Nothing in it was lost. Please try again.',
     '这次没能修改草稿，原有内容仍然保留。请再试一次。'),
    ('Mình chưa có câu trả lời đủ tin cậy cho lượt này. Bạn thử gửi lại nhé.',
     'I don’t have a reliable answer to this yet. Please send it again.', '这次没有足够可靠的答案。请重新发送。'),
    ('Lượt này xử lý lâu quá. Bạn thử gửi lại câu vừa rồi nhé.',
     'That took too long. Please send your message again.', '这次处理时间过长。请重新发送刚才的消息。'),
    ('Mình đang chạm giới hạn lượt xử lý. Bạn thử lại sau ít phút nhé.',
     'I’ve reached the AI usage limit for now. Please try again in a few minutes.', '目前已达到 AI 使用上限。请过几分钟再试。'),
    ('Mình chưa xử lý xong yêu cầu này. Bạn thử lại sau một chút nhé.',
     'I couldn’t finish this request. Please try again in a moment.', '这次没能完成您的请求。请稍后再试。'),
)
_PATTERNS = [(re.compile(re.escape(source).replace(re.escape('{name}'), r'(?P<name>[^*\n]+)')), english, chinese)
             for source, english, chinese in _ANSWERS]


def fixed_answer(text, language):
    """The same answer for the seller's language, or None when its wording is not fixed."""
    for pattern, english, chinese in _PATTERNS:
        if match := pattern.fullmatch((text or '').strip()):
            name = match.groupdict().get('name') or ''
            return (english if language == 'en' else written(language, chinese, keep=(name,) if name else ())).replace('{name}', name)
    return None
