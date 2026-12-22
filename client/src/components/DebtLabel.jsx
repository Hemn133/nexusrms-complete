import { formatMoney } from "../utils/format";
import { getDebts } from "../utils/customers";

// What a customer owes, in each currency, never added together:
//   $20 · 15,000 د.ع      (or the "empty" text when there is no debt)
function DebtLabel({ customer, emptyText = "—" }) {
    const debts = getDebts(customer);

    if (debts.length === 0) {
        return <span>{emptyText}</span>;
    }

    return (
        <span>
            {debts.map((debt, index) => (
                <span key={debt.currency}>
                    {index > 0 && " · "}
                    {formatMoney(debt.balance, debt.currency)}
                </span>
            ))}
        </span>
    );
}

export default DebtLabel;
