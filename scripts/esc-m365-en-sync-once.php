<?php
/**
 * Plugin Name: ESC Microsoft 365 Lost Event Reconciliation
 * Description: Temporary admin-only replay of two verified, already saved changes.
 * Provenance: Page 47068 was saved at 2026-12-02 03:02:38 UTC while an earlier
 * build was running; a later build still served the stale Page and the queue
 * was empty. Event loss is inferred from that evidence and the build contract.
 * This tool never saves posts, tables, media, build state, or source options.
 */
if (!defined('ABSPATH')) { exit; }

const ESC_M365_SYNC_PAGE = 47068;
const ESC_M365_SYNC_TABLE = 'microsoft365_00_en';
const ESC_M365_SYNC_CONTENT_SHA = 'c6a5fb6355509ca1530836242da97af42122d4f7e6b02d10cd70c193cbc3ac23';
const ESC_M365_SYNC_TABLE_SHA = '5afeca8d5ab1df0b0832c780cc2e529f112b91c9fabe6791e9d15341d311ad10';
const ESC_M365_SYNC_SOURCE_TABLE_SHA = 'c0ce927259fa097706108892393b2b4972c5084029195b2ee59fc6a319dd3d32';

function esc_m365_sync_require($condition, $code) {
    if (!$condition) { throw new RuntimeException('M365_SYNC_' . $code); }
}

function esc_m365_sync_normalize($value) {
    if (!is_array($value)) { return $value; }
    $is_list = $value === array() || array_keys($value) === range(0, count($value) - 1);
    foreach ($value as $key => $item) { $value[$key] = esc_m365_sync_normalize($item); }
    if (!$is_list) { ksort($value, SORT_STRING); }
    return $value;
}

function esc_m365_sync_table_hash($value) {
    $projected = array();
    foreach (array('id', 'component', 'title', 'description', 'fields', 'items', 'settings', 'meta') as $key) {
        $projected[$key] = $value[$key] ?? null;
    }
    return hash('sha256', wp_json_encode(esc_m365_sync_normalize($projected), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION));
}

function esc_m365_sync_idle() {
    // Do not expire, clear, replace, or otherwise bypass the native build lock.
    esc_m365_sync_require(get_option('vcs_build_lock', null) === null, 'BUILD_LOCK_PRESENT');
    $last = get_option('vcs_last_build', array());
    esc_m365_sync_require(is_array($last) && empty($last['active']), 'BUILD_ACTIVE');
    $direct = get_option('esc_direct_request', array());
    esc_m365_sync_require(is_array($direct) && !in_array($direct['status'] ?? '', array('queued', 'running'), true), 'DIRECT_BUILD_ACTIVE');
    esc_m365_sync_require(!$direct || in_array($direct['status'] ?? '', array('success', 'failure'), true), 'DIRECT_BUILD_STATE_UNKNOWN');
    if (($last['transport'] ?? '') === 'direct') {
        esc_m365_sync_require(in_array($direct['status'] ?? '', array('success', 'failure'), true)
            && is_string($direct['id'] ?? null) && $direct['id'] !== ''
            && is_string($last['lock_token'] ?? null) && hash_equals($last['lock_token'], $direct['id']), 'DIRECT_TERMINAL_STATE_MISMATCH');
    }
}

