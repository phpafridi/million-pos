-- Part payments and dues ----------------------------------------------------
-- paid_amount: what was paid when the sale / purchase was made.
--   NULL = paid in full (every older record), so nothing old becomes a due.
-- due_amount: what is still owed right now (customer -> shop on a sale,
--   shop -> supplier on a purchase). Kept up to date by the app when a payment
--   is recorded or goods are returned.
ALTER TABLE `tbl_order`
  ADD COLUMN `paid_amount` DECIMAL(12, 2) NULL,
  ADD COLUMN `due_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

ALTER TABLE `tbl_purchase`
  ADD COLUMN `paid_amount` DECIMAL(12, 2) NULL,
  ADD COLUMN `due_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0;

CREATE INDEX `tbl_order_due_amount_idx` ON `tbl_order` (`due_amount`);
CREATE INDEX `tbl_purchase_due_amount_idx` ON `tbl_purchase` (`due_amount`);

-- Every later payment against a due, and every amount a return took off a due.
CREATE TABLE IF NOT EXISTS `tbl_due_payment` (
  `payment_id`            INT NOT NULL AUTO_INCREMENT,
  `shop_id`               INT NOT NULL,
  `kind`                  VARCHAR(10) NOT NULL,                 -- 'customer' (sale) | 'supplier' (purchase)
  `order_id`              INT NULL,
  `purchase_id`           INT NULL,
  `party_name`            VARCHAR(128) NOT NULL,
  `entry_type`            VARCHAR(10) NOT NULL DEFAULT 'payment', -- 'payment' | 'return' (taken off by a return)
  `amount`                DECIMAL(12, 2) NOT NULL,
  `payment_method`        VARCHAR(30) NOT NULL DEFAULT 'cash',
  `payment_account_id`    INT NULL,
  `payment_account_label` VARCHAR(255) NULL,
  `reference`             VARCHAR(100) NULL,
  `note`                  TEXT NULL,
  `created_by`            VARCHAR(100) NOT NULL,
  `paid_at`               TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`payment_id`),
  INDEX `tbl_due_payment_shop_id_kind_idx` (`shop_id`, `kind`),
  INDEX `tbl_due_payment_order_id_idx` (`order_id`),
  INDEX `tbl_due_payment_purchase_id_idx` (`purchase_id`),
  CONSTRAINT `tbl_due_payment_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `tbl_order` (`order_id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `tbl_due_payment_purchase_id_fkey` FOREIGN KEY (`purchase_id`) REFERENCES `tbl_purchase` (`purchase_id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4;
