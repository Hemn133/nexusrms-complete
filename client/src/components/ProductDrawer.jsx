import { useEffect, useState } from "react";
import { API_URL } from "../config";
import useUi from "../hooks/useUi";
import { CURRENCIES, CURRENCY_NAME, CURRENCY_SYMBOL, hasValidPrecision } from "../utils/currency";
import { numberToInput, parseNumber, toEnglishDigits } from "../utils/format";
import Icon from "./Icon";
import Segmented from "./Segmented";

const unitSuggestions = [
    "دانە",
    "بۆکس",
    "پاکەت",
    "دەستە",
    "کارتۆن",
    "کیلۆ",
    "گرام",
    "لیتر",
    "بتل",
    "تۆپ"
];

const currencyOptions = CURRENCIES.map((currency) => ({
    value: currency,
    label: `${CURRENCY_NAME[currency]} (${CURRENCY_SYMBOL[currency]})`
}));

// unit_id keeps an existing unit the same unit when the product is saved
// (so its stock and its sales stay linked). stock_quantity empty = not tracked.
// wholesale_price + wholesale_min_quantity: both filled, or both empty.
const emptyUnit = {
    unit_id: null,
    unit_name: "",
    retail_price: "",
    wholesale_price: "",
    wholesale_min_quantity: "",
    stock_quantity: ""
};

const toInput = (value) =>
    value === null || value === undefined ? "" : numberToInput(value);

const getInitialForm = (product) => {
    if (!product) {
        return {
            name: "",
            currency: "USD",
            units: [{ ...emptyUnit, unit_name: "دانە" }]
        };
    }

    return {
        name: product.name,
        currency: product.currency,
        units: product.units.map((unit) => ({
            unit_id: unit.unit_id,
            unit_name: unit.unit_name,
            retail_price: toInput(unit.retail_price),
            wholesale_price: toInput(unit.wholesale_price),
            wholesale_min_quantity: toInput(unit.wholesale_min_quantity),
            stock_quantity: toInput(unit.stock_quantity)
        }))
    };
};

