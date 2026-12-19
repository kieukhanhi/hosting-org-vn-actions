#!/usr/bin/env python3
"""One public live chat question, and best-effort cleanup with verification.

No private keys. Never touches existing customer sessions or CMS content.
"""
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

SESSION = 'esc-rag-e2e-' + re.sub(r'[^0-9]', '', os.getenv('GITHUB_RUN_ID', '0'))
CHAT_URL = 'https://esc.vn/api/agent/chat'
CLEAR_URL = 'https://admin.esc.vn/wp-json/esc/v1/clear-chat-history'
HISTORY_URL = 'https://admin.esc.vn/wp-json/esc/v1/chat-history?session_id=' + urllib.parse.quote(SESSION)


def load(url: str, method='GET', data=None, timeout=55):
    if not any(url.startswith(prefix) for prefix in ('https://esc.vn/', 'https://admin.esc.vn/')):
        raise ValueError('Refusing unexpected URL')
    request = urllib.request.Request(url, method=method,
                                     data=json.dumps(data).encode() if data is not None else None,
                                     headers={'Content-Type':'application/json', 'User-Agent':'ESC-RAG-Live-E2E/1.0'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError('Unexpected HTTP status ' + str(response.status))
        raw = response.read(200000)
        return json.loads(raw)


def cleanup():
    result = load(CLEAR_URL, 'POST', {'session_id': SESSION}, timeout=20)
    if not isinstance(result, dict) or result.get('success') is not True:
        raise RuntimeError('Could not clean QA session')
    history = load(HISTORY_URL, timeout=20)
    if history != []:
        raise RuntimeError('QA session history residue')
    print('ESC_RAG_LIVE_QA_CLEANUP=PASS', flush=True)


def main():
    try:
        result = load(CHAT_URL, 'POST', {'message': 'thế đuôi .ad.vn bao nhiêu tiền', 'sessionId': SESSION})
        text = str(result.get('reply', '')) if isinstance(result, dict) else ''
        quoted_price = bool(re.search(r'\d[\d.]*\s*(?:đ|đồng|vnđ)', text, re.I))
        article = ('hon-500-ten-mien-quoc-gia-vn-duoc-dang-ky' in text
                   or 'https://esc.vn/bang-gia-ten-mien-esc-2/' in text)
        disclaimer = bool(re.search(r'phí|lệ phí|tham khảo|theo', text, re.I))
        print('ESC_RAG_LIVE_QA_HTTP=200', flush=True)
        print(f'ESC_RAG_LIVE_QA_RESULT quoted_price={int(quoted_price)} source={int(article)} price_label={int(disclaimer)}', flush=True)
        if not (quoted_price and article and disclaimer):
            # Public facts only, from a synthetic question; trim for diagnosis.
            print('ESC_RAG_LIVE_QA_REPLY_PREVIEW=' + re.sub(r'\s+', ' ', text)[:750], flush=True)
            raise RuntimeError('Live Agent did not return a sourced current/reference .ad.vn price')
        print('ESC_RAG_LIVE_QA=PASS', flush=True)
        # A useful domain Skill list must not hide newer source-backed news.
        fresh = load(CHAT_URL, 'POST', {'message':'có tên miền nào mới ko', 'sessionId': SESSION})
        fresh_text = str(fresh.get('reply', '')) if isinstance(fresh, dict) else ''
        suffixes = all(suffix in fresh_text.lower() for suffix in ('.on.vn', '.ad.vn', '.ap.vn'))
        sourced = 'https://esc.vn/' in fresh_text or '](https://esc.vn/' in fresh_text
        print(f'ESC_RAG_NEW_DOMAIN_LIVE_QA suffixes={int(suffixes)} source={int(sourced)}', flush=True)
        if not (suffixes and sourced):
            print('ESC_RAG_NEW_DOMAIN_LIVE_QA_REPLY=' + re.sub(r'\s+', ' ', fresh_text)[:800], flush=True)
            raise RuntimeError('New domain announcement was not retrieved with citation')
        print('ESC_RAG_NEW_DOMAIN_LIVE_QA=PASS', flush=True)
        historical = load(CHAT_URL, 'POST', {
            'message':'tháng trước có khuyến mãi gì ko',
            'sessionId': SESSION,
        })
        historical_text = str(historical.get('reply', '')) if isinstance(historical, dict) else ''
        historical_source = 'https://esc.vn/khuyen-mai' in historical_text or '/khuyen-mai' in historical_text
        historical_window = '25-29/11/2026' in historical_text or ('25' in historical_text and '29/11/2026' in historical_text)
        historical_offer = bool(re.search(r'black friday|bfh2026|bfv2026|70%|30%', historical_text, re.I))
        print(f'ESC_RAG_HISTORICAL_PROMO_QA source={int(historical_source)} window={int(historical_window)} offer={int(historical_offer)}', flush=True)
        if not (historical_source and historical_window and historical_offer):
            print('ESC_RAG_HISTORICAL_PROMO_REPLY=' + re.sub(r'\s+', ' ', historical_text)[:1000], flush=True)
            raise RuntimeError('Historical promotion question did not use the indexed November 2026 promotion evidence')
        print('ESC_RAG_HISTORICAL_PROMO_QA=PASS', flush=True)
        current_promo = load(CHAT_URL, 'POST', {
            'message':'Hiện tại thì có khuyến mãi gì bạn',
            'sessionId': SESSION,
        })
        current_promo_text = str(current_promo.get('reply', '')) if isinstance(current_promo, dict) else ''
        current_promo_source = 'https://esc.vn/khuyen-mai' in current_promo_text or '/khuyen-mai' in current_promo_text
        current_promo_markers = sum(bool(re.search(pattern, current_promo_text, re.I)) for pattern in (
            r'30%', r'\.io\.vn', r'\.biz\.vn', r'globalsign', r'ssl', r'tên miền việt nam'
        ))
        current_promo_false_negative = bool(re.search(r'chưa có chương trình giảm giá riêng cho\s+all|không có khuyến mãi', current_promo_text, re.I))
        black_friday = bool(re.search(r'bfh2026|bfv2026|black friday|25-29/11/2026', current_promo_text, re.I))
        black_friday_labeled_past = (not black_friday) or bool(re.search(r'đã kết thúc|đã hết hạn|hết hạn|tháng trước|25-29/11/2026', current_promo_text, re.I))
        print(f'ESC_RAG_CURRENT_PROMO_QA source={int(current_promo_source)} markers={current_promo_markers} false_negative={int(current_promo_false_negative)} expired_ok={int(black_friday_labeled_past)}', flush=True)
        if not (current_promo_source and current_promo_markers >= 2 and not current_promo_false_negative and black_friday_labeled_past):
            print('ESC_RAG_CURRENT_PROMO_REPLY=' + re.sub(r'\s+', ' ', current_promo_text)[:1400], flush=True)
            raise RuntimeError('Current promotion question did not merge canonical promotion evidence correctly')
        print('ESC_RAG_CURRENT_PROMO_QA=PASS', flush=True)

        domain_question = 'tui muốn đăng ký nhanesc.vn thì làm sao'
        domain_public = load(CHAT_URL, 'POST', {'message':domain_question, 'sessionId': SESSION})
        domain_text = str(domain_public.get('reply', '')) if isinstance(domain_public, dict) else ''
        domain_checked = bool(re.search(r'còn trống|đã (?:được )?đăng ký', domain_text, re.I))
        domain_unknown = bool(re.search(r'chưa có dữ liệu|chưa.*xác nhận.*còn trống|không thể kiểm tra tự động', domain_text, re.I))
        domain_actions = domain_public.get('actions', []) if isinstance(domain_public, dict) else []
        domain_action_ok = bool(domain_actions) and all(
            isinstance(action, dict)
            and action.get('type') == 'member_domain_add'
            and isinstance(action.get('domain'), str)
            for action in domain_actions
        )
        exact_action = any(action.get('domain') == 'nhanesc.vn' for action in domain_actions if isinstance(action, dict))
        taken = bool(re.search(r'đã (?:được )?đăng ký', domain_text, re.I))
        action_matches_state = (taken and domain_action_ok and not exact_action) or ((not taken) and exact_action)
        print(f'ESC_DOMAIN_REGISTER_LIVE_QA checked={int(domain_checked)} unknown={int(domain_unknown)} actions={len(domain_actions)} state_match={int(action_matches_state)}', flush=True)
        if not domain_checked or domain_unknown or not domain_action_ok or not action_matches_state:
            print('ESC_DOMAIN_REGISTER_REPLY=' + re.sub(r'\s+', ' ', domain_text)[:900], flush=True)
            print('ESC_DOMAIN_REGISTER_ACTIONS=' + json.dumps(domain_actions, ensure_ascii=False)[:900], flush=True)
            raise RuntimeError('Concrete domain registration intent did not return usable Member cart actions')
        print('ESC_DOMAIN_REGISTER_LIVE_QA=PASS', flush=True)

        legal_domain = load(CHAT_URL, 'POST', {
            'message': (
                'Tôi muốn dùng tên miền tinhhaiphong.vn cho trang giới thiệu địa phương miễn phí. '
                'Tên ghép tên tỉnh như vậy có được phép đăng ký hay vi phạm pháp luật không?'
            ),
            'sessionId': SESSION,
        })
        legal_text = str(legal_domain.get('reply', '')) if isinstance(legal_domain, dict) else ''
        legal_source = 'vnnic.vn/' in legal_text.lower()
        legal_meaning = bool(re.search(
            r'địa\s*giới|đăng\s*ký|được\s*phép|quy\s*định|thông\s*tư|nghị\s*định|vnnic|bảo\s*vệ|pháp\s*luật',
            legal_text,
            re.I,
        ))
        legal_pending_only = (
            bool(re.search(r'đang kiểm tra trạng thái', legal_text, re.I))
            and not legal_source
        )
        legal_actions = legal_domain.get('actions', []) if isinstance(legal_domain, dict) else []
        availability_leak = any(
            isinstance(action, dict) and action.get('type') in ('domain_check', 'member_domain_add')
            for action in legal_actions
        )
        print(
            f'ESC_VNNIC_FALLBACK_LIVE_QA source={int(legal_source)} '
            f'domain_law={int(legal_meaning)} pending_only={int(legal_pending_only)} '
            f'availability_actions={int(availability_leak)}',
            flush=True,
        )
        if not (legal_source and legal_meaning and not legal_pending_only and not availability_leak):
            print('ESC_VNNIC_FALLBACK_REPLY=' + re.sub(r'\s+', ' ', legal_text)[:1600], flush=True)
            print('ESC_VNNIC_FALLBACK_ACTIONS=' + json.dumps(legal_actions, ensure_ascii=False)[:700], flush=True)
            raise RuntimeError('Domain legal question did not fall back to official VNNIC evidence')
        print('ESC_VNNIC_FALLBACK_LIVE_QA=PASS', flush=True)

        # Conversation QA: the second turn is intentionally ambiguous and must
        # recover .ad.vn from the immediately preceding user turn. The answer
        # must remain grounded in public ESC sources, not just conversation text.
        load(CHAT_URL, 'POST', {
            'message':'Tôi đang hỏi riêng về đuôi .ad.vn và các khoản phí đã công bố.',
            'sessionId': SESSION,
        })
        follow = load(CHAT_URL, 'POST', {
            'message':'vậy vì sao lại có hai khoản và tôi nên hiểu chúng thế nào?',
            'sessionId': SESSION,
        })
        follow_text = str(follow.get('reply', '')) if isinstance(follow, dict) else ''
        follow_subject = '.ad.vn' in follow_text.lower() or 'ad.vn' in follow_text.lower()
        follow_source = 'https://esc.vn/' in follow_text or '](https://esc.vn/' in follow_text
        follow_meaning = bool(re.search(r'đăng ký|duy trì|gia hạn|năm đầu|lệ phí|giá|phí', follow_text, re.I))
        print(f'ESC_RAG_CONVERSATION_QA subject={int(follow_subject)} source={int(follow_source)} meaning={int(follow_meaning)}', flush=True)
        if not (follow_subject and follow_source and follow_meaning):
            print('ESC_RAG_CONVERSATION_REPLY=' + re.sub(r'\s+', ' ', follow_text)[:900], flush=True)
            raise RuntimeError('Conversation follow-up lost the prior subject or source grounding')
        print('ESC_RAG_CONVERSATION_QA=PASS', flush=True)
    finally:
        cleanup()


if __name__ == '__main__':
    main()
