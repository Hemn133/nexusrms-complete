# Nakhla Backend

Node.js + Express + PostgreSQL. Money is in **two currencies, USD and IQD (dinar)**,
kept apart: nothing is ever converted or added across currencies. Customers can
buy on credit and pay in installments, and products have retail and wholesale prices.

    backend/
    ├── config/db.js                      PostgreSQL connection pool
    ├── controllers/
    │   ├── productController.js
    │   ├── waslController.js             cash + credit wasls, reports, stock on sale
    │   ├── waslReturnController.js       product returns (one transaction)
    │   ├── customerController.js         customers, credit history, statement
    │   └── customerPaymentController.js  installments
    ├── models/                           SQL queries only
    │   ├── productModel.js, productUnitModel.js
    │   ├── waslModel.js, waslItemModel.js, waslReturnModel.js
    │   ├── customerModel.js, customerPaymentModel.js, customerStatementModel.js
    ├── routes/                           productRoutes, waslRoutes, customerRoutes
    ├── utils/numbers.js                  Arabic digits -> 0-9, money in cents
    ├── utils/currency.js                 USD / IQD, money in minor units (cents / dinar)
    ├── utils/pricing.js                  retail / wholesale price of a unit
    ├── utils/returns.js                  the money rules of a return (no database)
    ├── tests/                            npm test: money rules + whole flows, no database needed
    ├── database/
    │   ├── schema.sql                    a NEW database
    │   ├── migrations/003_usd_only_and_customers.sql   dinar -> USD, customers, credit
    │   ├── migrations/004_stock_and_returns.sql        returns + optional stock
    │   ├── migrations/005_currencies_and_wholesale.sql dinar + dollar, wholesale prices
    │   ├── rollback/004_stock_and_returns_rollback.sql emergency undo (deletes returns)
    │   ├── setup.js  migrate.js  audit.js  check.js  reset.js
    └── server.js

## A. New database (nothing to keep)

1. Create it as UTF8 (pgAdmin Query Tool on the `postgres` database):

       CREATE DATABASE nakhla_db
           WITH ENCODING 'UTF8'
           LC_COLLATE 'C' LC_CTYPE 'C'
           TEMPLATE template0;

2. In this folder: `npm install`, copy `.env.example` to `.env` and put your
   password in `DB_PASSWORD`, then:

       npm run db:setup
       npm run db:check
       npm run dev

## B. Existing database (you already have products and wasls)

The old tables have dinar columns. **Do not run `db:setup` on it** (it refuses).
Upgrade it with the migration. Nothing is deleted before the original dinar
figures are copied into `legacy_iqd_*` tables, and the whole migration is one
transaction: if it fails, nothing changes.

### 1. Stop the backend, then make a backup

pgAdmin: right-click `nakhla_db` -> **Backup...** -> Format `Custom`, choose a file.
Or in a terminal (adjust the PostgreSQL version in the path):

    "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" -U postgres -F c -f nakhla_backup.dump nakhla_db

To go back to the backup later: pgAdmin -> right-click the database -> **Restore...**

### 2. See what will be converted (read-only)

    npm run db:audit

It prints how many product prices exist **only in dinar**, and for every dinar
wasl the exchange rate that was saved on it.

### 3. Decide the rate for dinar-only product prices

A product price that was saved only in dinar has no dollar price, so it needs a
conversion rate. The migration **never guesses it** and stops until you choose one
(in pgAdmin Query Tool on `nakhla_db`):

    INSERT INTO settings (key, value) VALUES ('usd_migration_rate', '1500')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

(Put your own number: dinar for 1 dollar. If the audit says 0 dinar-only prices,
skip this step.) Review those prices afterwards: a small dinar price becomes a
rounded dollar price (for example 250 / 1500 = 0.17).

How the rest is converted:

