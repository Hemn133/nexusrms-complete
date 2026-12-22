-- =====================================================================
-- 005 - Dinar (IQD) and dollar (USD) side by side + wholesale pricing
--
-- For a database that already has migrations 003 and 004.
-- Run with:  npm run db:migrate      (make a backup first - see README)
--
-- What it does
--   1. products.currency          : the currency of a product (USD or IQD).
--   2. product_units              : price_usd is renamed retail_price (it is no
--        longer always dollars) and every unit gets an optional wholesale
--        price + wholesale minimum quantity.
--   3. wasls.currency             : a wasl is in exactly ONE currency.
--   4. customer_payments.currency : a payment is in exactly one currency.
--   5. wasl_items.price_type      : which price was charged (retail,
--        wholesale or manual). The charged price itself is unit_price and never
--        changes, so old receipts and returns keep the price that was charged.
--
-- IQD and USD are never converted into each other and never added together.
-- Every row that exists today is USD (the database has been USD only since
-- migration 003), so every existing row is labelled USD. Nothing is converted,
-- no amount is changed, nothing is deleted.
--
-- It runs inside ONE transaction: if anything fails, nothing is changed.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Currency of a product
--    (the default fills the rows that exist, then it is removed so every new
--     product, wasl and payment has to say its currency)
-- ---------------------------------------------------------------------
ALTER TABLE products
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD'
        CHECK (currency IN ('USD', 'IQD'));

ALTER TABLE products ALTER COLUMN currency DROP DEFAULT;


-- ---------------------------------------------------------------------
-- 2. Retail price + optional wholesale price per unit
-- ---------------------------------------------------------------------
ALTER TABLE product_units RENAME COLUMN price_usd TO retail_price;

ALTER TABLE product_units
    ADD COLUMN wholesale_price NUMERIC(12, 2)
        CHECK (wholesale_price IS NULL OR wholesale_price >= 0),
    ADD COLUMN wholesale_min_quantity NUMERIC(12, 3)
        CHECK (wholesale_min_quantity IS NULL OR wholesale_min_quantity > 0);

-- The wholesale price and its minimum quantity go together, and wholesale is
-- never dearer than retail.
ALTER TABLE product_units
    ADD CONSTRAINT unit_wholesale_both_or_neither
        CHECK ((wholesale_price IS NULL) = (wholesale_min_quantity IS NULL)),
    ADD CONSTRAINT unit_wholesale_not_above_retail
        CHECK (wholesale_price IS NULL OR wholesale_price <= retail_price);


-- ---------------------------------------------------------------------
-- 3. A wasl is in one currency
-- ---------------------------------------------------------------------
ALTER TABLE wasls
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD'
        CHECK (currency IN ('USD', 'IQD'));

ALTER TABLE wasls ALTER COLUMN currency DROP DEFAULT;

CREATE INDEX idx_wasls_currency_created
    ON wasls(currency, created_at DESC);


-- ---------------------------------------------------------------------
-- 4. A payment is in one currency
-- ---------------------------------------------------------------------
ALTER TABLE customer_payments
    ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'USD'
        CHECK (currency IN ('USD', 'IQD'));

ALTER TABLE customer_payments ALTER COLUMN currency DROP DEFAULT;


-- ---------------------------------------------------------------------
-- 5. Which price was charged on a line
--    retail / wholesale : a product of the list
--    manual             : a manual item
--    NULL               : an old line where it is not known (manual item or a
--                         product that was deleted)
-- ---------------------------------------------------------------------
ALTER TABLE wasl_items
    ADD COLUMN price_type VARCHAR(10)
        CHECK (price_type IS NULL OR price_type IN ('retail', 'wholesale', 'manual'));

-- Before this migration there was only one price, so a line of a product of the
-- list was sold at the retail price.
UPDATE wasl_items
SET price_type = 'retail'
WHERE product_id IS NOT NULL
   OR unit_id IS NOT NULL;
