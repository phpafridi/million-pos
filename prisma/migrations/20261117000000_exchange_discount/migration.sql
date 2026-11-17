-- Discount given on the replacement items of an exchange.
ALTER TABLE `tbl_return` ADD COLUMN `exchange_discount` DECIMAL(10, 2) NOT NULL DEFAULT 0;
