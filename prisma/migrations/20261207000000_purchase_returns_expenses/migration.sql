-- Purchase returns / cancel ------------------------------------------------

-- Each purchase keeps its original total; returned_amount is what has been
-- sent back to the supplier (= grand_total when cancelled). Reports use
-- grand_total - returned_amount.
ALTER TABLE `tbl_purchase`
  ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'active',
  ADD COLUMN `returned_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS `tbl_purchase_return` (
  `return_id`     INT NOT NULL AUTO_INCREMENT,
  `return_number` VARCHAR(60) NOT NULL,
  `purchase_id`   INT NOT NULL,
  `shop_id`       INT NOT NULL,
  `supplier_id`   INT NOT NULL,
  `supplier_name` VARCHAR(128) NOT NULL,
  `return_type`   VARCHAR(20) NOT NULL DEFAULT 'return',   -- 'return' | 'cancel'
  `reason`        VARCHAR(100) NOT NULL,
  `settlement`    VARCHAR(30) NOT NULL,                    -- 'cash_refund' | 'credit_note' | 'bill_reduced'
  `note`          TEXT NULL,
  `total`         DECIMAL(12, 2) NOT NULL DEFAULT 0,
  `returned_by`   VARCHAR(100) NOT NULL,
  `return_date`   TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`return_id`),
  UNIQUE INDEX `tbl_purchase_return_return_number_key` (`return_number`),
  INDEX `tbl_purchase_return_purchase_id_idx` (`purchase_id`),
  INDEX `tbl_purchase_return_shop_id_idx` (`shop_id`),
  CONSTRAINT `tbl_purchase_return_purchase_id_fkey` FOREIGN KEY (`purchase_id`) REFERENCES `tbl_purchase` (`purchase_id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS `tbl_purchase_return_item` (
  `return_item_id`      INT NOT NULL AUTO_INCREMENT,
  `return_id`           INT NOT NULL,
  `purchase_product_id` INT NOT NULL,
  `product_id`          INT NOT NULL,
  `product_code`        VARCHAR(100) NOT NULL,
  `product_name`        VARCHAR(128) NOT NULL,
  `qty`                 DECIMAL(10, 1) NOT NULL,
  `unit_price`          DECIMAL(10, 2) NOT NULL,
  `sub_total`           DECIMAL(12, 2) NOT NULL,
  `from_stock`          BOOLEAN NOT NULL DEFAULT true,       -- false = damaged goods already out of stock
  PRIMARY KEY (`return_item_id`),
  INDEX `tbl_purchase_return_item_return_id_idx` (`return_id`),
  INDEX `tbl_purchase_return_item_product_id_idx` (`product_id`),
  CONSTRAINT `tbl_purchase_return_item_return_id_fkey` FOREIGN KEY (`return_id`) REFERENCES `tbl_purchase_return` (`return_id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4;

-- Expenses -----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `tbl_expense_tag` (
  `tag_id`     INT NOT NULL AUTO_INCREMENT,
  `shop_id`    INT NOT NULL,
  `name`       VARCHAR(50) NOT NULL,
  `color`      VARCHAR(20) NOT NULL DEFAULT '#6366f1',
  `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`tag_id`),
  UNIQUE INDEX `tbl_expense_tag_shop_id_name_key` (`shop_id`, `name`)
) DEFAULT CHARSET = utf8mb4;

CREATE TABLE IF NOT EXISTS `tbl_expense` (
  `expense_id`     INT NOT NULL AUTO_INCREMENT,
  `shop_id`        INT NOT NULL,
  `expense_date`   DATE NOT NULL,
  `title`          VARCHAR(150) NOT NULL,
  `amount`         DECIMAL(12, 2) NOT NULL,
  `tag`            VARCHAR(50) NOT NULL,
  `payment_method` VARCHAR(30) NOT NULL DEFAULT 'cash',
  `note`           TEXT NULL,
  `created_by`     VARCHAR(100) NOT NULL,
  `created_at`     TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`     TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`expense_id`),
  INDEX `tbl_expense_shop_id_expense_date_idx` (`shop_id`, `expense_date`),
  INDEX `tbl_expense_tag_idx` (`tag`)
) DEFAULT CHARSET = utf8mb4;
