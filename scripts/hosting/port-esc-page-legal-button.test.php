<?php
$path='backend/wp-content/themes/vibe-code-theme/inc/page/vanbanphaply.php';
$screen=(object)['post_type'=>'page'];$hooks=[];
function get_current_screen(){return $GLOBALS['screen'];}
function add_action($hook,$callback){$GLOBALS['hooks'][$hook][]=$callback;}
function check($v,$why){if(!$v)throw new RuntimeException($why);}
require $path;
function output($type,$page){$GLOBALS['screen']=(object)['post_type'=>$type];$GLOBALS['pagenow']=$page;ob_start();esc_them_nut_tai_lieu_media_button();return ob_get_clean();}
check(output('page','post.php')==='','Legal document button still rendered on Page edit form');
check(output('page','post-new.php')==='','Legal document button still rendered on new Page');
check(str_contains(output('post','post.php'),'Thêm tài liệu pháp lý'),'Post feature removed unexpectedly');
check(str_contains(output('post','post-new.php'),'Thêm tài liệu pháp lý'),'New Post feature removed unexpectedly');
check(output('post','edit.php')==='','Unexpected list action');
check(in_array('esc_render_legal_form_popup',$hooks['admin_footer'])&&in_array('esc_legal_item_hover_delete_action',$hooks['admin_footer']),'Existing legal data editing hooks changed');
echo "ESC_LEGAL_BUTTON_SOURCE_PASS\n";
