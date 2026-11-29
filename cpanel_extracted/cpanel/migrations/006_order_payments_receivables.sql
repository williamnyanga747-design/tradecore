-- ============================================================================
-- Migration 006 — Order Payments & Customer Receivables (Split & Debt Repayment)
-- Safe additive migration: creates normalized MySQL tables for multi-tenant
-- sales_orders, order_payments, and customer_receivables without affecting existing data.
-- ============================================================================

-- 1. SALES ORDERS (Normalized mirror supporting Split, Partial, Credit & Repaid statuses)
CREATE TABLE IF NOT EXISTS `sales_orders` (
  `id`                VARCHAR(64)    PRIMARY KEY,
  `company_id`        VARCHAR(64)    NOT NULL,
  `branch_id`         VARCHAR(64)    DEFAULT NULL,
  `store_id`          VARCHAR(64)    DEFAULT NULL,
  `so_number`         VARCHAR(64)    NOT NULL,
  `customer_id`       VARCHAR(64)    NOT NULL,
  `customer_name`     VARCHAR(255)   DEFAULT NULL,
  `date`              VARCHAR(32)    NOT NULL,
  `due_date`          VARCHAR(32)    DEFAULT NULL,
  `total`             DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `amount_paid`       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `balance_due`       DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `payment_method`    VARCHAR(32)    NOT NULL DEFAULT 'Cash',
  `payment_status`    VARCHAR(32)    NOT NULL DEFAULT 'Paid',
  `payment_reference` VARCHAR(120)   DEFAULT NULL,
  `status`            VARCHAR(32)    NOT NULL DEFAULT 'Completed',
  `items_json`        LONGTEXT       DEFAULT NULL,
  `extra_json`        LONGTEXT       DEFAULT NULL,
  `created_at`        BIGINT         NOT NULL,
  `updated_at`        BIGINT         NOT NULL,
  `deleted_at`        BIGINT         DEFAULT NULL,
  INDEX `idx_so_company`        (`company_id`, `deleted_at`),
  INDEX `idx_so_customer`       (`customer_id`, `company_id`),
  INDEX `idx_so_store`          (`store_id`, `company_id`),
  INDEX `idx_so_payment_status` (`payment_status`, `due_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. ORDER PAYMENTS (Immutable ledger of split payment legs, initial deposits, and debt repayments)
CREATE TABLE IF NOT EXISTS `order_payments` (
  `id`              VARCHAR(64)    PRIMARY KEY,
  `order_id`        VARCHAR(64)    NOT NULL,
  `so_number`       VARCHAR(64)    NOT NULL,
  `customer_id`     VARCHAR(64)    NOT NULL,
  `company_id`      VARCHAR(64)    NOT NULL,
  `branch_id`       VARCHAR(64)    DEFAULT NULL,
  `store_id`        VARCHAR(64)    DEFAULT NULL,
  `amount`          DECIMAL(15,2)  NOT NULL,
  `method`          VARCHAR(32)    NOT NULL,
  `reference`       VARCHAR(128)   DEFAULT NULL,
  `payment_type`    VARCHAR(32)    NOT NULL DEFAULT 'repayment',
  `payment_date`    VARCHAR(32)    NOT NULL,
  `received_by`     VARCHAR(160)   NOT NULL,
  `received_by_id`  VARCHAR(64)    DEFAULT NULL,
  `receipt_number`  VARCHAR(64)    DEFAULT NULL,
  `notes`           TEXT           DEFAULT NULL,
  `created_at`      BIGINT         NOT NULL,
  INDEX `idx_op_company`  (`company_id`),
  INDEX `idx_op_customer` (`customer_id`, `company_id`),
  INDEX `idx_op_order`    (`order_id`),
  INDEX `idx_op_receipt`  (`receipt_number`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. CUSTOMER RECEIVABLES (Per-company, per-customer credit/debt summary)
CREATE TABLE IF NOT EXISTS `customer_receivables` (
  `id`                 VARCHAR(64)    PRIMARY KEY,
  `company_id`         VARCHAR(64)    NOT NULL,
  `branch_id`          VARCHAR(64)    DEFAULT NULL,
  `store_id`           VARCHAR(64)    DEFAULT NULL,
  `customer_id`        VARCHAR(64)    NOT NULL,
  `customer_name`      VARCHAR(255)   NOT NULL,
  `total_debt`         DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `paid_amount`        DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `remaining_balance`  DECIMAL(15,2)  NOT NULL DEFAULT 0,
  `earliest_due_date`  VARCHAR(32)    DEFAULT NULL,
  `is_overdue`         TINYINT(1)     NOT NULL DEFAULT 0,
  `status`             VARCHAR(32)    NOT NULL DEFAULT 'Active',
  `last_payment_at`    BIGINT         DEFAULT NULL,
  `updated_at`         BIGINT         NOT NULL,
  UNIQUE KEY `uniq_cr_company_cust` (`company_id`, `customer_id`),
  INDEX `idx_cr_company_status` (`company_id`, `status`),
  INDEX `idx_cr_store`          (`store_id`, `company_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
