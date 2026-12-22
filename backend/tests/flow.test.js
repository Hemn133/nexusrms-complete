// Whole flows (sales, returns, debts, products) against an in-memory database
// that behaves like the real tables (same CHECK rules). No PostgreSQL needed:
//   node tests/flow.test.js
let failed = 0, passed = 0;
const eq = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    ok ? passed++ : failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got      ${JSON.stringify(actual)}\n      expected ${JSON.stringify(expected)}`}`);
};

// ================= in-memory database =================
let db, snapshot;
const dbError = (code, message) => Object.assign(new Error(message), { code });
const reset = () => {
    db = {
        customers: [{ customer_id: 1, name: "Customer One" }, { customer_id: 2, name: "Customer Two" }],
        products: [
            { product_id: 3, name: "Coal", currency: "USD" },
            { product_id: 4, name: "Hose", currency: "USD" },
            { product_id: 5, name: "Tobacco", currency: "IQD" },
        ],
        units: {
            7: { unit_id: 7, product_id: 3, unit_name: "Box", retail_price: 12.5, wholesale_price: null, wholesale_min_quantity: null, stock_quantity: 10, position: 0 },
            8: { unit_id: 8, product_id: 4, unit_name: "Piece", retail_price: 0.1, wholesale_price: null, wholesale_min_quantity: null, stock_quantity: null, position: 0 },
            9: { unit_id: 9, product_id: 3, unit_name: "Carton", retail_price: 20, wholesale_price: null, wholesale_min_quantity: null, stock_quantity: 5, position: 1 },
            10: { unit_id: 10, product_id: 5, unit_name: "Pack", retail_price: 1500, wholesale_price: 1250, wholesale_min_quantity: 10, stock_quantity: null, position: 0 },
            11: { unit_id: 11, product_id: 3, unit_name: "Sack", retail_price: 10, wholesale_price: 8, wholesale_min_quantity: 10, stock_quantity: null, position: 2 },
        },
        wasls: [], items: [], payments: [], returns: [], returnItems: [],
        n: { wasl: 1, item: 1, pay: 1, ret: 1, retItem: 1, unit: 20, product: 50 },
    };
};
const sumBy = (rows, f) => Math.round(rows.reduce((s, r) => s + f(r), 0) * 100) / 100;
// debt in ONE currency = credit wasls - payments - returns that lowered the debt
const debtOf = (cid, cur = "USD") =>
    sumBy(db.wasls.filter((w) => w.customer_id === cid && w.sale_type === "credit" && w.currency === cur), (w) => w.total)
    - sumBy(db.payments.filter((p) => p.customer_id === cid && p.currency === cur), (p) => p.amount)
    - sumBy(db.returns.filter((r) => { const w = db.wasls.find((x) => x.wasl_id === r.wasl_id); return w.customer_id === cid && w.sale_type === "credit" && w.currency === cur; }), (r) => r.debt_reduction);
const productOf = (id) => ({ ...db.products.find((p) => p.product_id === id), units: Object.values(db.units).filter((u) => u.product_id === id).sort((a, b) => a.position - b.position).map((u) => ({ unit_id: u.unit_id, unit_name: u.unit_name, retail_price: u.retail_price, wholesale_price: u.wholesale_price, wholesale_min_quantity: u.wholesale_min_quantity, stock_quantity: u.stock_quantity })) });
const returnWithItems = (r) => ({ ...r, currency: db.wasls.find((w) => w.wasl_id === r.wasl_id).currency, items: db.returnItems.filter((i) => i.return_id === r.return_id).map((i) => { const wi = db.items.find((x) => x.wasl_item_id === i.wasl_item_id); return { wasl_item_id: i.wasl_item_id, product_name: wi.product_name, unit_name: wi.unit_name, quantity: i.quantity, unit_price: i.unit_price, amount: i.amount }; }) });
const checkUnit = (u) => {
    if ((u.wholesale_price === null) !== (u.wholesale_min_quantity === null)) throw dbError("23514", "wholesale both or neither");
    if (u.wholesale_price !== null && u.wholesale_price > u.retail_price) throw dbError("23514", "wholesale <= retail");
};

