"""Configuration safety of the team onboarding command; no shop writes."""
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dotenv import dotenv_values
from bootstrap_demo import ensure_local_configuration
from demo_catalog import localize_demo


class BootstrapConfigurationTests(unittest.TestCase):
    def test_new_machine_gets_private_random_key(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            ensure_local_configuration(root)
            value = dotenv_values(root / '.env')['SECRET_KEY']
            self.assertGreaterEqual(len(value), 32)
            self.assertEqual(os.environ['SECRET_KEY'], value)
            self.assertEqual(dotenv_values(root / '.env')['LIMITER_STORAGE_URI'], 'memory://')
            self.assertEqual(os.environ['LIMITER_STORAGE_URI'], 'memory://')
            if os.name != 'nt':
                self.assertEqual((root / '.env').stat().st_mode & 0o777, 0o600)

    def test_copying_example_with_blank_key_is_supported(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            (root / '.env').write_text('SECRET_KEY=\nSHOP_NAME=My shop\n')
            ensure_local_configuration(root)
            values = dotenv_values(root / '.env')
            self.assertGreaterEqual(len(values['SECRET_KEY']), 32)
            self.assertEqual(values['SHOP_NAME'], 'My shop')
            self.assertEqual(values['LIMITER_STORAGE_URI'], 'memory://')

    def test_existing_secret_is_not_rotated(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            (root / '.env').write_text('SECRET_KEY=' + 'existing-test-key-' * 3 + '\nLIMITER_STORAGE_URI=memory://\n')
            before = (root / '.env').read_bytes()
            ensure_local_configuration(root)
            ensure_local_configuration(root)
            self.assertEqual((root / '.env').read_bytes(), before)

    def test_shell_secret_takes_precedence_without_rewriting_file(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {'SECRET_KEY': 'shell-test-key-' * 4}, clear=True):
            root = Path(directory)
            (root / '.env').write_text('SECRET_KEY=' + 'file-test-key-' * 4 + '\nLIMITER_STORAGE_URI=memory://\n')
            before = (root / '.env').read_bytes()
            ensure_local_configuration(root)
            self.assertEqual(os.environ['SECRET_KEY'], 'shell-test-key-' * 4)
            self.assertEqual((root / '.env').read_bytes(), before)

    def test_existing_redis_configuration_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            root = Path(directory)
            (root / '.env').write_text('SECRET_KEY=' + 'file-test-key-' * 4 + '\nREDIS_URL=redis://localhost:6379/0\n')
            before = (root / '.env').read_bytes()
            ensure_local_configuration(root)
            self.assertEqual((root / '.env').read_bytes(), before)
            self.assertNotIn('LIMITER_STORAGE_URI', os.environ)

    def test_shell_redis_configuration_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {'REDIS_URL': 'redis://localhost:6379/1'}, clear=True):
            root = Path(directory)
            ensure_local_configuration(root)
            self.assertNotIn('LIMITER_STORAGE_URI', dotenv_values(root / '.env'))
            self.assertNotIn('LIMITER_STORAGE_URI', os.environ)


class SampleNameTests(unittest.TestCase):
    def name(self, title, subcategory='Notebook Computer', vendor='AmazonBasics', shop_id=1, copies=1):
        product = {'shop_id': shop_id, 'source': 'abo', 'name': title, 'subcategory': subcategory, 'vendor': vendor, 'description': ''}
        catalog = {'shop': [{'id': 1, 'slug': 'utech-official'}, {'id': 2, 'slug': 'other'}],
                   'product': [{**product, 'id': number, 'sku': f'UT-CODE{number}'} for number in range(copies)]}
        localize_demo(catalog)
        return [item['name'] for item in catalog['product']]

    def test_item_is_read_from_the_title_not_the_wrong_catalog_type(self):
        for title, expected in (
            ('Chuột máy tính Logitech M185 – mouse – Wireless', 'Chuột máy tính Logitech không dây'),
            ('AmazonBasics Portable Easy-Up Soccer Goal - 12 x 6 Feet, Yellow (Renewed)', 'Khung thành bóng đá Amazon Basics màu vàng'),
            ('Laptop AmazonBasics aluminium fällbart laptopstativ för bärbara datorer upp till 15 tum', 'Giá đỡ laptop Amazon Basics 15 inch'),
            ('Giá đỡ thiết bị AmazonBasics TV Stand for 32" to 60" TVs with Rotating Function', 'Chân đế tivi Amazon Basics 32-60 inch'),
            ('Tai nghe AmazonBasics Wireless Bluetooth Headphones - Champagne', 'Tai nghe Amazon Basics không dây'),
        ):
            with self.subTest(title=title):
                self.assertEqual(self.name(title), [expected])

    def test_equal_names_keep_their_own_code_and_other_shops_are_untouched(self):
        self.assertEqual(self.name('AmazonBasics Bluetooth Keyboard', copies=2),
                         ['Bàn phím Amazon Basics không dây (CODE0)', 'Bàn phím Amazon Basics không dây (CODE1)'])
        self.assertEqual(self.name('AmazonBasics Bluetooth Keyboard', shop_id=2), ['AmazonBasics Bluetooth Keyboard'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
