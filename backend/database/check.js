require("dotenv").config();

const pool = require("../config/db");
const productModel = require("../models/productModel");
const productUnitModel = require("../models/productUnitModel");
const waslModel = require("../models/waslModel");
const waslItemModel = require("../models/waslItemModel");
const customerModel = require("../models/customerModel");
const customerPaymentModel = require("../models/customerPaymentModel");
const customerStatementModel = require("../models/customerStatementModel");
const waslReturnModel = require("../models/waslReturnModel");
const { calculateReturn, getReturnStatus } = require("../utils/returns");
const { getUnitPrice } = require("../utils/pricing");
const { fromMinor, toMinor } = require("../utils/currency");

let failed = 0;

const report = (name, ok, details = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${details ? "  " + details : ""}`);
};

// Runs a statement that the database MUST refuse (inside a savepoint)
const mustRefuse = async (client, name, code, sql, params) => {
    await client.query("SAVEPOINT must_refuse");
    let refused = false;
    try {
        await client.query(sql, params);
    } catch (error) {
        refused = error.code === code;
    }
    await client.query("ROLLBACK TO SAVEPOINT must_refuse");
    report(name, refused);
};

const runChecks = async () => {
    // 1. Encoding -----------------------------------------------------
    const enc = await pool.query(
        `SELECT
            current_setting('server_encoding') AS server,
            current_setting('client_encoding') AS client`
    );
    report(
        "Database encoding is UTF8",
        enc.rows[0].server === "UTF8" && enc.rows[0].client === "UTF8",
        `(server: ${enc.rows[0].server}, client: ${enc.rows[0].client})`
    );

    // 2. The shape of the money columns -------------------------------
    const columns = await pool.query(
        `SELECT table_name || '.' || column_name AS name
         FROM information_schema.columns
         WHERE table_schema = 'public'`
    );
    const names = new Set(columns.rows.map((row) => row.name));

    const required = [
        "products.currency",
        "product_units.retail_price",
        "product_units.wholesale_price",
        "product_units.wholesale_min_quantity",
        "product_units.stock_quantity",
        "wasls.currency",
        "customer_payments.currency",
        "wasl_items.price_type",
        "wasl_items.returned_quantity",
    ];
    const missing = required.filter((name) => !names.has(name));
    report("Currency, wholesale and price-type columns exist", missing.length === 0, missing.join(", "));

    const stale = [...names].filter(
        (name) =>
            !name.startsWith("legacy_") &&
            (name.endsWith(".price_usd") || /iqd/i.test(name.split(".")[1]) || name.endsWith(".exchange_rate") || name.endsWith(".other_total"))
    );
    report("No old dollar-only / dinar-only / exchange-rate columns in the working tables", stale.length === 0, stale.join(", "));

    // 3. Search normalization and number reading ---------------------
    const norm = await pool.query(
        `SELECT
            normalize_text($1) = normalize_text($2) AS same_word,
            parse_number($3) AS parsed`,
        ["\u0643\u062A\u0627\u0628", "\u06A9\u062A\u0627\u0628", "\u0661\u066C\u0662\u0663\u0664\u066B\u0665"]
    );
    report("Arabic and Kurdish letters match in search", norm.rows[0].same_word === true);
    report("Arabic digits are read as numbers", Number(norm.rows[0].parsed) === 1234.5);

    // 4. A whole story, inside a transaction that is rolled back ------
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // ---- products in both currencies, with wholesale prices ----
        const usdProduct = await productModel.createProduct("\u0641\u06D5\u062D\u0645 \u062A\u06CE\u0633\u062A", "USD", client);
        const sack = await productUnitModel.createProductUnit(usdProduct.product_id, "Sack", 10, 8, 10, 100, 0, client);
        const iqdProduct = await productModel.createProduct("Tobacco test", "IQD", client);
        const pack = await productUnitModel.createProductUnit(iqdProduct.product_id, "Pack", 1500, 1250, 10, null, 0, client);

        const fullUsd = await productModel.getProductById(usdProduct.product_id, client);
        const fullIqd = await productModel.getProductById(iqdProduct.product_id, client);
        report("Products come back with their currency, retail and wholesale price",
            fullUsd.currency === "USD" && fullIqd.currency === "IQD" &&
            Number(fullUsd.units[0].retail_price) === 10 && Number(fullUsd.units[0].wholesale_price) === 8 &&
            Number(fullUsd.units[0].wholesale_min_quantity) === 10 && Number(fullIqd.units[0].retail_price) === 1500);

        // the database refuses bad products
        await mustRefuse(client, "Database refuses a wholesale price higher than the retail price", "23514",
            "INSERT INTO product_units (product_id, unit_name, retail_price, wholesale_price, wholesale_min_quantity) VALUES ($1, 'x', 5, 9, 10)", [usdProduct.product_id]);
        await mustRefuse(client, "Database refuses a wholesale price without a quantity", "23514",
            "INSERT INTO product_units (product_id, unit_name, retail_price, wholesale_price) VALUES ($1, 'x', 5, 4)", [usdProduct.product_id]);
        await mustRefuse(client, "Database refuses a wholesale quantity of 0", "23514",
            "INSERT INTO product_units (product_id, unit_name, retail_price, wholesale_price, wholesale_min_quantity) VALUES ($1, 'x', 5, 4, 0)", [usdProduct.product_id]);
        await mustRefuse(client, "Database refuses a currency that is not USD / IQD", "23514",
            "INSERT INTO products (name, currency) VALUES ('x', 'EUR')", []);
        await mustRefuse(client, "Database refuses a wasl without a currency", "23502",
            "INSERT INTO wasls (sale_type, subtotal, discount, total) VALUES ('cash', 1, 0, 1)", []);

        // ---- the pricing engine decides, the line keeps the charged price ----
        const retailPick = getUnitPrice(fullUsd.units[0], 9);
        const wholesalePick = getUnitPrice(fullUsd.units[0], 10);
        report("Pricing engine: 9 sacks = $10 retail, 10 sacks = $8 wholesale",
            retailPick.price === 10 && retailPick.type === "retail" && wholesalePick.price === 8 && wholesalePick.type === "wholesale");

        // ---- a customer with a dollar debt AND a dinar debt ----
        const customer = (await customerModel.createCustomer("\u0626\u06D5\u062D\u0645\u06D5\u062F \u06A9\u06D5\u0631\u06CC\u0645", "07701525316", null, null, client));
        const customerId = customer.customer_id;
        const saved = await customerModel.getCustomerById(customerId, client);
        report("Central Kurdish customer name is saved correctly", saved.name === "\u0626\u06D5\u062D\u0645\u06D5\u062F \u06A9\u06D5\u0631\u06CC\u0645");

        // USD credit wasl: 10 sacks at wholesale = 80
        const usdWasl = await waslModel.createWasl(saved.name, customerId, "credit", "USD", 80, 0, 80, client);
        const usdItem = await waslItemModel.createWaslItem(usdWasl.wasl_id, usdProduct.product_id, sack.unit_id, "Coal", "Sack", 10, 8, 80, "wholesale", client);
        await productUnitModel.decreaseStock(sack.unit_id, 10, client);
        await client.query("UPDATE wasls SET created_at = $1 WHERE wasl_id = $2", ["2026-01-02T09:00:00+03:00", usdWasl.wasl_id]);

        // IQD credit wasl: 10 packs at wholesale 1,250 = 12,500
        const iqdWasl = await waslModel.createWasl(saved.name, customerId, "credit", "IQD", 12500, 0, 12500, client);
        const iqdItem = await waslItemModel.createWaslItem(iqdWasl.wasl_id, iqdProduct.product_id, pack.unit_id, "Tobacco", "Pack", 10, 1250, 12500, "wholesale", client);
        await client.query("UPDATE wasls SET created_at = $1 WHERE wasl_id = $2", ["2026-01-02T10:00:00+03:00", iqdWasl.wasl_id]);

        const balance = async (currency) => Number(await customerModel.getBalance(customerId, currency, client));
        report("Debts are kept apart: $80 and 12,500 IQD", (await balance("USD")) === 80 && (await balance("IQD")) === 12500, `(USD ${await balance("USD")}, IQD ${await balance("IQD")})`);
        report("Stock of a tracked unit goes down when it is sold (100 - 10 = 90)",
            Number((await client.query("SELECT stock_quantity FROM product_units WHERE unit_id = $1", [sack.unit_id])).rows[0].stock_quantity) === 90);

        // a payment in one currency only lowers that currency
        await customerPaymentModel.createPayment(customerId, "IQD", 5000, "2026-01-05", "iqd part", client);
        await customerPaymentModel.createPayment(customerId, "USD", 30, "2026-01-06", "usd part", client);
        report("An IQD payment lowers only the IQD debt, a USD payment only the USD debt",
            (await balance("IQD")) === 7500 && (await balance("USD")) === 50, `(USD ${await balance("USD")}, IQD ${await balance("IQD")})`);
        await mustRefuse(client, "Database refuses a payment without a currency", "23502",
            "INSERT INTO customer_payments (customer_id, amount) VALUES ($1, 5)", [customerId]);

        const totals = await customerModel.getCustomerById(customerId, client);
        report("Customer totals per currency (credit / paid / balance)",
            Number(totals.total_credit_usd) === 80 && Number(totals.total_paid_usd) === 30 && Number(totals.balance_usd) === 50 &&
            Number(totals.total_credit_iqd) === 12500 && Number(totals.total_paid_iqd) === 5000 && Number(totals.balance_iqd) === 7500,
            JSON.stringify({ usd: totals.balance_usd, iqd: totals.balance_iqd }));

        // ---- returns in each currency ----
        const doReturn = async (requestId, waslRow, requested) => {
            const currency = waslRow.currency;
            const lines = await waslReturnModel.lockWaslItems(waslRow.wasl_id, client);
            const previous = await waslReturnModel.getReturnTotalsByWaslId(waslRow.wasl_id, client);
            const result = calculateReturn({
                wasl: waslRow, items: lines, requested,
                previous: { goodsMinor: toMinor(Number(previous.goods_amount), currency), netMinor: toMinor(Number(previous.net_amount), currency) },
                balanceMinor: toMinor(await balance(currency), currency),
            });
            const created = await waslReturnModel.createReturn(waslRow.wasl_id, requestId, fromMinor(result.goodsMinor, currency), fromMinor(result.netMinor, currency), fromMinor(result.debtReductionMinor, currency), fromMinor(result.refundMinor, currency), null, client);
            for (const line of result.lines) {
                await waslReturnModel.createReturnItem(created.return_id, line.wasl_item_id, line.quantity, line.unit_price, fromMinor(line.grossMinor, currency), client);
                await waslReturnModel.addReturnedQuantity(line.wasl_item_id, line.quantity, client);
                if (line.item.unit_id !== null) await productUnitModel.increaseStock(line.item.unit_id, line.quantity, client);
            }
            return { created, result };
        };

        const usdRow = (await waslReturnModel.lockWaslItems(usdWasl.wasl_id, client)) && (await client.query("SELECT * FROM wasls WHERE wasl_id = $1", [usdWasl.wasl_id])).rows[0];
        const iqdRow = (await client.query("SELECT * FROM wasls WHERE wasl_id = $1", [iqdWasl.wasl_id])).rows[0];

        // return 3 of the 10 sacks bought at wholesale $8 -> $24 (not $30)
        const first = await doReturn("check-return-0001", { ...usdRow, subtotal: Number(usdRow.subtotal), total: Number(usdRow.total) }, [{ wasl_item_id: usdItem.wasl_item_id, quantity: 3 }]);
        report("Return of 3 sacks bought at wholesale $8: $24 off the dollar debt, nothing refunded",
            first.result.debtReductionMinor === 2400 && first.result.refundMinor === 0 && (await balance("USD")) === 26, `(USD debt ${await balance("USD")})`);
        report("The IQD debt is not touched by a USD return", (await balance("IQD")) === 7500);
        report("Stock goes back up (90 + 3 = 93)", Number((await client.query("SELECT stock_quantity FROM product_units WHERE unit_id = $1", [sack.unit_id])).rows[0].stock_quantity) === 93);

        // return everything of the IQD wasl: 12,500; debt is 7,500 -> 7,500 off the debt, 5,000 refunded
        const second = await doReturn("check-return-0002", { ...iqdRow, subtotal: Number(iqdRow.subtotal), total: Number(iqdRow.total) }, [{ wasl_item_id: iqdItem.wasl_item_id, quantity: 10 }]);
        report("IQD return worth 12,500 with an IQD debt of 7,500: 7,500 off the debt, 5,000 refunded in cash",
            second.result.debtReductionMinor === 7500 && second.result.refundMinor === 5000 && (await balance("IQD")) === 0, `(IQD debt ${await balance("IQD")})`);
        report("The USD debt is still only affected by its own return ($26)", (await balance("USD")) === 26);

        // the database refuses
        await mustRefuse(client, "Database refuses a repeated request id", "23505",
            "INSERT INTO wasl_returns (wasl_id, request_id, goods_amount, net_amount, debt_reduction, refund_amount) VALUES ($1, 'check-return-0001', 1, 1, 1, 0)", [usdWasl.wasl_id]);
        await mustRefuse(client, "Database refuses returning more than was sold", "23514",
            "UPDATE wasl_items SET returned_quantity = returned_quantity + 8 WHERE wasl_item_id = $1", [usdItem.wasl_item_id]);
        await mustRefuse(client, "Database refuses a return whose debt + refund does not add up", "23514",
            "INSERT INTO wasl_returns (wasl_id, request_id, goods_amount, net_amount, debt_reduction, refund_amount) VALUES ($1, 'check-return-0099', 10, 10, 3, 3)", [usdWasl.wasl_id]);
        await mustRefuse(client, "Database refuses a credit wasl with a discount", "23514",
            "INSERT INTO wasls (customer_id, sale_type, currency, subtotal, discount, total) VALUES ($1, 'credit', 'USD', 25, 5, 20)", [customerId]);

        const lines = (await client.query("SELECT * FROM wasl_items WHERE wasl_id = $1", [iqdWasl.wasl_id])).rows.map((r) => ({ ...r, quantity: Number(r.quantity), returned_quantity: Number(r.returned_quantity) }));
        report("Receipt status is 'full' when everything was returned", getReturnStatus(lines) === "full");
        const kept = (await client.query("SELECT price_type, unit_price FROM wasl_items WHERE wasl_item_id = $1", [usdItem.wasl_item_id])).rows[0];
        report("The line keeps the price that was charged (wholesale $8)", kept.price_type === "wholesale" && Number(kept.unit_price) === 8);

        // ---- statements, per currency ----
        const usdRows = await customerStatementModel.getStatementRows(customerId, null, null, "USD", client);
        const iqdRows = await customerStatementModel.getStatementRows(customerId, null, null, "IQD", client);
        const kinds = (rows) => rows.map((r) => r.kind).join(",");
        report("USD statement has only dollar rows: sale, payment, return",
            ["sale", "payment", "return"].every((k) => kinds(usdRows).includes(k)) && !kinds(usdRows).includes("refund"), `(${kinds(usdRows)})`);
        report("IQD statement has only dinar rows: sale, payment, return, refund",
            ["sale", "payment", "return", "refund"].every((k) => kinds(iqdRows).includes(k)), `(${kinds(iqdRows)})`);
        report("Statement rows keep the price type and the charged price",
            usdRows.find((r) => r.kind === "sale").price_type === "wholesale" && Number(usdRows.find((r) => r.kind === "sale").unit_price) === 8);
        const usdTotals = await customerStatementModel.getPeriodTotals(customerId, null, null, "USD", client);
        const iqdTotals = await customerStatementModel.getPeriodTotals(customerId, null, null, "IQD", client);
        report("Statement totals per currency: remaining = credit - paid - returned",
            Number(usdTotals.total_credit) - Number(usdTotals.total_paid) - Number(usdTotals.total_returned) === 26 &&
            Number(iqdTotals.total_credit) - Number(iqdTotals.total_paid) - Number(iqdTotals.total_returned) === 0,
            `(USD ${JSON.stringify(usdTotals)}, IQD ${JSON.stringify(iqdTotals)})`);
        const opening = await customerStatementModel.getOpeningBalance(customerId, "2026-01-03", "IQD", client);
        report("Opening balance of a later period is per currency (IQD: 12,500 sold, nothing paid yet = 12,500)", Number(opening) === 12500, `(${opening})`);

        // ---- the wasl detail and list queries run ----
        const status = await client.query(
            `SELECT (SELECT CASE WHEN COALESCE(SUM(i.returned_quantity), 0) = 0 THEN 'none' WHEN BOOL_AND(i.returned_quantity = i.quantity) THEN 'full' ELSE 'partial' END FROM wasl_items i WHERE i.wasl_id = w.wasl_id) AS s FROM wasls w WHERE w.wasl_id = $1`, [usdWasl.wasl_id]);
        report("SQL return_status of the USD wasl is 'partial' (3 of 10 returned)", status.rows[0].s === "partial");
        const detail = await waslReturnModel.getReturnsByWaslId(iqdWasl.wasl_id, client);
        report("Returns of a wasl come back with the currency of the wasl", detail.length === 1 && detail[0].currency === "IQD");
    } catch (error) {
        report("Credit / return workflow", false, error.message);
    } finally {
        await client.query("ROLLBACK"); // nothing stays in the database
        client.release();
    }

    // 5. The report and list queries (read-only) must run, per currency ---
    for (const currency of ["USD", "IQD"]) {
        for (const [name, run] of [
            ["summary", () => waslModel.getWaslSummary(currency)],
            ["today", () => waslModel.getTodayWasls(currency)],
            ["by date", () => waslModel.getWaslsByDate(currency)],
            ["top products", () => waslItemModel.getTopSellingProducts(currency)],
        ]) {
            try { await run(); report(`Report ${name} (${currency}) runs`, true); }
            catch (error) { report(`Report ${name} (${currency}) runs`, false, error.message); }
        }
    }
    for (const [name, run] of [
        ["Wasl list", () => waslModel.getAllWasls(10)],
        ["Customers with totals", () => customerModel.getAllCustomers()],
        ["Customers summary", () => customerModel.getCustomersSummary()],
        ["Credit sales of a customer", () => customerModel.getCreditSalesByCustomerId(1)],
        ["Returns of a customer", () => waslReturnModel.getReturnsByCustomerId(1)],
        ["Products with prices and stock", () => productModel.getAllProducts()],
    ]) {
        try { await run(); report(`${name} query runs`, true); }
        catch (error) { report(`${name} query runs`, false, error.message); }
    }

    console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
};

runChecks()
    .catch((error) => {
        console.error("Check failed:", error.message);
        failed++;
    })
    .finally(async () => {
        await pool.end();
        process.exit(failed === 0 ? 0 : 1);
    });
