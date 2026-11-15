-- Bank / Easypaisa accounts per franchise, and which account an order's payment went into.
CREATE TABLE `tbl_payment_account` (
  `account_id` INT NOT NULL AUTO_INCREMENT,
  `shop_id` INT NOT NULL,
  `type` VARCHAR(20) NOT NULL,
  `title` VARCHAR(120) NOT NULL,
  `holder_name` VARCHAR(120) NOT NULL DEFAULT '',
  `account_no` VARCHAR(64) NOT NULL,
  `is_default` BOOLEAN NOT NULL DEFAULT false,
  `is_active` BOOLEAN NOT NULL DEFAULT true,
  `created_at` TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0),
  INDEX `tbl_payment_account_shop_id_type_idx`(`shop_id`, `type`),
  PRIMARY KEY (`account_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `tbl_payment_account` ADD CONSTRAINT `tbl_payment_account_shop_id_fkey`
  FOREIGN KEY (`shop_id`) REFERENCES `tbl_shop`(`shop_id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `tbl_order`
  ADD COLUMN `payment_account_id` INT NULL,
  ADD COLUMN `payment_account_label` VARCHAR(255) NULL,
  ADD COLUMN `payment_txn_id` VARCHAR(100) NULL;
