// Money rules, currencies and the wholesale pricing engine.
// No database needed:  node tests/returns.test.js
const { calculateReturn, getReturnStatus, ReturnError } = require("../utils/returns.js");
const pricing = require("../utils/pricing.js");
const cur = require("../utils/currency.js");

let failed = 0;
const eq = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      got      ${JSON.stringify(actual)}\n      expected ${JSON.stringify(expected)}`}`);
};
const throwsCode = (name, fn, status, code) => {
    try { fn(); eq(name, "no error", `${status} ${code}`); }
    catch (e) { eq(name, e instanceof ReturnError ? `${e.status} ${e.code}` : "other: " + e.message, `${status} ${code}`); }
};
const item = (id, q, price, returned = 0) => ({ wasl_item_id: id, product_name: "P" + id, quantity: q, returned_quantity: returned, unit_price: price, subtotal: Math.round(price * q * 100) / 100 });
const none = { goodsMinor: 0, netMinor: 0 };
const calc = (o) => { const r = calculateReturn({ previous: none, balanceMinor: 0, ...o }); return { goods: r.goodsMinor, net: r.netMinor, debt: r.debtReductionMinor, refund: r.refundMinor }; };
const USD = (o) => ({ currency: "USD", ...o });

// ===== the receipt from the request: A x2, B x3, C x1 =====
const A = item(1, 2, 5), B = item(2, 3, 4), C = item(3, 1, 10);          // 10 + 12 + 10 = 32
const cashWasl = USD({ sale_type: "cash", subtotal: 32, total: 32 });
eq("status before any return", getReturnStatus([A, B, C]), "none");
eq("return 1 unit of B -> goods 4, cash refund 4", calc({ wasl: cashWasl, items: [A, B, C], requested: [{ wasl_item_id: 2, quantity: 1 }] }), { goods: 400, net: 400, debt: 0, refund: 400 });
eq("status after returning 1 of B = partial", getReturnStatus([A, { ...B, returned_quantity: 1 }, C]), "partial");
eq("returning ALL of B is still only partial", getReturnStatus([A, { ...B, returned_quantity: 3 }, C]), "partial");
eq("everything returned = full", getReturnStatus([{ ...A, returned_quantity: 2 }, { ...B, returned_quantity: 3 }, { ...C, returned_quantity: 1 }]), "full");
eq("whole receipt in one go: 32", calc({ wasl: cashWasl, items: [A, B, C], requested: [{ wasl_item_id: 1, quantity: 2 }, { wasl_item_id: 2, quantity: 3 }, { wasl_item_id: 3, quantity: 1 }] }), { goods: 3200, net: 3200, debt: 0, refund: 3200 });

// ===== eligibility / duplicate protection =====
throwsCode("more than bought", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: 3 }] }), 409, "EXCEEDS_ELIGIBLE");
throwsCode("more than bought minus already returned", () => calc({ wasl: cashWasl, items: [item(1, 3, 5, 2)], requested: [{ wasl_item_id: 1, quantity: 2 }] }), 409, "EXCEEDS_ELIGIBLE");
throwsCode("nothing left to return (all returned already)", () => calc({ wasl: cashWasl, items: [item(1, 2, 5, 2)], requested: [{ wasl_item_id: 1, quantity: 1 }] }), 409, "EXCEEDS_ELIGIBLE");
eq("exactly what is left is allowed", calc({ wasl: cashWasl, items: [item(1, 3, 5, 2)], requested: [{ wasl_item_id: 1, quantity: 1 }] }).goods, 500);
throwsCode("quantity 0", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: 0 }] }), 400, "INVALID");
throwsCode("negative quantity", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: -1 }] }), 400, "INVALID");
throwsCode("text quantity", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: "abc" }] }), 400, "INVALID");
throwsCode("4 decimals", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: 0.0001 }] }), 400, "INVALID");
throwsCode("nothing selected", () => calc({ wasl: cashWasl, items: [A], requested: [] }), 400, "NOTHING_SELECTED");
throwsCode("same line twice", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: 1 }, { wasl_item_id: 1, quantity: 1 }] }), 400, "INVALID");
throwsCode("line from another wasl", () => calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 99, quantity: 1 }] }), 404, "NOT_ON_WASL");
eq("Arabic-digit quantity is understood", calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: "\u0661" }] }).goods, 500);

