"""Language selection without loading model dependencies."""
def asr_language(payload):
    mode = payload.get('language_mode', 'auto')
    if mode not in ('auto', 'known'):
        raise ValueError('Unsupported language_mode')
    if mode == 'auto':
        return None
    return {'zh': 'Chinese', 'yue': 'Cantonese', 'chuan': 'Chinese'}[payload['dialect']]