const query = async (sql, p = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    const rows = (r) => ({ rows: r });
    if (s === "BEGIN") { snapshot = JSON.stringify(db); return rows([]); }
    if (s === "COMMIT") return rows([]);
    if (s === "ROLLBACK") { db = JSON.parse(snapshot); return rows([]); }
    if (s.includes("FROM customers WHERE customer_id = $1") && /FOR (SHARE|UPDATE)/.test(s)) { const c = db.customers.find((x) => x.customer_id === p[0]); return rows(c ? [c] : []); }
    if (s.includes("FROM product_units u JOIN products p") && s.includes("FOR UPDATE OF u")) {
        const u = db.units[p[0]]; if (!u) return rows([]);
        const pr = db.products.find((x) => x.product_id === u.product_id); return rows([{ ...u, product_name: pr.name, currency: pr.currency }]);
    }
    if (s.startsWith("UPDATE product_units SET stock_quantity = stock_quantity")) {
        const u = db.units[p[0]]; if (u && u.stock_quantity !== null) {
            const next = Math.round((u.stock_quantity + (s.includes("- $2") ? -p[1] : p[1])) * 1000) / 1000;
            if (next < 0) throw dbError("23514", "stock below 0"); u.stock_quantity = next;
        } return rows([]);
    }
    if (s.startsWith("INSERT INTO wasls ")) {
        const [customer_name, customer_id, sale_type, currency, subtotal, discount, total] = p;
        if (!["USD", "IQD"].includes(currency)) throw dbError("23514", "currency");
        if (sale_type === "credit" && (customer_id === null || discount !== 0)) throw dbError("23514", "credit rule");
        const w = { wasl_id: db.n.wasl++, customer_name, customer_id, sale_type, currency, subtotal, discount, total }; db.wasls.push(w); return rows([w]);
    }
    if (s.startsWith("INSERT INTO wasl_items")) {
        const [wasl_id, product_id, unit_id, product_name, unit_name, quantity, unit_price, subtotal, price_type] = p;
        const i = { wasl_item_id: db.n.item++, wasl_id, product_id, unit_id, product_name, unit_name, quantity, unit_price, subtotal, price_type, returned_quantity: 0 }; db.items.push(i); return rows([i]);
    }
    if (s.startsWith("SELECT COALESCE(( SELECT SUM(total) FROM wasls")) return rows([{ balance: debtOf(p[0], p[1]) }]);
    if (s.includes("FROM wasls WHERE wasl_id = $1 FOR UPDATE")) { const w = db.wasls.find((x) => x.wasl_id === p[0]); return rows(w ? [w] : []); }
    if (s.startsWith("SELECT COUNT(*) AS count FROM wasl_returns")) return rows([{ count: db.returns.filter((r) => r.wasl_id === p[0]).length }]);
    if (s.startsWith("SELECT * FROM wasl_items WHERE wasl_id = $1")) return rows(db.items.filter((i) => i.wasl_id === p[0]).sort((a, b) => a.wasl_item_id - b.wasl_item_id));
    if (s.startsWith("DELETE FROM wasls")) {
        const w = db.wasls.find((x) => x.wasl_id === p[0]);
        if (w && db.returns.some((r) => r.wasl_id === w.wasl_id)) throw dbError("23503", "fk");
        db.wasls = db.wasls.filter((x) => x !== w); db.items = db.items.filter((i) => i.wasl_id !== p[0]); return rows(w ? [w] : []);
    }
    if (s.includes("FROM wasl_returns WHERE request_id = $1")) return rows(db.returns.filter((r) => r.request_id === p[0]));
    if (s.includes("COALESCE(SUM(goods_amount), 0) AS goods_amount")) { const rs = db.returns.filter((r) => r.wasl_id === p[0]); return rows([{ goods_amount: rs.reduce((a, r) => a + r.goods_amount, 0), net_amount: rs.reduce((a, r) => a + r.net_amount, 0) }]); }
    if (s.startsWith("INSERT INTO wasl_returns")) {
        const [wasl_id, request_id, goods_amount, net_amount, debt_reduction, refund_amount, note] = p;
        if (db.returns.some((r) => r.request_id === request_id)) throw dbError("23505", "dup");
        if (Math.round(net_amount * 100) !== Math.round((debt_reduction + refund_amount) * 100)) throw dbError("23514", "net = debt + refund");
        const r = { return_id: db.n.ret++, wasl_id, request_id, goods_amount, net_amount, debt_reduction, refund_amount, note, created_at: "2026-10-14T10:00:00Z" }; db.returns.push(r); return rows([r]);
    }
    if (s.startsWith("INSERT INTO wasl_return_items")) { const [return_id, wasl_item_id, quantity, unit_price, amount] = p; const i = { return_item_id: db.n.retItem++, return_id, wasl_item_id, quantity, unit_price, amount }; db.returnItems.push(i); return rows([i]); }
    if (s.startsWith("UPDATE wasl_items SET returned_quantity")) {
        const i = db.items.find((x) => x.wasl_item_id === p[0]); const next = Math.round((i.returned_quantity + p[1]) * 1000) / 1000;
        if (next > i.quantity || next < 0) throw dbError("23514", "returned within quantity"); i.returned_quantity = next; return rows([]);
    }
    if (s.includes("FROM wasl_returns r JOIN wasls w ON w.wasl_id = r.wasl_id LEFT JOIN wasl_return_items ri") && s.includes("WHERE r.return_id = $1")) { const r = db.returns.find((x) => x.return_id === p[0]); return rows(r ? [returnWithItems(r)] : []); }
    if (s.includes("FROM wasl_returns r JOIN wasls w ON w.wasl_id = r.wasl_id LEFT JOIN wasl_return_items ri") && s.includes("WHERE r.wasl_id = $1")) return rows(db.returns.filter((r) => r.wasl_id === p[0]).map(returnWithItems));
    if (s.startsWith("INSERT INTO customer_payments")) { const [customer_id, currency, amount, paid_on, note] = p; if (!["USD", "IQD"].includes(currency)) throw dbError("23514", "currency"); const x = { payment_id: db.n.pay++, customer_id, currency, amount, paid_on, note }; db.payments.push(x); return rows([x]); }
    // products
    if (s.startsWith("INSERT INTO products")) { const pr = { product_id: db.n.product++, name: p[0], currency: p[1] }; db.products.push(pr); return rows([pr]); }
    if (s.startsWith("UPDATE products SET")) { const pr = db.products.find((x) => x.product_id === p[2]); if (pr) { pr.name = p[0]; pr.currency = p[1]; } return rows(pr ? [pr] : []); }
    if (s.startsWith("INSERT INTO product_units")) { const [product_id, unit_name, retail_price, wholesale_price, wholesale_min_quantity, stock_quantity, position] = p; const u = { unit_id: db.n.unit++, product_id, unit_name, retail_price, wholesale_price, wholesale_min_quantity, stock_quantity, position }; checkUnit(u); db.units[u.unit_id] = u; return rows([u]); }
    if (s.startsWith("UPDATE product_units SET unit_name = $3")) { const [unit_id, product_id, unit_name, retail_price, wholesale_price, wholesale_min_quantity, stock_quantity, position] = p; const u = db.units[unit_id]; if (!u || u.product_id !== product_id) return rows([]); const next = { ...u, unit_name, retail_price, wholesale_price, wholesale_min_quantity, stock_quantity, position }; checkUnit(next); Object.assign(u, next); return rows([u]); }
    if (s.startsWith("SELECT unit_id FROM product_units WHERE product_id = $1")) return rows(Object.values(db.units).filter((u) => u.product_id === p[0]).map((u) => ({ unit_id: u.unit_id })));
    if (s.startsWith("DELETE FROM product_units WHERE unit_id = ANY")) { p[0].forEach((id) => delete db.units[id]); return rows([]); }
    if (s.includes("FROM products p LEFT JOIN product_units u") && s.includes("WHERE p.product_id = $1")) return rows(db.products.some((x) => x.product_id === p[0]) ? [productOf(p[0])] : []);
    throw new Error("fake db: unknown query: " + s.slice(0, 140));
};
const client = { query, release() {} };
require.cache[require.resolve("../config/db.js")] = { id: "x", filename: "x", loaded: true, exports: { connect: async () => client, query } };