// ===== a cash sale WITH a discount: refund only what was paid =====
const d1 = item(1, 2, 30), d2 = item(2, 1, 40);                        // subtotal 100
const discWasl = USD({ sale_type: "cash", subtotal: 100, total: 90 });  // 10 discount
const first = calculateReturn({ wasl: discWasl, items: [d1, d2], requested: [{ wasl_item_id: 2, quantity: 1 }], previous: none, balanceMinor: 0 });
eq("discount shared: returning goods worth 40 refunds 36", [first.goodsMinor, first.netMinor, first.refundMinor], [4000, 3600, 3600]);
const second = calculateReturn({ wasl: discWasl, items: [d1, { ...d2, returned_quantity: 1 }], requested: [{ wasl_item_id: 1, quantity: 2 }], previous: { goodsMinor: 4000, netMinor: 3600 }, balanceMinor: 0 });
eq("the rest (60) refunds 54, so all returns add up to exactly the 90 paid", [second.goodsMinor, second.netMinor, 3600 + second.netMinor], [6000, 5400, 9000]);

// ===== rounding never drifts =====
const odd = item(1, 3, 3.33);                                          // 9.99
const oddWasl = USD({ sale_type: "cash", subtotal: 9.99, total: 9.0 });  // discount 0.99
let goods = 0, net = 0, state = [odd];
for (let i = 0; i < 3; i++) {
    const r = calculateReturn({ wasl: oddWasl, items: state, requested: [{ wasl_item_id: 1, quantity: 1 }], previous: { goodsMinor: goods, netMinor: net }, balanceMinor: 0 });
    goods += r.goodsMinor; net += r.netMinor; state = [{ ...odd, returned_quantity: i + 1 }];
}
eq("3 partial returns of 3.33: goods = 999, refunds = exactly the 900 paid", [goods, net], [999, 900]);
const dec = item(1, 2.5, 0.1);                                         // subtotal 0.25
let g = 0, st = [dec];
for (const [i, q] of [[0, 1.25], [1, 1.25]]) {
    const r = calculateReturn({ wasl: USD({ sale_type: "cash", subtotal: 0.25, total: 0.25 }), items: st, requested: [{ wasl_item_id: 1, quantity: q }], previous: { goodsMinor: g, netMinor: g }, balanceMinor: 0 });
    g += r.goodsMinor; st = [{ ...dec, returned_quantity: 1.25 * (i + 1) }];
}
eq("decimal quantities 2 x 1.25 of a 2.5 line add up to exactly 25 cents", g, 25);

// ===== credit sale =====
const credWasl = USD({ sale_type: "credit", subtotal: 50, total: 50 });
const c1 = item(1, 2, 25);
eq("debt 100, return worth 20 -> debt reduction 20, nothing refunded (new debt 80)", calc({ wasl: USD({ sale_type: "credit", subtotal: 20, total: 20 }), items: [item(1, 1, 20)], requested: [{ wasl_item_id: 1, quantity: 1 }], balanceMinor: 10000 }), { goods: 2000, net: 2000, debt: 2000, refund: 0 });
eq("debt only 10, return worth 25 -> debt 10, cash refund 15 (no negative balance)", calc({ wasl: credWasl, items: [c1], requested: [{ wasl_item_id: 1, quantity: 1 }], balanceMinor: 1000 }), { goods: 2500, net: 2500, debt: 1000, refund: 1500 });
eq("customer already paid everything (debt 0) -> all refunded in cash", calc({ wasl: credWasl, items: [c1], requested: [{ wasl_item_id: 1, quantity: 2 }], balanceMinor: 0 }), { goods: 5000, net: 5000, debt: 0, refund: 5000 });
eq("a cash wasl never touches debt even if a balance is passed", calc({ wasl: cashWasl, items: [A], requested: [{ wasl_item_id: 1, quantity: 1 }], balanceMinor: 99999 }).debt, 0);
eq("invariant: net = debt + refund (many cases)", [0, 1, 999, 2500, 5000, 100000].every((bal) => { const r = calc({ wasl: credWasl, items: [c1], requested: [{ wasl_item_id: 1, quantity: 2 }], balanceMinor: bal }); return r.net === r.debt + r.refund && r.debt <= bal && r.debt >= 0 && r.refund >= 0; }), true);
eq("negative balance input is treated as 0", calc({ wasl: credWasl, items: [c1], requested: [{ wasl_item_id: 1, quantity: 1 }], balanceMinor: -500 }).debt, 0);
eq("free item (subtotal 0) refunds 0", calc({ wasl: USD({ sale_type: "cash", subtotal: 0, total: 0 }), items: [item(1, 1, 0)], requested: [{ wasl_item_id: 1, quantity: 1 }] }).net, 0);

