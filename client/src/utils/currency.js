// Two currencies, kept apart: USD and IQD (Iraqi dinar).
// They are never converted into each other and never added together.
//
// Money is calculated in whole "minor units" (the same rule as the server):
//   USD = cents (1 dollar = 100),   IQD = whole dinar (1 dinar = 1).

export const CURRENCIES = ["USD", "IQD"];

const MINOR_FACTOR = { USD: 100, IQD: 1 };

export const isCurrency = (value) => CURRENCIES.includes(value);

export const toMinor = (amount, currency) =>
    Math.round(Number(amount) * MINOR_FACTOR[currency]);

export const fromMinor = (minor, currency) => minor / MINOR_FACTOR[currency];

// USD has at most 2 decimals, IQD is a whole number
export const hasValidPrecision = (amount, currency) => {
    const scaled = Number(amount) * MINOR_FACTOR[currency];

    return Math.abs(scaled - Math.round(scaled)) < 1e-6;
};

// How the currency is written next to an amount, and its name.
// (The language files take these over when the app gets its three languages.)
export const CURRENCY_SYMBOL = { USD: "$", IQD: "د.ع" };

export const CURRENCY_NAME = { USD: "دۆلار", IQD: "دینار" };
