<?php
// Execute actual shortcut functions and hook registration from the plugin; isolate WordPress bootstrap.
$path=$argv[1]??'backend/wp-content/plugins/esc-visual-builder/esc-visual-builder.php';
$source=file_get_contents($path);
$start=strpos($source,'function esc_vb_page_shortcut_');
$end=strpos($source,'// The current Page is already authorized;');
if ($start===false||$end===false) throw new RuntimeException('Shortcut source not found');
class WP_Post { public $ID,$post_type,$post_status; function __construct($id,$type='page',$status='publish'){$this->ID=$id;$this->post_type=$type;$this->post_status=$status;} }
$can=true;$block=false;$actions=[];$boxes=[];
function add_action($hook,$callback,$priority=10,$args=1){$GLOBALS['actions'][$hook][]=$callback;}
function add_filter($hook,$callback,$priority=10,$args=1){add_action($hook,$callback,$priority,$args);}
function current_user_can($kind,...$args){return $GLOBALS['can'];}
function use_block_editor_for_post($p){return $GLOBALS['block'];}
function add_meta_box(...$args){$GLOBALS['boxes'][]=$args;}
function add_query_arg($args,$url){return $url.'?'.http_build_query($args);}
function admin_url($path){return 'https://admin.hosting.org.vn/wp-admin/'.$path;}
function esc_url($s){return htmlspecialchars($s,ENT_QUOTES);}
function esc_attr($s){return htmlspecialchars($s,ENT_QUOTES);}
function get_the_title($p){return 'Test "Page"';}
function check($ok,$why){if(!$ok)throw new RuntimeException($why);}
eval(substr($source,$start,$end-$start));
function render($hook,$p){ob_start();foreach($GLOBALS['actions'][$hook]??[] as $cb){$cb($p);}return ob_get_clean();}
$p=new WP_Post(257);
$html=render('edit_form_after_title',$p);
check(substr_count($html,'id="esc-vb-page-edit-shortcut"')===1,'Missing unique classic Page button');
check(str_contains($html,'esc-vb-place-next-to-add-page'),'Missing header placement adapter');
check(str_contains($html,'ESC Visual Builder')&&str_contains($html,'esc_vb_page=257')&&str_contains($html,'target="_blank"')&&str_contains($html,'noopener noreferrer'),'Wrong classic link or tab behavior');
check(str_contains(render('edit_form_after_title',new WP_Post(248,'page','draft')),'esc_vb_page=248'),'Saved draft not supported');
foreach([new WP_Post(0),new WP_Post(2,'post'),new WP_Post(3,'page','trash'),new WP_Post(4,'page','auto-draft')] as $bad){check(render('edit_form_after_title',$bad)==='','Unexpected button for invalid page');}
$can=false;check(render('edit_form_after_title',$p)==='','No capability should hide button');$can=true;
$block=true;check(render('edit_form_after_title',$p)==='','Duplicate classic button for block editor');
render('add_meta_boxes_page',$p);check(count($boxes)===1,'Block editor meta box missing');
ob_start();($boxes[0][2])($p);$html=ob_get_clean();check(str_contains($html,'esc_vb_page=257'),'Block button wrong page');
$original=['edit'=>'edit','rewrite'=>'rewrite','view'=>'view'];$row=esc_vb_page_shortcut_page_row_actions($original,$p);check(array_keys($row)===['edit','esc_builder','view']&&str_contains($row['esc_builder'],'esc_vb_page=257'),'Existing row shortcut regression');
echo "ESC_PAGE_EDIT_SHORTCUT_SOURCE_PASS\n";
