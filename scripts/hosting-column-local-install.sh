#!/usr/bin/env bash
set -euo pipefail
cd backend
# Isolated, disposable fixture. Never read production config or credentials.
cat > wp-config.php <<'PHP'
<?php
define('DB_NAME','escfixture');
define('DB_USER','escfixture');
define('DB_PASSWORD','fixture-only-password');
define('DB_HOST','db:3306');
define('DB_CHARSET','utf8mb4');
define('DB_COLLATE','');
define('AUTH_KEY','esc-fixture-local-auth-key');
define('SECURE_AUTH_KEY','esc-fixture-local-secure-key');
define('LOGGED_IN_KEY','esc-fixture-local-logged-in-key');
define('NONCE_KEY','esc-fixture-local-nonce-key');
define('AUTH_SALT','esc-fixture-local-auth-salt');
define('SECURE_AUTH_SALT','esc-fixture-local-secure-auth-salt');
define('LOGGED_IN_SALT','esc-fixture-local-logged-in-salt');
define('NONCE_SALT','esc-fixture-local-nonce-salt');
define('WP_HOME','http://127.0.0.1:8080');
define('WP_SITEURL','http://127.0.0.1:8080');
define('ESC_VISUAL_BUILDER_ASTRO_URL','http://127.0.0.1:8080');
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
cat >wp-content/themes/esc-fixture/style.css <<'CSS'
/*
Theme Name: ESC Column Native QA Fixture
Version: 1.0
*/
CSS
printf '<?php echo "ESC local QA";' >wp-content/themes/esc-fixture/index.php
cat >wp-content/themes/esc-fixture/functions.php <<'PHP'
<?php
require_once WP_CONTENT_DIR.'/themes/vibe-code-theme/inc/tablepress/index.php';
// Exact production journal hooks, but no Build Trigger/worker or credentials.
require_once WP_PLUGIN_DIR.'/github-trigger/vcs-hook.php';
PHP
cat >fixture-install.php <<'PHP'
<?php
define('WP_INSTALLING',true);
require __DIR__.'/wp-load.php';
require ABSPATH.'wp-admin/includes/upgrade.php';
add_filter('pre_wp_mail',static fn()=>true);
wp_install('ESC fixture','escfixtureadmin','fixture@example.test',false,'','fixture-admin-only-password');
echo "ESC_LOCAL_WP_SETUP_PASS\n";
PHP
php fixture-install.php
cat >fixture-activate.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
require_once ABSPATH.'wp-admin/includes/plugin.php';
wp_set_current_user(1);
switch_theme('esc-fixture');
foreach (['esc-table/esc-table.php','esc-visual-builder/esc-visual-builder.php'] as $p) {
 $r=activate_plugin($p);
 if(is_wp_error($r))throw new RuntimeException($r->get_error_message());
}
echo "ESC_LOCAL_REAL_PLUGINS_ACTIVE\n";
PHP
php fixture-activate.php
cat >fixture-seed.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
wp_set_current_user(1);
$model=TablePress::load_model('table');
$table=$model->get_table_template();
$table['name']='ESC local test fixture';
$table['data']=[['label','description','enabled','link','image'],['Nhãn','Mô tả','Hiển thị','Liên kết','Ảnh'],
 ['A','<p>Legacy &amp; text</p>','1','/hosting','<img src="/wp-content/uploads/fixture.webp">']];
$table['visibility']=['rows'=>[1,1,1],'columns'=>[1,1,1,1,1]];
$id=$model->add($table);
if(is_wp_error($id))throw new RuntimeException($id->get_error_message());
$r=$model->change_table_id($id,'esc_column_fixture');
if(is_wp_error($r))throw new RuntimeException($r->get_error_message());
update_option('tablepress_meta_esc_column_fixture',['api'=>'','image'=>'','cols'=>'','rows'=>'']);
$page=wp_insert_post(['post_type'=>'page','post_status'=>'publish','post_title'=>'ESC fixture Page','post_name'=>'esc-fixture-page','post_content'=>'[table id=esc_column_fixture /]'],true);
if(is_wp_error($page))throw new RuntimeException($page->get_error_message());
update_post_meta($page,'product_lang','vi');
file_put_contents(__DIR__.'/fixture-page-id.txt',(string)$page);
echo "ESC_LOCAL_NATIVE_TABLE_SEEDED\n";
PHP
php fixture-seed.php
cat >fixture-read.php <<'PHP'
<?php
require __DIR__.'/wp-load.php';
wp_set_current_user(1);
$id=$argv[1];
$model=TablePress::load_model('table');
$t=$model->load($id,true,true);
if(is_wp_error($t)){echo "FIXTURE_JSON=null\n";exit;}
$fields=function_exists('esc_vb_item_fields')?esc_vb_item_fields($t,$id):[];
echo "FIXTURE_JSON=".wp_json_encode(['table'=>$t,'source'=>get_option('tablepress_meta_'.$id,[]),'fields'=>$fields,'journal'=>get_option('vcs_astro_event_logs',[])])."\n";
PHP
cat >fixture-router.php <<'PHP'
<?php
$path=parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);
if(preg_match('~^/esc-builder/preview/[0-9]+$~D',$path)){
 header('Content-Type: text/html; charset=utf-8');
 // Local fixture only: exercise the real Builder selection/message contract.
 // No pretend Astro output or production site request.
 echo '<!doctype html><button id="fixture-item">Select fixture row</button><script>document.querySelector("#fixture-item").onclick=()=>parent.postMessage({type:"esc-vb-item-selected",tableId:"esc_column_fixture",row:0},location.origin);</script>';
 return true;
}
if($path!=='/' && file_exists(__DIR__.$path))return false;
require __DIR__.'/index.php';
PHP
php -S 0.0.0.0:8080 fixture-router.php > /tmp/esc-column-wp-server.log 2>&1 &
for i in $(seq 1 30); do
 if curl -fsS http://127.0.0.1:8080/wp-login.php >/dev/null; then exit 0; fi
 sleep 1
done
tail -100 /tmp/esc-column-wp-server.log
exit 1
