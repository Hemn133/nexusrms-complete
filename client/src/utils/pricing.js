// Retail / wholesale price of a unit, and the totals of the cart.
// This is the same rule as the server (the server decides the real price when
// the wasl is saved); the screen uses it to show the price while you type.
//
//   quantity below the wholesale minimum   -> retail price
//   quantity at or above the minimum       -> wholesale price
//
// All money is calculated in whole minor units (USD cents / IQD dinar).

import { fromMinor, toMinor } from "./currency";

const toThousandths = (quantity) => Math.round(Number(quantity) * 1000);

const isFilled = (value) => value !== null && value !== undefined && value !== "";

export const hasWholesale = (unit) =>
    isFilled(unit.wholesale_price) && isFilled(unit.wholesale_min_quantity);

// unit: { retail_price, wholesale_price, wholesale_min_quantity }
// returns { price, type }   type = "retail" | "wholesale"
export const getUnitPrice = (unit, quantity) => {
    if (
        hasWholesale(unit) &&
        toThousandths(quantity) >= toThousandths(unit.wholesale_min_quantity)
    ) {
        return { price: Number(unit.wholesale_price), type: "wholesale" };
    }

    return { price: Number(unit.retail_price), type: "retail" };
};

// A cart item of the product list carries the prices of its unit;
// a manual item carries its own price.
//   { price, type }   type = "retail" | "wholesale" | "manual"
export const priceCartItem = (item) =>
    item.unit_id
        ? getUnitPrice(item, item.quantity)
        : { price: Number(item.manual_price), type: "manual" };

// Total of one cart line, in minor units
export const getLineMinor = (item, currency) =>
    Math.round(toMinor(priceCartItem(item).price, currency) * item.quantity);

// subtotal / discount / total in the currency of the cart (major units)
export const calculateTotals = (cart, currency, discount) => {
    const subtotalMinor = cart.reduce(
        (sum, item) => sum + getLineMinor(item, currency),
        0
    );

    const discountMinor = toMinor(discount, currency);
    const totalMinor = Math.max(0, subtotalMinor - discountMinor);

    return {
        subtotal: fromMinor(subtotalMinor, currency),
        discount: fromMinor(discountMinor, currency),
        total: fromMinor(totalMinor, currency)
    };
};