const wasls = require("../controllers/waslController.js");
const returns = require("../controllers/waslReturnController.js");
const payments = require("../controllers/customerPaymentController.js");
const customers = require("../controllers/customerController.js");
const products = require("../controllers/productController.js");
const statementModel = require("../models/customerStatementModel.js");
const customerModel = require("../models/customerModel.js");
const waslModel = require("../models/waslModel.js");
const waslItemModel = require("../models/waslItemModel.js");

const call = async (fn, { body = {}, params = {}, query: q = {} } = {}) => {
    let out = {}; const res = { status(c) { out.status = c; return this; }, json(j) { out.body = j; if (!out.status) out.status = 200; return this; } };
    const orig = console.error; console.error = () => {}; try { await fn({ body, params, query: q }, res); } finally { console.error = orig; } return out;
};
let rid = 0; const nextId = () => `req-${++rid}-00000000`;
const sell = (body) => call(wasls.createWasl, { body: { currency: "USD", ...body } });
const sellIqd = (body) => call(wasls.createWasl, { body: { currency: "IQD", ...body } });
const giveBack = (waslId, items, extra = {}) => call(returns.createReturn, { params: { id: String(waslId) }, body: { request_id: nextId(), items, ...extra } });
const pay = (cid, currency, amount, extra = {}) => call(payments.createPayment, { params: { id: String(cid) }, body: { currency, amount, ...extra } });
const line = (waslId, unitId) => db.items.find((i) => i.wasl_id === waslId && i.unit_id === unitId);