// Side panel to add or edit a product. product = null means "new product".
function ProductDrawer({ product, onClose, onSaved }) {
    const { toast } = useUi();

    const [formData, setFormData] = useState(() => getInitialForm(product));
    const [saving, setSaving] = useState(false);

    const currency = formData.currency;

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.key === "Escape") {
                onClose();
            }
        };

        window.addEventListener("keydown", handleKeyDown);

        return () => {
            window.removeEventListener("keydown", handleKeyDown);
        };
    }, [onClose]);

    const handleUnitChange = (index, field, value) => {
        setFormData((currentForm) => ({
            ...currentForm,
            units: currentForm.units.map((unit, unitIndex) =>
                unitIndex === index
                    ? {
                          ...unit,
                          // the number boxes always show normal digits (0-9)
                          [field]: field === "unit_name" ? value : toEnglishDigits(value)
                      }
                    : unit
            )
        }));
    };

    const handleAddUnit = () => {
        setFormData((currentForm) => ({
            ...currentForm,
            units: [...currentForm.units, { ...emptyUnit }]
        }));
    };

    const handleRemoveUnit = (index) => {
        setFormData((currentForm) => ({
            ...currentForm,
            units: currentForm.units.filter(
                (unit, unitIndex) => unitIndex !== index
            )
        }));
    };

    // Reads a price box. Returns { value } or { error }
    const readPrice = (text, label) => {
        const value = parseNumber(text);

        if (value === null || value < 0) {
            return { error: `${label}: ژمارەیەکی دروست و نەنەرێنی بنووسە.` };
        }

        if (!hasValidPrecision(value, currency)) {
            return {
                error:
                    currency === "IQD"
                        ? `${label}: بە دینار دەبێت ژمارەی تەواو بێت.`
                        : `${label}: بە دۆلار تەنها دوو ژمارە دوای ناوەڕاست.`
            };
        }

        return { value };
    };

    const handleSubmit = async (event) => {
        event.preventDefault();

        if (saving) {
            return;
        }

        if (!formData.name.trim()) {
            toast("ناوی کاڵا پێویستە.", "error");
            return;
        }

        const units = [];

        for (const unit of formData.units) {
            const unitName = unit.unit_name.trim();

            if (!unitName) {
                toast("ناوی هەموو یەکەکان پێویستە.", "error");
                return;
            }

            // Retail price (required)
            if (unit.retail_price.trim() === "") {
                toast(`بۆ یەکەی "${unitName}" نرخی تاک بنووسە.`, "error");
                return;
            }

            const retail = readPrice(unit.retail_price, `نرخی تاکی "${unitName}"`);

            if (retail.error) {
                toast(retail.error, "error");
                return;
            }

            // Wholesale price + minimum quantity: both, or neither
            const hasWholesalePrice = unit.wholesale_price.trim() !== "";
            const hasWholesaleQuantity = unit.wholesale_min_quantity.trim() !== "";

            let wholesalePrice = null;
            let wholesaleMinQuantity = null;

            if (hasWholesalePrice !== hasWholesaleQuantity) {
                toast(
                    `بۆ یەکەی "${unitName}" هەم نرخی کۆ و هەم کەمترین بڕ بنووسە، یان هەردووکیان بەتاڵ بهێڵە.`,
                    "error"
                );
                return;
            }

            if (hasWholesalePrice) {
                const wholesale = readPrice(
                    unit.wholesale_price,
                    `نرخی کۆی "${unitName}"`
                );

                if (wholesale.error) {
                    toast(wholesale.error, "error");
                    return;
                }

                if (wholesale.value > retail.value) {
                    toast(
                        `نرخی کۆی "${unitName}" نابێت لە نرخی تاک زیاتر بێت.`,
                        "error"
                    );
                    return;
                }

                const minQuantity = parseNumber(unit.wholesale_min_quantity);

                if (
                    minQuantity === null ||
                    minQuantity <= 0 ||
                    Math.abs(minQuantity * 1000 - Math.round(minQuantity * 1000)) > 1e-6
                ) {
                    toast(
                        `کەمترین بڕی کۆی "${unitName}" دەبێت لە سفر زیاتر بێت.`,
                        "error"
                    );
                    return;
                }

                wholesalePrice = wholesale.value;
                wholesaleMinQuantity = minQuantity;
            }

            // Stock is optional: empty = this unit's stock is not tracked
            let stockQuantity = null;

            if (unit.stock_quantity.trim() !== "") {
                stockQuantity = parseNumber(unit.stock_quantity);

                if (
                    stockQuantity === null ||
                    stockQuantity < 0 ||
                    Math.abs(stockQuantity * 1000 - Math.round(stockQuantity * 1000)) > 1e-6
                ) {
                    toast(
                        `ستۆکی یەکەی "${unitName}" دەبێت ژمارەیەکی نەنەرێنی بێت.`,
                        "error"
                    );
                    return;
                }
            }

            units.push({
                unit_id: unit.unit_id,
                unit_name: unitName,
                retail_price: retail.value,
                wholesale_price: wholesalePrice,
                wholesale_min_quantity: wholesaleMinQuantity,
                stock_quantity: stockQuantity
            });
        }

        setSaving(true);

        try {
            const url = product
                ? `${API_URL}/products/${product.product_id}`
                : `${API_URL}/products`;

            const response = await fetch(url, {
                method: product ? "PUT" : "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    name: formData.name.trim(),
                    currency: currency,
                    units: units
                })
            });

            const data = await response.json();

            if (!response.ok) {
                toast(data.message || "نەتوانرا کاڵا هەڵبگیرێت.", "error");
                return;
            }

            toast(
                product ? "گۆڕانکارییەکان هەڵگیران." : "کاڵا زیادکرا.",
                "success"
            );

            onSaved();
        } catch (error) {
            console.error("Error saving product:", error);

            toast("هەڵەیەک ڕوویدا لە کاتی هەڵگرتنی کاڵا.", "error");
        } finally {
            setSaving(false);
        }
    };

    const inputClass =
        "w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-center font-semibold text-ink";

    return (
        <div
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm animate-fade print:hidden"
            onClick={onClose}
        >
            <form
                onSubmit={handleSubmit}
                onClick={(event) => event.stopPropagation()}
                className="absolute inset-y-0 end-0 flex w-full max-w-lg animate-drawer flex-col bg-bg shadow-card"
            >
                <div className="flex items-center justify-between border-b border-line px-6 py-5">
                    <h2 className="font-display text-xl font-extrabold text-ink">
                        {product ? "دەستکاریکردنی کاڵا" : "کاڵای نوێ"}
                    </h2>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="داخستن"
                        className="grid size-10 place-items-center rounded-full hover:bg-surface-2"
                    >
                        <Icon name="close" />
                    </button>
                </div>

                <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6">
                    <div>
                        <label
                            htmlFor="product-name"
                            className="mb-2 block text-sm font-medium text-ink"
                        >
                            ناوی کاڵا
                        </label>

                        <input
                            id="product-name"
                            type="text"
                            autoFocus
                            value={formData.name}
                            onChange={(event) =>
                                setFormData((currentForm) => ({
                                    ...currentForm,
                                    name: event.target.value
                                }))
                            }
                            disabled={saving}
                            className="w-full rounded-xl border border-line bg-surface px-4 py-3 text-ink"
                        />
                    </div>

                    <div>
                        <p className="mb-2 text-sm font-medium text-ink">
                            دراوی کاڵا
                        </p>

                        <Segmented
                            options={currencyOptions}
                            value={currency}
                            onChange={(value) =>
                                setFormData((currentForm) => ({
                                    ...currentForm,
                                    currency: value
                                }))
                            }
                            label="دراوی کاڵا"
                            disabled={saving}
                        />

                        <p className="mt-2 text-sm leading-6 text-muted">
                            هەموو نرخەکانی ئەم کاڵایە بەم دراوەن. گۆڕینی دراو نرخەکان
                            ناگۆڕێت (دینار و دۆلار هەرگیز ناگۆڕدرێنەوە)، خۆت نرخەکان
                            بنووسەرەوە. وەسڵە کۆنەکان وەک خۆیان دەمێننەوە.
                        </p>
                    </div>

                    <div>
                        <h3 className="font-display font-bold text-ink">
                            یەکە و نرخەکان
                        </h3>

                        <ul className="mt-4 space-y-4">
                            {formData.units.map((unit, index) => (
                                <li
                                    key={index}
                                    className="rounded-2xl border border-line bg-surface p-4"
                                >
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="text"
                                            value={unit.unit_name}
                                            onChange={(event) =>
                                                handleUnitChange(
                                                    index,
                                                    "unit_name",
                                                    event.target.value
                                                )
                                            }
                                            disabled={saving}
                                            aria-label="ناوی یەکە"
                                            placeholder="ناوی یەکە"
                                            className="w-full rounded-xl border border-line bg-surface-2 px-3 py-2.5 font-semibold text-ink"
                                        />

                                        <button
                                            type="button"
                                            onClick={() => handleRemoveUnit(index)}
                                            disabled={saving || formData.units.length === 1}
                                            aria-label="لابردنی یەکە"
                                            className="grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger disabled:opacity-30"
                                        >
                                            <Icon name="trash" className="size-4.5" />
                                        </button>
                                    </div>

                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                        {unitSuggestions.map((suggestion) => (
                                            <button
                                                key={suggestion}
                                                type="button"
                                                onClick={() =>
                                                    handleUnitChange(index, "unit_name", suggestion)
                                                }
                                                className={`rounded-full border px-2.5 py-0.5 text-xs ${
                                                    unit.unit_name === suggestion
                                                        ? "border-brand bg-brand text-brand-ink"
                                                        : "border-line text-muted hover:border-brand"
                                                }`}
                                            >
                                                {suggestion}
                                            </button>
                                        ))}
                                    </div>

                                    <label className="mt-4 block">
                                        <span className="mb-1 block text-xs text-muted">
                                            نرخی تاک ({CURRENCY_SYMBOL[currency]})
                                        </span>

                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            dir="ltr"
                                            value={unit.retail_price}
                                            onChange={(event) =>
                                                handleUnitChange(index, "retail_price", event.target.value)
                                            }
                                            disabled={saving}
                                            placeholder="0"
                                            className={inputClass}
                                        />
                                    </label>

                                    <div className="mt-4 rounded-xl bg-gold-soft p-3">
                                        <p className="text-sm font-semibold text-ink">
                                            نرخی کۆ (دڵخواز)
                                        </p>

                                        <p className="mt-1 text-xs leading-5 text-muted">
                                            کاتێک بڕی ئەم یەکەیە لە وەسڵەکەدا گەیشتە کەمترین بڕ یان لە
                                            سەروویەوە بوو، نرخی کۆ بەکاردێت؛ ئەگەر کەمتر بوو، نرخی تاک.
                                        </p>

                                        <div className="mt-3 grid grid-cols-2 gap-3">
                                            <label>
                                                <span className="mb-1 block text-xs text-muted">
                                                    نرخی کۆ ({CURRENCY_SYMBOL[currency]})
                                                </span>

                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    dir="ltr"
                                                    value={unit.wholesale_price}
                                                    onChange={(event) =>
                                                        handleUnitChange(
                                                            index,
                                                            "wholesale_price",
                                                            event.target.value
                                                        )
                                                    }
                                                    disabled={saving}
                                                    placeholder="—"
                                                    className={inputClass}
                                                />
                                            </label>

                                            <label>
                                                <span className="mb-1 block text-xs text-muted">
                                                    کەمترین بڕ بۆ نرخی کۆ
                                                </span>

                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    dir="ltr"
                                                    value={unit.wholesale_min_quantity}
                                                    onChange={(event) =>
                                                        handleUnitChange(
                                                            index,
                                                            "wholesale_min_quantity",
                                                            event.target.value
                                                        )
                                                    }
                                                    disabled={saving}
                                                    placeholder="10"
                                                    className={inputClass}
                                                />
                                            </label>
                                        </div>
                                    </div>

                                    <label className="mt-3 block">
                                        <span className="mb-1 block text-xs text-muted">
                                            ستۆک (ئەگەر بەتاڵ بێت، ستۆکی ئەم یەکەیە تۆمار ناکرێت)
                                        </span>

                                        <input
                                            type="text"
                                            inputMode="decimal"
                                            dir="ltr"
                                            value={unit.stock_quantity}
                                            onChange={(event) =>
                                                handleUnitChange(index, "stock_quantity", event.target.value)
                                            }
                                            disabled={saving}
                                            placeholder="—"
                                            className={inputClass}
                                        />
                                    </label>
                                </li>
                            ))}
                        </ul>

                        <button
                            type="button"
                            onClick={handleAddUnit}
                            disabled={saving}
                            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line py-3 font-medium text-muted hover:border-brand hover:text-brand"
                        >
                            <Icon name="plus" className="size-4.5" />
                            یەکەیەکی تر (بۆ نموونە بۆکس، کارتۆن)
                        </button>
                    </div>
                </div>

                <div className="flex gap-3 border-t border-line bg-surface px-6 py-4">
                    <button
                        type="submit"
                        disabled={saving}
                        className="flex-1 rounded-xl bg-brand px-4 py-3 font-bold text-brand-ink hover:opacity-90 disabled:opacity-50"
                    >
                        {saving ? "هەڵدەگیرێت..." : "هەڵگرتن"}
                    </button>

                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="rounded-xl border border-line px-5 py-3 font-semibold text-ink hover:bg-surface-2"
                    >
                        هەڵوەشاندنەوە
                    </button>
                </div>
            </form>
        </div>
    );
}

export default ProductDrawer;