function esc_m365_sync_state() {
    esc_m365_sync_idle();
    esc_m365_sync_require(function_exists('vcs_write_universal_log') && function_exists('vcs_get_tablepress_pure_data') && class_exists('TablePress'), 'NATIVE_FUNCTIONS_UNAVAILABLE');
    $page = get_post(ESC_M365_SYNC_PAGE);
    esc_m365_sync_require($page && $page->post_type === 'page' && $page->post_status === 'publish'
        && $page->post_name === 'microsoft-365-en' && $page->post_modified_gmt === '2026-12-02 03:02:38'
        && get_post_meta(ESC_M365_SYNC_PAGE, 'product_lang', true) === 'en'
        && (string) get_post_meta(ESC_M365_SYNC_PAGE, 'origin_page_id', true) === '47066', 'PAGE_IDENTITY_CHANGED');
    $content = (string) $page->post_content;
    esc_m365_sync_require(hash_equals(ESC_M365_SYNC_CONTENT_SHA, hash('sha256', $content))
        && strpos($content, 'Find the right Microsoft 365 plan for your business') !== false
        && strpos($content, '[table id=microsoft365_00_en /]') !== false
        && strpos($content, 'Tìm gói Microsoft 365 phù hợp nhất cho doanh nghiệp của bạn') === false, 'PAGE_CONTENT_CHANGED');

    $mapping_raw = get_option('tablepress_tables');
    $mapping = is_string($mapping_raw) ? json_decode($mapping_raw, true) : $mapping_raw;
    esc_m365_sync_require(is_array($mapping) && isset($mapping['table_post']) && is_array($mapping['table_post']), 'TABLE_MAPPING_UNAVAILABLE');
    $post_id = (int) ($mapping['table_post'][ESC_M365_SYNC_TABLE] ?? 0);
    $source_post_id = (int) ($mapping['table_post']['microsoft365_00'] ?? 0);
    esc_m365_sync_require($post_id > 0 && $source_post_id > 0 && $post_id !== $source_post_id
        && count(array_filter($mapping['table_post'], static function ($value) use ($post_id) { return (int) $value === $post_id; })) === 1, 'TABLE_POST_ID_AMBIGUOUS');
    $table_post = get_post($post_id);
    esc_m365_sync_require($table_post && $table_post->post_type === 'tablepress_table', 'TABLE_POST_TYPE_CHANGED');
    $table = vcs_get_tablepress_pure_data(ESC_M365_SYNC_TABLE);
    $source = vcs_get_tablepress_pure_data('microsoft365_00');
    esc_m365_sync_require(is_array($table) && is_array($source)
        && hash_equals(ESC_M365_SYNC_TABLE_SHA, esc_m365_sync_table_hash($table))
        && hash_equals(ESC_M365_SYNC_SOURCE_TABLE_SHA, esc_m365_sync_table_hash($source)), 'TABLE_APPROVED_STATE_CHANGED');
    esc_m365_sync_require(array_column($table['items'], 'key') === array('1005', '1006', '1007', '1008')
        && ($table['meta']['api'] ?? '') === 'Product'
        && ($table['meta']['image'] ?? '') === '/wp-content/uploads/2026/08/Microsoft-365-2.png'
        && $table['meta'] === $source['meta'], 'TABLE_REFERENCES_OR_IMAGE_CHANGED');
    foreach ($table['items'] as $item) {
        foreach (array('api-title' => 'itemName.en', 'api-price1' => 'itemPrice.en', 'api-price2' => 'variations.en.[1].price',
            'api-price3' => 'variations.en.[2].price', 'api-features' => 'itemDescriptionShort.en') as $key => $expected) {
            esc_m365_sync_require(($item[$key] ?? '') === $expected, 'TABLE_LOCALE_MAPPING_CHANGED');
        }
    }
    $native = TablePress::$model_table->load(ESC_M365_SYNC_TABLE);
    $native_source = TablePress::$model_table->load('microsoft365_00');
    esc_m365_sync_require(is_array($native) && is_array($native_source), 'NATIVE_TABLE_UNAVAILABLE');
    // Opaque snapshots include native options/visibility; no private values leave PHP.
    $protected = array($page, get_post_meta(ESC_M365_SYNC_PAGE), get_post(47066), get_post_meta(47066),
        $table_post, get_post_meta($post_id), get_post($source_post_id), get_post_meta($source_post_id),
        $native, $native_source, $mapping_raw, get_option('tablepress_meta_' . ESC_M365_SYNC_TABLE),
        get_option('tablepress_meta_microsoft365_00'));
    return array('page_id' => ESC_M365_SYNC_PAGE, 'table_post_id' => $post_id,
        'page_content_sha256' => hash('sha256', $content), 'table_public_sha256' => esc_m365_sync_table_hash($table),
        'native_table_sha256' => hash('sha256', serialize($native)), 'protected_sha256' => hash('sha256', serialize($protected)));
}

function esc_m365_sync_logs() {
    $logs = get_option('vcs_astro_event_logs', array());
    esc_m365_sync_require(is_array($logs) && count($logs) <= 10000, 'EVENT_QUEUE_INVALID');
    foreach ($logs as $row) {
        esc_m365_sync_require(is_array($row) && isset($row['id'], $row['type'], $row['action']), 'EVENT_RECORD_INVALID');
    }
    return $logs;
}

function esc_m365_sync_matching($logs, $id, $type) {
    $found = array();
    foreach ($logs as $key => $row) {
        $same_type = $row['type'] === $type || ($type === 'tablepress' && $row['type'] === 'table');
        if ((int) $row['id'] === $id && $same_type) { $found[$key] = $row; }
    }
    esc_m365_sync_require(count($found) <= 1, 'DUPLICATE_PENDING_EVENT');
    if ($found) {
        $row = reset($found);
        esc_m365_sync_require($row['id'] === $id && $row['action'] === 'modify', 'CONFLICTING_PENDING_EVENT');
    }
    return $found;
}

