#!/usr/bin/env python3
"""Opt in only the audited, independently installed ESC Product scope."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re

spec=importlib.util.spec_from_file_location("staged",Path(__file__).with_name("esc-scope-stage.py"))
staged=importlib.util.module_from_spec(spec)
spec.loader.exec_module(staged)

def main():
    transport=staged.load("esc-ftps-upload")
    signed=staged.load("esc-signed-unzip")
    cfg=signed.configuration()
    if (cfg["backend"]!="https://admin.esc.vn" or cfg["frontend"]!="https://esc.vn"
          or cfg["target"]!="/domains/esc.vn/public_html/"):
        raise ValueError("Unexpected ESC release origins")
    expected=os.environ["SCOPE_SHA256"]
    source=os.environ["SCOPE_ASTRO_SHA"]
    if not re.fullmatch(r"[a-f0-9]{64}",expected) or not re.fullmatch(r"[a-f0-9]{40}",source):
        raise ValueError("Expected immutable Scope identity")
    def check():
        status,raw=signed.http_request(cfg["frontend"]+"/esc-release.json")
        if status!=200 or json.loads(raw)!={"branch":"master","commit":source,"target":"esc.vn"}:
            raise ValueError("Current release differs from the pinned independent audit")
        result=signed.post(cfg,{"action":"check","host":"esc.vn","target":cfg["target"]})
        if type(result.get("scoped_mini_v6_ready")) is not bool:
            raise ValueError("The authenticated Scoped Mini readiness gate is not installed")
        return result
    def verify_after():
        if check()["scoped_mini_v6_ready"] is not True:
            raise ValueError("WordPress did not read the exact independently approved scope")
    check()
    code=("<?php\nif (!defined('ABSPATH')) { exit; }\n"
          "if (!defined('ESC_SCOPED_MINI_V6_INDEX_SHA256')) {\n"
          "    define('ESC_SCOPED_MINI_V6_INDEX_SHA256', '"+expected+"');\n}\n"
          "if (!defined('ESC_SCOPED_MINI_V6')) { define('ESC_SCOPED_MINI_V6', true); }\n").encode()
    code+="\n// This management endpoint does not change a Product. It can requeue only\n// one currently-held revision per Product against the installed scope.\nadd_action('rest_api_init', static function () {\n    register_rest_route('esc-direct/v1', '/scoped-retry-held-product', [\n        'methods'=>'POST', 'permission_callback'=>'esc_direct_authorized',\n        'callback'=>static function (WP_REST_Request $request) {\n            $deny=static fn(string $code) => new WP_Error($code, 'Scoped retry refused', ['status'=>409]);\n            $data=$request->get_json_params();\n            $id=is_array($data)?($data['id']??null):null;\n            if (!is_int($id) || $id<1 || $id>2147483647 || count($data)!==1\n                || !defined('ESC_SCOPED_MINI_V6') || ESC_SCOPED_MINI_V6!==true\n                || !function_exists('vcs_mini_event_snapshot') || !function_exists('esc_direct_enqueue_system_build')\n                || !function_exists('esc_mini_product_enabled') || !esc_mini_product_enabled()\n                || get_option('vcs_mini_journal_incomplete',false)) return $deny('esc_scope_retry_not_ready');\n\n            $current=get_option('esc_direct_request',[]);\n            if (in_array($current['status']??'', ['queued','running'],true))\n                return $deny('esc_scope_retry_busy');\n            $key='product:'.$id;\n            $pending=vcs_mini_event_snapshot();\n            $held=get_option('esc_mini_blocked_revisions',[]);\n            $revision=$pending[$key]??null;\n            if (!is_string($revision) || !preg_match('/^[a-f0-9]{32}$/D',$revision)\n                || ($held[$key]??null)!==$revision) return $deny('esc_scope_retry_no_held_revision');\n            $rows=vcs_mini_decode_logs(vcs_mini_read_raw_logs());\n            $matches=array_values(array_filter($rows,static fn($row)=>\n                ($row['id']??null)===$id && ($row['type']??null)==='product'));\n            if (count($matches)!==1 || ($matches[0]['action']??null)!=='modify'\n                || ($matches[0]['revision']??null)!==$revision) return $deny('esc_scope_retry_revision_changed');\n\n            require_once ABSPATH . 'esc-mini-activate.php';\n            require_once ABSPATH . 'esc-mini-v6-scope.php';\n            $target=realpath(dirname(rtrim(ABSPATH,'/'),2).'/esc.vn/public_html');\n            if (!is_string($target) || basename($target)!=='public_html') return $deny('esc_scope_retry_wrong_target');\n            try {\n                $marker=esc_mini_release_marker($target,'esc.vn');\n                $allowed=esc_mini_v6_resolve_authority([\n                    'kind'=>'products', 'ids'=>[$id], 'sourceSha'=>$marker['commit'],\n                    'revision'=>hash('sha256',$key.':'.$revision),\n                ],$target,ESC_SCOPED_MINI_V6_INDEX_SHA256);\n            } catch (Throwable $ignored) { $allowed=null; }\n            if ($allowed===null) return $deny('esc_scope_retry_unproved_dependencies');\n\n            $markerKey='esc_mini_v6_retry_'.hash('sha256',$key.':'.$revision.':http-readback-v2');\n            if (!add_option($markerKey,time(),'',false)) return $deny('esc_scope_retry_already_attempted');\n            $queued=esc_direct_enqueue_system_build('esc-mini',[\n                'reason'=>'scoped-held-retry', 'fingerprint'=>hash('sha256',$key.':'.$revision),\n            ],false,[$key=>$revision]);\n            if (empty($queued['accepted'])) {\n                delete_option($markerKey);\n                return $deny('esc_scope_retry_busy');\n            }\n            return ['status'=>'queued','id'=>$queued['request_id']];\n        }\n    ]);\n});\n".encode()
    ftp=transport.connect()
    try:
        ftp.voidcmd("TYPE I")
        if staged.digest_remote(ftp,"/domains/esc.vn/private/esc-mini-v6-scope.json")!=expected:
            raise ValueError("Published private attestation file is missing or changed")
        staged.stage(ftp,code,hashlib.sha256(code).hexdigest(),check,pin=True,verify_after=verify_after)
    finally:
        try:
            ftp.quit()
        except staged.ftplib.all_errors:
            ftp.close()
    print("ESC_SCOPED_WP_READY=PASS (receiver only; no worker start or deploy)")

if __name__=="__main__":
    main()
