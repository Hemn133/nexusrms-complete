// Two currencies, kept apart: USD and IQD (Iraqi dinar).
// They are never converted into each other and never added together.
//
// Money is calculated in whole "minor units" so there are no floating point
// errors:  USD = cents (1 dollar = 100),  IQD = whole dinar (1 dinar = 1).

const CURRENCIES = ["USD", "IQD"];

const MINOR_FACTOR = { USD: 100, IQD: 1 };

const isCurrency = (value) => CURRENCIES.includes(value);

const toMinor = (amount, currency) =>
    Math.round(Number(amount) * MINOR_FACTOR[currency]);

const fromMinor = (minor, currency) => minor / MINOR_FACTOR[currency];

// USD has at most 2 decimals, IQD is a whole number
const hasValidPrecision = (amount, currency) => {
    const scaled = Number(amount) * MINOR_FACTOR[currency];

    return Math.abs(scaled - Math.round(scaled)) < 1e-6;
};

module.exports = {
    CURRENCIES,
    isCurrency,
    toMinor,
    fromMinor,
    hasValidPrecision
};
