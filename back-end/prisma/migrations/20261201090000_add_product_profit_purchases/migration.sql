CREATE TABLE `PRODUCT_PROFIT_PURCHASE` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `product_id` INTEGER NOT NULL,
    `purchase_date` DATE NOT NULL,
    `quantity` INTEGER NOT NULL,
    `unit_cost` DOUBLE NOT NULL,

    INDEX `PRODUCT_PROFIT_PURCHASE_purchase_date_product_id_idx`(`purchase_date`, `product_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `PRODUCT_PROFIT_PURCHASE_product_id_fkey`
      FOREIGN KEY (`product_id`) REFERENCES `PRODUCT`(`product_id`)
      ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `ROLE_PAGE_PERMISSION` (`role_name`, `page_path`, `can_access`)
SELECT `role_name`, '/product-profit', `can_access`
FROM `ROLE_PAGE_PERMISSION`
WHERE `page_path` = '/sales-kpi'
ON DUPLICATE KEY UPDATE `can_access` = VALUES(`can_access`);