| Data | Conversion |
|---|---|
| Product price saved in dollars | kept as it is |
| Product price saved only in dinar | dinar / the rate you chose, 2 decimals |
| A wasl made in dollars | kept as it is |
| A wasl made in dinar | each amount / **the rate saved on that wasl** (the rate of that day, not today's rate); its total is the dollar total that was already saved with it |

Old dinar wasls can differ by a few cents between "sum of the lines" and the
total, because the dinar amounts were rounded to whole dinar.

### 4. Try it on a copy first (recommended)

Stop the backend (a database must have no connections to be copied), then in pgAdmin:

    CREATE DATABASE nakhla_test TEMPLATE nakhla_db;

PowerShell, in this folder:

    $env:DB_NAME="nakhla_test"
    npm run db:migrate
    npm run db:check

macOS / Linux:  `DB_NAME=nakhla_test npm run db:migrate` and `DB_NAME=nakhla_test npm run db:check`.
Open the test database in pgAdmin and look at the products and wasls. Delete it when done:
`DROP DATABASE nakhla_test;`

### 5. Migrate the real database

    Remove-Item Env:DB_NAME     (PowerShell, only if you set it above)
    npm run db:migrate
    npm run db:check
    npm run dev

`db:check` tests the new SQL inside a transaction that is rolled back, so it
leaves no test data in your database.

## C. Adding product returns + stock (migration 004)

Use this when your database already has migration 003 (USD only + customers).
Migration 004 only **adds** things: it does not change a single existing sale,
customer, payment or balance. It runs in one transaction (all or nothing).

What it adds: `product_units.stock_quantity` (optional), `wasl_items.unit_id`,
`wasl_items.returned_quantity` (a CHECK keeps it between 0 and the quantity sold),
and the tables `wasl_returns` and `wasl_return_items`.

### In the VS Code terminal (Terminal -> New Terminal), folder `backend`

1. Stop the backend (Ctrl+C in its terminal).
2. Make a backup: pgAdmin -> right-click `nakhla_db` -> **Backup...** (Format: Custom).
3. Apply it:

       npm run db:migrate

   You should see `Already applied: 003_usd_only_and_customers.sql` and then
   `Applied 004_stock_and_returns.sql`. If it says 003 is not applied yet, follow
   section B first.
4. Test it (leaves no test data behind):

       npm run db:check

5. `npm run dev` again, and refresh the browser with Ctrl+F5.

### Or in pgAdmin only (without npm)

Open `database/migrations/004_stock_and_returns.sql` in pgAdmin -> Query Tool on
`nakhla_db` -> run it (F5). Then run this one line, so `db:migrate` knows it is done:

    INSERT INTO schema_migrations (name) VALUES ('004_stock_and_returns.sql') ON CONFLICT (name) DO NOTHING;

Check it worked:

    SELECT to_regclass('wasl_returns'), to_regclass('wasl_return_items');
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'wasl_items' AND column_name IN ('unit_id', 'returned_quantity');

Emergency undo: `database/rollback/004_stock_and_returns_rollback.sql` (it deletes
all returns and stock numbers; restoring the backup is safer).

### Stock

Stock is **optional per unit**. Nothing changes for a product until you type a
number in the "stock" box of one of its units (Products -> Edit). An empty box
means "stock is not tracked" for that unit.
For a tracked unit: a sale takes quantity off (a sale above the stock is refused),
a return puts it back, deleting a wasl puts it back. Editing a product keeps its
units (and their stock) because units are updated in place.
Old wasl lines are linked to their unit when product + unit name match exactly one
unit, so returns of old sales can restore stock too.

## C2. Dinar + dollar and wholesale pricing (migration 005)

Use this when your database already has migrations 003 and 004. It only **adds**
things and changes no amount: every row that exists today is USD (the database has
been USD only since migration 003), so every existing product, wasl and payment is
labelled USD. Nothing is converted, nothing is deleted. One transaction, all or nothing.

What it adds
* `products.currency` - the currency of a product (all its prices are in it).
* `product_units.price_usd` is **renamed** `retail_price`, plus `wholesale_price` and
  `wholesale_min_quantity` (both filled or both empty; wholesale is never above retail).
* `wasls.currency` and `customer_payments.currency` - a wasl and a payment are each
  in exactly one currency. (A return takes the currency of its wasl.)
* `wasl_items.price_type` - `retail`, `wholesale` or `manual`: which price was charged.
  The charged price is `unit_price` and never changes, so old receipts and returns
  always keep the price that was charged. Old lines of the product list are `retail`;
  old lines where it is not known stay empty.

### Apply it (VS Code terminal, folder `backend`)

1. Stop the backend (Ctrl+C), then make a backup (pgAdmin -> right-click `nakhla_db`
   -> **Backup...**, Format: Custom).
2. `npm run db:migrate`  - you should see `Applied 005_currencies_and_wholesale.sql`
   (and `Applied 004...` first, if 004 was not applied yet).
3. `npm run db:check`    - runs the new SQL in a transaction that is rolled back.
4. `npm run dev`, and refresh the browser with Ctrl+F5.

**Important:** the backend and the client change together (the field `price_usd` is now
`retail_price`, reports/statements/payments need a currency). Update both, then refresh.

Or in pgAdmin only: run `database/migrations/005_currencies_and_wholesale.sql` in the
Query Tool on `nakhla_db`, then run
`INSERT INTO schema_migrations (name) VALUES ('005_currencies_and_wholesale.sql') ON CONFLICT (name) DO NOTHING;`

Check it worked:

    SELECT column_name FROM information_schema.columns
    WHERE (table_name, column_name) IN
      (('products','currency'), ('wasls','currency'), ('customer_payments','currency'),
       ('product_units','retail_price'), ('product_units','wholesale_price'),
       ('wasl_items','price_type'));   -- 6 rows

A brand new database needs only `npm run db:setup` (it already contains 005).

The original dinar figures of the old wasls (converted to USD in migration 003) are
still in the `legacy_iqd_*` tables. They are NOT put back automatically.

### Currency rules
* A **product** has one currency. Changing it later does not convert its prices and
  does not touch old wasls.
* A **wasl** is in one currency. A product of the other currency cannot be put in it
  (`CURRENCY_MISMATCH`), so dollars and dinar are never mixed.
* **USD** has at most 2 decimals, **IQD** is a whole number. The server calculates in
  whole minor units (cents / dinar), so there are no floating point errors.
* A **customer** can owe dollars and dinar at the same time. A payment is in one
  currency and only lowers the debt of that currency; returns lower the debt of their
  wasl's currency. A statement is for one customer in one currency.
* **Reports** are for one currency (`?currency=USD`), they are never added together.

### Retail / wholesale pricing
For every unit: retail price, optional wholesale price, optional wholesale quantity.
The quantity of that unit in the wasl decides: below the wholesale quantity the retail
price, at or above it the wholesale price. (Retail $10, wholesale $8 from 10: 1-9 units
cost $10 each, 10 or more cost $8 each.) The server decides the real price; if the same
unit is sent in two lines it is one line with the total quantity. Manual items are
never wholesale. A return refunds the price that was charged, not today's price.

## D. How returns work (the money rules)

A return is recorded in `wasl_returns` (+ `wasl_return_items`). **The original wasl
is never edited.** One request can return one product, several, or the whole wasl.

* **Quantity:** a line can never return more than `quantity - returned_quantity`.
  The server checks it, and the database CHECK refuses it even if the code did not.
* **Duplicates:** every return has a `request_id` (UNIQUE). A double click or a
  repeated request is recognised and answers `duplicate: true` without adding
  stock or money again.
* **Cash wasl:** the amount is refunded in cash (`refund_amount`).
* **Credit wasl:** the amount first lowers the customer's debt (`debt_reduction`,
  never below 0). Only what the debt cannot take (the customer already paid it) is
  refunded in cash. A return is never recorded as a payment.
  `debt = credit wasls - payments - debt_reduction of returns`, always calculated.
