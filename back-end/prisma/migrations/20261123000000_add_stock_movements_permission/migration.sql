INSERT INTO `ROLE_PAGE_PERMISSION` (`role_name`, `page_path`, `can_access`)
SELECT `role_name`, '/stock-movements', `can_access`
FROM `ROLE_PAGE_PERMISSION`
WHERE `page_path` = '/stock-remaining'
ON DUPLICATE KEY UPDATE `can_access` = VALUES(`can_access`);
