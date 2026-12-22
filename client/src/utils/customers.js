import { CURRENCIES } from "./currency";

// A customer can owe dollars and dinar at the same time. These helpers read the
// per-currency numbers that the server sends (balance_usd, balance_iqd ...).
const suffix = (currency) => currency.toLowerCase();

export const getCreditTotals = (customer, currency) => ({
    currency: currency,
    credit: Number(customer[`total_credit_${suffix(currency)}`]) || 0,
    paid: Number(customer[`total_paid_${suffix(currency)}`]) || 0,
    returned: Number(customer[`total_returned_${suffix(currency)}`]) || 0,
    balance: Number(customer[`balance_${suffix(currency)}`]) || 0
});

// Only the currencies in which the customer owes something
export const getDebts = (customer) =>
    CURRENCIES.map((currency) => getCreditTotals(customer, currency)).filter(
        (totals) => totals.balance > 0
    );

// The currencies the customer has ever had credit activity in
export const getActiveCurrencies = (customer) =>
    CURRENCIES.filter((currency) => {
        const totals = getCreditTotals(customer, currency);

        return totals.credit > 0 || totals.paid > 0 || totals.returned > 0;
    });

export const getBalance = (customer, currency) =>
    getCreditTotals(customer, currency).balance;