// ===== IQD: whole dinar, never decimals, never mixed with dollars =====
const iqdItem = (id, q, price, returned = 0) => ({ wasl_item_id: id, product_name: "P" + id, quantity: q, returned_quantity: returned, unit_price: price, subtotal: price * q });
const iqdWasl = { currency: "IQD", sale_type: "cash", subtotal: 4500, total: 4000 };       // 3 x 1500, discount 500
const iqd1 = calculateReturn({ wasl: iqdWasl, items: [iqdItem(1, 3, 1500)], requested: [{ wasl_item_id: 1, quantity: 1 }], previous: none, balanceMinor: 0 });
eq("IQD: 1 of 3 x 1,500 with a 500 discount refunds 1,333 (whole dinar)", [iqd1.goodsMinor, iqd1.netMinor, iqd1.refundMinor], [1500, 1333, 1333]);
const iqd2 = calculateReturn({ wasl: iqdWasl, items: [iqdItem(1, 3, 1500, 1)], requested: [{ wasl_item_id: 1, quantity: 2 }], previous: { goodsMinor: 1500, netMinor: 1333 }, balanceMinor: 0 });
eq("IQD: the rest refunds 2,667, together exactly the 4,000 paid", [iqd2.netMinor, 1333 + iqd2.netMinor], [2667, 4000]);
const iqdCredit = calculateReturn({ wasl: { currency: "IQD", sale_type: "credit", subtotal: 15000, total: 15000 }, items: [iqdItem(1, 10, 1500)], requested: [{ wasl_item_id: 1, quantity: 2 }], previous: none, balanceMinor: 10000 });
eq("IQD credit: debt 10,000, return worth 3,000 -> debt reduction 3,000, no refund", [iqdCredit.debtReductionMinor, iqdCredit.refundMinor], [3000, 0]);
const iqdCredit2 = calculateReturn({ wasl: { currency: "IQD", sale_type: "credit", subtotal: 15000, total: 15000 }, items: [iqdItem(1, 10, 1500)], requested: [{ wasl_item_id: 1, quantity: 10 }], previous: none, balanceMinor: 4000 });
eq("IQD credit: debt only 4,000, return worth 15,000 -> debt 4,000, cash refund 11,000", [iqdCredit2.debtReductionMinor, iqdCredit2.refundMinor], [4000, 11000]);
eq("USD and IQD use different minor units for the same number", [cur.toMinor(10, "USD"), cur.toMinor(10, "IQD")], [1000, 10]);

// ===== a return uses the price that was CHARGED (wholesale), not today's price =====
const wholesaleLine = { wasl_item_id: 1, product_name: "Wholesale", quantity: 10, returned_quantity: 0, unit_price: 8, subtotal: 80 };
const w1 = calculateReturn({ wasl: USD({ sale_type: "cash", subtotal: 80, total: 80 }), items: [wholesaleLine], requested: [{ wasl_item_id: 1, quantity: 3 }], previous: none, balanceMinor: 0 });
eq("return 3 of 10 bought at the wholesale price $8 refunds $24 (not $30 retail)", w1.refundMinor, 2400);

// ===== the pricing engine (the example: retail 10, wholesale 8, from 10 units) =====
const spec = { retail_price: 10, wholesale_price: 8, wholesale_min_quantity: 10 };
const priceFor = (q, u = spec) => { const r = pricing.getUnitPrice(u, q); return `${r.price} ${r.type}`; };
eq("1 unit -> 10 retail", priceFor(1), "10 retail");
eq("9 units -> 10 retail", priceFor(9), "10 retail");
eq("9.999 units -> still retail", priceFor(9.999), "10 retail");
eq("10 units -> 8 wholesale", priceFor(10), "8 wholesale");
eq("10.001 units -> 8 wholesale", priceFor(10.001), "8 wholesale");
eq("50 units -> 8 wholesale", priceFor(50), "8 wholesale");
eq("no wholesale price set -> always retail", priceFor(1000, { retail_price: 10, wholesale_price: null, wholesale_min_quantity: null }), "10 retail");
eq("wholesale price 0 (free above the threshold) still works", priceFor(10, { retail_price: 10, wholesale_price: 0, wholesale_min_quantity: 10 }), "0 wholesale");
eq("different products have their own threshold and price", [priceFor(5, { retail_price: 100, wholesale_price: 90, wholesale_min_quantity: 5 }), priceFor(4, { retail_price: 100, wholesale_price: 90, wholesale_min_quantity: 5 })], ["90 wholesale", "100 retail"]);
eq("string numbers from the database are understood", priceFor(10, { retail_price: "10.00", wholesale_price: "8.00", wholesale_min_quantity: "10.000" }), "8 wholesale");
eq("currency precision rules", [cur.hasValidPrecision(1.25, "USD"), cur.hasValidPrecision(1.255, "USD"), cur.hasValidPrecision(1500, "IQD"), cur.hasValidPrecision(1500.5, "IQD"), cur.isCurrency("EUR")], [true, false, true, false, false]);

console.log(failed === 0 ? "\nALL PASSED" : `\n${failed} FAILED`);
process.exit(failed ? 1 : 0);