(async () => {
    // ============ currency of a wasl ============
    reset();
    let r = await call(wasls.createWasl, { body: { items: [{ unit_id: 7, quantity: 1 }] } });
    eq("a wasl must say its currency", [r.status, r.body.code], [400, "INVALID_CURRENCY"]);
    r = await call(wasls.createWasl, { body: { currency: "EUR", items: [{ unit_id: 7, quantity: 1 }] } });
    eq("only USD and IQD exist", [r.status, r.body.code], [400, "INVALID_CURRENCY"]);
    r = await sell({ items: [{ unit_id: 7, quantity: 1 }, { unit_id: 10, quantity: 1 }] });
    eq("a USD product and an IQD product can NOT be in one wasl", [r.status, r.body.code, db.wasls.length], [400, "CURRENCY_MISMATCH", 0]);
    r = await sellIqd({ items: [{ unit_id: 7, quantity: 1 }] });
    eq("a USD product can not be sold in an IQD wasl", [r.status, r.body.code, db.wasls.length], [400, "CURRENCY_MISMATCH", 0]);
    r = await sellIqd({ items: [{ unit_id: 10, quantity: 3 }] });
    eq("IQD wasl: 3 x 1,500 = 4,500 IQD, stored as IQD", [r.status, r.body.wasl.currency, r.body.wasl.total, r.body.items[0].unit_price], [201, "IQD", 4500, 1500]);
    r = await sell({ items: [{ unit_id: 7, quantity: 2 }] });
    eq("USD wasl keeps cents: 2 x 12.5 = 25", [r.body.wasl.currency, r.body.wasl.total], ["USD", 25]);

    // ---- precision of each currency ----
    r = await sellIqd({ items: [{ name: "m", price: 1000.5, quantity: 1 }] });
    eq("IQD manual price must be a whole number", r.status, 400);
    r = await sell({ items: [{ name: "m", price: 0.005, quantity: 1 }] });
    eq("USD manual price has at most 2 decimals", r.status, 400);
    r = await sellIqd({ discount: 100.5, items: [{ name: "m", price: 5000, quantity: 1 }] });
    eq("IQD discount must be a whole number", r.status, 400);
    r = await sellIqd({ discount: 500, items: [{ name: "m", price: 5000, quantity: 1 }] });
    eq("IQD discount 500 off 5,000 = 4,500", [r.status, r.body.wasl.discount, r.body.wasl.total], [201, 500, 4500]);
    r = await sellIqd({ items: [{ name: "m", price: 1000, quantity: 0.3333 }] });
    eq("IQD line is rounded to whole dinar (1,000 x 0.333 = 333)", [r.status, r.body.wasl.total], [201, 333]);
    r = await sell({ items: [{ unit_id: 8, quantity: 3 }] });
    eq("USD: 3 x 0.10 = 0.30 exactly", r.body.wasl.total, 0.3);

    // ============ wholesale / retail pricing engine (retail 10, wholesale 8, from 10) ============
    reset();
    const sack = async (q) => { const x = await sell({ items: [{ unit_id: 11, quantity: q }] }); return `${x.body.items[0].unit_price}|${x.body.items[0].price_type}|${x.body.wasl.total}`; };
    eq("1 sack -> $10 retail", await sack(1), "10|retail|10");
    eq("9 sacks -> $10 each, retail, total 90", await sack(9), "10|retail|90");
    eq("10 sacks -> $8 each, wholesale, total 80", await sack(10), "8|wholesale|80");
    eq("12 sacks -> $8 each, total 96", await sack(12), "8|wholesale|96");
    eq("back to 9 -> retail again", await sack(9), "10|retail|90");
    eq("9.999 -> retail, 10.001 -> wholesale", [await sack(9.999), await sack(10.001)], ["10|retail|99.99", "8|wholesale|80.01"]);
    r = await sell({ items: [{ unit_id: 11, quantity: 6 }, { unit_id: 11, quantity: 6 }] });
    eq("the same unit sent in two lines is ONE line: 12 sacks, wholesale", [r.body.items.length, r.body.items[0].quantity, r.body.items[0].unit_price, r.body.items[0].price_type, r.body.wasl.total], [1, 12, 8, "wholesale", 96]);
    r = await sell({ items: [{ unit_id: 11, quantity: 5 }, { name: "manual", price: 3, quantity: 20 }] });
    eq("manual items are 'manual' and never get wholesale", [r.body.items[1].price_type, r.body.items[1].unit_price, r.body.items[0].price_type], ["manual", 3, "retail"]);
    r = await sell({ items: [{ unit_id: 7, quantity: 50 }] });
    eq("a unit without wholesale price stays retail at any quantity (and stock decides)", [r.status, r.body.code], [409, "NOT_ENOUGH_STOCK"]);
    r = await sell({ items: [{ unit_id: 9, quantity: 5 }] });
    eq("a unit without a wholesale price is always 'retail'", [r.body.items[0].price_type, r.body.items[0].unit_price], ["retail", 20]);
    r = await sellIqd({ items: [{ unit_id: 10, quantity: 9 }] });
    const iqdRetail = r.body.wasl.total;
    r = await sellIqd({ items: [{ unit_id: 10, quantity: 10 }] });
    eq("IQD product: 9 x 1,500 = 13,500 retail; 10 x 1,250 = 12,500 wholesale", [iqdRetail, r.body.wasl.total, r.body.items[0].price_type], [13500, 12500, "wholesale"]);

    // the price that was charged never changes, even if the product changes later
    reset();
    r = await sell({ items: [{ unit_id: 11, quantity: 10 }] });
    const wid = r.body.wasl.wasl_id;
    db.units[11].retail_price = 99; db.units[11].wholesale_price = 50;
    eq("later price change does not touch the old wasl line", [line(wid, 11).unit_price, line(wid, 11).subtotal, line(wid, 11).price_type], [8, 80, "wholesale"]);
    r = await giveBack(wid, [{ wasl_item_id: line(wid, 11).wasl_item_id, quantity: 3 }]);
    eq("return after the price changed refunds the CHARGED wholesale price (3 x 8 = 24)", [r.status, r.body.return.refund_amount, r.body.return.currency], [201, 24, "USD"]);
    r = await giveBack(wid, [{ wasl_item_id: line(wid, 11).wasl_item_id, quantity: 7 }]);
    eq("the rest refunds 56, together exactly the 80 paid", [r.body.return.refund_amount, r.body.return_status], [56, "full"]);

    // ============ stock ============
    reset();
    r = await sell({ items: [{ unit_id: 7, quantity: 3 }, { unit_id: 8, quantity: 10 }] });
    eq("tracked stock goes 10 -> 7, untracked stays null", [db.units[7].stock_quantity, db.units[8].stock_quantity], [7, null]);
    r = await sell({ items: [{ unit_id: 7, quantity: 8 }] });
    eq("selling more than the stock is refused and nothing changes", [r.status, r.body.code, db.units[7].stock_quantity, db.wasls.length], [409, "NOT_ENOUGH_STOCK", 7, 1]);
    r = await sell({ items: [{ unit_id: 7, quantity: 4 }, { unit_id: 7, quantity: 4 }] });
    eq("same unit twice cannot oversell either", [r.status, db.units[7].stock_quantity, db.wasls.length], [409, 7, 1]);

    // ============ returns: cash, partial, duplicates ============
    reset(); await sell({ items: [{ unit_id: 7, quantity: 3 }, { unit_id: 8, quantity: 10 }] });
    const l7 = line(1, 7), l8 = line(1, 8);
    r = await giveBack(1, [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }]);
    eq("return 1 unit: cash refund 12.5, stock +1, line shows 1 returned, receipt partial", [r.status, r.body.return.refund_amount, db.units[7].stock_quantity, line(1, 7).returned_quantity, r.body.return_status], [201, 12.5, 8, 1, "partial"]);
    eq("original sale was not edited", [db.wasls[0].total, line(1, 7).quantity, line(1, 7).subtotal], [38.5, 3, 37.5]);
    const sameId = "double-click-00000000";
    const a = await call(returns.createReturn, { params: { id: "1" }, body: { request_id: sameId, items: [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }] } });
    const b = await call(returns.createReturn, { params: { id: "1" }, body: { request_id: sameId, items: [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }] } });
    eq("double click: second is a duplicate, applied once (stock 9, returned 2, 2 return rows)", [a.status, b.status, b.body.duplicate, db.units[7].stock_quantity, line(1, 7).returned_quantity, db.returns.length], [201, 200, true, 9, 2, 2]);
    r = await giveBack(1, [{ wasl_item_id: l7.wasl_item_id, quantity: 2 }]);
    eq("only 1 left: asking 2 is refused, nothing changes", [r.status, r.body.code, db.units[7].stock_quantity, db.returns.length], [409, "EXCEEDS_ELIGIBLE", 9, 2]);
    r = await giveBack(1, [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }, { wasl_item_id: l8.wasl_item_id, quantity: 11 }]);
    eq("one bad line fails the whole return (all or nothing)", [r.status, db.units[7].stock_quantity, db.returns.length], [409, 9, 2]);
    r = await giveBack(1, [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }, { wasl_item_id: l8.wasl_item_id, quantity: 10 }]);
    eq("everything left returned: receipt is FULL, stock back to 10, refunds = 38.5", [r.body.return_status, db.units[7].stock_quantity, Math.round(db.returns.reduce((s, x) => s + x.refund_amount, 0) * 100) / 100], ["full", 10, 38.5]);
    r = await giveBack(1, [{ wasl_item_id: l7.wasl_item_id, quantity: 1 }]);
    eq("returning again after a full return is refused", [r.status, r.body.code], [409, "EXCEEDS_ELIGIBLE"]);

    // ============ discounted cash wasl ============
    reset();
    r = await sell({ discount: 10, items: [{ unit_id: 9, quantity: 2 }, { name: "manual", price: 60, quantity: 1 }] });
    const w2 = r.body.wasl.wasl_id; const man = db.items.find((i) => i.wasl_id === w2 && i.unit_id === null);
    r = await giveBack(w2, [{ wasl_item_id: man.wasl_item_id, quantity: 1 }]);
    eq("discounted wasl: goods worth 60 refund 54", [r.body.return.goods_amount, r.body.return.refund_amount], [60, 54]);
    r = await giveBack(w2, [{ wasl_item_id: line(w2, 9).wasl_item_id, quantity: 2 }]);
    eq("rest refunds 36: total 90 = what was paid", [r.body.return.refund_amount, db.returns.reduce((s, x) => s + x.refund_amount, 0)], [36, 90]);

    // ============ CREDIT (USD) ============
    reset();
    r = await sell({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 7, quantity: 4 }, { unit_id: 9, quantity: 1 }] });   // 70
    const cw = r.body.wasl.wasl_id;
    eq("credit sale: USD debt 70, stock 10->6, 5->4", [debtOf(1), db.units[7].stock_quantity, db.units[9].stock_quantity], [70, 6, 4]);
    await pay(1, "USD", 30);
    r = await giveBack(cw, [{ wasl_item_id: line(cw, 9).wasl_item_id, quantity: 1 }]);
    eq("return worth 20 on a 40 debt: debt reduction 20, no cash refund, debt 20", [r.body.return.debt_reduction, r.body.return.refund_amount, r.body.balance_after, debtOf(1)], [20, 0, 20, 20]);
    r = await giveBack(cw, [{ wasl_item_id: line(cw, 7).wasl_item_id, quantity: 4 }]);
    eq("return worth 50 with debt 20: debt 20, cash refund 30, debt 0 (never negative)", [r.body.return.debt_reduction, r.body.return.refund_amount, debtOf(1)], [20, 30, 0]);
    r = await pay(1, "USD", 1);
    eq("no debt: cannot pay (no phantom credit)", [r.status, r.body.code], [400, "NO_DEBT"]);

    // ============ two currencies: debts are kept apart ============
    reset();
    await sell({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 9, quantity: 1 }] });                     // $20
    await sellIqd({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 10, quantity: 10 }] });                // 12,500 IQD
    eq("customer owes $20 AND 12,500 IQD at the same time", [debtOf(1, "USD"), debtOf(1, "IQD")], [20, 12500]);
    r = await pay(1, "IQD", 5000);
    eq("an IQD payment lowers ONLY the IQD debt", [r.status, r.body.balance_after, debtOf(1, "IQD"), debtOf(1, "USD")], [201, 7500, 7500, 20]);
    eq("the payment is stored in IQD", db.payments[0].currency, "IQD");
    r = await pay(1, "USD", 21);
    eq("a USD payment above the USD debt is refused (even though the IQD debt is big)", [r.status, r.body.code, debtOf(1, "USD")], [400, "EXCEEDS_DEBT", 20]);
    r = await pay(1, "IQD", 7501);
    eq("an IQD payment above the IQD debt is refused", [r.status, r.body.code], [400, "EXCEEDS_DEBT"]);
    r = await pay(1, "IQD", 100.5);
    eq("IQD payment must be a whole number", [r.status, r.body.code], [400, "INVALID_AMOUNT"]);
    r = await pay(1, "USD", 5.555);
    eq("USD payment has at most 2 decimals", [r.status, r.body.code], [400, "INVALID_AMOUNT"]);
    r = await pay(1, "EUR", 5);
    eq("unknown currency is refused", [r.status, r.body.code], [400, "INVALID_CURRENCY"]);
    r = await call(payments.createPayment, { params: { id: "1" }, body: { amount: 5 } });
    eq("a payment must say its currency", [r.status, r.body.code], [400, "INVALID_CURRENCY"]);
    r = await pay(2, "IQD", 100);
    eq("a customer without IQD debt cannot pay IQD", [r.status, r.body.code], [400, "NO_DEBT"]);
    r = await pay(1, "IQD", 7500);
    eq("paying the exact remaining IQD debt works, USD debt untouched", [r.body.balance_after, debtOf(1, "IQD"), debtOf(1, "USD")], [0, 0, 20]);

    // IQD credit return only touches IQD
    reset();
    await sell({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 9, quantity: 1 }] });                     // $20
    r = await sellIqd({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 10, quantity: 10 }] });            // 12,500
    const iw = r.body.wasl.wasl_id;
    r = await giveBack(iw, [{ wasl_item_id: line(iw, 10).wasl_item_id, quantity: 4 }]);                            // 4 x 1,250
    eq("IQD credit return: 5,000 IQD off the IQD debt, USD debt untouched", [r.body.return.currency, r.body.return.debt_reduction, r.body.return.refund_amount, r.body.balance_after, debtOf(1, "IQD"), debtOf(1, "USD")], ["IQD", 5000, 0, 7500, 7500, 20]);

    // ============ deleting wasls ============
    r = await call(wasls.deleteWasl, { params: { id: String(iw) } });
    eq("a wasl that has returns cannot be deleted", [r.status, r.body.code], [409, "HAS_RETURNS"]);
    reset();
    await sell({ items: [{ unit_id: 9, quantity: 2 }] });
    r = await call(wasls.deleteWasl, { params: { id: "1" } });
    eq("deleting a wasl without returns gives its stock back", [r.status, db.units[9].stock_quantity], [200, 5]);
    reset();
    await sellIqd({ sale_type: "credit", customer_id: 1, items: [{ unit_id: 10, quantity: 2 }] });              // 3,000 IQD
    await pay(1, "IQD", 3000);
    r = await call(wasls.deleteWasl, { params: { id: "1" } });
    eq("an IQD credit wasl cannot be deleted when the customer paid it (IQD balance check)", [r.status, r.body.code], [409, "BALANCE_TOO_LOW"]);

    // ============ products: currency, retail, wholesale, stock ============
    reset();
    const unit = (o) => ({ unit_name: "Box", retail_price: 10, ...o });
    const make = (o) => call(products.createProduct, { body: { name: "X", currency: "USD", units: [unit({})], ...o } });
    eq("product must say its currency", (await make({ currency: undefined })).status, 400);
    eq("currency must be USD or IQD", (await make({ currency: "EUR" })).status, 400);
    eq("a valid USD product with wholesale 8 from 10", (await make({ units: [unit({ wholesale_price: 8, wholesale_min_quantity: 10 })] })).status, 201);
    eq("the wholesale price and quantity are saved", [db.units[Object.keys(db.units).pop()].wholesale_price, db.units[Object.keys(db.units).pop()].wholesale_min_quantity], [8, 10]);
    eq("wholesale price without quantity is refused", (await make({ units: [unit({ wholesale_price: 8 })] })).status, 400);
    eq("wholesale quantity without price is refused", (await make({ units: [unit({ wholesale_min_quantity: 10 })] })).status, 400);
    eq("wholesale higher than retail is refused", (await make({ units: [unit({ wholesale_price: 11, wholesale_min_quantity: 10 })] })).status, 400);
    eq("wholesale equal to retail is allowed", (await make({ units: [unit({ wholesale_price: 10, wholesale_min_quantity: 10 })] })).status, 201);
    eq("wholesale quantity 0 is refused", (await make({ units: [unit({ wholesale_price: 8, wholesale_min_quantity: 0 })] })).status, 400);
    eq("wholesale quantity with 4 decimals is refused", (await make({ units: [unit({ wholesale_price: 8, wholesale_min_quantity: 1.0001 })] })).status, 400);
    eq("USD retail price with 3 decimals is refused", (await make({ units: [unit({ retail_price: 1.999 })] })).status, 400);
    eq("IQD product: retail 1,500 is fine", (await make({ currency: "IQD", units: [unit({ retail_price: 1500 })] })).status, 201);
    eq("IQD product: retail 1,500.5 is refused (whole dinar only)", (await make({ currency: "IQD", units: [unit({ retail_price: 1500.5 })] })).status, 400);
    eq("IQD product: wholesale 1,250.5 is refused", (await make({ currency: "IQD", units: [unit({ retail_price: 1500, wholesale_price: 1250.5, wholesale_min_quantity: 5 })] })).status, 400);
    eq("a dollar price sent in the old field is not accepted any more", (await make({ units: [{ unit_name: "a", price_usd: 5 }] })).status, 400);
    eq("Arabic digits are understood in prices", (await make({ units: [unit({ retail_price: "\u0661\u0662\u066B\u0665" })] })).status, 201);

    // editing keeps units + stock, can change currency and wholesale
    reset();
    r = await call(products.updateProduct, { params: { id: "3" }, body: { name: "Coal 2", currency: "USD", units: [
        { unit_id: 7, unit_name: "Big box", retail_price: 13, wholesale_price: 11, wholesale_min_quantity: 5, stock_quantity: "\u0661\u0662" },
        { unit_name: "Sack", retail_price: 40 },
    ] } });
    eq("product update: unit kept its id, edited in place, stock 12, wholesale 11 from 5", [r.status, db.units[7].unit_name, db.units[7].retail_price, db.units[7].wholesale_price, db.units[7].wholesale_min_quantity, db.units[7].stock_quantity], [200, "Big box", 13, 11, 5, 12]);
    eq("removed units are deleted, a new unit got a new id and no stock", [db.units[9], db.units[11], Object.values(db.units).find((u) => u.unit_name === "Sack").stock_quantity], [undefined, undefined, null]);
    r = await call(products.updateProduct, { params: { id: "3" }, body: { name: "x", currency: "IQD", units: [{ unit_id: 7, unit_name: "a", retail_price: 15000 }] } });
    eq("the currency of a product can be changed (new wasls only)", [r.status, db.products.find((p) => p.product_id === 3).currency], [200, "IQD"]);
    reset(); await sell({ items: [{ unit_id: 7, quantity: 2 }] });
    await call(products.updateProduct, { params: { id: "3" }, body: { name: "Coal", currency: "IQD", units: [{ unit_id: 7, unit_name: "Box", retail_price: 20000, stock_quantity: 8 }] } });
    eq("an old USD wasl stays USD after its product became IQD", [db.wasls[0].currency, db.wasls[0].total, db.items[0].unit_price], ["USD", 25, 12.5]);
    r = await sell({ items: [{ unit_id: 7, quantity: 1 }] });
    eq("…and the product can no longer be sold in a USD wasl", [r.status, r.body.code], [400, "CURRENCY_MISMATCH"]);

    // ============ reports and statements need a currency ============
    const captured = {};
    waslModel.getWaslSummary = async (c) => { captured.summary = c; return { total_wasls: 1 }; };
    waslModel.getTodayWasls = async (c) => { captured.today = c; return { total_wasls: 1 }; };
    waslModel.getWaslsByDate = async (c) => { captured.byDate = c; return []; };
    waslItemModel.getTopSellingProducts = async (c) => { captured.top = c; return []; };
    for (const [name, fn] of [["summary", wasls.getWaslSummary], ["today", wasls.getTodayWasls], ["by-date", wasls.getWaslsByDate], ["top-products", wasls.getTopSellingProducts]]) {
        eq(`report ${name}: no currency -> 400`, (await call(fn)).status, 400);
        eq(`report ${name}: EUR -> 400`, (await call(fn, { query: { currency: "EUR" } })).status, 400);
        eq(`report ${name}: IQD -> 200`, (await call(fn, { query: { currency: "IQD" } })).status, 200);
    }
    eq("reports pass the chosen currency to the database", [captured.summary, captured.today, captured.byDate, captured.top], ["IQD", "IQD", "IQD", "IQD"]);
    r = await call(wasls.getWaslSummary, { query: { currency: "USD" } });
    eq("a report says which currency it is in", r.body.currency, "USD");

    statementModel.getOpeningBalance = async () => 0;
    statementModel.getPeriodTotals = async () => ({ total_credit: 70, total_paid: 30, total_returned: 40 });
    statementModel.getStatementRows = async (cid, from, to, currency) => { captured.rowsCurrency = currency; return [{ kind: "sale" }, { kind: "return" }, { kind: "refund" }]; };
    customerModel.getCustomerById = async (id) => (id === 1 ? { customer_id: 1, name: "N", phone: null, address: null, balance_usd: 0, balance_iqd: 12500 } : undefined);
    r = await call(customers.getCustomerStatement, { params: { id: "1" } });
    eq("statement without a currency -> 400 CURRENCY_REQUIRED", [r.status, r.body.code], [400, "CURRENCY_REQUIRED"]);
    r = await call(customers.getCustomerStatement, { params: { id: "1" }, query: { currency: "USD" } });
    eq("statement USD: owed 70, paid 30, returned 40, remaining 0, current balance of THAT currency", [r.status, r.body.currency, r.body.total_owed, r.body.total_paid, r.body.total_returned, r.body.remaining, r.body.current_balance], [200, "USD", 70, 30, 40, 0, 0]);
    r = await call(customers.getCustomerStatement, { params: { id: "1" }, query: { currency: "IQD" } });
    eq("statement IQD asks for IQD rows and shows the IQD balance", [captured.rowsCurrency, r.body.current_balance], ["IQD", 12500]);
    statementModel.getOpeningBalance = async () => 15000; statementModel.getPeriodTotals = async () => ({ total_credit: 20000, total_paid: 5000, total_returned: 10000 });
    r = await call(customers.getCustomerStatement, { params: { id: "1" }, query: { currency: "IQD", from: "2026-10-01", to: "2026-10-31" } });
    eq("IQD period statement: 15,000 + 20,000 - 5,000 - 10,000 = 20,000 remaining (whole dinar)", [r.body.total_owed, r.body.remaining], [35000, 20000]);
    statementModel.getOpeningBalance = async () => 15.1; statementModel.getPeriodTotals = async () => ({ total_credit: 20.2, total_paid: 5.05, total_returned: 10.1 });
    r = await call(customers.getCustomerStatement, { params: { id: "1" }, query: { currency: "USD", from: "2026-10-01", to: "2026-10-31" } });
    eq("USD period statement: 15.1 + 20.2 - 5.05 - 10.1 = 20.15 (cents, no float noise)", [r.body.total_owed, r.body.remaining], [35.3, 20.15]);
    r = await call(customers.getCustomerStatement, { params: { id: "1" }, query: { currency: "USD", from: "2026-02-31", to: "2026-03-01" } });
    eq("impossible date is refused", r.status, 400);

    console.log(failed === 0 ? `\nALL PASSED (${passed})` : `\n${failed} FAILED, ${passed} passed`);
    process.exit(failed ? 1 : 0);
})();
