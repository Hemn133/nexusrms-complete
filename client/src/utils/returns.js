import { fromMinor, toMinor } from "./currency";

// Product returns (گەڕاندنەوەی کاڵا) on the screen.
// The server always calculates the real amounts again. This is the same rule,
// used to show the effect of a return BEFORE it is confirmed.

// The exact labels
export const RETURNED_LABEL = "گەڕاوەتەوە";
export const FULL_RETURN_LABEL = "وەسڵەکە بە کاملی گەڕاوەتەوە";
export const PARTIAL_RETURN_LABEL = "بەشێکی گەڕاوەتەوە";

const toThousandths = (quantity) => Math.round(Number(quantity) * 1000);

// Value (minor units) of the part of a line that was returned.
// A whole line is exactly its subtotal, so partial returns add up to it.
const getLineReturnedMinor = (item, returnedThousandths, currency) => {
    if (returnedThousandths <= 0) {
        return 0;
    }

    if (returnedThousandths >= toThousandths(item.quantity)) {
        return toMinor(item.subtotal, currency);
    }

    return Math.round(
        (toMinor(item.unit_price, currency) * returnedThousandths) / 1000
    );
};

// "none" | "partial" | "full", worked out from the real returned quantities
export const getReturnStatus = (items) => {
    const anyReturned = items.some(
        (item) => toThousandths(item.returned_quantity) > 0
    );

    if (!anyReturned) {
        return "none";
    }

    const allReturned = items.every(
        (item) =>
            toThousandths(item.returned_quantity) >=
            toThousandths(item.quantity)
    );

    return allReturned ? "full" : "partial";
};

// What can still be returned from a line
export const getEligibleQuantity = (item) =>
    (toThousandths(item.quantity) - toThousandths(item.returned_quantity)) /
    1000;

// Sums of the earlier returns of a wasl (all in the currency of the wasl)
export const sumReturns = (returns, currency) =>
    (returns || []).reduce(
        (sum, waslReturn) => ({
            goodsMinor: sum.goodsMinor + toMinor(waslReturn.goods_amount, currency),
            netMinor: sum.netMinor + toMinor(waslReturn.net_amount, currency),
            debtMinor: sum.debtMinor + toMinor(waslReturn.debt_reduction, currency),
            refundMinor: sum.refundMinor + toMinor(waslReturn.refund_amount, currency)
        }),
        { goodsMinor: 0, netMinor: 0, debtMinor: 0, refundMinor: 0 }
    );

// quantities: { [wasl_item_id]: number }  (only what the user wants to return)
// balance   : what the customer owes now, in the currency of the wasl
// The result is in the currency of the wasl.
export const calculateReturnPreview = ({
    wasl,
    items,
    returns,
    quantities,
    balance
}) => {
    const currency = wasl.currency;
    const previous = sumReturns(returns, currency);

    let goodsMinor = 0;

    items.forEach((item) => {
        const quantity = quantities[item.wasl_item_id];

        if (!quantity || quantity <= 0) {
            return;
        }

        const before = toThousandths(item.returned_quantity);
        const after = before + toThousandths(quantity);

        goodsMinor +=
            getLineReturnedMinor(item, after, currency) -
            getLineReturnedMinor(item, before, currency);
    });

    // The wasl discount is shared in proportion (same as the server)
    const subtotalMinor = toMinor(wasl.subtotal, currency);
    const totalMinor = toMinor(wasl.total, currency);
    const goodsAfter = previous.goodsMinor + goodsMinor;

    let netAfter = 0;

    if (subtotalMinor > 0) {
        netAfter =
            goodsAfter >= subtotalMinor
                ? totalMinor
                : Math.round((goodsAfter * totalMinor) / subtotalMinor);
    }

    const netMinor = Math.max(0, netAfter - previous.netMinor);

    // Credit: the debt goes down first, only the excess is refunded in cash
    const balanceMinor = toMinor(balance || 0, currency);
    let debtMinor = 0;

    if (wasl.sale_type === "credit") {
        debtMinor = Math.min(netMinor, Math.max(balanceMinor, 0));
    }

    return {
        goods: fromMinor(goodsMinor, currency),
        net: fromMinor(netMinor, currency),
        debtReduction: fromMinor(debtMinor, currency),
        refund: fromMinor(netMinor - debtMinor, currency),
        newBalance:
            wasl.sale_type === "credit"
                ? fromMinor(balanceMinor - debtMinor, currency)
                : null
    };
};

// A request id for one return, so a double click can never apply it twice.
// (crypto.randomUUID needs https, so there is a fallback for http on the network)
export const createRequestId = () =>
    typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random()
              .toString(36)
              .slice(2)}`;
