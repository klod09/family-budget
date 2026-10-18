"""Настройка публичного подключения. Серверные секреты здесь не принимаются."""
import json
import base64
import shutil
from pathlib import Path
from urllib.parse import urlsplit

root = Path(__file__).resolve().parent.parent
print('Подключение Семейного бюджета к вашей базе Supabase')
url = input('Project URL (https://...supabase.co): ').strip().rstrip('/')
parsed = urlsplit(url)
if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.path or parsed.query:
    raise SystemExit('Нужен HTTPS-адрес проекта без пути, логина и пароля.')
key = input('Публичный publishable/anon key: ').strip()
if key.startswith('sb_secret_') or not key:
    raise SystemExit('Нельзя использовать secret/service_role ключ в интерфейсе.')
if key.count('.') == 2:
    try:
        payload = json.loads(base64.urlsafe_b64decode(key.split('.')[1] + '==='))
        if payload.get('role') != 'anon':
            raise SystemExit('Разрешён только публичный anon key.')
    except (ValueError, json.JSONDecodeError):
        raise SystemExit('Ключ не удалось проверить.')
elif not key.startswith('sb_publishable_'):
    raise SystemExit('Нужен publishable key или JWT anon key из настроек Supabase.')
push = input('Публичный VAPID key (Enter — пока без push): ').strip()
config = dict(supabaseUrl=url, supabaseAnonKey=key, invitationFunction='send-invitation', pushPublicKey=push)
(root / 'public/config.js').write_text('// Только публичные ключи. Серверные секреты сюда не добавлять.\nwindow.BUDGET_CONFIG = ' + json.dumps(config, ensure_ascii=False, indent=2) + ';\n', encoding='utf-8')
shutil.copytree(root / 'public', root / 'dist', dirs_exist_ok=True)
print('Готово. Загрузите содержимое public или dist на HTTPS-хостинг.')