* **Discount:** the discount of a cash wasl is shared in proportion, so a refund is
  never more than was paid, and all returns of a wasl add up to exactly its total.
* **Receipt status:** `return_status` is worked out from the real returned
  quantities: `none`, `partial`, or `full` (every line fully returned).
* **A wasl that has returns cannot be deleted** (it is financial history).
* Payments are account-level (not tied to one sale), so a return of a credit
  wasl lowers the customer's total debt, and cash is refunded only when the
  total debt is already 0.

Reports (per currency): `net_amount = total_amount - returns_amount`;
`cash_amount = cash sales + installments - cash refunds`. Best-sellers use the quantity and value that were kept.

## E. API

All amounts are USD. Numbers can be sent as numbers or as text with Arabic digits.

### Products
`GET /api/products`, `GET/PUT/DELETE /api/products/:id`, `POST /api/products`

    { "name": "Coal", "currency": "USD",
      "units": [ { "unit_id": 7, "unit_name": "Box", "retail_price": 12.5,
                   "wholesale_price": 10, "wholesale_min_quantity": 10, "stock_quantity": 10 } ] }

`currency` is `USD` or `IQD` (required). `wholesale_price` and `wholesale_min_quantity` go
together (or are both left out). USD prices have at most 2 decimals, IQD prices are whole numbers.

