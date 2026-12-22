<?php
$mu=file_get_contents('backend/wp-content/mu-plugins/esc-multilingual-admin.php');
$plugin=file_get_contents('backend/wp-content/plugins/esc-visual-builder/esc-visual-builder.php');
function check($v,$why){if(!$v)throw new RuntimeException($why);}
$start=strpos($mu,'function esc_ml_admin_render_page_edit_switcher(');
$end=strpos($mu,'function esc_ml_admin_current_new_translation(');
check($start!==false && $end!==false && $end>$start,'Missing Page edit language switcher');
class WP_Post {public $ID,$post_type,$post_status;function __construct($id,$type='page',$status='publish'){$this->ID=$id;$this->post_type=$type;$this->post_status=$status;}}
$posts=[248=>new WP_Post(248),257=>new WP_Post(257),300=>new WP_Post(300),500=>new WP_Post(500,'post')];
$lang=[248=>'vi',257=>'en',300=>'en'];
$origin=[248=>0,257=>248,300=>500,500=>0];$deny=[];$allowCreate=true;
function get_post($id){return $GLOBALS['posts'][$id]??null;}
function get_post_meta($id,$key,$single){return $GLOBALS['origin'][$id]??0;}
function absint($x){return abs((int)$x);}
function current_user_can($cap,...$args){if($cap==='create_pages')return $GLOBALS['allowCreate'];return !in_array($args[0]??0,$GLOBALS['deny'],true);}
function get_post_type_object($t){return (object)['cap'=>(object)['create_posts'=>'create_pages']];}
function esc_ml_admin_public_statuses(){return ['publish','future','draft','pending','private'];}
function esc_ml_admin_get_lang($id){return $GLOBALS['lang'][$id]??'';}
function esc_ml_admin_language_choices(){return ['vi'=>'Tiếng Việt','en'=>'English','ja'=>'Japanese'];}
function esc_ml_admin_language_label($l){return strtoupper($l);}
function esc_ml_admin_group_map($type,$root){return [248=>['root'=>get_post(248),'languages'=>['vi'=>get_post(248),'en'=>get_post(257)]]];}
function esc_ml_admin_status_label($s){return $s;}
function esc_ml_admin_create_translation_url($t,$r,$l){return '/wp-admin/post-new.php?post_type='.$t.'&esc_ml_origin='.$r.'&esc_ml_lang='.$l;}
function get_edit_post_link($id,$raw){return '/wp-admin/post.php?post='.$id.'&action=edit';}
function get_the_title($p){return 'Test Page';}
function esc_attr($s){return htmlspecialchars($s,ENT_QUOTES);}
function esc_url($s){return esc_attr($s);}
function esc_html($s){return esc_attr($s);}
function selected($a,$b,$echo=true){$v=$a===$b?' selected="selected"':'';if($echo)echo $v;return $v;}
eval(substr($mu,$start,$end-$start));
function render($id){ob_start();esc_ml_admin_render_page_edit_switcher(get_post($id));return ob_get_clean();}
function selectedLanguage($html,$lang,$target){preg_match_all('/<option\b[^>]*>/',$html,$ms);foreach($ms[0] as $tag)if(str_contains($tag,'data-lang="'.$lang.'"')&&str_contains($tag,'post='.$target.'&amp;action=edit')&&str_contains($tag,'selected="selected"'))return true;return false;}
$a=render(248);$b=render(257);
check(str_contains($a,'id="esc-ml-page-edit-language"')&&str_contains($b,'data-original-lang="en"'),'Missing compact current-state selector');
check(selectedLanguage($a,'vi',248)&&selectedLanguage($b,'en',257),'Wrong current Page selection');
check(str_contains($a,'post=257&amp;action=edit')&&str_contains($b,'post=248&amp;action=edit'),'Missing reciprocal linked Pages');
check(str_contains($a,'esc_ml_origin=248&amp;esc_ml_lang=ja')&&str_contains($a,'data-mode="create"'),'Missing explicit create option');
$deny=[257];$a=render(248);check(!str_contains($a,'post=257&amp;action=edit'),'Unauthorized Page link exposed');check(!str_contains($a,'esc_ml_lang=en'),'Unauthorized Page misrepresented as absent');
$deny=[];$allowCreate=false;check(!str_contains(render(248),'esc_ml_lang=ja'),'No create permission');
check(render(300)==='','Cross-post-type origin exposed');check(render(500)==='','Non Page selector displayed');
check(str_contains($plugin,"esc_ml_admin_render_page_edit_switcher($".'post)'), 'Missing integration beside Builder');
check(str_contains($plugin,"link.insertAdjacentElement('afterend', switcher)"),'Header placement missing');
check(str_contains($mu,"add_action('admin_footer-post.php', 'esc_ml_admin_render_switcher_assets', 50)"),'Edit form confirmation assets missing');
echo "ESC_PAGE_LANGUAGE_SWITCHER_SOURCE_PASS\n";
