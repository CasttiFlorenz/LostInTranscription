import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from language import asr_language

class LanguageModes(unittest.TestCase):
    def test_default_and_mapping(self):
        for dialect, expected in [('zh', 'Chinese'), ('yue', 'Cantonese'), ('chuan', 'Chinese')]:
            self.assertIsNone(asr_language({'dialect': dialect}))
            self.assertIsNone(asr_language({'dialect': dialect, 'language_mode': 'auto'}))
            self.assertEqual(asr_language({'dialect': dialect, 'language_mode': 'known'}), expected)

    def test_unknown_mode(self):
        with self.assertRaises(ValueError):
            asr_language({'dialect': 'zh', 'language_mode': 'invalid'})

