"""Write the agent's configuration as one JSON file, taken from the code that runs it.

    PYTHONPATH=backend backend/.venv/bin/python demo/export_workflow.py
"""
import json
from pathlib import Path
from typing import get_args

from app.api.v1.endpoints.live import live_setup
from app.core.config import Settings
from app.schemas.chat import ChatData

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'demo/web/public/ui/files/sellerpilot-agent-workflow.json'
PERMISSION = {'inspect_shop': 'read', 'prepare_chat_request': 'prepare', 'prepare_listing': 'prepare', 'prepare_order': 'prepare',
              'confirm_action': 'act after the seller confirms'}


def main():
    setting = lambda name: Settings.model_fields[name].default
    setup = live_setup(setting('gemini_live_model'), language='en')['setup']
    tools = setup['tools'][0]['functionDeclarations']
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps({
        'name': 'SellerPilot', 'team': 'ShipCODE', 'source': 'https://github.com/nguyenkhang310/shipcode-sellerpilot',
        'note': 'Generated from the source code. Prompts are written in Vietnamese; the agent answers in the seller’s language.',
        'models': {'text_and_photos': setting('gemini_model'), 'voice': setting('gemini_live_model'), 'text_backup': setting('groq_model')},
        'flow': ['Receive text, a photo or speech from a signed-in seller', 'Refuse attempts to override the rules; mask emails and phone numbers',
                 'Find the intent: rules first, the AI model when rules are not enough', 'Choose a tool and check its arguments',
                 'Read facts from the shop and calculate in code', 'For a change: show a preview and wait for a clear yes',
                 'Save once per request ID and keep a receipt', 'Answer in the seller’s language with the facts used'],
        'intents': list(get_args(ChatData.model_fields['intent'].annotation)),
        'voice_tools': [{**tool, 'permission': PERMISSION[tool['name']]} for tool in tools],
        'voice_instructions': setup['systemInstruction']['parts'][0]['text'],
        'prompts': {file.stem: file.read_text(encoding='utf-8') for file in sorted((ROOT / 'backend/app/ai/prompts').glob('*.md'))},
    }, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(OUTPUT.relative_to(ROOT))


if __name__ == '__main__':
    main()