function esc_m365_sync_reconcile($state, $before) {
    $changed = 0;
    foreach (array(array(ESC_M365_SYNC_PAGE, 'page'), array($state['table_post_id'], 'tablepress')) as $target) {
        esc_m365_sync_idle();
        $current = esc_m365_sync_logs();
        if (esc_m365_sync_matching($current, $target[0], $target[1])) { continue; }
        vcs_write_universal_log($target[0], $target[1], 'modify');
        $after = esc_m365_sync_logs();
        $match = esc_m365_sync_matching($after, $target[0], $target[1]);
        esc_m365_sync_require(count($match) === 1 && count($after) === count($current) + 1, 'EVENT_WRITE_UNCERTAIN_NO_RETRY');
        foreach ($current as $key => $row) {
            esc_m365_sync_require(isset($after[$key]) && $after[$key] === $row, 'EXISTING_EVENT_CHANGED');
        }
        $changed++;
    }
    $after = esc_m365_sync_logs();
    foreach ($before as $key => $row) {
        esc_m365_sync_require(isset($after[$key]) && $after[$key] === $row, 'PREEXISTING_EVENT_CHANGED');
    }
    $final = esc_m365_sync_state();
    esc_m365_sync_require($state === $final, 'PROTECTED_SOURCE_CHANGED');
    return array('status' => 'PASS', 'phase' => 'native_events_reconciled', 'page_id' => ESC_M365_SYNC_PAGE,
        'table_id' => ESC_M365_SYNC_TABLE, 'table_post_id' => $state['table_post_id'],
        'changed' => $changed, 'skipped_unchanged' => 2 - $changed, 'before_count' => count($before),
        'after_count' => count($after), 'temporary_created' => 0, 'content_writes' => 0,
        'protected_sha256' => $final['protected_sha256']);
}

function esc_m365_sync_output($value) {
    echo '<script type="application/json" id="esc-m365-sync-result">' . wp_json_encode($value, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) . '</script>';
}

function esc_m365_sync_once_page() {
    if (!current_user_can('manage_options')) { wp_die('Forbidden', '', array('response' => 403)); }
    echo '<div class="wrap"><h1>Microsoft 365 — verified lost-event reconciliation</h1>';
    try {
        $state = esc_m365_sync_state();
        $logs = esc_m365_sync_logs();
        esc_m365_sync_matching($logs, ESC_M365_SYNC_PAGE, 'page');
        esc_m365_sync_matching($logs, $state['table_post_id'], 'tablepress');
        $fields = $state + array('queue_sha256' => hash('sha256', serialize($logs)), 'before_count' => count($logs));
        if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST') {
            check_admin_referer('esc_m365_sync_once');
            $allowed = array_merge(array_keys($fields), array('_wpnonce', '_wp_http_referer', 'esc_m365_sync_once'));
            esc_m365_sync_require(!array_diff(array_keys($_POST), $allowed)
                && ($_POST['esc_m365_sync_once'] ?? '') === '1', 'FORM_SCOPE_CHANGED');
            foreach ($fields as $key => $value) {
                esc_m365_sync_require(isset($_POST[$key]) && is_string($_POST[$key])
                    && hash_equals((string) $value, wp_unslash($_POST[$key])), 'OPTIMISTIC_SNAPSHOT_CHANGED');
            }
            esc_m365_sync_output(esc_m365_sync_reconcile($state, $logs));
        } else {
            echo '<p>Replay only missing delivery events for the two verified, already published changes. No content is saved.</p>';
            echo '<form id="esc-m365-sync-form" method="post" action="' . esc_url(admin_url('tools.php?page=esc-m365-en-sync-once')) . '">';
            wp_nonce_field('esc_m365_sync_once');
            foreach ($fields as $key => $value) {
                echo '<input type="hidden" name="' . esc_attr($key) . '" value="' . esc_attr((string) $value) . '" />';
            }
            echo '<input type="hidden" name="esc_m365_sync_once" value="1" />';
            echo '<button class="button button-primary" type="submit">Reconcile verified events</button></form>';
        }
    } catch (RuntimeException $error) {
        $code = $error->getMessage();
        if (!preg_match('/^M365_SYNC_[A-Z0-9_]+$/', $code)) { $code = 'M365_SYNC_UNEXPECTED_STOP'; }
        esc_m365_sync_output(array('status' => 'STOP', 'code' => $code, 'phase' => 'reconciliation_stopped'));
        echo '<p>Verification stopped. No automatic retry is permitted.</p>';
    }
    echo '</div>';
}

add_action('admin_menu', static function () {
    add_management_page('Microsoft 365 Event Reconciliation', 'Microsoft 365 Event Reconciliation', 'manage_options', 'esc-m365-en-sync-once', 'esc_m365_sync_once_page');
});
