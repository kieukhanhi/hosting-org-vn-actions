#!/usr/bin/env python3
"""Live QA for ESC domain-knowledge fallback to official VNNIC sources."""
import json
import os
import re
import urllib.parse
import urllib.request

SESSION = 'esc-vnnic-e2e-' + re.sub(r'[^0-9]', '', os.getenv('GITHUB_RUN_ID', '0'))
CHAT_URL = 'https://esc.vn/api/agent/chat'
CLEAR_URL = 'https://admin.esc.vn/wp-json/esc/v1/clear-chat-history'
HISTORY_URL = 'https://admin.esc.vn/wp-json/esc/v1/chat-history?session_id=' + urllib.parse.quote(SESSION)


def load(url: str, method='GET', data=None, timeout=55):
    if not any(url.startswith(prefix) for prefix in ('https://esc.vn/', 'https://admin.esc.vn/')):
        raise ValueError('Refusing unexpected URL')
    request = urllib.request.Request(
        url,
        method=method,
        data=json.dumps(data).encode() if data is not None else None,
        headers={'Content-Type':'application/json', 'User-Agent':'ESC-VNNIC-Live-E2E/1.0'},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError('Unexpected HTTP status ' + str(response.status))
        return json.loads(response.read(200000))


def cleanup():
    result = load(CLEAR_URL, 'POST', {'session_id': SESSION}, timeout=20)
    if not isinstance(result, dict) or result.get('success') is not True:
        raise RuntimeError('Could not clean VNNIC QA session')
    history = load(HISTORY_URL, timeout=20)
    if history != []:
        raise RuntimeError('VNNIC QA session history residue')
    print('ESC_VNNIC_LIVE_QA_CLEANUP=PASS', flush=True)


def main():
    try:
        question = (
            'AE cho hỏi ví dụ đăng ký tên miền .v n ví dụ tên tỉnh như Tinh Hai Phong.v n hay '
            'Tinh zzzzz.v n mà không có nội dung gì phạm pháp, hay không thương mại hay thu phí gì, '
            'không tin tức kiểu dạng giới thiệu tỉnh, hướng dẫn, hay các tiện ích vặt cho người dùng '
            'kiểu trang công nghệ thì liệu có vi phạm pháp luật gì không ạ, có được phép mua không ạ '
            'trả lời giúp bạn ấy'
        )
        result = load(CHAT_URL, 'POST', {'message': question, 'sessionId': SESSION})
        text = str(result.get('reply', '')) if isinstance(result, dict) else ''
        actions = result.get('actions', []) if isinstance(result, dict) else []
        source = 'vnnic.vn/' in text.lower()
        meaning = bool(re.search(
            r'địa\s*giới|đăng\s*ký|được\s*phép|quy\s*định|thông\s*tư|nghị\s*định|vnnic|bảo\s*vệ|pháp\s*luật',
            text,
            re.I,
        ))
        pending_only = bool(re.search(r'đang kiểm tra trạng thái', text, re.I)) and not source
        leaked_action = any(
            isinstance(action, dict) and action.get('type') in ('domain_check', 'member_domain_add')
            for action in actions
        )
        print(
            f'ESC_VNNIC_LIVE_QA source={int(source)} domain_law={int(meaning)} '
            f'pending_only={int(pending_only)} availability_actions={int(leaked_action)}',
            flush=True,
        )
        if not (source and meaning and not pending_only and not leaked_action):
            print('ESC_VNNIC_LIVE_QA_REPLY=' + re.sub(r'\s+', ' ', text)[:1800], flush=True)
            print('ESC_VNNIC_LIVE_QA_ACTIONS=' + json.dumps(actions, ensure_ascii=False)[:800], flush=True)
            raise RuntimeError('Live Agent did not use official VNNIC fallback for domain legal knowledge')
        print('ESC_VNNIC_LIVE_QA=PASS', flush=True)
    finally:
        cleanup()


if __name__ == '__main__':
    main()