`stock_quantity` is optional (empty/null = not tracked). Send `unit_id` for an
existing unit so it keeps its id and its stock.

### Wasl (receipts)
`POST /api/wasls`, `GET /api/wasls?limit=300`, `GET/DELETE /api/wasls/:id`

    cash:   { "currency": "USD", "customer_name": "Ali", "discount": 0.5, "items": [ ... ] }
    credit: { "currency": "IQD", "sale_type": "credit", "customer_id": 3, "items": [ ... ] }
    items:  { "unit_id": 7, "quantity": 2 }   or   { "name": "x", "price": 1.25, "quantity": 3 }

`currency` (`USD` or `IQD`) is required. Every product of the list must be in that
currency (otherwise `400 CURRENCY_MISMATCH`); a manual item `price` and the `discount` are
in that currency. The server picks retail or wholesale for every unit (see above) and
answers with the saved lines, each with its `unit_price` and `price_type`.
A credit wasl needs a customer and cannot have a discount. A credit wasl can only
be deleted while the customer has not paid more than what would remain, and no wasl
with returns can be deleted. `GET /api/wasls/:id` also returns the lines with their
`returned_quantity`, the `returns` and the `return_status`.

### Returns
| Method | Path | |
|---|---|---|
| POST | `/api/wasls/:id/returns` | make a return |
| GET | `/api/wasls/:id/returns` | the returns of a wasl |
| GET | `/api/customers/:id/returns` | returns of the customer's credit wasls |

    { "request_id": "any-unique-text", "note": "", "items": [ { "wasl_item_id": 12, "quantity": 1 } ] }

Answers: `201 { return, return_status, balance_after }`, `200 { duplicate: true, ... }`,
`409 { code: "EXCEEDS_ELIGIBLE" }` when more than what is left is asked.

### Customers
| Method | Path | |
|---|---|---|
| GET / POST | `/api/customers` | list with totals / create |
| GET | `/api/customers/summary` | number of debtors, `outstanding_usd`, `outstanding_iqd` |
| GET / PUT / DELETE | `/api/customers/:id` | a customer cannot be deleted if it has sales or payments |
| GET | `/api/customers/:id/sales` | credit sales |
| GET / POST | `/api/customers/:id/payments` | installments `{ "currency": "IQD", "amount": 5000, "paid_on": "2026-10-14", "note": "" }` |
| DELETE | `/api/customers/:id/payments/:paymentId` | |
| GET | `/api/customers/:id/statement?currency=USD` | complete statement in one currency |
| GET | `/api/customers/:id/statement?currency=IQD&from=2026-10-01&to=2026-10-31` | period statement |

The debt is never stored, it is always calculated, per currency: `credit wasls - payments
- returns`. Customers come back with `balance_usd`, `balance_iqd`, `total_credit_*`,
`total_paid_*`, `total_returned_*`. A payment is in one currency and cannot be larger
than the debt of that currency. Payments never touch products.

The statement is always for ONE currency (`?currency=` is required) and returns
`currency`, `opening_balance` (debt before `from`), `total_owed`
(opening + credit sold in the period), `total_paid`, `total_returned` (what returns
took off the debt) and `remaining = total_owed - total_paid - total_returned`.
Rows are `sale`, `payment`, `return` (a returned product) and `refund` (the part
of a return that was paid back in cash).

### Reports
`GET /api/wasls/reports/summary | today | by-date | top-products?currency=USD`
(`?currency=` is required: reports are never mixed across currencies. Fields:
`total_amount`, `credit_amount`, `payments_amount`, `returns_amount`, `refunds_amount`,
`net_amount` and `cash_amount`, see section D. Top products give `revenue_amount`.)
