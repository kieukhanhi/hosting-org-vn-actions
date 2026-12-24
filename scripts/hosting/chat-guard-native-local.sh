#!/usr/bin/env bash
set -euo pipefail
mkdir -p fixture
mv backend fixture/public_html
cd fixture/public_html
# Disposable local WP fixture. Do not read a live WordPress configuration.
cat > wp-config.php <<'PHP'
<?php
define('DB_NAME','escfixture');
define('DB_USER','root');
define('DB_PASSWORD','fixture-root-only');
define('DB_HOST','127.0.0.1:3306');
define('DB_CHARSET','utf8mb4');
define('DB_COLLATE','');
define('AUTH_KEY','fixture-auth-key');
define('SECURE_AUTH_KEY','fixture-secure-key');
define('LOGGED_IN_KEY','fixture-logged-key');
define('NONCE_KEY','fixture-nonce-key');
define('AUTH_SALT','fixture-auth-salt');
define('SECURE_AUTH_SALT','fixture-secure-salt');
define('LOGGED_IN_SALT','fixture-logged-salt');
define('NONCE_SALT','fixture-nonce-salt');
define('WP_HOME','http://127.0.0.1:8080');
define('WP_SITEURL','http://127.0.0.1:8080');
define('WP_ENVIRONMENT_TYPE','local');
define('WP_HTTP_BLOCK_EXTERNAL',true);
define('DISABLE_WP_CRON',true);
define('WP_DEBUG',false);
define('WP_DEBUG_DISPLAY',false);
define('FS_METHOD','direct');
$table_prefix='escfixture_';
if(!defined('ABSPATH'))define('ABSPATH',__DIR__.'/');
require_once ABSPATH.'wp-settings.php';
PHP
mkdir -p wp-content/themes/esc-fixture
printf '/* Theme Name: ESC Agent Native QA Fixture */\n' >wp-content/themes/esc-fixture/style.css
printf '<?php echo "ESC Agent local fixture";' >wp-content/themes/esc-fixture/index.php
cat >fixture-install.php <<'PHP'
<?php
define('WP_INSTALLING',true);
require __DIR__.'/wp-load.php';
require_once ABSPATH.'wp-admin/includes/upgrade.php';
add_filter('pre_wp_mail',static fn()=>true);
wp_install('ESC Agent native fixture','escfixtureadmin','fixture@example.test',false,'','fixture-admin-only-password');
echo "HOSTING_NATIVE_WP_INSTALL=PASS\n";
PHP
mv wp-content/mu-plugins wp-content/mu-plugins-fixture-staging
php fixture-install.php
mv wp-content/mu-plugins-fixture-staging wp-content/mu-plugins
cat >fixture-configure.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
switch_theme('esc-fixture');
set_transient('esc_agent_woo_secret','fixture-only-bearer',3600);
function must($x,$m){if(!$x)throw new RuntimeException($m);}
function chat($auth){$r=new WP_REST_Request('POST','/esc-agent/v1/chat'); $r->set_header('Content-Type','application/json'); if($auth)$r->set_header('Authorization','Bearer fixture-only-bearer');$r->set_body(wp_json_encode(['message'=>'can you help me?','sessionId'=>'native_nokey'])); return rest_do_request($r);}
must(chat(false)->get_status()===401,'unauthorized request must not reach model');
$r=chat(true);
must($r->get_status()===503&&($r->get_data()['code']??'')==='hosting_ai_models_not_configured','actual WordPress nonconfigured gate');
echo "HOSTING_NATIVE_NO_MODEL_AND_AUTH=PASS\n";
must(class_exists('EscAiKeyVault'),'actual local encrypted vault missing');
EscAgentLLMProfiles::register('','Fixture planner','groq','fixture-local-planner','gsk_fixture_only_never_real_key','reception');
EscAgentLLMProfiles::register('','Fixture synthesis','groq','fixture-local-synthesis','gsk_fixture_only_never_real_key','response');
echo "HOSTING_NATIVE_FAKE_MODEL_CONFIG=PASS\n";
PHP
php fixture-configure.php
cat >fixture-test.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
function must($x,$m){if(!$x)throw new RuntimeException($m);}
must(esc_hosting_public_llm_ready(),'native public router enabled only after fixture profiles');
$attempts=0;
add_filter('esc_agent_llm_transport',function($ignored,$url,$headers,$body,$provider)use(&$attempts){
 $attempts++;
 return ['status'=>200,'json'=>['choices'=>[['message'=>['content'=>'{"direct_response":"Hello! Xin chào! How can I help?"}']]]]];
},10,5);
function ask($session,$message){$r=new WP_REST_Request('POST','/esc-agent/v1/chat');$r->set_header('Content-Type','application/json');$r->set_header('Authorization','Bearer fixture-only-bearer');$r->set_body(wp_json_encode(['message'=>$message,'sessionId'=>$session]));$reply=rest_do_request($r);\EscAgent\Core\ConversationAudit::flush();must($reply->get_status()===200,'native REST response');return $reply->get_data();}
wp_set_current_user(0);
for($i=0;$i<20;$i++)must((ask('native_cache_test','can you help me?')['message']??'')==='Hello! Xin chào! How can I help?','native exact Unicode reply');
must($attempts===1,'native cache must avoid 19 calls');
$stats=\EscAgent\Core\PublicChatGuard::stats();
must($stats['model_calls']===1&&$stats['cache_hit']===19,'native WP database metrics');
echo "HOSTING_NATIVE_20_CACHE=PASS model_calls=1 hits=19\n";
$guard=\EscAgent\Core\PublicChatGuard::stats();
$profile=EscAgentLLMProfiles::load()['reception'][0];$config=EscAgentLLMProfiles::load();
$reply=EscAgentLLMTransport::askAdmin($config['profiles'][$profile],$profile,'Fixture admin','Native local test',[],100);
must($reply!==''&&$attempts===2&&\EscAgent\Core\PublicChatGuard::stats()['model_calls']===$guard['model_calls'],'admin transport remains independent');
echo "HOSTING_NATIVE_ADMIN_TRANSPORT=PASS\n";
PHP
php fixture-test.php
cat >fixture-menu.php <<'PHP'
<?php
define('WP_ADMIN',true);
require __DIR__.'/wp-load.php';
function must($x,$m){if(!$x)throw new RuntimeException($m);}
require_once ABSPATH.'wp-admin/includes/plugin.php';
wp_set_current_user(1);
global $submenu;
do_action('admin_menu');
$found=array_filter($submenu['esc-ai-admin-agent']??[],static fn($v)=>($v[2]??'')==='esc-agent-conversations'&&($v[1]??'')==='manage_options');
must(count($found)===1,'conversation submenu parent/capability');
echo "HOSTING_NATIVE_MENU=PASS\n";
PHP
php fixture-menu.php
cat >fixture-rag-migrate.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
function must($x,$m){if(!$x)throw new RuntimeException($m);}
wp_set_current_user(1);
$id=wp_insert_post(['post_type'=>'page','post_status'=>'publish','post_title'=>'Hosting fixture DNS','post_name'=>'hosting-fixture-dns','post_content'=>'Hướng dẫn cấu hình DNS của Hosting fixture.'],true);
must(!is_wp_error($id),'local fixture Page insert');update_post_meta($id,'product_lang','vi');
$base=EscAgentLocalRag::directory();
file_put_contents($base.'/ready.json',json_encode(['documents'=>1,'origin'=>'https://esc.vn']));
EscAgentLocalRag::bootstrap();EscAgentLocalRag::bootstrap();
must((bool)wp_next_scheduled('esc_rag_build_batch'),'real WP existing Cron migration scheduled');
EscAgentLocalRag::buildBatch();
$stats=json_decode(file_get_contents($base.'/ready.json'),true);
must(($stats['origin']??'')==='https://webnew.hosting.org.vn'&&($stats['foreign_origin_documents_ignored']??-1)===0&&($stats['documents']??0)>=1,'real WP local generated index');
$hits=EscAgentLocalRag::search('cấu hình DNS Hosting','vi');
must(count($hits)>=1&&str_starts_with($hits[0]['url'],'https://webnew.hosting.org.vn/'),'actual local WordPress result');
echo "HOSTING_NATIVE_RAG_ORIGIN_REBUILD=PASS\n";
PHP
php fixture-rag-migrate.php
