import { formatMoney, formatNumber } from "../utils/format";
import { hasWholesale } from "../utils/pricing";

// One product of the POS list: its name and a button for every unit.
// lockedCurrency: the currency of the wasl that is being made (null = none yet).
// A product of the other currency cannot be added (currencies never mix).
function ProductRow({
    product,
    cartQuantities,
    lockedCurrency,
    disabled,
    onAdd
}) {
    const otherCurrency =
        lockedCurrency !== null && lockedCurrency !== product.currency;

    return (
        <li
            className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 ${
                otherCurrency ? "opacity-50" : ""
            }`}
        >
            <div>
                <p className="font-display text-lg font-bold text-ink">
                    {product.name}
                </p>

                {otherCurrency && (
                    <p className="mt-0.5 text-xs text-muted">
                        دراوی ئەم کاڵایە جیاوازە لە دراوی وەسڵەکە ({product.currency})
                    </p>
                )}
            </div>

            <div className="flex flex-wrap gap-2.5">
                {product.units.map((unit) => {
                    const quantityInCart =
                        cartQuantities[`unit-${unit.unit_id}`];

                    // stock_quantity null = stock is not tracked for this unit
                    const isTracked = unit.stock_quantity !== null;
                    const stock = isTracked ? Number(unit.stock_quantity) : null;
                    const isSoldOut = isTracked && stock <= 0;

                    return (
                        <button
                            key={unit.unit_id}
                            onClick={() => onAdd(product, unit)}
                            disabled={disabled || isSoldOut || otherCurrency}
                            className="relative min-w-32 rounded-xl border border-line bg-surface-2 px-4 py-2.5 text-start transition hover:border-brand hover:bg-brand-soft active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            <span className="block text-sm text-muted">
                                {unit.unit_name}
                            </span>

                            <span className="block font-bold text-ink">
                                {formatMoney(unit.retail_price, product.currency)}
                            </span>

                            {hasWholesale(unit) && (
                                <span className="block text-xs font-semibold text-gold-text">
                                    کۆ: {formatMoney(unit.wholesale_price, product.currency)} لە{" "}
                                    {formatNumber(unit.wholesale_min_quantity, 3)}+
                                </span>
                            )}

                            {isTracked && (
                                <span
                                    className={`block text-xs ${
                                        isSoldOut || stock <= 3
                                            ? "font-bold text-danger"
                                            : "text-muted"
                                    }`}
                                >
                                    {isSoldOut
                                        ? "ستۆک تەواو بووە"
                                        : `ستۆک: ${formatNumber(stock, 3)}`}
                                </span>
                            )}

                            {quantityInCart && (
                                <span
                                    key={quantityInCart}
                                    className="absolute -end-2 -top-2 grid min-w-6 animate-pop place-items-center rounded-full bg-gold px-1.5 py-0.5 text-xs font-bold text-gold-ink"
                                >
                                    {formatNumber(quantityInCart, 3)}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
        </li>
    );
}

export default ProductRow;
